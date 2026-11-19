import { createHash, randomBytes } from "node:crypto";
import mqtt from "mqtt";

const CONNECT_TIMEOUT_MS = 15_000;
const RECEIVE_TIMEOUT_MS = 10_000;
const NO_LOCAL_OBSERVATION_MS = 500;
const MAX_IOT_PAYLOAD_BYTES = 128 * 1024;
const MAX_PROBE_PAYLOAD_BYTES = MAX_IOT_PAYLOAD_BYTES + 1;

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function getClientCredentials(suffix) {
  const clientId = requiredEnv(`COLLAB_MQTT_CLIENT_ID_${suffix}`);
  if (Buffer.byteLength(clientId, "utf8") > 128) {
    throw new Error(`COLLAB_MQTT_CLIENT_ID_${suffix} exceeds 128 bytes`);
  }

  return {
    clientId,
    ticket: requiredEnv(`COLLAB_MQTT_TICKET_${suffix}`),
    signature: requiredEnv(`COLLAB_MQTT_SIGNATURE_${suffix}`),
  };
}

function makeConnectionUrl(endpoint, authorizerName, credentials) {
  const endpointUrl = new URL(
    endpoint.includes("://") ? endpoint : `wss://${endpoint}`,
  );
  if (
    endpointUrl.protocol !== "wss:" ||
    !endpointUrl.hostname ||
    endpointUrl.username ||
    endpointUrl.password ||
    endpointUrl.search ||
    endpointUrl.hash ||
    !["/", "/mqtt"].includes(endpointUrl.pathname)
  ) {
    throw new Error("COLLAB_MQTT_ENDPOINT must be a WSS endpoint host");
  }

  endpointUrl.pathname = "/mqtt";
  endpointUrl.search = "";
  endpointUrl.searchParams.set(
    "x-amz-customauthorizer-name",
    authorizerName,
  );
  endpointUrl.searchParams.set(
    "x-amz-customauthorizer-signature",
    credentials.signature,
  );
  endpointUrl.searchParams.set("hs-ticket", credentials.ticket);
  return endpointUrl.toString();
}

function readPayloadSize() {
  const rawSize = process.env.COLLAB_MQTT_PAYLOAD_BYTES ?? "1024";
  const size = Number(rawSize);
  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_PROBE_PAYLOAD_BYTES
  ) {
    throw new Error(
      `COLLAB_MQTT_PAYLOAD_BYTES must be an integer from 1 to ${MAX_PROBE_PAYLOAD_BYTES}`,
    );
  }
  return size;
}

