const {
  createRoom,
  joinRoom,
  leaveRoom,
} = require("../rooms/roomManager");

const { createGame, makeMove, resetGame } = require("../games/ticTacToe");
const { registerMemoryHandlers } = require("./memory.handler");
module.exports = (io) => {
  io.on("connection", (socket) => {
    console.log("🟢 User connected:", socket.id);
    registerMemoryHandlers(io, socket);
    // CREATE ROOM
    socket.on("createRoom", async ({ roomId, userId }) => {
      const room = await createRoom(roomId, userId);

      socket.join(roomId);

      socket.emit("roomCreated", room);
    });

    // JOIN ROOM
    socket.on("joinRoom", async ({ roomId, userId }) => {
      if (!roomId || !userId) {
        return socket.emit("gameError", "roomId and userId are required");
      }

      // Ignore duplicate join requests from same socket/session.
      if (socket.data.roomId === roomId && socket.data.userId === userId) {
        return;
      }

      // If this socket was previously tied to a different room/user, clean it up first.
      if (socket.data.roomId && socket.data.userId) {
        await leaveRoom(socket.data.roomId, socket.data.userId);
        socket.leave(socket.data.roomId);
        io.to(socket.data.roomId).emit("userLeft", socket.data.userId);
      }

      console.log("🔥 joinRoom received:", roomId, userId);
      const room = await joinRoom(roomId, userId);

      if (!room || room.error) {
        if (room?.error === "Room full") {
          const connectedInRoom = io.sockets.adapter.rooms.get(roomId)?.size || 0;

          // Recover from stale Redis room state after refresh/restart/disconnect mismatch.
          if (connectedInRoom < 2) {
            const resetRoom = await createRoom(roomId, userId);
            socket.join(roomId);
            socket.data.roomId = roomId;
            socket.data.userId = userId;
            io.to(roomId).emit("roomUpdated", resetRoom);
            return;
          }
        }
        return socket.emit("gameError", room?.error || "Room not found");
      }

      socket.join(roomId);
      socket.data.roomId = roomId;
      socket.data.userId = userId;

      console.log("Room players:", room.players);

      io.to(roomId).emit("roomUpdated", room);

      // 🔥 START GAME WHEN 2 PLAYERS JOIN
      if (room.players.length === 2) {
        console.log("🔥 STARTING GAME", room.players);

        const game = await createGame(roomId, room.players);

        io.to(roomId).emit("gameStart", {
          board: game.board,
          currentTurn: game.turn,
          symbols: {
            [room.players[0]]: "X",
            [room.players[1]]: "O",
          },
        });
      }
    });

    // LEAVE ROOM
    socket.on("leaveRoom", async ({ roomId, userId }) => {
      const resolvedRoomId = roomId || socket.data.roomId;
      const resolvedUserId = userId || socket.data.userId;
      if (!resolvedRoomId || !resolvedUserId) return;

      await leaveRoom(resolvedRoomId, resolvedUserId);

      socket.leave(resolvedRoomId);

      io.to(resolvedRoomId).emit("userLeft", resolvedUserId);

      if (socket.data.roomId === resolvedRoomId) {
        socket.data.roomId = null;
        socket.data.userId = null;
      }
    });

    // MAKE MOVE
    socket.on("makeMove", async ({ roomId, userId, position }) => {
      const result = await makeMove(roomId, userId, position);

      if (result.error) {
        return socket.emit("gameError", result.error);
      }

      // GAME OVER
      if (result.winner) {
        io.to(roomId).emit("gameOver", {
          board: result.board,
          winner: result.winner,
          draw: result.winner === "draw",
        });
      } else {
        // UPDATE MOVE
        io.to(roomId).emit("moveUpdate", {
          board: result.board,
          currentTurn: result.turn,
        });
      }
    });

    // RESET GAME (same room, same players)
    socket.on("resetGame", async ({ roomId }) => {
      const result = await resetGame(roomId);
      if (result.error) {
        return socket.emit("gameError", result.error);
      }

      io.to(roomId).emit("gameStart", {
        board: result.board,
        currentTurn: result.turn,
        symbols: {
          [result.players[0]]: "X",
          [result.players[1]]: "O",
        },
      });
    });

    socket.on("disconnect", async () => {
      if (socket.data.roomId && socket.data.userId) {
        await leaveRoom(socket.data.roomId, socket.data.userId);
        io.to(socket.data.roomId).emit("userLeft", socket.data.userId);
      }
      console.log("🔴 User disconnected:", socket.id);
    });
  });
};