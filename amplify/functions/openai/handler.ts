/**
 * OpenAI Lambda Handler for Gen 2
 *
 * Routes to appropriate function based on GraphQL operation.
 * This handler is registered for multiple mutations/queries:
 * - chat, generateAudio, generateAudioFile, generateImage, generateImageFile (mutations)
 * - verifyDefinition, verifyWord, verifyShortAnswer (queries)
 * - transcribe, verifyAudio, verifyAudioUrl, transcribeUrl (queries)
 * - processImage, processImageUrl, verifyImage, verifyImageUrl (queries)
 *
 * Reference Gen 1: amplify/backend/function/openai/
 */

import type { Handler } from "aws-lambda";
import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { type Schema } from "../../data/resource";
import { Amplify } from "aws-amplify";
import { generateClient } from "aws-amplify/data";
import {
  initializePhoenixTracing,
  addTraceAttributes,
} from "../shared/phoenix-tracer";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import OpenAI from "openai";
import { getTranscriptionAudioFormat } from "./transcriptionAudioFormat";
import { TRANSCRIPTION_MODEL } from "../shared/transcriptionModel";
import { resolveChatModel } from "../shared/chatModel";
import { imageGenerationRequest } from "../../../src/utils/imageGeneration";

// Initialize Phoenix tracing at module load
initializePhoenixTracing();

// Configure Amplify at module level (before creating client)
// Lambda resolvers get API_ENDPOINT and AWS_REGION automatically
Amplify.configure(
  {
    API: {
      GraphQL: {
        endpoint: process.env.API_ENDPOINT || "",
        region: process.env.AWS_REGION || "us-east-1",
        defaultAuthMode: "iam", // Lambda uses IAM auth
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

const lambdaClient = new LambdaClient();
const s3Client = new S3Client({
  region: process.env.AWS_REGION || "us-east-1",
});
let openaiInstance: any = null;
let dataClient: ReturnType<typeof generateClient<Schema>> | null = null;

// Raw GraphQL operations - .models API doesn't work in Lambda resolvers
const GET_FILE = /* GraphQL */ `
  query GetFile($id: ID!) {
    getFile(id: $id) {
      id
      _version
      _lastChangedAt
      _deleted
      path
  }
  }
`;

const CREATE_FILE = /* GraphQL */ `
  mutation CreateFile($input: CreateFileInput!) {
    createFile(input: $input) {
      id
      _version
      _lastChangedAt
      _deleted
      name
      path
      mimeType
      description
      owner
      identityId
      createdAt
      updatedAt
    }
  }
`;

const UPDATE_FILE = /* GraphQL */ `
  mutation UpdateFile($input: UpdateFileInput!) {
    updateFile(input: $input) {
      id
      _version
      _lastChangedAt
      _deleted
      path
      description
    }
  }
`;

async function getOpenAI(): Promise<any> {
  if (!openaiInstance) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error("OPENAI_API_KEY environment variable not set");
    openaiInstance = new OpenAI({ apiKey });
  }
  return openaiInstance;
}

async function uploadGeneratedMedia(
  path: string,
  body: Buffer,
  contentType: "audio/mpeg" | "image/png",
): Promise<void> {
  const bucket = process.env.STORAGE_BUCKET;
  if (!bucket) throw new Error("STORAGE_BUCKET environment variable not set");
  if (body.byteLength === 0) throw new Error("Generated media is empty");
  const allowedPrefix =
    contentType === "audio/mpeg" ? "public/audio/" : "public/images/";
  if (!path.startsWith(allowedPrefix)) {
    throw new Error(`Generated media path must start with ${allowedPrefix}`);
  }

  await s3Client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: path,
      Body: body,
      ContentType: contentType,
    }),
  );
}

function getDataClient() {
  if (!dataClient) {
    dataClient = generateClient<Schema>({
      authMode: "iam",
    });
  }
  return dataClient;
}

