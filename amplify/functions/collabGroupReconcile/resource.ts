import { defineFunction } from "@aws-amplify/backend";

export const collabGroupReconcileHandler = defineFunction({
  timeoutSeconds: 300,
  memoryMB: 512,
  resourceGroupName: "data",
});
