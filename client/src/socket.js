import { io } from "socket.io-client";

// Support both VITE_SERVER_URL (documented in README) and VITE_API_URL
export const SERVER_URL =
  import.meta.env.VITE_SERVER_URL ||
  import.meta.env.VITE_API_URL ||
  "http://localhost:3001";

// Stable per-browser client id so reconnects keep identity & chat alignment
export function getClientId() {
  const key = "synclisten_client_id";
  try {
    let id = sessionStorage.getItem(key);
    if (!id) {
      id = `c-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      sessionStorage.setItem(key, id);
    }
    return id;
  } catch {
    return `c-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }
}

const socket = io(SERVER_URL, {
  autoConnect: true,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  timeout: 20000, // Generous for Render free-tier cold starts
  transports: ["websocket", "polling"],
});

socket.on("connect", () => {
  console.log("✦ Connected to SyncListen server:", socket.id);
});

socket.on("disconnect", (reason) => {
  console.log("✦ Disconnected:", reason);
});

socket.on("connect_error", (err) => {
  console.warn("✦ Connection error:", err.message);
});

export default socket;
