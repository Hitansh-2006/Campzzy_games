// memory.handler.js
const redis = require("../redis/redisClient");
//const { supabase } = require("../lib/supabase");

const FLIP_HIDE_DELAY = 1000; // ms before unmatched cards flip back

function generateDeck(pairs = 8) {
  const icons = ["🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼"];
  const deck = [...icons.slice(0, pairs), ...icons.slice(0, pairs)];
  // Fisher-Yates shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function registerMemoryHandlers(io, socket) {

  socket.on("memory:start", async ({ roomId, userId }) => {
    if (!roomId || !userId) return;
    console.log("🧠 memory:start", { roomId, userId });
    socket.join(roomId);

    const stateKey = `game:${roomId}:memory`;
    const existingRaw = await redis.get(stateKey);
    if (existingRaw) {
      const existingState = JSON.parse(existingRaw);
      // eslint-disable-next-line no-console
      console.log("🧠 memory:start existing", {
        phase: existingState.phase,
        players: existingState.players,
        currentTurn: existingState.currentTurn,
        flippedLen: existingState.flipped?.length,
      });
      const stale =
        existingState.phase === "over" ||
        (Array.isArray(existingState.players) && existingState.players.length > 2) ||
        !existingState.players?.includes(existingState.currentTurn) ||
        // If the server previously got restarted, the in-process timeout that
        // clears `flipped` may never run, leaving the game permanently stuck.
        (Array.isArray(existingState.flipped) && existingState.flipped.length >= 2);

      if (!stale) return; // keep current board
    }

    const deck = generateDeck(8);

    const state = {
      deck,                        // full card values — never sent to client
      revealed: Array(16).fill(false),   // permanently matched cards
      flipped: [],                 // at most 2 indices mid-turn
      scores: {},                  // { userId: number }
      currentTurn: userId,
      phase: "waiting",            // waiting | playing | over
      players: [userId],
    };

    await redis.set(stateKey, JSON.stringify(state), "EX", 86400);
  });

  socket.on("memory:join", async ({ roomId, userId }) => {
    if (!roomId || !userId) return;
    socket.join(roomId);
    console.log("🧠 memory:join", { roomId, userId });

    const stateKey = `game:${roomId}:memory`;
    const raw = await redis.get(stateKey);
    let state;
    if (!raw) {
      // Race-proof: sometimes the client emits `join` immediately after `start`.
      // If `start` hasn't saved yet, bootstrap the room here.
      const deck = generateDeck(8);
      state = {
        deck,
        revealed: Array(16).fill(false),
        flipped: [],
        scores: { [userId]: 0 },
        currentTurn: userId,
        phase: "waiting",
        players: [userId],
      };
      await redis.set(stateKey, JSON.stringify(state), "EX", 86400);
    } else {
      state = JSON.parse(raw);
    }

    if (!state.players.includes(userId)) {
      state.players.push(userId);
      state.scores[userId] = 0;
    }

    // Recover from stale/invalid redis state caused by refreshes or extra tabs.
    // Symptoms: currentTurn belongs to a user that is no longer participating,
    // or players length drifts beyond 2, leaving everyone stuck in "thinking".
    const needsReset =
      state.phase === "over" ||
      state.players.length > 2 ||
      !state.players.includes(state.currentTurn) ||
      // Same reasoning as in memory:start: avoid stuck mid-check turns.
      (Array.isArray(state.flipped) && state.flipped.length >= 2);

    if (needsReset) {
      const players2 = state.players.slice(-2);
      const deck = generateDeck(8);

      state = {
        deck,
        revealed: Array(16).fill(false),
        flipped: [],
        scores: {},
        currentTurn: players2[0] ?? userId,
        phase: players2.length === 2 ? "playing" : "waiting",
        players: players2,
      };

      players2.forEach(p => { state.scores[p] = 0; });
    } else if (state.players.length === 2 && state.phase === "waiting") {
      state.phase = "playing";
      // Initialize scores for both players
      state.players.forEach(p => { state.scores[p] = state.scores[p] ?? 0; });
    }

    console.log("🧠 memory:join stateUpdate", {
      phase: state.phase,
      players: state.players,
      currentTurn: state.currentTurn,
      flippedLen: state.flipped?.length,
    });
    await redis.set(stateKey, JSON.stringify(state), "EX", 86400);

    // Send board WITHOUT card values — only revealed status
    const clientState = buildClientState(state, userId);
    io.to(roomId).emit("memory:stateUpdate", clientState);
  });

  socket.on("memory:flip", async ({ roomId, userId, index }) => {
    const stateKey = `game:${roomId}:memory`;
    const raw = await redis.get(stateKey);
    if (!raw) return;

    const state = JSON.parse(raw);

    // ── Guards ──────────────────────────────────────────────────────────────
    console.log("🧠 memory:flip", { roomId, userId, index, phase: state.phase, currentTurn: state.currentTurn, flippedLen: state.flipped?.length });
    if (state.phase !== "playing")           return;
    if (state.currentTurn !== userId)        return;
    if (state.revealed[index])               return; // already matched
    if (state.flipped.includes(index))       return; // already face-up
    if (state.flipped.length >= 2)           return; // waiting for hide delay

    // ── Flip the card ───────────────────────────────────────────────────────
    state.flipped.push(index);

    await redis.set(stateKey, JSON.stringify(state), "EX", 86400);

    // Broadcast flip to both players (with the card value now revealed)
    io.to(roomId).emit("memory:cardFlipped", {
      index,
      value: state.deck[index],
      flipped: state.flipped,
    });

    // ── Two cards face up — check for match ─────────────────────────────────
    if (state.flipped.length === 2) {
      const [a, b] = state.flipped;
      const isMatch = state.deck[a] === state.deck[b];

      if (isMatch) {
        state.revealed[a] = true;
        state.revealed[b] = true;
        state.scores[userId] = (state.scores[userId] ?? 0) + 1;
        state.flipped = [];
        // Player keeps their turn on a match

        const totalPairs = state.deck.length / 2;
        const matchedPairs = state.revealed.filter(Boolean).length / 2;
        const isOver = matchedPairs === totalPairs;

        await redis.set(stateKey, JSON.stringify(state), "EX", 86400);

        io.to(roomId).emit("memory:match", {
          indices: [a, b],
          value: state.deck[a],
          scores: state.scores,
          currentTurn: state.currentTurn,
        });

        if (isOver) {
          state.phase = "over";
          await redis.set(stateKey, JSON.stringify(state), "EX", 86400);

          const winner = determineWinner(state.scores);
          io.to(roomId).emit("memory:gameOver", { scores: state.scores, winner });

        //  await saveGameResult(roomId, state, winner);
        }

      } else {
        // No match — hide after delay, switch turn
        const nextTurn = state.players.find(p => p !== userId);
        state.currentTurn = nextTurn;

        // Don't clear flipped yet — wait for the delay
        await redis.set(stateKey, JSON.stringify(state), "EX", 86400);

        setTimeout(async () => {
          const raw2 = await redis.get(stateKey);
          if (!raw2) return;
          const state2 = JSON.parse(raw2);
          state2.flipped = [];
          await redis.set(stateKey, JSON.stringify(state2), "EX", 86400);

          io.to(roomId).emit("memory:noMatch", {
            indices: [a, b],
            scores: state2.scores,
            currentTurn: state2.currentTurn,
          });
        }, FLIP_HIDE_DELAY);
      }
    }
  });
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function buildClientState(state, userId) {
  return {
    // Never expose deck values — client only knows what's revealed
    cardCount: state.deck.length,
    revealed: state.revealed,
    flipped: state.flipped,
    scores: state.scores,
    currentTurn: state.currentTurn,
    phase: state.phase,
    players: state.players,
  };
}

function determineWinner(scores) {
  const [p1, p2] = Object.entries(scores);
  if (p1[1] === p2[1]) return "draw";
  return p1[1] > p2[1] ? p1[0] : p2[0];
}

async function saveGameResult(roomId, state, winner) {
  const [user1Id, user2Id] = state.players;
  await supabase.from("games_history").insert({
    game_id: roomId,
    user1_id: user1Id,
    user2_id: user2Id,
    game_type: "memory",
    winner: winner === "draw" ? null : winner,
    score1: state.scores[user1Id],
    score2: state.scores[user2Id],
  });
}

module.exports = { registerMemoryHandlers };