/**
 * Authorization check utility
 * Verifies user is authenticated and extracts claims
 */
function requireAuth(event: any) {
  const userId = event.identity?.sub;
  const username = event.identity?.username;
  // For S3 protected/private access, we need the Cognito Identity Pool ID
  // This is different from the user pool sub - it's in the cognito:username claim or identity sourceIp context
  const identityId =
    event.identity?.cognitoIdentityId ||
    event.identity?.claims?.["cognito:username"] ||
    userId;

  if (!userId) {
    console.error(
      "[OpenAI Handler] No user identity found in event:",
      JSON.stringify(event, null, 2),
    );
    throw new Error("Unauthorized: User authentication required");
  }

  console.log("[OpenAI Handler] Auth:", { userId, username, identityId });

  return { userId, username: username || userId, identityId };
}

export const handler: Handler = async (event: any, context: any) => {
  // Extract which operation is being called from the AppSync context
  // In Gen 2, AppSync passes fieldName via event.info.fieldName
  // For async self-invocations (e.g., generateImageFileAsync), the operation is in event.operation
  const operationName =
    event.info?.fieldName || event.fieldName || event.operation;

  if (!operationName) {
    console.error(
      "[OpenAI Handler] No operation name found in event:",
      JSON.stringify(event, null, 2),
    );
    throw new Error("Unable to determine operation name from event");
  }

  console.log(`[OpenAI Handler] ${operationName}`, event.arguments);

  try {
    // Async self-invocations don't have user identity — they run as internal Lambda calls
    const isAsyncSelfInvoke =
      operationName.endsWith("Async") && event.operation;

    if (isAsyncSelfInvoke) {
      // Internal async operations — args come directly from the event payload
      switch (operationName) {
        case "generateAudioFileAsync":
          return await handleGenerateAudioFileAsync(event);
        case "generateImageFileAsync":
          return await handleGenerateImageFileAsync(event);
        default:
          throw new Error(`Unknown async operation: ${operationName}`);
      }
    }

    // Require authentication for all user-facing operations
    const { userId, username, identityId } = requireAuth(event);
    const userPoolId = process.env.USER_POOL_ID;
    const args = event.arguments || {};

    // Add trace attributes for this request
    addTraceAttributes({
      "operation.name": operationName,
      "lambda.requestId": context.requestId,
      "user.id": userId,
      "user.username": username,
    });

    switch (operationName) {
      case "chat":
        return await handleChat(args);
      case "generateAudio":
        return await handleGenerateAudio(args);
      case "generateAudioFile":
        return await handleGenerateAudioFile(args, userId, identityId);
      case "generateAudioFileAsync":
        return await handleGenerateAudioFileAsync(args);
      case "generateImage":
        return await handleGenerateImage(args);
      case "generateImageFile":
        return await handleGenerateImageFile(args, userId, identityId);
      case "generateImageFileAsync":
        return await handleGenerateImageFileAsync(args);
      case "verifyDefinition":
        return await handleVerifyDefinition(args);
      case "verifyWord":
        return await handleVerifyWord(args);
      case "verifyShortAnswer":
        return await handleVerifyShortAnswer(args);
      case "transcribe":
        return await handleTranscribe(args);
      case "verifyAudio":
        return await handleVerifyAudio(args);
      case "verifyAudioUrl":
        return await handleVerifyAudioUrl(args);
      case "transcribeUrl":
        return await handleTranscribeUrl(args);
      case "processImage":
        return await handleProcessImage(args);
      case "processImageUrl":
        return await handleProcessImageUrl(args);
      case "verifyImage":
        return await handleVerifyImage(args);
      case "verifyImageUrl":
        return await handleVerifyImageUrl(args);
      case "summarizeFeedback":
        return await handleSummarizeFeedback(args);

      default:
        throw new Error(`Unknown operation: ${operationName}`);
    }
  } catch (error) {
    console.error(`[OpenAI Handler Error] ${operationName}:`, error);
    throw error;
  }
};

