import { useMemo } from "react";
import TicTacToe from "./TicTacToe";

function App() {
  // Stable for this tab's React lifecycle, unique across tabs.
  const userId = useMemo(
    () => "player_" + Math.random().toString(36).substring(2, 10),
    []
  );

  return (
    <TicTacToe
      roomId="room1"
      userId={userId}
      opponentId="opponent"
    />
  );
}

export default App;
/*import MemoryGame from "./MemoryGame";

function App() {
  const userId = useMemo(
    () => "player_" + Math.random().toString(36).substring(2, 10),
    []
  );

  return (
    <MemoryGame
      roomId="room1"
      userId={userId}
      opponentId="opponent"
    />
  );
}

export default App;*/