export const DEFAULT_ROOMS_PER_MQTT_CONNECTION = 49;

export interface RoomShardAssignment {
  shardId: string;
  created: boolean;
}

export interface ReleasedRoom {
  shardId: string;
  shardIsEmpty: boolean;
}

/**
 * Opening or closing a room reconnects its shard (the connection's IoT policy
 * lists its rooms). Per-entity rooms (a word, a question, a file) open and
 * close as their cards mount, so they get connections of their own: their
 * churn must not keep dropping the document being edited.
 */
export function defaultRoomPool(roomKey: string): string {
  return /^(word|question|file):/.test(roomKey) ? "entity" : "document";
}

export class MqttConnectionShards {
  private readonly shards = new Map<string, Set<string>>();
  private readonly shardPool = new Map<string, string>();
  private readonly roomToShard = new Map<string, string>();
  private nextShardNumber = 1;
  private readonly createShardId: () => string;

  constructor(
    private readonly maxRoomsPerConnection = DEFAULT_ROOMS_PER_MQTT_CONNECTION,
    createShardId?: () => string,
    private readonly poolForRoom: (roomKey: string) => string = defaultRoomPool,
  ) {
    if (
      !Number.isSafeInteger(maxRoomsPerConnection) ||
      maxRoomsPerConnection < 1
    ) {
      throw new Error("maxRoomsPerConnection must be a positive integer");
    }
    this.createShardId =
      createShardId ?? (() => `collab-shard-${this.nextShardNumber++}`);
  }

  assignRoom(roomKey: string, preferredShardId?: string): RoomShardAssignment {
    if (!roomKey) {
      throw new Error("roomKey must not be empty");
    }

    const assignedShardId = this.roomToShard.get(roomKey);
    if (assignedShardId) {
      return { shardId: assignedShardId, created: false };
    }

    const pool = this.poolForRoom(roomKey);
    let targetShardId = preferredShardId;
    if (!this.hasCapacity(targetShardId, pool)) {
      targetShardId = [...this.shards.entries()].find(
        ([shardId, rooms]) =>
          rooms.size < this.maxRoomsPerConnection &&
          this.shardPool.get(shardId) === pool,
      )?.[0];
    }

    let created = false;
    if (!targetShardId) {
      targetShardId = this.createShardId();
      if (!targetShardId || this.shards.has(targetShardId)) {
        throw new Error("createShardId must return a unique non-empty ID");
      }
      this.shards.set(targetShardId, new Set());
      this.shardPool.set(targetShardId, pool);
      created = true;
    }

    const targetRooms = this.shards.get(targetShardId);
    if (!targetRooms) {
      throw new Error(`Selected shard ${targetShardId} does not exist`);
    }
    targetRooms.add(roomKey);
    this.roomToShard.set(roomKey, targetShardId);
    return { shardId: targetShardId, created };
  }

  releaseRoom(roomKey: string): ReleasedRoom | null {
    const shardId = this.roomToShard.get(roomKey);
    if (!shardId) {
      return null;
    }

    this.roomToShard.delete(roomKey);
    const rooms = this.shards.get(shardId);
    if (!rooms) {
      throw new Error(`Room ${roomKey} references missing shard ${shardId}`);
    }

    rooms.delete(roomKey);
    const shardIsEmpty = rooms.size === 0;
    if (shardIsEmpty) {
      this.shards.delete(shardId);
      this.shardPool.delete(shardId);
    }
    return { shardId, shardIsEmpty };
  }

  getShardForRoom(roomKey: string): string | null {
    return this.roomToShard.get(roomKey) ?? null;
  }

  getRoomsForShard(shardId: string): string[] {
    return [...(this.shards.get(shardId) ?? [])];
  }

  getShardCount(): number {
    return this.shards.size;
  }

  private hasCapacity(shardId: string | undefined, pool: string): boolean {
    if (!shardId) {
      return false;
    }
    const rooms = this.shards.get(shardId);
    return (
      rooms !== undefined &&
      rooms.size < this.maxRoomsPerConnection &&
      this.shardPool.get(shardId) === pool
    );
  }
}
