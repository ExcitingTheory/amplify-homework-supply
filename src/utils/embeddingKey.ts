type EmbeddingModelName = "unit" | "section" | "question" | "word" | "file";

export function embeddingKey(
  identityId: string,
  modelName: EmbeddingModelName,
  modelId: string,
): string {
  return `private/${identityId}/embeddings/${modelName}/${modelId}.json`;
}
