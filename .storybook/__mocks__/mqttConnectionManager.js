const rooms = new Map();

export class CollabMqttConnectionManager {
  openRoom(docKey, events) {
    let listeners = rooms.get(docKey);
    if (!listeners) {
      listeners = new Set();
      rooms.set(docKey, listeners);
    }
    listeners.add(events);
    queueMicrotask(() => events.onStatus("connected"));

    return () => {
      listeners.delete(events);
      if (listeners.size === 0) rooms.delete(docKey);
    };
  }

  publish(docKey, channel, payload) {
    const [docType, docId] = docKey.split(":");
    const topic = `hs/storybook/d/${docType}/${docId}/${channel}`;
    for (const events of rooms.get(docKey) ?? []) {
      events.onMessage(topic, new Uint8Array(payload));
    }
    return Promise.resolve();
  }

  dispose() {
    rooms.clear();
  }
}

const manager = new CollabMqttConnectionManager();

export function getCollabMqttConnectionManager() {
  return manager;
}