// ============================================================================
// MUTATION HANDLERS
// ============================================================================

async function handleChat(args: any): Promise<string> {
  const { messages, model = "gpt-4o" } = args;
  const openai = await getOpenAI();

  try {
    const parsedMessages =
      typeof messages === "string" ? JSON.parse(messages) : messages;
    const response = await openai.chat.completions.create({
      model: resolveChatModel(model),
      messages: parsedMessages,
      temperature: 0.7,
    });

    return response.choices[0]?.message?.content || "";
  } catch (error) {
    console.error("[Chat Error]:", error);
    throw error;
  }
}

async function handleGenerateAudio(args: any): Promise<string> {
  const { phrase, voice = "alloy", model = "tts-1" } = args;
  const openai = await getOpenAI();

  try {
    const response = await openai.audio.speech.create({
      model,
      voice,
      input: phrase,
    });

    // Convert response to base64 string
    const buffer = await response.arrayBuffer();
    return Buffer.from(buffer).toString("base64");
  } catch (error) {
    console.error("[Generate Audio Error]:", error);
    throw error;
  }
}

async function handleGenerateAudioFile(
  args: any,
  userId: string,
  identityId: string,
): Promise<any> {
  const { phrase, voice = "alloy", model = "tts-1" } = args;

  try {
    const client = getDataClient();

    const timestamp = Date.now();
    const fileName = `generated-audio-${timestamp}.mp3`;
    const s3Path = `public/audio/${timestamp}/${fileName}`;

    // Create File record with pending status
    const input = {
      name: fileName,
      mimeType: "audio/mpeg",
      path: s3Path,
      description: "Generated audio - pending",
      owner: userId,
      identityId,
      // The async step updates the record with optimistic concurrency and
      // needs a version to compare against, as client-created Files have.
      _version: 1,
    };
    const { data, errors } = (await client.graphql({
      query: CREATE_FILE,
      variables: { input },
    })) as any;
    const file = data?.createFile;

    if (errors || !file) {
      throw new Error(
        `Failed to create File record: ${JSON.stringify(errors)}`,
      );
    }

    const fileId = file.id;

    // Invoke Lambda asynchronously to generate the actual audio
    await lambdaClient.send(
      new InvokeCommand({
        FunctionName: process.env.AWS_LAMBDA_FUNCTION_NAME,
        InvocationType: "Event", // Async invocation
        Payload: JSON.stringify({
          operation: "generateAudioFileAsync",
          fileId,
          phrase,
          voice,
          model,
        }),
      }),
    );

    // The mutation returns a File. Fill it from the input: the createFile
    // response comes back with some fields null (mimeType among them), and
    // identityId, createdAt and updatedAt are non-nullable on File.
    const createdAt = new Date(timestamp).toISOString();
    return {
      ...file,
      ...input,
      createdAt: file.createdAt ?? createdAt,
      updatedAt: file.updatedAt ?? createdAt,
      filename: fileName,
      fileType: "audio/mpeg",
      status: "pending",
      contentType: "audio/mpeg",
    };
  } catch (error) {
    console.error("[Generate Audio File Error]:", error);
    throw error;
  }
}

