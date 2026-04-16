import { useState, useEffect, useRef, useCallback } from "react";
import { io } from "socket.io-client";

const socket = io("http://localhost:5000", { autoConnect: false });

const HIDE_DELAY = 1000;

export default function MemoryGame({ roomId, userId, opponentId }) {
  const [cardCount, setCardCount]     = useState(16);
  const [revealed, setRevealed]       = useState(Array(16).fill(false));
  const [faceUp, setFaceUp]           = useState({});    // { index: value }
  const [pending, setPending]         = useState([]);    // indices mid-check
  const [scores, setScores]           = useState({ [userId]: 0 });
  const [currentTurn, setCurrentTurn] = useState(null);
  const [phase, setPhase]             = useState("waiting");
  const [winner, setWinner]           = useState(null);
  const [noMatchAnim, setNoMatchAnim] = useState([]); // indices to shake
  const [players, setPlayers]         = useState([]); // real socket userIds in this room

  const lockRef = useRef(false); // prevent clicks during hide-delay window

  // ── Connect + join ────────────────────────────────────────────────────────
  useEffect(() => {
    socket.connect();
    socket.on("connect", () => {
      socket.emit("memory:start", { roomId, userId });
      socket.emit("memory:join",  { roomId, userId });
    });
    return () => { socket.disconnect(); };
  }, [roomId, userId]);

  // ── Socket event listeners ────────────────────────────────────────────────
  useEffect(() => {
    socket.on("memory:stateUpdate", (state) => {
      setCardCount(state.cardCount);
      setRevealed(state.revealed);
      setScores(state.scores);
      setCurrentTurn(state.currentTurn);
      setPhase(state.phase);
      setPlayers(state.players ?? []);
    });

    // A single card was flipped — show its value immediately on both clients
    socket.on("memory:cardFlipped", ({ index, value, flipped }) => {
      setFaceUp(prev => ({ ...prev, [index]: value }));
      setPending(flipped);
      if (flipped.length === 2) {
        lockRef.current = true; // lock until noMatch or match resolves
      }
    });

    // Match confirmed — keep cards face up permanently
    socket.on("memory:match", ({ indices, value, scores, currentTurn }) => {
      setRevealed(prev => {
        const next = [...prev];
        indices.forEach(i => { next[i] = true; });
        return next;
      });
      setPending([]);
      setScores(scores);
      setCurrentTurn(currentTurn);
      lockRef.current = false;
    });

    // No match — animate shake, then hide after delay
    socket.on("memory:noMatch", ({ indices, scores, currentTurn }) => {
      setNoMatchAnim(indices);
      setTimeout(() => {
        setFaceUp(prev => {
          const next = { ...prev };
          indices.forEach(i => delete next[i]);
          return next;
        });
        setPending([]);
        setNoMatchAnim([]);
        setScores(scores);
        setCurrentTurn(currentTurn);
        lockRef.current = false;
      }, HIDE_DELAY);
    });

    socket.on("memory:gameOver", ({ scores, winner }) => {
      setScores(scores);
      setWinner(winner);
      setPhase("over");
    });

    return () => {
      socket.off("memory:stateUpdate");
      socket.off("memory:cardFlipped");
      socket.off("memory:match");
      socket.off("memory:noMatch");
      socket.off("memory:gameOver");
    };
  }, [roomId, userId]);

  // ── Click handler ─────────────────────────────────────────────────────────
  const handleCardClick = useCallback((index) => {
    if (lockRef.current)             return; // mid-check delay
    if (phase !== "playing")         return;
    if (currentTurn !== userId)      return;
    if (revealed[index])             return;
    if (faceUp[index] !== undefined) return;
    if (pending.length >= 2)         return;

    socket.emit("memory:flip", { roomId, userId, index });
  }, [phase, currentTurn, userId, revealed, faceUp, pending, roomId]);

  // ── Derived ───────────────────────────────────────────────────────────────
  const isMyTurn    = currentTurn === userId;
  const resolvedOpponentId = players.find((p) => p !== userId) ?? opponentId;
  const myScore     = scores[userId]     ?? 0;
  const oppScore    = scores[resolvedOpponentId] ?? 0;
  const totalPairs  = cardCount / 2;
  const matchedPairs = revealed.filter(Boolean).length / 2;
  const progress    = totalPairs > 0 ? matchedPairs / totalPairs : 0;

  const statusText = {
    waiting:  "Waiting for opponent…",
    playing:  isMyTurn ? "Your turn — pick a card" : "Opponent is thinking…",
    over:     winner === "draw"
                ? "Draw! Well played."
                : winner === userId
                  ? "You win! 🎉"
                  : "Opponent wins!",
  }[phase] ?? "";

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div style={s.wrapper}>
      {/* Score header */}
      <div style={s.header}>
        <ScoreChip label="You" score={myScore} active={isMyTurn && phase === "playing"} />
        <ProgressRing progress={progress} matched={matchedPairs} total={totalPairs} />
        <ScoreChip label="Opponent" score={oppScore} active={!isMyTurn && phase === "playing"} flip />
      </div>

      {/* Status */}
      <div style={s.status(phase, isMyTurn)}>{statusText}</div>

      {/* Board */}
      <div style={s.board(cardCount)}>
        {Array.from({ length: cardCount }, (_, i) => {
          const isRevealed = revealed[i];
          const isFaceUp   = faceUp[i] !== undefined;
          const isShaking  = noMatchAnim.includes(i);
          const clickable  = phase === "playing" && isMyTurn && !isRevealed && !isFaceUp && !lockRef.current;

          return (
            <Card
              key={i}
              value={faceUp[i]}
              isRevealed={isRevealed}
              isFaceUp={isFaceUp}
              isShaking={isShaking}
              clickable={clickable}
              onClick={() => handleCardClick(i)}
            />
          );
        })}
      </div>

      {/* Game over actions */}
      {phase === "over" && (
        <div style={s.actions}>
          <button
            onClick={() => {
              // reset memory server state and re-join to fetch fresh `memory:stateUpdate`
              lockRef.current = false;
              setFaceUp({});
              setPending([]);
              setNoMatchAnim([]);
              setWinner(null);
              setPhase("waiting");

              socket.emit("memory:start", { roomId, userId });
              socket.emit("memory:join", { roomId, userId });
            }}
            style={s.btn("primary")}
          >
            Play again
          </button>
          <button onClick={() => socket.emit("leaveRoom", { roomId, userId })} style={s.btn("secondary")}>
            Back to video
          </button>
        </div>
      )}

      {/* Flip animation keyframes */}
      <style>{`
        @keyframes flipIn {
          0%   { transform: rotateY(90deg); opacity: 0; }
          100% { transform: rotateY(0deg);  opacity: 1; }
        }
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          25%       { transform: translateX(-4px); }
          75%       { transform: translateX(4px); }
        }
        @keyframes matchPop {
          0%   { transform: scale(1); }
          50%  { transform: scale(1.12); }
          100% { transform: scale(1); }
        }
      `}</style>
    </div>
  );
}

