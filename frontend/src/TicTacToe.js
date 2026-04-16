import { useState, useEffect, useCallback } from "react";
import { io } from "socket.io-client";

//const socket = io("http://localhost:5000", { autoConnect: false });
//const socket = io("http://localhost:5000");
const WINNING_LINES = [
  [0,1,2],[3,4,5],[6,7,8], // rows
  [0,3,6],[1,4,7],[2,5,8], // cols
  [0,4,8],[2,4,6],          // diagonals
];

function getWinningCells(board, winner) {
  if (!winner) return [];
  for (const line of WINNING_LINES) {
    if (line.every(i => board[i] === winner)) return line;
  }
  return [];
}

export default function TicTacToe({ roomId, userId }) {
  const [socket, setSocket] = useState(null);

  const [board, setBoard] = useState(Array(9).fill(null));
  const [mySymbol, setMySymbol] = useState(null);
  const [currentTurn, setCurrentTurn] = useState(null);
  const [winner, setWinner] = useState(null);
  const [winCells, setWinCells] = useState([]);
  const [status, setStatus] = useState("connecting");
  const [errorMessage, setErrorMessage] = useState("");
  const [scores, setScores] = useState({ me: 0, opponent: 0 });

  // rest of your useEffects here...

  // ── Connect, subscribe events, and join room once per mount ───────────────
  useEffect(() => {
    const newSocket = io("http://localhost:5000", {
      transports: ["websocket"],
    });

    const handleConnect = () => {
      console.log("✅ Connected:", newSocket.id);
      setErrorMessage("");
      setStatus("waiting");
      newSocket.emit("joinRoom", { roomId, userId });
    };

    const handleGameStart = ({ board, currentTurn, symbols }) => {
      console.log("🎮 Game started");
      setErrorMessage("");
      setStatus("playing");
      setBoard(board);
      setCurrentTurn(currentTurn);
      setMySymbol(symbols[userId]);
      setWinner(null);
      setWinCells([]);
    };

    const handleMoveUpdate = ({ board, currentTurn }) => {
      setBoard(board);
      setCurrentTurn(currentTurn);
    };

    const handleGameError = (message) => {
      console.error("Game error:", message);
      setErrorMessage(message || "Something went wrong");
      setStatus("waiting");
    };

    const handleDisconnect = () => {
      setStatus("disconnected");
    };

    const handleGameOver = ({ board, winner, draw }) => {
      setBoard(board);
      setWinner(winner);
      setWinCells(draw ? [] : getWinningCells(board, winner));
      if (winner === userId) {
        setScores((prev) => ({ ...prev, me: prev.me + 1 }));
      } else if (winner && winner !== "draw") {
        setScores((prev) => ({ ...prev, opponent: prev.opponent + 1 }));
      }
      setStatus("over");
    };

    newSocket.on("connect", handleConnect);
    newSocket.on("gameStart", handleGameStart);
    newSocket.on("moveUpdate", handleMoveUpdate);
    newSocket.on("gameError", handleGameError);
    newSocket.on("disconnect", handleDisconnect);
    newSocket.on("gameOver", handleGameOver);

    setSocket(newSocket);

    return () => {
      newSocket.off("connect", handleConnect);
      newSocket.off("gameStart", handleGameStart);
      newSocket.off("moveUpdate", handleMoveUpdate);
      newSocket.off("gameError", handleGameError);
      newSocket.off("disconnect", handleDisconnect);
      newSocket.off("gameOver", handleGameOver);
      newSocket.disconnect();
      setSocket(null);
    };
  }, [roomId, userId]);

  // ── Actions ──────────────────────────────────────────────────────────────
  const handleCellClick = useCallback((index) => {
    if (
      status !== "playing"  ||
      board[index] !== null ||
      currentTurn !== userId
    ) return;

    if (!socket) return;
    socket.emit("makeMove", { roomId, userId, position: index });
  }, [status, board, currentTurn, userId, roomId, socket]);

  const handlePlayAgain = () => {
    if (!socket) return;
    socket.emit("resetGame", { roomId });
  };

  // ── Derived UI state ─────────────────────────────────────────────────────
  const isMyTurn = currentTurn === userId;

  const statusText = {
    connecting:   "Connecting…",
    waiting:      errorMessage || "Waiting for opponent…",
    playing:      isMyTurn ? "Your turn" : "Opponent's turn",
    over:         winner === "draw"
                    ? "It's a draw!"
                    : winner === userId
                      ? "You win! 🎉"
                      : "Opponent wins",
    abandoned:    "Opponent disconnected",
    disconnected: "Connection lost",
  }[status] ?? "";

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div style={styles.wrapper}>
      {/* Header */}
      <div style={styles.header}>
        <div style={styles.playerChip(true)}>
          You ({mySymbol ?? "?"})
          <span style={styles.score}>{scores.me}</span>
        </div>
        <div style={styles.vsLabel}>vs</div>
        <div style={styles.playerChip(false)}>
          Opponent ({mySymbol ? (mySymbol === "X" ? "O" : "X") : "?"})
          <span style={styles.score}>{scores.opponent}</span>
        </div>
      </div>

      {/* Status bar */}
      <div style={styles.statusBar(status, isMyTurn)}>
        {statusText}
      </div>

      {/* Board */}
      <div style={styles.board}>
        {board.map((cell, i) => {
          const isWinCell = winCells.includes(i);
          const clickable = status === "playing" && !cell && isMyTurn;
          return (
            <button
              key={i}
              onClick={() => handleCellClick(i)}
              style={styles.cell(cell, isWinCell, clickable)}
              disabled={!clickable}
            >
              {cell && (
                <span style={styles.symbol(cell, isWinCell)}>
                  {cell}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Post-game actions */}
      {(status === "over" || status === "abandoned") && (
        <div style={styles.actions}>
          <button onClick={handlePlayAgain} style={styles.btn("primary")}>
            Play again
          </button>
          <button
            onClick={() => socket.emit("leaveRoom", { roomId })}
            style={styles.btn("secondary")}
          >
            Back to video
          </button>
        </div>
      )}
    </div>
  );
}


// ── Styles ─────────────────────────────────────────────────────────────────
const styles = {
  wrapper: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 20,
    padding: "24px 16px",
    fontFamily: "system-ui, sans-serif",
    userSelect: "none",
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: 16,
    width: "100%",
    justifyContent: "center",
  },
  playerChip: (isMe) => ({
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 13,
    fontWeight: 500,
    padding: "6px 12px",
    borderRadius: 20,
    background: isMe ? "#EEF2FF" : "#F3F4F6",
    color: isMe ? "#4338CA" : "#374151",
  }),
  score: {
    fontSize: 15,
    fontWeight: 700,
    minWidth: 18,
    textAlign: "center",
  },
  vsLabel: {
    fontSize: 12,
    color: "#9CA3AF",
    fontWeight: 500,
  },
  statusBar: (status, isMyTurn) => ({
    fontSize: 14,
    fontWeight: 500,
    padding: "8px 20px",
    borderRadius: 8,
    background:
      status === "over" ? "#F0FDF4" :
      status === "playing" && isMyTurn ? "#EFF6FF" :
      "#F9FAFB",
    color:
      status === "over" ? "#15803D" :
      status === "playing" && isMyTurn ? "#1D4ED8" :
      "#6B7280",
    border: "0.5px solid",
    borderColor:
      status === "over" ? "#BBF7D0" :
      status === "playing" && isMyTurn ? "#BFDBFE" :
      "#E5E7EB",
    transition: "all 0.2s",
  }),
  board: {
    display: "grid",
    gridTemplateColumns: "repeat(3, 96px)",
    gridTemplateRows: "repeat(3, 96px)",
    gap: 8,
  },
  cell: (cell, isWinCell, clickable) => ({
    width: 96,
    height: 96,
    borderRadius: 12,
    border: "0.5px solid",
    borderColor: isWinCell ? "#6EE7B7" : "#E5E7EB",
    background: isWinCell ? "#ECFDF5" : "#FFFFFF",
    cursor: clickable ? "pointer" : "default",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    transition: "background 0.15s, border-color 0.15s, transform 0.1s",
    transform: clickable ? "scale(1)" : "scale(1)",
    outline: "none",
    ...(clickable && {
      ":hover": { background: "#F0F9FF", borderColor: "#93C5FD" },
    }),
  }),
  symbol: (cell, isWinCell) => ({
    fontSize: 36,
    fontWeight: 700,
    color:
      isWinCell ? "#059669" :
      cell === "X" ? "#4F46E5" :
      "#DC2626",
    lineHeight: 1,
    animation: "popIn 0.15s ease-out",
  }),
  actions: {
    display: "flex",
    gap: 10,
    marginTop: 4,
  },
  btn: (variant) => ({
    padding: "10px 24px",
    borderRadius: 8,
    fontSize: 14,
    fontWeight: 500,
    cursor: "pointer",
    border: "0.5px solid",
    transition: "all 0.15s",
    ...(variant === "primary" ? {
      background: "#4F46E5",
      color: "#FFFFFF",
      borderColor: "#4338CA",
    } : {
      background: "#FFFFFF",
      color: "#374151",
      borderColor: "#E5E7EB",
    }),
  }),
};