async function handleGenerateAudioFileAsync(args: any): Promise<void> {
  const { fileId, phrase, voice = "alloy", model = "tts-1" } = args;
  const client = getDataClient();

  try {
    const openai = await getOpenAI();
    // Generate audio
    const response = await openai.audio.speech.create({
      model,
      voice,
      input: phrase,
    });

    const buffer = await response.arrayBuffer();
    const audio = Buffer.from(buffer);

    const { data: fileData, errors: getErrors } = (await client.graphql({
      query: GET_FILE,
      variables: { id: fileId },
    })) as any;
    const file = fileData?.getFile;
    if (
      getErrors?.length ||
      !file?.path ||
      typeof file._version !== "number"
    ) {
      throw new Error(`Unable to find a versioned audio File ${fileId}`);
    }

    await uploadGeneratedMedia(file.path, audio, "audio/mpeg");

    const { data: updateData, errors: updateErrors } = (await client.graphql({
      query: UPDATE_FILE,
      variables: {
        input: {
          id: fileId,
          description: "Generated audio - completed",
          _version: file._version,
        },
      },
    })) as any;
    if (updateErrors?.length || !updateData?.updateFile) {
      throw new Error(
        `Unable to mark generated audio complete: ${JSON.stringify(updateErrors)}`,
      );
    }

    console.log(`[Audio Generation Complete] ${fileId}`);
  } catch (error) {
    console.error("[Generate Audio File Async Error]:", error);
    // Update File with error description
    try {
      const client = getDataClient();
      const { data: errFileData } = (await client.graphql({
        query: GET_FILE,
        variables: { id: fileId },
      })) as any;
      await client.graphql({
        query: UPDATE_FILE,
        variables: {
          input: {
            id: fileId,
            description: `Error: ${String(error).substring(0, 200)}`,
            _version: errFileData?.getFile?._version ?? 1,
          },
        },
      });
    } catch (updateError) {
      console.error("[Update File Status Error]:", updateError);
    }
    throw error;
  }
}

async function handleGenerateImage(args: any): Promise<string> {
  const { phrase, model } = args;
  const openai = await getOpenAI();

  try {
    const response = await openai.images.generate(
      imageGenerationRequest({ prompt: phrase, model }),
    );

    // GPT image models return the image itself rather than a URL
    const image = response.data[0];
    if (image?.url) return image.url;
    return image?.b64_json ? `data:image/png;base64,${image.b64_json}` : "";
  } catch (error) {
    console.error("[Generate Image Error]:", error);
    throw error;
  }
}

async function handleGenerateImageFile(
  args: any,
  userId: string,
  identityId: string,
): Promise<any> {
  const { phrase, model } = args;

  try {
    const client = getDataClient();

    const timestamp = Date.now();
    const fileName = `generated-image-${timestamp}.png`;
    const s3Path = `public/images/${timestamp}/${fileName}`;

    // Create File record with pending status
    const input = {
      name: fileName,
      mimeType: "image/png",
      path: s3Path,
      description: "Generated image - pending",
      owner: userId,
      identityId,
      // The async step updates the record with optimistic concurrency and
      // needs a version to compare against, as client-created Files have.
      _version: 1,
    };
    const { data, errors } = (await client.graphql({
      query: CREATE_FILE,
      variables: { input },
    })) as any;
    const file = data?.createFile;

    if (errors || !file) {
      throw new Error(
        `Failed to create File record: ${JSON.stringify(errors)}`,
      );
    }

    const fileId = file.id;

    // Invoke Lambda asynchronously to generate the actual image
    await lambdaClient.send(
      new InvokeCommand({
        FunctionName: process.env.AWS_LAMBDA_FUNCTION_NAME,
        InvocationType: "Event", // Async invocation
        Payload: JSON.stringify({
          operation: "generateImageFileAsync",
          fileId,
          phrase,
          model,
        }),
      }),
    );

    // Return the record as created (see handleGenerateAudioFile).
    const createdAt = new Date(timestamp).toISOString();
    return {
      ...file,
      ...input,
      createdAt: file.createdAt ?? createdAt,
      updatedAt: file.updatedAt ?? createdAt,
      filename: fileName,
      fileType: "image/png",
      status: "pending",
    };
  } catch (error) {
    console.error("[Generate Image File Error]:", error);
    throw error;
  }
}

