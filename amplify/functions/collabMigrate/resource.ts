import { defineFunction } from "@aws-amplify/backend";

export const collabMigrateHandler = defineFunction({
  timeoutSeconds: 900,
  memoryMB: 1024,
  resourceGroupName: "data",
});
