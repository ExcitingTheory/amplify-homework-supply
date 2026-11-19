import { defineFunction } from "@aws-amplify/backend";

export const collabHistoryHandler = defineFunction({
  timeoutSeconds: 15,
  memoryMB: 512,
  resourceGroupName: "data",
});
