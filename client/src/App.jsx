import { useState } from "react";
import LobbyScreen from "./screens/LobbyScreen";
import RoomScreen from "./screens/RoomScreen";

export default function App() {
  const [screen, setScreen] = useState("lobby"); // 'lobby' | 'room'
  const [userName, setUserName] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [initialRoomState, setInitialRoomState] = useState(null);

  const handleJoinedRoom = (name, code, state = null) => {
    setUserName(name);
    setRoomCode(code);
    setInitialRoomState(state);
    setScreen("room");
  };

  const handleLeaveRoom = () => {
    setScreen("lobby");
    setRoomCode("");
    setInitialRoomState(null);
  };

  if (screen === "room" && roomCode) {
    return (
      <RoomScreen
        userName={userName}
        roomCode={roomCode}
        initialRoomState={initialRoomState}
        onLeave={handleLeaveRoom}
      />
    );
  }

  return <LobbyScreen onJoined={handleJoinedRoom} />;
}
