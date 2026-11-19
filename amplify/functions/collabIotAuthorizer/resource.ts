import { defineFunction } from "@aws-amplify/backend";

export const collabIotAuthorizerHandler = defineFunction({
  timeoutSeconds: 5,
  memoryMB: 512,
  resourceGroupName: "data",
});
