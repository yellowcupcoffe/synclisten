import { useState } from "react";
import LobbyScreen from "./screens/LobbyScreen";
import RoomScreen from "./screens/RoomScreen";

export default function App() {
  const [screen, setScreen] = useState("lobby"); // 'lobby' | 'room'
  const [userName, setUserName] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [initialRoomState, setInitialRoomState] = useState(null);

  const handleJoinedRoom = (name, code, state = null, joinedAccessCode = "") => {
    setUserName(name);
    setRoomCode(code);
    setAccessCode(joinedAccessCode);
    setInitialRoomState(state);
    setScreen("room");
  };

  const handleLeaveRoom = () => {
    setScreen("lobby");
    setRoomCode("");
    setAccessCode("");
    setInitialRoomState(null);
  };

  if (screen === "room" && roomCode) {
    return (
      <RoomScreen
        userName={userName}
        roomCode={roomCode}
        accessCode={accessCode}
        initialRoomState={initialRoomState}
        onLeave={handleLeaveRoom}
      />
    );
  }

  return <LobbyScreen onJoined={handleJoinedRoom} />;
}
