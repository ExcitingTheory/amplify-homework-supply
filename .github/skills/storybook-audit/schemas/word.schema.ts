import { z } from 'zod';

export const embeddingInfoSchema = z.object({
  model: z.string().nullable().optional(),
  dimensions: z.number().int().nullable().optional(),
  version: z.number().int().nullable().optional(),
  wordCount: z.number().int().nullable().optional(),
  pageCount: z.number().int().nullable().optional(),
}).strict();

const moderationSchema = z.object({
  status: z.string().nullable().optional(),
  flags: z.string().nullable().optional(),
  checkedAt: z.string().datetime().nullable().optional(),
}).strict();

const modelFields = {
  id: z.string().min(1),
  owner: z.string().nullable().optional(),
  identityId: z.string().nullable().optional(),
  embedding: embeddingInfoSchema.nullable().optional(),
  moderation: moderationSchema.nullable().optional(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
  _version: z.number().int().nullable().optional(),
  _deleted: z.boolean().nullable().optional(),
  _lastChangedAt: z.number().int().nullable().optional(),
  deletedAt: z.string().datetime().nullable().optional(),
  deletedBy: z.string().nullable().optional(),
};

export const wordSchema = z.object({
  ...modelFields,
  phrase: z.string().nullable().optional(),
  pronunciation: z.string().nullable().optional(),
  definition: z.string().nullable().optional(),
  rubyTags: z.string().nullable().optional(),
  audio: z.array(z.string().nullable()).nullable().optional(),
  definitionAudio: z.array(z.string().nullable()).nullable().optional(),
  importedAt: z.string().datetime().nullable().optional(),
}).strict();

export const wordsSchema = z.array(wordSchema);

export const questionSchema = z.object({
  ...modelFields,
  prompt: z.string().nullable().optional(),
  answer: z.string().nullable().optional(),
  hint: z.string().nullable().optional(),
  choices: z.string().nullable().optional(),
  audio: z.array(z.string().nullable()).nullable().optional(),
  answerAudio: z.array(z.string().nullable()).nullable().optional(),
  generated: z.boolean().nullable().optional(),
  model: z.string().nullable().optional(),
  promptHex: z.string().nullable().optional(),
  byPromptHex: z.string().nullable().optional(),
  thumbnail: z.string().nullable().optional(),
  difficulty: z.string().nullable().optional(),
  metadata: z.string().nullable().optional(),
  importedAt: z.string().datetime().nullable().optional(),
}).strict();

export const questionsSchema = z.array(questionSchema);

export type Word = z.infer<typeof wordSchema>;
export type Question = z.infer<typeof questionSchema>;
