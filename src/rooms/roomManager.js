const redis = require("../redis/redisClient");

const ROOM_PREFIX = "room:";

async function createRoom(roomId, userId) {
  const room = {
    players: [userId],
    status: "waiting",
  };

  await redis.set(ROOM_PREFIX + roomId, JSON.stringify(room));

  return room;
}

async function joinRoom(roomId, userId) {
  const data = await redis.get(ROOM_PREFIX + roomId);
  const room = data
    ? JSON.parse(data)
    : {
        players: [],
        status: "waiting",
      };

  const alreadyInRoom = room.players.includes(userId);

  // Block only when another 2 players already occupy the room.
  if (!alreadyInRoom && room.players.length >= 2) {
    return { error: "Room full" };
  }

  if (!alreadyInRoom) {
    room.players.push(userId);
  }
  room.status = room.players.length === 2 ? "playing" : "waiting";

  await redis.set(ROOM_PREFIX + roomId, JSON.stringify(room));

  return room;
}

async function leaveRoom(roomId, userId) {
  const data = await redis.get(ROOM_PREFIX + roomId);
  if (!data) return;

  const room = JSON.parse(data);

  room.players = room.players.filter(p => p !== userId);

  if (room.players.length === 0) {
    await redis.del(ROOM_PREFIX + roomId);
  } else {
    await redis.set(ROOM_PREFIX + roomId, JSON.stringify(room));
  }
}

module.exports = {
  createRoom,
  joinRoom,
  leaveRoom,
};