async function handleGenerateImageFileAsync(args: any): Promise<void> {
  const { fileId, phrase, model } = args;
  const client = getDataClient();

  try {
    const openai = await getOpenAI();
    // Generate image (GPT image models return base64 image data)
    const response = await openai.images.generate(
      imageGenerationRequest({ prompt: phrase, model }),
    );

    const base64 = response.data[0]?.b64_json;
    if (!base64) throw new Error("Image generation returned no image data");
    const image = Buffer.from(base64, "base64");

    const { data: fileData, errors: getErrors } = (await client.graphql({
      query: GET_FILE,
      variables: { id: fileId },
    })) as any;
    const file = fileData?.getFile;
    if (
      getErrors?.length ||
      !file?.path ||
      typeof file._version !== "number"
    ) {
      throw new Error(`Unable to find a versioned image File ${fileId}`);
    }

    await uploadGeneratedMedia(file.path, image, "image/png");

    const { data: updateData, errors: updateErrors } = (await client.graphql({
      query: UPDATE_FILE,
      variables: {
        input: {
          id: fileId,
          description: "Generated image - completed",
          _version: file._version,
        },
      },
    })) as any;
    if (updateErrors?.length || !updateData?.updateFile) {
      throw new Error(
        `Unable to mark generated image complete: ${JSON.stringify(updateErrors)}`,
      );
    }

    console.log(`[Image Generation Complete] ${fileId}`);
  } catch (error) {
    console.error("[Generate Image File Async Error]:", error);
    // Update File with error description
    try {
      const client = getDataClient();
      const { data: errFileData } = (await client.graphql({
        query: GET_FILE,
        variables: { id: fileId },
      })) as any;
      await client.graphql({
        query: UPDATE_FILE,
        variables: {
          input: {
            id: fileId,
            description: `Error: ${String(error).substring(0, 200)}`,
            _version: errFileData?.getFile?._version ?? 1,
          },
        },
      });
    } catch (updateError) {
      console.error("[Update File Status Error]:", updateError);
    }
    throw error;
  }
}

// ============================================================================
// QUERY HANDLERS
// ============================================================================

/**
 * Build a personalized system message from student memory and content context.
 * When content references are available, the AI can link feedback to specific
 * pages or sections in uploaded documents or unit materials.
 */
function buildVerifySystemMessage(args: {
  studentMemory?: string;
  contentContext?: string;
}): string | null {
  const { studentMemory, contentContext } = args;
  if (!studentMemory && !contentContext) return null;

  let system =
    "You are a skilled, encouraging tutor on an elearning platform.\n";
  system += "Provide specific, actionable feedback. Be concise and warm.\n";

  if (studentMemory) {
    system += "\n## Student Memory\n";
    system += studentMemory + "\n";
    system +=
      "Reference the student's history only when directly relevant (e.g., if they're repeating a known mistake).\n";
    system += "Acknowledge genuine improvement explicitly.\n";
  }

  if (contentContext) {
    system += "\n## Available Course Content\n";
    system += contentContext + "\n";
    system +=
      "When relevant, reference specific pages, sections, or documents the student can review. ";
    system +=
      'Use the format: "See [Document Title], page X" or "Review the section on [Topic] in [Document Title]".\n';
  }

  return system;
}

async function handleVerifyDefinition(args: any): Promise<string> {
  const { phrase, expected, definition, model = "gpt-4o" } = args;
  const openai = await getOpenAI();
  const systemMsg = buildVerifySystemMessage(args);

  try {
    const prompt = `Given a phrase: "${phrase}"\nExpected definition: "${expected}"\nUser provided definition: "${definition}"\n\nIs the user's definition accurate and helpful? Respond with JSON: { "accurate": boolean, "feedback": string, "score": 0-100 }`;
    const messages: any[] = [];
    if (systemMsg) messages.push({ role: "system", content: systemMsg });
    messages.push({ role: "user", content: prompt });

    const response = await openai.chat.completions.create({
      model: resolveChatModel(model),
      messages,
      temperature: 0.3,
    });

    return response.choices[0]?.message?.content || "";
  } catch (error) {
    console.error("[Verify Definition Error]:", error);
    throw error;
  }
}

