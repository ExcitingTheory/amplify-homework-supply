import {
  AttributeType,
  ProjectionType,
  type Table,
} from "aws-cdk-lib/aws-dynamodb";

/**
 * Keep one legacy GSI for an intermediate deploy: DynamoDB permits only one
 * index removal per table update. New stacks and completed migrations need none.
 */
export function applyConnectionIndexMigration(
  table: Table,
  stage: string | undefined,
): void {
  if (stage === undefined) return;
  if (stage !== "retain-byDocKey") {
    throw new Error(
      "COLLAB_CONNECTIONS_INDEX_MIGRATION_STAGE must be unset or retain-byDocKey",
    );
  }

  table.addGlobalSecondaryIndex({
    indexName: "byDocKey",
    partitionKey: { name: "docKey", type: AttributeType.STRING },
    sortKey: { name: "clientId", type: AttributeType.STRING },
    projectionType: ProjectionType.ALL,
  });
}
