/**
 * Moderation Handler for Gen 2
 *
 * Handles:
 * - moderateContent: Check text content with OpenAI moderation API
 * - moderateImage: Check image content via omni-moderation-latest (multi-modal)
 * - moderateAudio: Transcribe audio via Whisper then moderate the transcript
 *
 * When modelName + recordId are provided, the Lambda fetches the record's _version _lastChangedAt _deleted
 * and writes the moderation result directly to the record's `moderation` field.
 * This ensures moderation state is always server-authoritative (untrusted frontend
 * cannot skip or falsify moderation).
 */

import type { Handler } from "aws-lambda";
import { Amplify } from "aws-amplify";
import { generateClient } from "aws-amplify/data";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { type Schema } from "../../data/resource";
import OpenAI from "openai";
import { MODERATION_SELECTION, buildModerationField } from "./typedSelections";
import { getTranscriptionAudioFormat } from "../openai/transcriptionAudioFormat";
import { TRANSCRIPTION_MODEL } from "../shared/transcriptionModel";
import { FILE_SUBSCRIPTION_FIELDS } from "../shared/subscriptionFields";

// Configure Amplify for GraphQL access from Lambda (IAM auth)
Amplify.configure(
  {
    API: {
      GraphQL: {
        endpoint: process.env.API_ENDPOINT || "",
        region: process.env.AWS_REGION || "us-east-1",
        defaultAuthMode: "iam",
      },
    },
  },
  {
    Auth: {
      credentialsProvider: {
        getCredentialsAndIdentityId: async () => ({
          credentials: await fromNodeProviderChain()(),
        }),
        clearCredentialsAndIdentityId: () => {},
      },
    },
  },
);

let openaiInstance: any = null;
let dataClient: ReturnType<typeof generateClient<Schema>> | null = null;

async function getOpenAI(): Promise<any> {
  if (!openaiInstance) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error("OPENAI_API_KEY environment variable not set");
    openaiInstance = new OpenAI({ apiKey });
  }
  return openaiInstance;
}

function getDataClient() {
  if (!dataClient) {
    dataClient = generateClient<Schema>({ authMode: "iam" });
  }
  return dataClient;
}

// ============================================================================
// GraphQL operations for fetching _version and updating moderation field
// ============================================================================

const SUPPORTED_MODELS = ["Unit", "Grade", "Word", "Question", "File"] as const;
type SupportedModel = (typeof SUPPORTED_MODELS)[number];

const GET_QUERIES: Record<SupportedModel, string> = {
  File: /* GraphQL */ `
    query GetFile($id: ID!) {
      getFile(id: $id) {
        id
        owner
        _version
        _lastChangedAt
        _deleted
      }
    }
  `,
  Unit: /* GraphQL */ `
    query GetUnit($id: ID!) {
      getUnit(id: $id) {
        id
        _version
        _lastChangedAt
        _deleted
      }
    }
  `,
  Grade: /* GraphQL */ `
    query GetGrade($id: ID!) {
      getGrade(id: $id) {
        id
        _version
        _lastChangedAt
        _deleted
      }
    }
  `,
  Word: /* GraphQL */ `
    query GetWord($id: ID!) {
      getWord(id: $id) {
        id
        _version
        _lastChangedAt
        _deleted
      }
    }
  `,
  Question: /* GraphQL */ `
    query GetQuestion($id: ID!) {
      getQuestion(id: $id) {
        id
        _version
        _lastChangedAt
        _deleted
      }
    }
  `,
};

const UPDATE_MUTATIONS: Record<SupportedModel, string> = {
  File: /* GraphQL */ `
    mutation UpdateFile($input: UpdateFileInput!) {
      updateFile(input: $input) {
        ${FILE_SUBSCRIPTION_FIELDS}
        ${MODERATION_SELECTION}
      }
    }
  `,
  Unit: /* GraphQL */ `
    mutation UpdateUnit($input: UpdateUnitInput!) {
      updateUnit(input: $input) {
        id
        ${MODERATION_SELECTION}
      }
    }
  `,
  Grade: /* GraphQL */ `
    mutation UpdateGrade($input: UpdateGradeInput!) {
      updateGrade(input: $input) {
        id
        ${MODERATION_SELECTION}
      }
    }
  `,
  Word: /* GraphQL */ `
    mutation UpdateWord($input: UpdateWordInput!) {
      updateWord(input: $input) {
        id
        ${MODERATION_SELECTION}
      }
    }
  `,
  Question: /* GraphQL */ `
    mutation UpdateQuestion($input: UpdateQuestionInput!) {
      updateQuestion(input: $input) {
        id
        ${MODERATION_SELECTION}
      }
    }
  `,
};

/**
 * client.graphql rejects with the whole result ({ data, errors }) when the
 * response has errors, and that object surfaces to AppSync as
 * "[object Object]". Hand it back as a result so callers can report it.
 */
