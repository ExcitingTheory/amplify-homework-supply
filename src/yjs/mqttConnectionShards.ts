export const DEFAULT_ROOMS_PER_MQTT_CONNECTION = 49;

export interface RoomShardAssignment {
  shardId: string;
  created: boolean;
}

export interface ReleasedRoom {
  shardId: string;
  shardIsEmpty: boolean;
}

export class MqttConnectionShards {
  private readonly shards = new Map<string, Set<string>>();
  private readonly roomToShard = new Map<string, string>();
  private nextShardNumber = 1;
  private readonly createShardId: () => string;

  constructor(
    private readonly maxRoomsPerConnection = DEFAULT_ROOMS_PER_MQTT_CONNECTION,
    createShardId?: () => string,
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

    let targetShardId = preferredShardId;
    if (!this.hasCapacity(targetShardId)) {
      targetShardId = [...this.shards.entries()].find(
        ([, rooms]) => rooms.size < this.maxRoomsPerConnection,
      )?.[0];
    }

    let created = false;
    if (!targetShardId) {
      targetShardId = this.createShardId();
      if (!targetShardId || this.shards.has(targetShardId)) {
        throw new Error("createShardId must return a unique non-empty ID");
      }
      this.shards.set(targetShardId, new Set());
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

  private hasCapacity(shardId: string | undefined): boolean {
    if (!shardId) {
      return false;
    }
    const rooms = this.shards.get(shardId);
    return rooms !== undefined && rooms.size < this.maxRoomsPerConnection;
  }
}