async function handleVerifyWord(args: any): Promise<string> {
  const { word, expected, definition, model = "gpt-4o" } = args;
  const openai = await getOpenAI();
  const systemMsg = buildVerifySystemMessage(args);

  try {
    const prompt = `Word: "${word}"\nExpected definition: "${expected}"\nUser provided definition: "${definition}"\n\nDoes the user understand this word? Respond with JSON: { "understands": boolean, "feedback": string, "score": 0-100 }`;
    const messages: any[] = [];
    if (systemMsg) messages.push({ role: "system", content: systemMsg });
    messages.push({ role: "user", content: prompt });

    const response = await openai.chat.completions.create({
      model: resolveChatModel(model),
      messages,
      temperature: 0.3,
    });

    return response.choices[0]?.message?.content || "";
  } catch (error) {
    console.error("[Verify Word Error]:", error);
    throw error;
  }
}

async function handleVerifyShortAnswer(args: any): Promise<string> {
  const { expected, answer, prompt, model = "gpt-4o" } = args;
  const openai = await getOpenAI();
  const systemMsg = buildVerifySystemMessage(args);

  try {
    const gradePrompt = `Question: "${prompt}"\nExpected answer: "${expected}"\nUser answer: "${answer}"\n\nGrade this answer. Respond with JSON: { "correct": boolean, "score": 0-100, "feedback": string }`;
    const messages: any[] = [];
    if (systemMsg) messages.push({ role: "system", content: systemMsg });
    messages.push({ role: "user", content: gradePrompt });

    const response = await openai.chat.completions.create({
      model: resolveChatModel(model),
      messages,
      temperature: 0.3,
    });

    return response.choices[0]?.message?.content || "";
  } catch (error) {
    console.error("[Verify Short Answer Error]:", error);
    throw error;
  }
}

async function handleTranscribe(args: any): Promise<string> {
  const { audio, model = TRANSCRIPTION_MODEL } = args;
  const openai = await getOpenAI();

  try {
    // Convert base64 to buffer
    const audioBuffer = Buffer.from(audio, "base64");

    // Create file-like object for OpenAI API
    const file = new File([audioBuffer], "audio.mp3", { type: "audio/mpeg" });

    const response = await openai.audio.transcriptions.create({
      file,
      model,
    });

    return response.text;
  } catch (error) {
    console.error("[Transcribe Error]:", error);
    throw error;
  }
}

async function handleVerifyAudio(args: any): Promise<string> {
  const { expected, audio, model = TRANSCRIPTION_MODEL, chatModel = "gpt-4o" } = args;
  const openai = await getOpenAI();
  const systemMsg = buildVerifySystemMessage(args);

  try {
    // Transcribe first
    const audioBuffer = Buffer.from(audio, "base64");
    const file = new File([audioBuffer], "audio.mp3", { type: "audio/mpeg" });

    const transcriptionResponse = await openai.audio.transcriptions.create({
      file,
      model,
    });

    // Then verify
    const verifyPrompt = `Expected answer: "${expected}"\nTranscribed answer: "${transcriptionResponse.text}"\n\nAre these equivalent? Respond with JSON: { "correct": boolean, "score": 0-100, "feedback": string }`;
    const messages: any[] = [];
    if (systemMsg) messages.push({ role: "system", content: systemMsg });
    messages.push({ role: "user", content: verifyPrompt });

    const response = await openai.chat.completions.create({
      model: resolveChatModel(chatModel),
      messages,
      temperature: 0.3,
    });

    return response.choices[0]?.message?.content || "";
  } catch (error) {
    console.error("[Verify Audio Error]:", error);
    throw error;
  }
}