async function runGraphql(query: string, variables: Record<string, unknown>) {
  try {
    return (await getDataClient().graphql({ query, variables })) as any;
  } catch (error: any) {
    if (error && Array.isArray(error.errors)) return error;
    throw error;
  }
}

/**
 * Fetch current _version for a record, then write moderation result to its `moderation` field.
 * This is the server-authoritative write — frontend cannot bypass.
 */
async function persistModerationToRecord(
  modelName: SupportedModel,
  recordId: string,
  moderationResult: {
    flagged: boolean;
    categories: any;
    categoryScores: any;
    model: string;
  },
  caller: { userId: string; username: string; groups: string[] },
): Promise<void> {
  // Step 1: Get current _version _lastChangedAt _deleted
  const getQuery = GET_QUERIES[modelName];
  const { data: getData, errors: getErrors } = await runGraphql(getQuery, {
    id: recordId,
  });

  if (getErrors?.length) {
    console.error(
      `[Moderation] Failed to fetch ${modelName} ${recordId}:`,
      getErrors,
    );
    throw new Error(`Failed to fetch ${modelName} for moderation update`);
  }

  const getKey = `get${modelName}`;
  const record = getData?.[getKey];
  if (!record) {
    console.error(`[Moderation] ${modelName} ${recordId} not found`);
    throw new Error(`${modelName} ${recordId} not found`);
  }

  if (
    modelName === "File" &&
    !caller.groups.some((group) => group === "Admins" || group === "Instructors") &&
    ![
      caller.userId,
      caller.username,
      `${caller.userId}::${caller.username}`,
    ].includes(record.owner)
  ) {
    throw new Error("Unauthorized: Cannot moderate another user's file");
  }

  const currentVersion = record._version;

  // Step 2: Write moderation result to the record
  const moderationField = buildModerationField(moderationResult);

  const updateMutation = UPDATE_MUTATIONS[modelName];
  const { errors: updateErrors } = await runGraphql(updateMutation, {
    input: {
      id: recordId,
      _version: currentVersion ?? 1,
      moderation: moderationField,
    },
  });

  if (updateErrors?.length) {
    console.error(
      `[Moderation] Failed to update ${modelName} ${recordId}:`,
      updateErrors,
    );
    throw new Error(`Failed to persist moderation to ${modelName}`);
  }

  console.log(
    `[Moderation] Persisted moderation to ${modelName} ${recordId}: status=${moderationField.status}`,
  );
}

/**
 * Authorization check utility
 * Verifies user is authenticated
 */
function requireAuth(event: any) {
  // AppSync provides identity in event.identity, not requestContext
  const userId = event.identity?.sub;
  const username = event.identity?.username;

  if (!userId) {
    console.error(
      "[Moderation Handler] No user identity found in event:",
      JSON.stringify(event, null, 2),
    );
    throw new Error("Unauthorized: User authentication required");
  }

  const groups = event.identity?.claims?.["cognito:groups"];
  return {
    userId,
    username: username || userId,
    groups: Array.isArray(groups)
      ? groups.filter((group): group is string => typeof group === "string")
      : [],
  };
}

export const handler: Handler = async (event: any, context: any) => {
  // Extract operation name from AppSync event
  const operationName = event.info?.fieldName || event.fieldName;
  const args = event.arguments || {};

  if (!operationName) {
    console.error(
      "[Moderation Handler] No operation name found in event:",
      JSON.stringify(event, null, 2),
    );
    throw new Error("Unable to determine operation name from event");
  }

  // Require authentication for all operations
  const caller = requireAuth(event);

  console.log(`[Moderation Handler] ${operationName}`, args);

  try {
    let result: any;

    switch (operationName) {
      case "moderateContent":
        result = await handleModerateContent(args);
        break;
      case "moderateImage":
        result = await handleModerateImage(args);
        break;
      case "moderateAudio":
        result = await handleModerateAudio(args);
        break;
      default:
        throw new Error(`Unknown operation: ${operationName}`);
    }

    // If caller provided modelName + recordId, persist moderation to the record
    const { modelName, recordId } = args;
    if (
      modelName &&
      recordId &&
      SUPPORTED_MODELS.includes(modelName as SupportedModel)
    ) {
      await persistModerationToRecord(
        modelName as SupportedModel,
        recordId,
        result,
        caller,
      );
    }

    return result;
  } catch (error) {
    console.error(`[Moderation Handler Error] ${operationName}:`, error);
    // Anything that is not an Error reaches AppSync as "[object Object]".
    throw error instanceof Error ? error : new Error(JSON.stringify(error));
  }
};

/** Silence has no transcript to moderate. Service errors must still fail. */
const EMPTY_AUDIO_RESULT = {
  flagged: false,
  categories: {},
  categoryScores: {},
  model: "omni-moderation-latest",
};

/**
 * Moderate text content using omni-moderation-latest
 */
