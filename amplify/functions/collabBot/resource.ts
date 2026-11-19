import { defineFunction, secret } from "@aws-amplify/backend";

export const collabBotHandler = defineFunction({
  timeoutSeconds: 300,
  memoryMB: 1024,
  resourceGroupName: "data",
  environment: {
    OPENAI_API_KEY: secret("OPENAI_API_KEY"),
  },
});
