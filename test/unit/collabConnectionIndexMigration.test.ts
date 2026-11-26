import { App, RemovalPolicy, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";
import { describe, expect, it } from "vitest";
import { applyConnectionIndexMigration } from "../../amplify/custom/collabIot/connectionIndexMigration";

function synthesize(stage?: string) {
  const stack = new Stack(new App(), "Test");
  const table = new Table(stack, "CollabConnections", {
    partitionKey: { name: "clientId", type: AttributeType.STRING },
    sortKey: { name: "docKey", type: AttributeType.STRING },
    billingMode: BillingMode.PAY_PER_REQUEST,
    removalPolicy: RemovalPolicy.RETAIN,
  });
  applyConnectionIndexMigration(table, stage);
  const resources = Template.fromStack(stack).findResources("AWS::DynamoDB::Table");
  const [logicalId, resource] = Object.entries(resources)[0];
  return { logicalId, resource };
}

describe("CollabConnections legacy index migration", () => {
  it("removes exactly one GSI in each deployment without replacing the table", () => {
    const intermediate = synthesize("retain-byDocKey");
    const final = synthesize();
    const legacyIndexes = ["bySub", "byDocKey"];
    const retainedIndexes = intermediate.resource.Properties.GlobalSecondaryIndexes.map(
      (index: { IndexName: string }) => index.IndexName,
    );
    const finalIndexes = final.resource.Properties.GlobalSecondaryIndexes ?? [];

    expect(legacyIndexes.filter((name) => !retainedIndexes.includes(name)))
      .toEqual(["bySub"]);
    expect(retainedIndexes.filter(
      (name: string) => !finalIndexes.some(
        (index: { IndexName: string }) => index.IndexName === name,
      ),
    )).toEqual(["byDocKey"]);
    expect(finalIndexes).toHaveLength(0);
    expect(intermediate.logicalId).toBe("CollabConnectionsD0399F44");
    expect(final.logicalId).toBe(intermediate.logicalId);
    expect(final.resource.Properties.KeySchema)
      .toEqual(intermediate.resource.Properties.KeySchema);
    expect(final.resource.DeletionPolicy).toBe("Retain");
    expect(final.resource.UpdateReplacePolicy).toBe("Retain");
  });

  it("preserves the deployed byDocKey index definition during the intermediate step", () => {
    expect(synthesize("retain-byDocKey").resource.Properties.GlobalSecondaryIndexes)
      .toEqual([{
        IndexName: "byDocKey",
        KeySchema: [
          { AttributeName: "docKey", KeyType: "HASH" },
          { AttributeName: "clientId", KeyType: "RANGE" },
        ],
        Projection: { ProjectionType: "ALL" },
      }]);
  });

  it("rejects unknown stages rather than accidentally removing both indexes", () => {
    expect(() => synthesize("retain-byDockey"))
      .toThrow("COLLAB_CONNECTIONS_INDEX_MIGRATION_STAGE must be unset or retain-byDocKey");
  });
});
