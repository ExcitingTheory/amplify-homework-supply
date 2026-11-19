import { defineFunction } from "@aws-amplify/backend";

export const collabRevokerHandler = defineFunction({
  timeoutSeconds: 60,
  memoryMB: 512,
  resourceGroupName: "data",
});