async function handleVerifyAudioUrl(args: any): Promise<string> {
  const {
    expected,
    audioUrl,
    model = TRANSCRIPTION_MODEL,
    chatModel = "gpt-4o",
    prompt,
  } = args;
  const openai = await getOpenAI();
  const systemMsg = buildVerifySystemMessage(args);

  try {
    // Fetch audio from S3 URL
    const response = await fetch(audioUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch audio: HTTP ${response.status}`);
    }
    const audioBuffer = await response.arrayBuffer();
    // Recordings are webm or m4a; name the file after its real format rather
    // than calling everything audio.mp3.
    const format = getTranscriptionAudioFormat(
      response.headers.get("content-type"),
      audioUrl,
    );
    const file = new File([audioBuffer], `audio.${format.extension}`, {
      type: format.mimeType,
    });

    // Transcribe
    const transcriptionResponse = await openai.audio.transcriptions.create({
      file,
      model,
      ...(prompt ? { prompt } : {}),
    });

    const transcript = transcriptionResponse.text;

    // Run verification and moderation in parallel on the transcript
    const verifyPrompt = `Expected answer: "${expected}"\nTranscribed answer: "${transcript}"\n\nAre these equivalent? Respond with JSON: { "correct": boolean, "score": 0-100, "feedback": string }`;
    const messages: any[] = [];
    if (systemMsg) messages.push({ role: "system", content: systemMsg });
    messages.push({ role: "user", content: verifyPrompt });

    const [verifySettled, moderationSettled] = await Promise.allSettled([
      openai.chat.completions.create({
        model: resolveChatModel(chatModel),
        messages,
        temperature: 0.3,
      }),
      // Piggyback moderation on the already-transcribed text — no extra Whisper call
      transcript && transcript.trim().length > 0
        ? openai.moderations
            .create({
              model: "omni-moderation-latest",
              input: transcript,
            })
            .catch((err: any) => {
              console.warn(
                "[Verify Audio URL] Moderation failed (non-blocking):",
                err?.message,
              );
              return null;
            })
        : Promise.resolve(null),
    ]);

    if (verifySettled.status === "rejected") {
      throw verifySettled.reason;
    }
    const verifyResponse = verifySettled.value;
    const moderationResponse =
      moderationSettled.status === "fulfilled" ? moderationSettled.value : null;

    // Build base verification result
    const verifyContent = verifyResponse.choices[0]?.message?.content || "{}";
    let result: any;
    try {
      result = JSON.parse(verifyContent);
    } catch {
      result = { correct: false, score: 0, feedback: verifyContent };
    }

    // Attach moderation result if available
    if (moderationResponse?.results?.[0]) {
      const mod = moderationResponse.results[0];
      result.moderation = {
        flagged: mod.flagged,
        categories: mod.categories,
        categoryScores: mod.category_scores,
        model: moderationResponse.model || "omni-moderation-latest",
      };
    }

    // Include transcript for downstream consumers
    result.transcript = transcript;

    return JSON.stringify(result);
  } catch (error) {
    console.error("[Verify Audio URL Error]:", error);
    throw error;
  }
}

async function handleTranscribeUrl(args: any): Promise<string> {
  const { audioUrl, model = TRANSCRIPTION_MODEL } = args;
  const openai = await getOpenAI();

  try {
    // Fetch audio from S3 URL
    const response = await fetch(audioUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch audio: HTTP ${response.status}`);
    }
    const audioBuffer = await response.arrayBuffer();
    const format = getTranscriptionAudioFormat(
      response.headers.get("content-type"),
      audioUrl,
    );
    const file = new File([audioBuffer], `audio.${format.extension}`, {
      type: format.mimeType,
    });

    // Transcribe
    const transcriptionResponse = await openai.audio.transcriptions.create({
      file,
      model,
    });

    return transcriptionResponse.text;
  } catch (error) {
    console.error("[Transcribe URL Error]:", error);
    throw error;
  }
}

async function handleProcessImage(args: any): Promise<string> {
  const { image, model = "gpt-4o" } = args;
  const openai = await getOpenAI();

  try {
    const response = await openai.chat.completions.create({
      model: resolveChatModel(model),
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Describe this image in detail." },
            {
              type: "image_url",
              image_url: { url: `data:image/jpeg;base64,${image}` },
            },
          ],
        },
      ],
      temperature: 0.7,
    });

    return response.choices[0]?.message?.content || "";
  } catch (error) {
    console.error("[Process Image Error]:", error);
    throw error;
  }
}

