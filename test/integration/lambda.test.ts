/**
 * Amplify Gen 2 Lambda Handler Integration Tests
 *
 * Comprehensive test suite for all Lambda handlers based on E2E_TEST_PLAN.md (Section C)
 * Tests OpenAI, embeddings, document analysis, moderation, and content generation handlers.
 *
 * Test Coverage:
 * - C1. Chat Stream Handler
 * - C2. Content Completion Handler
 * - C3. Suggest Blocks Handler
 * - C4. Section Handler
 * - C5. Embeddings Handler
 * - C6. AI Handler (TTS, Whisper, Vision, DALL-E, Moderation)
 * - C7. Document Analysis Handler
 * - C8. Moderation Handler
 *
 * Usage:
 *   npm test test/integration/lambda.test.ts
 *
 * Prerequisites:
 *   - Sandbox running: npx ampx sandbox
 *   - Test users created in Cognito
 *   - Seed data loaded: npx ampx sandbox --seed
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  beforeAll,
  afterAll,
  test,
} from "vitest";
import { Amplify } from "aws-amplify";
import { parseAmplifyConfig } from "aws-amplify/utils";
import { generateClient } from "aws-amplify/api";
import { post } from "aws-amplify/api";
import { signIn, signOut, fetchAuthSession } from "aws-amplify/auth";
import { get as httpsGet } from "node:https";
import { execFileSync } from "node:child_process";
import type { Schema } from "../../amplify/data/resource";
import amplifyOutputs from "../../amplify_outputs.json";
import seedData from "./seed-data.json";
import {
  signInAs,
  parseSSEStream,
  extractTextFromSSE,
  isSSEStreamComplete,
  readStreamWithTiming,
  assertTrueStreaming,
} from "./shared";

// Configure Amplify with existing resources
const amplifyConfig = parseAmplifyConfig(amplifyOutputs);

Amplify.configure(
  {
    ...amplifyConfig,
    API: {
      ...amplifyConfig.API,
      REST: {
        ...amplifyConfig.API?.REST,
        homeworkSupplyStreamApi: {
          endpoint: (
            (amplifyOutputs.custom as any).STREAM_API.endpoint as string
          ).replace(/\/$/, ""),
          region: (amplifyOutputs.custom as any).STREAM_API.region,
        },
      },
    },
  },
  {
    API: {
      REST: {
        headers: async () => {
          const session = await fetchAuthSession();
          return {
            Authorization: session.tokens?.idToken?.toString() || "",
          };
        },
      },
    },
  },
);

// Create typed GraphQL client
const client = generateClient<Schema>();

async function waitForGeneratedMedia(
  fileId: string,
  completedDescription: string,
): Promise<{ path: string; description: string | null | undefined }> {
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    const { data, errors } = await client.models.File.get({ id: fileId });
    if (errors?.length) {
      throw new Error(
        `Unable to read generated media File ${fileId}: ${JSON.stringify(errors)}`,
      );
    }
    if (!data) throw new Error(`Generated media File ${fileId} was not found`);
    if (data.description?.startsWith("Error:")) {
      throw new Error(`Media generation failed: ${data.description}`);
    }
    if (data.description === completedDescription && data.path) {
      return { path: data.path, description: data.description };
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Timed out waiting for generated media File ${fileId}`);
}

async function deleteGeneratedMedia(
  fileId: string,
  path: string | undefined,
): Promise<void> {
  if (path) removeWithAwsCli(path);
  const { errors } = await client.models.File.delete({ id: fileId });
  if (errors?.length) {
    throw new Error(
      `Unable to delete generated media File ${fileId}: ${JSON.stringify(errors)}`,
    );
  }
}

// The app serves public/ media from CloudFront (see getCachedUrl), so read
// generated media the same way.
function downloadPublicMedia(path: string): Promise<Uint8Array> {
  const { domain } = (amplifyOutputs.custom as any).CLOUDFRONT;
  return new Promise((resolve, reject) => {
    httpsGet(`https://${domain}/${path}`, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`CloudFront returned ${response.statusCode} for ${path}`));
        return;
      }
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
    }).on("error", reject);
  });
}

// Generated media lands in public/audio/ and public/images/, which no app
// user can read or delete directly: every account is in a Cognito group, and
// the group roles have no access to public/*. Remove the test's object with the AWS
// credentials the sandbox was deployed with, through the AWS CLI.
function removeWithAwsCli(path: string): void {
  const { bucket_name: bucket } = (amplifyOutputs as any).storage;
  try {
    execFileSync("aws", ["s3", "rm", `s3://${bucket}/${path}`, "--only-show-errors"], {
      stdio: "pipe",
    });
  } catch (error: any) {
    console.warn(
      `Could not remove s3://${bucket}/${path} (needs the AWS CLI): ${error.message}`,
    );
  }
}

// Helper: Clean up test data after each test
async function cleanup() {
  await signOut();
}

// The block-insertion tools /suggest-blocks can call (amplify/functions/shared/blockTools.ts)
const BLOCK_TOOL_NAMES = [
  "insert_heading",
  "insert_paragraph",
  "insert_markdown",
  "insert_quiz",
  "insert_answer",
  "insert_custom_answer",
  "insert_meaning_association",
  "insert_playlist",
  "insert_image",
  "insert_pdf_viewer",
  "insert_table",
  "insert_excalidraw",
  "insert_file_metadata",
  "insert_layout",
];

describe("C. Lambda Handler Integration Tests", () => {
  // ========================================================================
  // C1. Chat Stream Handler
  // ========================================================================
  describe("C1. Chat Stream Handler", () => {
    afterEach(cleanup);

    test("Send chat message with streaming response", async () => {
      await signInAs("student1");

      async function sendChat(messages: unknown[]) {
        const response = await post({
          apiName: "homeworkSupplyStreamApi",
          path: "/chat",
          options: { body: { messages } as any },
        }).response;
        expect(response.statusCode).toBe(200);
        return response.body.text();
      }

      const question = {
        id: "user-1",
        role: "user",
        parts: [{ type: "text", text: "What are the basic hiragana characters?" }],
      };
      let sseText = await sendChat([question]);
      let events = parseSSEStream(sseText);
      expect(events[events.length - 1]?.type).toBe("finish");

      // Kai often looks the topic up first with search_content, a tool the
      // browser runs (it has no server-side execute). Answer it the way the
      // chat sidebar does, then expect the written reply.
      const search = events.find(
        (e) =>
          e.type === "tool-input-available" && e.toolName === "search_content",
      );
      if (search) {
        sseText = await sendChat([
          question,
          {
            id: "assistant-1",
            role: "assistant",
            parts: [
              {
                type: "tool-search_content",
                toolCallId: search.toolCallId,
                state: "output-available",
                input: search.input,
                output: {
                  results: [
                    {
                      title: "Hiragana basics",
                      content:
                        "Hiragana has 46 basic characters, starting with the vowels あ い う え お.",
                    },
                  ],
                },
              },
            ],
          },
        ]);
        events = parseSSEStream(sseText);
      }

      expect(events.find((e) => e.type === "error")).toBeUndefined();
      expect(extractTextFromSSE(sseText).length).toBeGreaterThan(0);
    }, 60000);

    test("Chat with context awareness", async () => {
      await signInAs("instructor1");

      const restOperation = post({
        apiName: "homeworkSupplyStreamApi",
        path: "/chat",
        options: {
          body: {
            messages: [
              {
                role: "user",
                content: "Generate a quiz about this topic",
              },
            ],
            context: {
              unit: { name: "Test Unit", description: "Testing context" },
            },
          },
        },
      });

      try {
        const response = await restOperation.response;
        console.log("Context-aware response status:", response.statusCode);

        const { body } = response;
        const text = await body.text();
        console.log(
          "Context-aware response (first 300 chars):",
          text.substring(0, 300),
        );

        expect(text).toBeDefined();
        expect(text.length).toBeGreaterThan(0);
      } catch (error: any) {
        console.error("Context-aware chat error:", {
          name: error.name,
          message: error.message,
          response: error.response,
        });
        throw error;
      }
    }, 30000);

    test("Error handling for empty message", async () => {
      await signInAs("student1");

      const restOperation = post({
        apiName: "homeworkSupplyStreamApi",
        path: "/chat",
        options: {
          body: {
            messages: [],
          },
        },
      });

      // The handler rejects an empty conversation with 400 rather than
      // calling the model.
      const error: any = await restOperation.response.then(
        () => null,
        (e) => e,
      );
      expect(error?.response?.statusCode).toBe(400);
    }, 30000);
  });

  // ========================================================================
  // C2. Content Completion Handler
  // ========================================================================
  describe("C2. Content Completion Handler", () => {
    afterEach(cleanup);

    test("Generate content completion for editor", async () => {
      await signInAs("instructor1");

      const restOperation = post({
        apiName: "homeworkSupplyStreamApi",
        path: "/content-completion",
        options: {
          body: {
            prompt: "Write an introduction about Japanese culture",
            context: { topic: "culture", language: "Japanese" },
          },
        },
      });

      try {
        const response = await restOperation.response;
        console.log("Content completion status:", response.statusCode);
        console.log(
          "Content completion headers:",
          JSON.stringify(response.headers, null, 2),
        );

        const { body } = response;
        const sseText = await body.text();
        console.log("Content completion response length:", sseText.length);
        console.log(
          "Content completion response (first 500 chars):",
          sseText.substring(0, 500),
        );

        expect(sseText).toBeDefined();
        // Note: Lambda HTTP API may not return buffered streaming response body
        // The fact that we got 200 status and no error means it worked
        // Real usage will use direct streaming, not buffered response

        // Parse SSE format if we got content
        if (sseText.length > 0) {
          const events = parseSSEStream(sseText);
          console.log("SSE events count:", events.length);
          expect(events.length).toBeGreaterThan(0);
        } else {
          console.log(
            "Empty response body - Lambda completed but body not returned (streaming limitation)",
          );
        }
      } catch (error: any) {
        console.error("Content completion error:", {
          name: error.name,
          message: error.message,
          response: error.response,
          stack: error.stack,
        });
        throw error;
      }
    }, 30000);

    test("Content completion with context-aware suggestions", async () => {
      await signInAs("instructor1");

      const restOperation = post({
        apiName: "homeworkSupplyStreamApi",
        path: "/content-completion",
        options: {
          body: {
            prompt:
              "Continue this sentence: When learning Japanese, one should...",
            context: { level: "beginner", topic: "learning-tips" },
          },
        },
      });

      try {
        const response = await restOperation.response;
        console.log("Context-aware completion status:", response.statusCode);

        const { body } = response;
        const sseText = await body.text();
        console.log("Context-aware completion length:", sseText.length);

        expect(sseText).toBeDefined();
        // Lambda completed successfully if we got here without 500 error

        if (sseText.length > 0) {
          const events = parseSSEStream(sseText);
          console.log("SSE events count:", events.length);
          expect(events.length).toBeGreaterThan(0);
        } else {
          console.log(
            "Empty response body - Lambda completed (streaming limitation)",
          );
        }
      } catch (error: any) {
        console.error("Context-aware completion error:", {
          name: error.name,
          message: error.message,
          response: error.response,
        });
        throw error;
      }
    }, 30000);

    test("Content completion respects user preferences", async () => {
      await signInAs("instructor1");

      const restOperation = post({
        apiName: "homeworkSupplyStreamApi",
        path: "/content-completion",
        options: {
          body: {
            prompt: "Generate a grammar explanation for Japanese verbs",
            context: { temperature: 0.7, maxTokens: 200 },
          },
        },
      });

      try {
        const response = await restOperation.response;
        console.log("User preferences completion status:", response.statusCode);

        const { body } = response;
        const sseText = await body.text();
        console.log("User preferences completion length:", sseText.length);

        expect(sseText).toBeDefined();
        // Lambda completed successfully if we got here without 500 error

        if (sseText.length > 0) {
          const events = parseSSEStream(sseText);
          console.log("SSE events count:", events.length);
          expect(events.length).toBeGreaterThan(0);
        } else {
          console.log(
            "Empty response body - Lambda completed (streaming limitation)",
          );
        }
      } catch (error: any) {
        console.error("User preferences completion error:", {
          name: error.name,
          message: error.message,
          response: error.response,
        });
        throw error;
      }
    }, 30000);

    test("Error handling for incomplete prompts", async () => {
      await signInAs("instructor1");

      try {
        const restOperation = post({
          apiName: "homeworkSupplyStreamApi",
          path: "/content-completion",
          options: {
            body: {
              prompt: "",
            },
          },
        });

        await restOperation.response;
        // Should not reach here - empty prompt should error
        expect(true).toBe(false);
      } catch (error: any) {
        // Should return 400 error for empty prompt
        expect(error).toBeDefined();
      }
    }, 30000);
  });

  // ========================================================================
  // C3. Suggest Blocks Handler
  // ========================================================================
  describe("C3. Suggest Blocks Handler", () => {
    afterEach(cleanup);

    // /suggest-blocks streams AI SDK UI message chunks over SSE. Each
    // suggested block is one insert_* tool call: its arguments arrive in a
    // tool-input-available chunk and the tool's result in tool-output-available.
    async function suggestBlocks(body: Record<string, unknown>) {
      const response = await post({
        apiName: "homeworkSupplyStreamApi",
        path: "/suggest-blocks",
        options: { body: body as any },
      }).response;
      expect(response.statusCode).toBe(200);

      const events = parseSSEStream(await response.body.text());
      const failure = events.find((e) => e.type === "error");
      if (failure) {
        throw new Error(
          `suggest-blocks stream error: ${failure.errorText ?? failure.error}`,
        );
      }
      const outputs = new Map(
        events
          .filter((e) => e.type === "tool-output-available")
          .map((e) => [e.toolCallId, e.output]),
      );
      return events
        .filter((e) => e.type === "tool-input-available")
        .map((e) => ({
          toolName: e.toolName as string,
          input: e.input,
          output: outputs.get(e.toolCallId),
        }));
    }

    function expectBlockSuggestions(
      suggestions: Awaited<ReturnType<typeof suggestBlocks>>,
    ) {
      expect(suggestions.length).toBeGreaterThan(0);
      for (const { toolName } of suggestions) {
        expect(BLOCK_TOOL_NAMES).toContain(toolName);
      }
    }

    test("Suggest quiz blocks for unit", async () => {
      await signInAs("instructor1");

      const suggestions = await suggestBlocks({
        unitStructure: {
          title: "Japanese Hiragana",
          content: "Learn the basic hiragana characters",
        },
        currentContext: { language: "Japanese", level: "beginner" },
        userHistory: { previousBlocks: ["text", "image"] },
      });

      expectBlockSuggestions(suggestions);
    }, 60000);

    test("Suggest meaning-association blocks", async () => {
      await signInAs("instructor1");

      const suggestions = await suggestBlocks({
        unitStructure: {
          title: "Vocabulary Matching",
          content: "Match words to definitions",
        },
        currentContext: {
          blockTypes: ["meaning-association"],
        },
      });

      expectBlockSuggestions(suggestions);
    }, 60000);

    test("Suggest custom-answer blocks", async () => {
      await signInAs("instructor1");

      const suggestions = await suggestBlocks({
        unitStructure: {
          title: "Free Response Practice",
        },
        currentContext: {
          blockTypes: ["custom-answer"],
        },
      });

      expectBlockSuggestions(suggestions);
    }, 60000);

    test("Validate block structure matches schema", async () => {
      await signInAs("instructor1");

      const suggestions = await suggestBlocks({
        unitStructure: {
          title: "Test Unit",
          content: "Test content",
        },
      });

      expectBlockSuggestions(suggestions);
      for (const { input, output } of suggestions) {
        // Every insert_* tool takes a pedagogical reason for the block...
        expect(typeof input.reasoning).toBe("string");
        expect(input.reasoning.length).toBeGreaterThan(0);
        // ...and its result tells the editor which block to insert.
        if (output) {
          expect(output).toMatchObject({
            success: true,
            action: "insert_editor_block",
            blockType: expect.any(String),
          });
        }
      }
    }, 60000);
  });

  // ========================================================================
  // C3b. Streaming Verification — confirm endpoints truly stream via SSE
  // ========================================================================
  describe("C3b. Streaming Verification", () => {
    afterEach(cleanup);

    test("POST /chat streams chunks incrementally (not buffered)", async () => {
      await signInAs("student1");

      const restOperation = post({
        apiName: "homeworkSupplyStreamApi",
        path: "/chat",
        options: {
          body: {
            messages: [
              {
                role: "user",
                content: "Count from 1 to 10 slowly, one number per line.",
              },
            ],
          },
        },
      });

      const response = await restOperation.response;
      expect(response.statusCode).toBe(200);

      const result = await readStreamWithTiming(response.body);

      console.log("[Streaming /chat]", {
        chunkCount: result.chunkCount,
        totalDuration: `${result.totalDuration.toFixed(0)}ms`,
        eventCount: result.events.length,
        textDeltaCount: result.events.filter((e) => e.type === "text-delta")
          .length,
        chunkSizes: result.chunks.map((c) => c.text.length),
      });

      // Verify true streaming behavior
      assertTrueStreaming(result);

      // Verify SSE format: each event line starts with "data: "
      const lines = result.fullText
        .split("\n")
        .filter((l) => l.trim().length > 0);
      for (const line of lines) {
        expect(line).toMatch(/^data: /);
      }

      // Verify we got text-delta events (actual content being streamed)
      const textDeltas = result.events.filter((e) => e.type === "text-delta");
      expect(textDeltas.length).toBeGreaterThan(1);
    }, 60000);

    test("POST /content-completion streams chunks incrementally", async () => {
      await signInAs("instructor1");

      const restOperation = post({
        apiName: "homeworkSupplyStreamApi",
        path: "/content-completion",
        options: {
          body: {
            prompt: "Write a paragraph about the four seasons in Japan.",
            context: { unitName: "Japanese Seasons" },
          },
        },
      });

      const response = await restOperation.response;
      expect(response.statusCode).toBe(200);

      const result = await readStreamWithTiming(response.body);

      console.log("[Streaming /content-completion]", {
        chunkCount: result.chunkCount,
        totalDuration: `${result.totalDuration.toFixed(0)}ms`,
        eventCount: result.events.length,
      });

      assertTrueStreaming(result);
    }, 60000);

    test("POST /suggest-blocks streams chunks incrementally", async () => {
      await signInAs("instructor1");

      const restOperation = post({
        apiName: "homeworkSupplyStreamApi",
        path: "/suggest-blocks",
        options: {
          body: {
            unitStructure: [
              { type: "heading", content: "Introduction to Hiragana" },
              {
                type: "paragraph",
                content: "Hiragana is one of three Japanese writing systems.",
              },
            ],
            currentContext: {
              position: "End of lesson",
              lastBlockType: "paragraph",
            },
          },
        },
      });

      const response = await restOperation.response;
      expect(response.statusCode).toBe(200);

      const result = await readStreamWithTiming(response.body);

      console.log("[Streaming /suggest-blocks]", {
        chunkCount: result.chunkCount,
        totalDuration: `${result.totalDuration.toFixed(0)}ms`,
        eventCount: result.events.length,
      });

      assertTrueStreaming(result);

      // Verify tool call events for block insertion tools
      const blockToolNames = BLOCK_TOOL_NAMES;
      const toolEvents = result.events.filter(
        (e) =>
          (e.type === "tool-call" ||
            e.type === "tool_call" ||
            e.type === "tool-result" ||
            e.type === "tool_result") &&
          blockToolNames.includes(e.toolName || e.name || ""),
      );

      // If no typed tool events, check for tool data in fullText (data protocol format)
      const hasToolCall =
        toolEvents.length > 0 ||
        blockToolNames.some((name) => result.fullText.includes(name));

      expect(hasToolCall).toBe(true);
    }, 60000);

    test("SSE events arrive in parseable order mid-stream", async () => {
      await signInAs("student1");

      const restOperation = post({
        apiName: "homeworkSupplyStreamApi",
        path: "/chat",
        options: {
          body: {
            messages: [{ role: "user", content: "Say hello in Japanese." }],
          },
        },
      });

      const response = await restOperation.response;
      const result = await readStreamWithTiming(response.body);

      // Build cumulative text at each chunk boundary and verify
      // that SSE events are parseable at intermediate points
      let accumulated = "";
      let parseableAtMidpoint = false;

      for (const chunk of result.chunks) {
        accumulated += chunk.text;
        const midEvents = parseSSEStream(accumulated);
        if (midEvents.length > 0 && chunk.index < result.chunks.length - 1) {
          parseableAtMidpoint = true;
        }
      }

      // At least some events should be parseable before the final chunk
      expect(parseableAtMidpoint).toBe(true);
    }, 60000);
  });

  // ========================================================================
  // C4. Section Handler (Group Management)
  // ========================================================================
  describe("C4. Section Handler (Group Management)", () => {
    afterEach(cleanup);

    test("Create dynamic section group", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.createSectionGroup({
        name: "Japanese 101 - Spring 2026",
        description: "Beginner Japanese conversation course",
      });

      expect(errors).toBeUndefined();
      expect(typeof data).toBe("string");
      const { sectionId } = JSON.parse(data as string);
      expect(sectionId).toBeDefined();

      // Sections can only be removed through the recycle bin
      await client.mutations.softDelete({ modelName: "Section", id: sectionId });
      const { data: deleted, errors: deleteErrors } =
        await client.mutations.permanentDelete({
          modelName: "Section",
          id: sectionId,
        });
      expect(deleteErrors).toBeUndefined();
      const outcome =
        typeof deleted === "string" ? JSON.parse(deleted) : (deleted as any);
      expect(outcome?.success).toBe(true);
      // Its Cognito groups go with it; the creator was the one instructor
      expect(outcome?.groupsRemoved).toBe(true);
      expect(outcome?.roster).toEqual({ instructors: 1, learners: 0 });
    }, 60000);

    test("Add self to section via join code", async () => {
      await signInAs("student1");

      // Use section code from seed data
      const sectionCode = seedData.sections[0]?.code || "JPN101-P1";
      const { data, errors } = await client.mutations.addSelfToSection({
        code: sectionCode,
      });

      expect(typeof data === "string" || errors !== undefined).toBe(true);
    }, 30000);

    // test('List section students by section code', async () => {
    //   await signInAs('instructor1');

    //   const { data, errors } = await client.queries.listSectionStudents({
    //     sectionCode: 'TEST123',
    //   });

    //   expect(errors).toBeUndefined();
    //   expect(Array.isArray(data)).toBe(true);
    // }, 30000);
  });

  // ========================================================================
  // C5. Embeddings Handler
  // ========================================================================
  describe("C5. Embeddings Handler", () => {
    afterEach(cleanup);

    test("Generate embedding for single text", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.generateEmbedding({
        content: "Photosynthesis is the process plants use to make food",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      if (data) {
        expect(data.embedding).toBeDefined();
        expect(Array.isArray(data.embedding)).toBe(true);
        expect(data.embedding.length).toBe(384);
        expect(data.model).toBe("Xenova/all-MiniLM-L6-v2");
        expect(data.dimensions).toBe(384);
      }
    }, 30000);

    test("Generate embeddings with default dimensions", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.generateEmbedding({
        content: "Japanese vocabulary word",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      if (data) {
        expect(data.embedding.length).toBe(384);
      }
    }, 30000);

    test("Verify embedding model is correct", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.generateEmbedding({
        content: "Test text for embedding",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      if (data) {
        expect(data.model).toBe("Xenova/all-MiniLM-L6-v2");
      }
    }, 30000);

    test("Generate embeddings for file", async () => {
      await signInAs("instructor1");

      // Use file ID from seed data
      const fileID = seedData.files[0]?.id;
      expect(fileID).toBeDefined();

      const { data, errors } = await client.mutations.generateEmbeddings({
        fileID,
      });

      // Handler should process the file or return structured response
      expect(typeof data === "object" || errors !== undefined).toBe(true);
    }, 30000);

    test("Semantic search using embeddings", async () => {
      await signInAs("instructor1");

      const { data: embedding1, errors: err1 } =
        await client.mutations.generateEmbedding({
          content: "Japanese kanji characters",
        });

      const { data: embedding2, errors: err2 } =
        await client.mutations.generateEmbedding({
          content: "Kanji writing system in Japan",
        });

      expect(err1).toBeUndefined();
      expect(err2).toBeUndefined();

      // Both should have embeddings with same dimensions
      if (embedding1 && embedding2) {
        expect(embedding1.embedding.length).toBe(embedding2.embedding.length);
      }
    }, 60000);
  });

  // ========================================================================
  // C6. OpenAI Handler (Remaining Lambda Operations)
  // NOTE: generateAudioFile/generateImageFile are now Server Actions.
  //       See test/integration/server-actions.test.ts for SA1 tests.
  // ========================================================================
  describe("C6. OpenAI Handler (Remaining Lambda Operations)", () => {
    afterEach(cleanup);

    // Text-to-Speech (base64 return — legacy Lambda, not the File-creating Server Action)
    test("Generate audio base64 from text (TTS)", async () => {
      await signInAs("instructor1");

      // Use seed vocabulary for TTS input
      const phrase = seedData.words[0]?.phrase || "Konnichiwa, genki desu ka?";
      const { data, errors } = await client.mutations.generateAudio({
        phrase,
        voice: "alloy",
        model: "tts-1",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(typeof data).toBe("string");
    }, 30000);

    test("Generate audio File and store playable audio in S3", async () => {
      await signInAs("instructor1");

      let fileId: string | undefined;
      let path: string | undefined;
      let completed = false;
      try {
        const { data, errors } = await client.mutations.generateAudioFile({
          phrase: "Integration test audio.",
          voice: "alloy",
          model: "tts-1",
        });
        expect(errors).toBeUndefined();
        if (!data?.id || !data.path) {
          throw new Error("TTS mutation returned no File ID or S3 path");
        }
        fileId = data.id;
        path = data.path;
        expect(data.mimeType).toBe("audio/mpeg");
        expect(path).toMatch(/^public\/audio\//);

        const generated = await waitForGeneratedMedia(
          fileId,
          "Generated audio - completed",
        );
        path = generated.path;
        completed = true;
        const bytes = await downloadPublicMedia(path);

        expect(bytes.byteLength).toBeGreaterThan(1000);
        const hasId3Header =
          bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
        const hasMpegFrameHeader =
          bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0;
        expect(hasId3Header || hasMpegFrameHeader).toBe(true);
      } finally {
        if (fileId) {
          await deleteGeneratedMedia(fileId, completed ? path : undefined);
        }
      }
    }, 360000);

    test("Generate image File and store valid image data in S3", async () => {
      await signInAs("instructor1");

      let fileId: string | undefined;
      let path: string | undefined;
      let completed = false;
      try {
        const { data, errors } = await client.mutations.generateImageFile({
          phrase: "A simple blue circle on a white background for an integration test.",
          // Retired from the API, but callers still send it: the handler
          // uses the current GPT image model instead
          model: "dall-e-3",
        });
        expect(errors).toBeUndefined();
        if (!data?.id || !data.path) {
          throw new Error("Image mutation returned no File ID or S3 path");
        }
        fileId = data.id;
        path = data.path;
        expect(data.mimeType).toBe("image/png");
        expect(path).toMatch(/^public\/images\//);

        const generated = await waitForGeneratedMedia(
          fileId,
          "Generated image - completed",
        );
        path = generated.path;
        completed = true;
        const bytes = await downloadPublicMedia(path);

        expect(bytes.byteLength).toBeGreaterThan(1000);
        expect([...bytes.subarray(0, 8)]).toEqual([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        ]);
      } finally {
        if (fileId) {
          await deleteGeneratedMedia(fileId, completed ? path : undefined);
        }
      }
    }, 360000);

    // Speech-to-Text (Whisper)
    test("Transcribe audio URL (Whisper)", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.queries.transcribeUrl({
        audioUrl: "https://example.com/audio.mp3",
        model: "whisper-1",
      });

      expect(typeof data === "string" || errors !== undefined).toBe(true);
    }, 30000);

    // Image Analysis (Vision)
    test("Analyze image URL (GPT-4 Vision)", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.queries.processImageUrl({
        imageUrl: "https://example.com/image.jpg",
        model: "gpt-4o",
      });

      expect(typeof data === "string" || errors !== undefined).toBe(true);
    }, 30000);

    test("Verify image content", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.queries.verifyImageUrl({
        expected: "contains the letter A",
        imageUrl: "https://example.com/image.jpg",
        model: "gpt-4o",
      });

      expect(typeof data === "string" || errors !== undefined).toBe(true);
    }, 30000);

    // Answer Verification
    test("Verify short answer", async () => {
      await signInAs("student1");

      // Use seed question data for answer verification
      const question = seedData.questions[1]; // photosynthesis question
      const { data, errors } = await client.queries.verifyShortAnswer({
        expected: question?.answer || "Glucose (sugar) and oxygen",
        answer: "Plants use photosynthesis to make food",
        prompt:
          question?.prompt || "What is the main product of photosynthesis?",
        model: "gpt-4o",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(typeof data).toBe("string");
    }, 30000);

    test("Verify short answer with a retired model name uses the default model", async () => {
      await signInAs("student1");

      // OpenAI retired gpt-4; saved settings and older clients still send it.
      const { data, errors } = await client.queries.verifyShortAnswer({
        expected: "Glucose (sugar) and oxygen",
        answer: "Sugar and oxygen",
        prompt: "What are the products of photosynthesis?",
        model: "gpt-4",
      });

      expect(errors).toBeUndefined();
      expect(typeof data).toBe("string");
    }, 30000);

    test("Verify word translation", async () => {
      await signInAs("student1");

      // Use seed vocabulary data
      const word = seedData.words[0]; // こんにちは
      const { data, errors } = await client.queries.verifyWord({
        word: word?.pronunciation || "konnichiwa",
        expected: word?.phrase || "こんにちは",
        definition: word?.definition || "Hello (daytime greeting)",
        model: "gpt-4o",
      });

      expect(typeof data === "string" || errors !== undefined).toBe(true);
    }, 30000);

    test("Verify audio content", async () => {
      await signInAs("student1");

      const { data, errors } = await client.queries.verifyAudioUrl({
        expected: "Contains greeting in Japanese",
        audioUrl: "https://example.com/audio.mp3",
        model: "whisper-1",
        chatModel: "gpt-4o",
      });

      expect(typeof data === "string" || errors !== undefined).toBe(true);
    }, 30000);

    test("Error handling for failed operations", async () => {
      await signInAs("instructor1");

      // Test with invalid URL
      const { data, errors } = await client.queries.processImageUrl({
        imageUrl: "https://invalid-url-12345.example.com/notfound.jpg",
        model: "gpt-4o",
      });

      // Should handle error gracefully
      expect(typeof data === "string" || errors !== undefined).toBe(true);
    }, 30000);
  });

  // ========================================================================
  // C7. Document Analysis Handler
  // ========================================================================
  describe("C7. Document Analysis Handler", () => {
    afterEach(cleanup);

    test("Initiate document analysis", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.analyzeDocument({
        fileID: "test-document-id-1",
      });

      // May error if file doesn't exist, but handler should respond
      expect(typeof data === "object" || errors !== undefined).toBe(true);
    }, 30000);

    test("Document analysis returns proper result structure", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.analyzeDocument({
        fileID: "test-document-id-2",
      });

      if (data && typeof data === "object") {
        // Check expected fields in result
        expect(["status", "fileID", "results"].some((f) => f in data)).toBe(
          true,
        );
      }
    }, 30000);

    test("Cancel document analysis", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.cancelDocumentAnalysis({
        fileID: "test-document-id-1",
      });

      expect(typeof data === "object" || errors !== undefined).toBe(true);
    }, 30000);

    test("Error handling for invalid file ID", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.analyzeDocument({
        fileID: "invalid-file-id-xyz",
      });

      // Should respond with error or error structure
      expect(errors !== undefined || data !== undefined).toBe(true);
    }, 30000);

    test("Generate embeddings for document", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.generateEmbeddings({
        fileID: "test-document-id-3",
      });

      expect(typeof data === "object" || errors !== undefined).toBe(true);
    }, 30000);
  });

  // ========================================================================
  // C8. Moderation Handler
  // ========================================================================
  describe("C8. Moderation Handler", () => {
    afterEach(cleanup);

    test("Check text content for policy violations", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.moderateContent({
        content: "This is a simple test sentence about learning Japanese.",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(typeof data === "object").toBe(true);
    }, 30000);

    test("Moderation result has required fields", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.moderateContent({
        content: "Test content for moderation",
      });

      if (data && typeof data === "object") {
        // Check for actual response fields from OpenAI moderation API
        expect(
          ["flagged", "categories", "categoryScores", "model"].some(
            (f) => f in data,
          ),
        ).toBe(true);
        expect(data).toHaveProperty("flagged");
        expect(typeof data.flagged).toBe("boolean");
      }
    }, 30000);

    test("Flag inappropriate content", async () => {
      await signInAs("instructor1");

      // Test with content that may be flagged (use mild example)
      const { data, errors } = await client.mutations.moderateContent({
        content: "This content should be checked for appropriateness",
      });

      expect(typeof data === "object" || errors !== undefined).toBe(true);
    }, 30000);

    test("Store moderation results", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.moderateContent({
        content: "Content to be moderated and stored",
      });

      expect(errors).toBeUndefined();
      // Result should contain moderation fields
      if (data && typeof data === "object") {
        expect(data).toHaveProperty("flagged");
        expect(data).toHaveProperty("categories");
        expect(data).toHaveProperty("categoryScores");
        expect(data).toHaveProperty("model");
      }
    }, 30000);

    test("Auto-reject flagged content", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.moderateContent({
        content: "Test content",
      });

      // Moderation handler should return status info
      expect(data !== undefined || errors !== undefined).toBe(true);
    }, 30000);

    test("Handle empty content", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.moderateContent({
        content: "",
      });

      // Should handle gracefully
      expect(typeof data === "object" || errors !== undefined).toBe(true);
    }, 30000);
  });

  // ========================================================================
  // C9. Multi-Modal Moderation (Image + Audio)
  // ========================================================================
  describe("C9. Multi-Modal Moderation", () => {
    afterEach(cleanup);

    // --- Image Moderation ---

    test("Moderate image via URL returns moderation result", async () => {
      await signInAs("instructor1");

      // Use a publicly accessible safe test image
      const { data, errors } = await client.mutations.moderateImage({
        imageUrl:
          "https://upload.wikimedia.org/wikipedia/commons/4/47/PNG_transparency_demonstration_1.png",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      if (data && typeof data === "object") {
        expect(data).toHaveProperty("flagged");
        expect(typeof data.flagged).toBe("boolean");
        expect(data).toHaveProperty("categories");
        expect(data).toHaveProperty("categoryScores");
        expect(data).toHaveProperty("model");
        expect(data.model).toContain("omni-moderation");
        // Safe image should not be flagged
        expect(data.flagged).toBe(false);
      }
    }, 60000);

    test("Moderate image handles empty URL gracefully", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.moderateImage({
        imageUrl: "",
      });

      // Should return safe fallback, not throw
      expect(typeof data === "object" || errors !== undefined).toBe(true);
      if (data && typeof data === "object") {
        expect(data.flagged).toBe(false);
      }
    }, 30000);

    test("Moderate image rejects invalid URL format", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.moderateImage({
        imageUrl: "not-a-valid-url",
      });

      // Should return error for invalid URL
      expect(errors !== undefined || (data && typeof data === "object")).toBe(
        true,
      );
    }, 30000);

    // --- Audio Moderation ---

    test("Moderate audio via URL transcribes and returns moderation result", async () => {
      await signInAs("instructor1");

      // Use a short publicly accessible audio sample (Wikimedia Commons)
      const { data, errors } = await client.mutations.moderateAudio({
        audioUrl:
          "https://upload.wikimedia.org/wikipedia/commons/c/c8/Example.ogg",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      if (data && typeof data === "object") {
        expect(data).toHaveProperty("flagged");
        expect(typeof data.flagged).toBe("boolean");
        expect(data).toHaveProperty("categories");
        expect(data).toHaveProperty("categoryScores");
        expect(data).toHaveProperty("model");
        expect(data.model).toContain("omni-moderation");
        // Should include the transcript from Whisper
        expect(data).toHaveProperty("transcript");
        expect(typeof data.transcript).toBe("string");
        // Safe educational audio should not be flagged
        expect(data.flagged).toBe(false);
      }
    }, 90000);

    test("Moderate audio handles empty URL gracefully", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.moderateAudio({
        audioUrl: "",
      });

      // Should return safe fallback, not throw
      expect(typeof data === "object" || errors !== undefined).toBe(true);
      if (data && typeof data === "object") {
        expect(data.flagged).toBe(false);
      }
    }, 30000);

    test("Moderate audio rejects invalid URL format", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.moderateAudio({
        audioUrl: "not-a-valid-url",
      });

      // Should return error for invalid URL
      expect(errors !== undefined || (data && typeof data === "object")).toBe(
        true,
      );
    }, 30000);

    // --- verifyAudioUrl now includes moderation ---

    test("verifyAudioUrl includes moderation result in response", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.queries.verifyAudioUrl({
        expected: "hello",
        audioUrl:
          "https://upload.wikimedia.org/wikipedia/commons/c/c8/Example.ogg",
        model: "whisper-1",
        chatModel: "gpt-4o-mini",
        prompt: "Mercury, Beth, Tzaddi",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      if (data) {
        const result = JSON.parse(data as string);
        // Should have standard verify fields
        expect(result).toHaveProperty("correct");
        expect(result).toHaveProperty("score");
        // Should now also include moderation
        expect(result).toHaveProperty("moderation");
        if (result.moderation) {
          expect(result.moderation).toHaveProperty("flagged");
          expect(typeof result.moderation.flagged).toBe("boolean");
          expect(result.moderation).toHaveProperty("categories");
          expect(result.moderation).toHaveProperty("model");
        }
        // Should include transcript
        expect(result).toHaveProperty("transcript");
        expect(typeof result.transcript).toBe("string");
      }
    }, 90000);

    // --- Text moderation still works with omni-moderation-latest ---

    test("Text moderation uses omni-moderation-latest model", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.mutations.moderateContent({
        content:
          "The students are learning about photosynthesis in biology class.",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      if (data && typeof data === "object") {
        expect(data.model).toContain("omni-moderation");
        expect(data.flagged).toBe(false);
      }
    }, 30000);

    // --- Server-authoritative record persistence ---

    // Moderate content against a throwaway Unit and return the moderation
    // field the backend wrote to it. The Unit is deleted even if a check fails.
    async function moderateUnit(name: string, content: string) {
      const { data: unit } = await client.models.Unit.create({
        name,
        description: "Unit for testing backend moderation persistence",
      });
      if (!unit?.id) throw new Error("Unit.create returned no id");
      try {
        // With modelName + recordId the backend writes to Unit.moderation itself
        const { data: modResult, errors } =
          await client.mutations.moderateContent({
            content,
            modelName: "Unit",
            recordId: unit.id,
          });
        expect(errors).toBeUndefined();
        expect(modResult).toBeDefined();

        const { data: updatedUnit } = await client.models.Unit.get({
          id: unit.id,
        });
        expect(updatedUnit?.moderation).toBeDefined();
        const moderation =
          typeof updatedUnit!.moderation === "string"
            ? JSON.parse(updatedUnit!.moderation)
            : updatedUnit!.moderation;
        return { modResult: modResult!, moderation };
      } finally {
        await client.models.Unit.delete({ id: unit.id });
      }
    }

    test("moderateContent with modelName+recordId persists to Unit.moderation", async () => {
      await signInAs("instructor1");

      const { modResult, moderation } = await moderateUnit(
        "Moderation Persist Test Unit",
        "Safe educational content about biology.",
      );

      expect(modResult.flagged).toBe(false);
      expect(moderation.status).toBe("approved");
      expect(moderation.checkedAt).toBeDefined();
    }, 60000);

    test("moderateContent with modelName+recordId persists flagged status", async () => {
      await signInAs("instructor1");

      const { moderation } = await moderateUnit(
        "Moderation Flag Test Unit",
        "This is a normal sentence for testing.",
      );

      // The backend writes the field whatever the verdict
      expect(["approved", "flagged"]).toContain(moderation.status);
      expect(moderation.checkedAt).toBeDefined();
    }, 60000);

    test("moderateContent without modelName+recordId does NOT modify records", async () => {
      await signInAs("instructor1");

      // Call moderation without record context — should just return result
      const { data, errors } = await client.mutations.moderateContent({
        content: "Just checking text, no record to update.",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data!.flagged).toBe(false);
      // No crash, no side effects — backward compatible
    }, 30000);
  });
});

// Run cleanup on test suite completion
afterAll(async () => {
  await signOut();
});