// ── Card sub-component ────────────────────────────────────────────────────────
function Card({ value, isRevealed, isFaceUp, isShaking, clickable, onClick }) {
  const showFace = isRevealed || isFaceUp;

  const animation = isShaking
    ? "shake 0.4s ease"
    : isRevealed
      ? "matchPop 0.3s ease"
      : isFaceUp
        ? "flipIn 0.2s ease"
        : "none";

  return (
    <button
      onClick={onClick}
      disabled={!clickable}
      style={{
        ...s.card,
        background: isRevealed ? "#ECFDF5" : isFaceUp ? "#EFF6FF" : "#F3F4F6",
        borderColor: isRevealed ? "#6EE7B7" : isFaceUp ? "#BFDBFE" : "#E5E7EB",
        cursor: clickable ? "pointer" : "default",
        animation,
      }}
    >
      {showFace
        ? <span style={{ fontSize: 28, lineHeight: 1 }}>{value}</span>
        : <span style={s.cardBack}>?</span>
      }
    </button>
  );
}

// ── Progress ring ─────────────────────────────────────────────────────────────
function ProgressRing({ progress, matched, total }) {
  const r = 22;
  const circ = 2 * Math.PI * r;
  const dash = circ * (1 - progress);

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
      <svg width={56} height={56}>
        <circle cx={28} cy={28} r={r} fill="none" stroke="#E5E7EB" strokeWidth={4} />
        <circle
          cx={28} cy={28} r={r}
          fill="none"
          stroke="#10B981"
          strokeWidth={4}
          strokeDasharray={circ}
          strokeDashoffset={dash}
          strokeLinecap="round"
          transform="rotate(-90 28 28)"
          style={{ transition: "stroke-dashoffset 0.4s ease" }}
        />
        <text x={28} y={33} textAnchor="middle" fontSize={13} fontWeight={600} fill="#111827">
          {matched}/{total}
        </text>
      </svg>
      <span style={{ fontSize: 10, color: "#9CA3AF" }}>pairs</span>
    </div>
  );
}

