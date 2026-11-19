import { defineFunction } from "@aws-amplify/backend";

export const collabPresenceHandler = defineFunction({
  timeoutSeconds: 15,
  memoryMB: 256,
  resourceGroupName: "data",
});