async function handleProcessImageUrl(args: any): Promise<string> {
  const { imageUrl, model = "gpt-4o" } = args;
  const openai = await getOpenAI();

  try {
    const response = await openai.chat.completions.create({
      model: resolveChatModel(model),
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Describe this image in detail." },
            {
              type: "image_url",
              image_url: { url: imageUrl },
            },
          ],
        },
      ],
      temperature: 0.7,
    });

    return response.choices[0]?.message?.content || "";
  } catch (error) {
    console.error("[Process Image URL Error]:", error);
    throw error;
  }
}

async function handleVerifyImage(args: any): Promise<string> {
  const { expected, image, model = "gpt-4o" } = args;
  const openai = await getOpenAI();
  const systemMsg = buildVerifySystemMessage(args);

  try {
    const messages: any[] = [];
    if (systemMsg) messages.push({ role: "system", content: systemMsg });
    messages.push({
      role: "user",
      content: [
        {
          type: "text",
          text: `Expected: "${expected}"\n\nAnalyze this image. Does it match the expected description? Respond with JSON: { "matches": boolean, "score": 0-100, "feedback": string }`,
        },
        {
          type: "image_url",
          image_url: { url: `data:image/jpeg;base64,${image}` },
        },
      ],
    });

    const response = await openai.chat.completions.create({
      model: resolveChatModel(model),
      messages,
      temperature: 0.3,
    });

    return response.choices[0]?.message?.content || "";
  } catch (error) {
    console.error("[Verify Image Error]:", error);
    throw error;
  }
}

async function handleVerifyImageUrl(args: any): Promise<string> {
  const { expected, imageUrl, model = "gpt-4o" } = args;
  const openai = await getOpenAI();
  const systemMsg = buildVerifySystemMessage(args);

  try {
    const messages: any[] = [];
    if (systemMsg) messages.push({ role: "system", content: systemMsg });
    messages.push({
      role: "user",
      content: [
        {
          type: "text",
          text: `Expected: "${expected}"\n\nAnalyze this image. Does it match the expected description? Respond with JSON: { "matches": boolean, "score": 0-100, "feedback": string }`,
        },
        {
          type: "image_url",
          image_url: { url: imageUrl },
        },
      ],
    });

    const response = await openai.chat.completions.create({
      model: resolveChatModel(model),
      messages,
      temperature: 0.3,
    });

    return response.choices[0]?.message?.content || "";
  } catch (error) {
    console.error("[Verify Image URL Error]:", error);
    throw error;
  }
}

async function handleSummarizeFeedback(args: any): Promise<string> {
  const { gradeData, assignmentData, model = "gpt-4o-mini" } = args;
  const openai = await getOpenAI();

  try {
    const systemMessage = `You are a skilled, encouraging tutor on an elearning platform.
Your job is to summarize a student's performance on an assignment and provide constructive feedback.
Be concise, warm, and specific. Highlight strengths first, then suggest improvements.
Respond with JSON: { "overall": string, "strengths": string[], "improvements": string[] }`;

    const userMessage = `Here is the assignment and grade data in YAML format:

---
# Assignment
${assignmentData}

---
# Student Grade
${gradeData}
---

Summarize the student's performance. Identify what they did well and where they can improve.`;

    const response = await openai.chat.completions.create({
      model: resolveChatModel(model, "gpt-4o-mini"),
      messages: [
        { role: "system", content: systemMessage },
        { role: "user", content: userMessage },
      ],
      temperature: 0.4,
    });

    return response.choices[0]?.message?.content || "";
  } catch (error) {
    console.error("[Summarize Feedback Error]:", error);
    throw error;
  }
}
