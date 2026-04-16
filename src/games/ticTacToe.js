const redis = require("../redis/redisClient");

const GAME_PREFIX = "game:";

async function createGame(roomId, players) {
  const game = {
    board: Array(9).fill(null),
    turn: players[0],
    players,
    winner: null,
  };

  await redis.set(GAME_PREFIX + roomId, JSON.stringify(game));

  return game;
}

function checkWinner(board) {
  const wins = [
    [0,1,2],[3,4,5],[6,7,8],
    [0,3,6],[1,4,7],[2,5,8],
    [0,4,8],[2,4,6],
  ];

  for (let [a,b,c] of wins) {
    if (board[a] && board[a] === board[b] && board[b] === board[c]) {
      return board[a];
    }
  }
  return null;
}

async function makeMove(roomId, userId, position) {
  const data = await redis.get(GAME_PREFIX + roomId);
  if (!data) return { error: "Game not found" };

  const game = JSON.parse(data);

  if (game.winner) return { error: "Game over" };

  if (game.turn !== userId) {
    return { error: "Not your turn" };
  }

  if (game.board[position]) {
    return { error: "Cell already filled" };
  }

  const userIndex = game.players.indexOf(userId);
  if (userIndex === -1) {
    return { error: "Player not in game" };
  }

  const symbol = userIndex === 0 ? "X" : "O";
  game.board[position] = symbol;

  const winnerSymbol = checkWinner(game.board);
  if (winnerSymbol) {
    game.winner = winnerSymbol === "X" ? game.players[0] : game.players[1];
  } else if (game.board.every((cell) => cell !== null)) {
    game.winner = "draw";
  } else {
    game.turn = game.players.find(p => p !== userId);
  }

  await redis.set(GAME_PREFIX + roomId, JSON.stringify(game));

  return game;
}

async function resetGame(roomId) {
  const data = await redis.get(GAME_PREFIX + roomId);
  if (!data) return { error: "Game not found" };

  const game = JSON.parse(data);
  game.board = Array(9).fill(null);
  game.winner = null;
  game.turn = game.players[0];

  await redis.set(GAME_PREFIX + roomId, JSON.stringify(game));

  return game;
}

module.exports = {
  createGame,
  makeMove,
  resetGame,
};