function validateTopic(topic) {
  if (
    !topic ||
    topic.includes("+") ||
    topic.includes("#") ||
    Buffer.byteLength(topic, "utf8") > 256 ||
    (topic.match(/\//g) ?? []).length > 7
  ) {
    throw new Error(
      "COLLAB_MQTT_TOPIC must be a concrete topic within AWS IoT limits",
    );
  }
}

function safeErrorSuffix(error) {
  const code = error?.code ?? error?.reasonCode;
  return code === undefined ? "" : ` (code ${code})`;
}

async function connectClient(label, credentials, endpoint, authorizerName) {
  try {
    return await mqtt.connectAsync(
      makeConnectionUrl(endpoint, authorizerName, credentials),
      {
        clientId: credentials.clientId,
        clean: true,
        connectTimeout: CONNECT_TIMEOUT_MS,
        log: () => {},
        protocolVersion: 5,
        reconnectPeriod: 0,
        resubscribe: false,
      },
    );
  } catch (error) {
    throw new Error(
      `${label} MQTT connection failed${safeErrorSuffix(error)}`,
      { cause: error },
    );
  }
}

function hasExpectedBytes(message, expected) {
  return message.length === expected.length && message.equals(expected);
}

async function main() {
  const endpoint = requiredEnv("COLLAB_MQTT_ENDPOINT");
  const authorizerName = requiredEnv("COLLAB_MQTT_AUTHORIZER_NAME");
  const topic = requiredEnv("COLLAB_MQTT_TOPIC");
  const persistenceTopic = process.env.COLLAB_MQTT_PERSIST_TOPIC?.trim();
  const payloadSize = readPayloadSize();
  validateTopic(topic);
  if (persistenceTopic) validateTopic(persistenceTopic);

  const publisherCredentials = getClientCredentials("A");
  const subscriberCredentials = getClientCredentials("B");
  if (publisherCredentials.clientId === subscriberCredentials.clientId) {
    throw new Error("The two probe clients must use different client IDs");
  }

  const clients = [];
  const clientErrors = [];
  let receiveTimer;
  try {
    const publisher = await connectClient(
      "Publisher",
      publisherCredentials,
      endpoint,
      authorizerName,
    );
    clients.push(publisher);
    publisher.on("error", (error) => {
      clientErrors.push(`Publisher MQTT client error${safeErrorSuffix(error)}`);
    });

    const subscriber = await connectClient(
      "Subscriber",
      subscriberCredentials,
      endpoint,
      authorizerName,
    );
    clients.push(subscriber);
    subscriber.on("error", (error) => {
      clientErrors.push(
        `Subscriber MQTT client error${safeErrorSuffix(error)}`,
      );
    });

    await Promise.all([
      publisher.subscribeAsync(topic, { nl: true, qos: 1 }),
      subscriber.subscribeAsync(topic, { nl: true, qos: 1 }),
    ]);

    const payload = randomBytes(payloadSize);
    payload[0] = 0;
    if (payloadSize > 1) payload[1] = 0xff;

    let publisherEcho = false;
    let resolveReceived;
    const received = new Promise((resolve) => {
      resolveReceived = resolve;
      receiveTimer = setTimeout(
        () => resolve(null),
        RECEIVE_TIMEOUT_MS,
      );
    });

    publisher.on("message", (messageTopic, message) => {
      if (messageTopic === topic && hasExpectedBytes(message, payload)) {
        publisherEcho = true;
      }
    });

    subscriber.on("message", (messageTopic, message, packet) => {
      if (messageTopic === topic && hasExpectedBytes(message, payload)) {
        resolveReceived(packet);
      }
    });

    await publisher.publishAsync(topic, payload, {
      qos: 1,
      properties: {
        contentType: "application/vnd.yjs.v1",
        userProperties: { o: publisherCredentials.clientId },
      },
    });
    if (persistenceTopic) {
      await publisher.publishAsync(persistenceTopic, payload, {
        qos: 1,
        properties: {
          contentType: "application/vnd.yjs.v1",
          userProperties: { o: publisherCredentials.clientId },
        },
      });
    }

    const receivedPacket = await received;
    if (!receivedPacket) {
      throw new Error(
        `No byte-identical message arrived within ${RECEIVE_TIMEOUT_MS} ms`,
      );
    }

    await new Promise((resolve) =>
      setTimeout(resolve, NO_LOCAL_OBSERVATION_MS),
    );
    if (clientErrors.length > 0) {
      throw new Error(clientErrors[0]);
    }

    const receivedOrigin =
      receivedPacket.properties?.userProperties?.o;
    const userPropertiesPreserved =
      receivedOrigin === publisherCredentials.clientId;

    console.log(
      `Binary MQTT 5 round-trip: PASS (${payloadSize} bytes; sha256 ${createHash("sha256").update(payload).digest("hex")})`,
    );
    console.log(
      `MQTT 5 No Local: ${publisherEcho ? "publisher echo received" : "no publisher echo observed"}`,
    );
    console.log(
      `MQTT 5 origin user property: ${userPropertiesPreserved ? "preserved" : "not preserved"}`,
    );
    if (persistenceTopic) {
      console.log(
        `Persistence publish: acknowledged to ${persistenceTopic}; compare the resulting S3 object SHA-256 with the round-trip digest`,
      );
    }
    if (payloadSize === MAX_PROBE_PAYLOAD_BYTES) {
      console.log("Payload was one byte above the planned 128 KiB boundary.");
    }
  } finally {
    clearTimeout(receiveTimer);
    await Promise.all(clients.map((client) => client.endAsync()));
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
