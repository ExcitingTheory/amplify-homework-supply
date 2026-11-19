import { defineFunction } from "@aws-amplify/backend";

export const collabCompactorHandler = defineFunction({
  timeoutSeconds: 120,
  memoryMB: 1024,
  resourceGroupName: "data",
});
