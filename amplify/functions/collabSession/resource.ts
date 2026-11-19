import { defineFunction } from "@aws-amplify/backend";

export const collabSessionHandler = defineFunction({
  timeoutSeconds: 30,
  memoryMB: 512,
  resourceGroupName: "data",
});