// ── Score chip ────────────────────────────────────────────────────────────────
function ScoreChip({ label, score, active, flip }) {
  return (
    <div style={{
      display: "flex", flexDirection: flip ? "row-reverse" : "row",
      alignItems: "center", gap: 8,
    }}>
      <div style={{
        width: 36, height: 36, borderRadius: "50%",
        background: active ? "#EFF6FF" : "#F3F4F6",
        border: `2px solid ${active ? "#93C5FD" : "transparent"}`,
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 11, fontWeight: 600,
        color: active ? "#1D4ED8" : "#6B7280",
        transition: "all 0.2s",
      }}>
        {score}
      </div>
      <span style={{ fontSize: 12, color: "#6B7280" }}>{label}</span>
    </div>
  );
}

// ── Style tokens ──────────────────────────────────────────────────────────────
const s = {
  wrapper: {
    display: "flex", flexDirection: "column", alignItems: "center",
    gap: 16, padding: "20px 12px", fontFamily: "system-ui, sans-serif",
    userSelect: "none",
  },
  header: {
    display: "flex", alignItems: "center",
    justifyContent: "space-between", width: "100%", maxWidth: 360,
  },
  status: (phase, isMyTurn) => ({
    fontSize: 13, fontWeight: 500,
    padding: "6px 16px", borderRadius: 20,
    background:
      phase === "over"    ? "#F0FDF4" :
      isMyTurn            ? "#EFF6FF" : "#F9FAFB",
    color:
      phase === "over"    ? "#15803D" :
      isMyTurn            ? "#1D4ED8" : "#9CA3AF",
    border: "0.5px solid",
    borderColor:
      phase === "over"    ? "#BBF7D0" :
      isMyTurn            ? "#BFDBFE" : "#E5E7EB",
    transition: "all 0.2s",
  }),
  board: (count) => ({
    display: "grid",
    gridTemplateColumns: `repeat(${count <= 16 ? 4 : 5}, 72px)`,
    gap: 8,
  }),
  card: {
    width: 72, height: 72,
    borderRadius: 10,
    border: "0.5px solid",
    display: "flex", alignItems: "center", justifyContent: "center",
    outline: "none", transition: "background 0.2s, border-color 0.2s",
  },
  cardBack: {
    fontSize: 20, color: "#D1D5DB", fontWeight: 700,
  },
  actions: {
    display: "flex", gap: 10, marginTop: 4,
  },
  btn: (v) => ({
    padding: "9px 22px", borderRadius: 8, fontSize: 14, fontWeight: 500,
    cursor: "pointer", border: "0.5px solid", transition: "all 0.15s",
    ...(v === "primary"
      ? { background: "#4F46E5", color: "#fff", borderColor: "#4338CA" }
      : { background: "#fff", color: "#374151", borderColor: "#E5E7EB" }),
  }),
};