async function handleModerateContent(args: any): Promise<any> {
  const { content } = args;

  // Guard against empty, null-like, or meaningless content
  if (
    !content ||
    content.trim().length === 0 ||
    content.trim() === "null" ||
    content.trim() === "undefined"
  ) {
    throw new Error("Content is required for moderation");
  }

  const openai = await getOpenAI();

  try {
    const response = await openai.moderations.create({
      model: "omni-moderation-latest",
      input: content,
    });

    const result = response.results[0];

    return {
      flagged: result.flagged,
      categories: result.categories,
      categoryScores: result.category_scores,
      model: response.model || "omni-moderation-latest",
    };
  } catch (error: any) {
    console.error("[Moderate Content Error]:", error);
    throw error;
  }
}

const MAX_MODERATION_IMAGE_BYTES = 20 * 1024 * 1024;

function sniffImageType(bytes: Buffer): string | null {
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.subarray(0, 3).toString("latin1") === "GIF") return "image/gif";
  if (
    bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
    bytes.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/**
 * OpenAI downloads image URLs itself, and some hosts refuse it ("400 Could
 * not download file from URL provided"). Download the image here, as
 * moderateAudio does, and send it inline as a data URL.
 */
async function imageAsDataUrl(imageUrl: string): Promise<string> {
  const response = await fetch(imageUrl);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch image: ${response.status} ${response.statusText}`,
    );
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > MAX_MODERATION_IMAGE_BYTES) {
    throw new Error("Image is too large to moderate (limit 20 MB)");
  }
  // S3 objects uploaded without a content type come back as
  // binary/octet-stream, so check the bytes before trusting the header.
  const headerType = (response.headers.get("content-type") || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const mimeType =
    sniffImageType(bytes) ?? (headerType.startsWith("image/") ? headerType : null);
  if (!mimeType) {
    throw new Error(
      `URL is not an image (content type: ${headerType || "unknown"})`,
    );
  }
  return `data:${mimeType};base64,${bytes.toString("base64")}`;
}

/**
 * Moderate image content using omni-moderation-latest multi-modal input
 * Accepts an image URL (S3 presigned URL or public URL)
 */
async function handleModerateImage(args: any): Promise<any> {
  const { imageUrl } = args;

  if (!imageUrl || imageUrl.trim().length === 0) {
    throw new Error("Image URL is required for moderation");
  }

  // Validate URL format
  try {
    new URL(imageUrl);
  } catch {
    throw new Error("Invalid imageUrl: must be a valid URL");
  }

  const openai = await getOpenAI();

  try {
    const response = await openai.moderations.create({
      model: "omni-moderation-latest",
      input: [
        {
          type: "image_url",
          image_url: {
            url: await imageAsDataUrl(imageUrl),
          },
        },
      ],
    });

    const result = response.results[0];

    return {
      flagged: result.flagged,
      categories: result.categories,
      categoryScores: result.category_scores,
      model: response.model || "omni-moderation-latest",
    };
  } catch (error: any) {
    console.error("[Moderate Image Error]:", error);
    throw error;
  }
}

/**
 * Moderate audio content by transcribing via Whisper then moderating the transcript
 * Accepts an audio URL (S3 presigned URL or public URL)
 */
async function handleModerateAudio(args: any): Promise<any> {
  const { audioUrl } = args;

  if (!audioUrl || audioUrl.trim().length === 0) {
    throw new Error("Audio URL is required for moderation");
  }

  // Validate URL format
  try {
    new URL(audioUrl);
  } catch {
    throw new Error("Invalid audioUrl: must be a valid URL");
  }

  const openai = await getOpenAI();

  try {
    // Step 1: Fetch audio from URL
    const audioResponse = await fetch(audioUrl);
    if (!audioResponse.ok) {
      throw new Error(
        `Failed to fetch audio: ${audioResponse.status} ${audioResponse.statusText}`,
      );
    }
    const audioBuffer = await audioResponse.arrayBuffer();
    const format = getTranscriptionAudioFormat(
      audioResponse.headers.get("content-type"),
      audioUrl,
    );
    const file = new File([audioBuffer], `audio.${format.extension}`, {
      type: format.mimeType,
    });

    // Step 2: Transcribe
    const transcription = await openai.audio.transcriptions.create({
      file,
      model: TRANSCRIPTION_MODEL,
    });

    const transcript = transcription.text;
    console.log(
      `[Moderation Handler] Audio transcribed: ${transcript.substring(0, 100)}...`,
    );

    // Step 3: If transcription is empty/silent, return safe
    if (!transcript || transcript.trim().length === 0) {
      return {
        ...EMPTY_AUDIO_RESULT,
        transcript: "",
      };
    }

    // Step 4: Moderate the transcript using omni-moderation-latest
    const moderationResponse = await openai.moderations.create({
      model: "omni-moderation-latest",
      input: transcript,
    });

    const result = moderationResponse.results[0];

    return {
      flagged: result.flagged,
      categories: result.categories,
      categoryScores: result.category_scores,
      model: moderationResponse.model || "omni-moderation-latest",
      transcript,
    };
  } catch (error: any) {
    console.error("[Moderate Audio Error]:", error);
    throw error;
  }
}
