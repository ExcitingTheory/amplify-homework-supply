import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROOMS_PER_MQTT_CONNECTION,
  MqttConnectionShards,
  type RoomShardAssignment,
} from "../mqttConnectionShards";

describe("MqttConnectionShards", () => {
  it("automatically creates shards without imposing a global room limit", () => {
    const shards = new MqttConnectionShards(2);
    const assignments: RoomShardAssignment[] = Array.from(
      { length: 7 },
      (_, index) => shards.assignRoom(`unit-${index}`),
    );

    expect(shards.getShardCount()).toBe(4);
    expect(
      [...new Set(assignments.map(({ shardId }) => shardId))].map(
        (shardId) => shards.getRoomsForShard(shardId).length,
      ),
    ).toEqual([2, 2, 2, 1]);
  });

  it("opens another connection after the default per-connection capacity is reached", () => {
    const shards = new MqttConnectionShards();
    const assignments = Array.from(
      { length: DEFAULT_ROOMS_PER_MQTT_CONNECTION + 1 },
      (_, index) => shards.assignRoom(`unit-${index}`),
    );

    expect(shards.getShardCount()).toBe(2);
    expect(shards.getRoomsForShard(assignments[0].shardId)).toHaveLength(
      DEFAULT_ROOMS_PER_MQTT_CONNECTION,
    );
    expect(assignments[assignments.length - 1].shardId).not.toBe(
      assignments[0].shardId,
    );
  });

  it("keeps per-entity rooms off the document's connection", () => {
    const shards = new MqttConnectionShards();
    const unit = shards.assignRoom("unit:unit-1");
    const chat = shards.assignRoom("chat:unit.unit-1");
    const word = shards.assignRoom("word:word-1");
    const question = shards.assignRoom("question:question-1");

    expect(chat.shardId).toBe(unit.shardId);
    expect(word.shardId).not.toBe(unit.shardId);
    expect(question.shardId).toBe(word.shardId);
    // A previous shard from the other pool is not reused.
    shards.releaseRoom("word:word-1");
    expect(shards.assignRoom("word:word-1", unit.shardId).shardId).toBe(word.shardId);
    expect(shards.getRoomsForShard(unit.shardId)).toEqual([
      "unit:unit-1",
      "chat:unit.unit-1",
    ]);
  });

  it("reuses a room's previous shard after close when that shard has capacity", () => {
    const shards = new MqttConnectionShards(2);
    const first = shards.assignRoom("unit-1");
    shards.assignRoom("unit-2");

    expect(shards.releaseRoom("unit-1")).toEqual({
      shardId: first.shardId,
      shardIsEmpty: false,
    });
    expect(shards.assignRoom("unit-1", first.shardId)).toEqual({
      shardId: first.shardId,
      created: false,
    });
  });

  it("assigns a reopened room to another shard when its previous shard is full", () => {
    const shards = new MqttConnectionShards(2);
    const first = shards.assignRoom("unit-1");
    shards.assignRoom("unit-2");

    shards.releaseRoom("unit-1");
    shards.assignRoom("unit-3", first.shardId);

    const reopened = shards.assignRoom("unit-1", first.shardId);
    expect(reopened.shardId).not.toBe(first.shardId);
    expect(reopened.created).toBe(true);
    expect(shards.getRoomsForShard(first.shardId)).toEqual([
      "unit-2",
      "unit-3",
    ]);
  });

  it("uses a different existing shard if it has room when the prior shard is full", () => {
    const shards = new MqttConnectionShards(2);
    const first = shards.assignRoom("unit-1");
    shards.assignRoom("unit-2");
    shards.assignRoom("unit-3");
    const second = shards.assignRoom("unit-4");

    shards.releaseRoom("unit-1");
    shards.assignRoom("unit-5", first.shardId);
    shards.releaseRoom("unit-3");

    expect(shards.assignRoom("unit-1", first.shardId)).toEqual({
      shardId: second.shardId,
      created: false,
    });
  });

  it("does not allocate another slot for a room that is already open", () => {
    const shards = new MqttConnectionShards(1);
    const initial = shards.assignRoom("unit-1");

    expect(shards.assignRoom("unit-1")).toEqual({
      shardId: initial.shardId,
      created: false,
    });
    expect(shards.getShardCount()).toBe(1);
  });
});
