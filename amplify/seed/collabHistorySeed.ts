import { createCollabJsonSeedUpdate } from "../functions/shared/collabMigrationSeed";
import type { CollabObjectStore } from "../functions/shared/collabCompactor";
import { migrateCollabDocument } from "../functions/shared/collabMigrate";

export interface CollabUnitHistorySeed {
  id: string;
  content: string;
}

export async function seedCollabUnitHistory(
  environment: string,
  seeds: readonly CollabUnitHistorySeed[],
  store: CollabObjectStore,
): Promise<Array<{ id: string; status: "migrated" | "already-initialized" }>> {
  if (!environment) {
    throw new Error("A collaboration environment is required for seed history");
  }

  const results: Array<{
    id: string;
    status: "migrated" | "already-initialized";
  }> = [];
  for (const seed of seeds) {
    const jsonSeedUpdate = createCollabJsonSeedUpdate(
      "unit",
      { id: seed.id },
      seed.content,
    );
    if (!jsonSeedUpdate) {
      throw new Error(`Unit ${seed.id} has no collaboration seed content`);
    }

    const result = await migrateCollabDocument(
      { env: environment, docType: "unit", docId: seed.id },
      { jsonSeedUpdate },
      { store },
    );
    results.push({ id: seed.id, status: result.status });
  }
  return results;
}
