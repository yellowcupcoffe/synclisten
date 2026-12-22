const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");

// ─── Config ────────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
const ACCESS_CODE = process.env.ACCESS_CODE || ""; // Optional server-level passcode
const MAX_ROOMS = 50;
const MAX_MESSAGES = 150;
const EMPTY_ROOM_TTL_MS = 5 * 60 * 1000; // 5 minute grace period for reconnects

const app = express();
app.use(cors());
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
  pingInterval: 15000,
  pingTimeout: 30000,
  transports: ["websocket", "polling"],
});

// ─── Room Code Generation ──────────────────────────────────────
const WORDS = [
  "ROSE", "LUNA", "STAR", "MOON", "LOVE", "DREAM", "GLOW", "DUSK",
  "DAWN", "BLISS", "FAWN", "SAGE", "IRIS", "EMBER", "PEARL", "CORAL",
  "HAVEN", "BLOOM", "MAPLE", "CLOUD", "OCEAN", "BREEZE", "WILLOW",
  "HONEY", "FLAME", "SPARK", "VELVET", "AURORA", "FROST", "VIOLET",
  "INDIE", "LYRIC", "MUSE", "PETAL", "SILK", "ECHO", "NOVA", "OPAL",
  "RAIN", "SOLAR", "HAZE", "DUNE", "CEDAR", "LARK", "FERN", "WREN",
];

function generateRoomCode() {
  const word = WORDS[Math.floor(Math.random() * WORDS.length)];
  const num = String(Math.floor(1000 + Math.random() * 9000));
  return `${word}-${num}`;
}

// ─── In-Memory State ───────────────────────────────────────────
// Map<roomCode, RoomState>
const rooms = new Map();
// Map<roomCode, Timeout>
const cleanupTimers = new Map();

function createRoom(code) {
  return {
    code,
    users: [], // [{ socketId, name, clientId }]
    queue: [],
    currentIndex: -1,
    isPlaying: false,
    hasEnded: false,
    currentTime: 0,
    lastSyncAt: Date.now(),
    trackVersion: 0, // Increments on every explicit track load / replay
    lastTransitionAt: 0, // Debounce double song-ended events
    messages: [],
  };
}

function clearCleanupTimer(roomCode) {
  const existing = cleanupTimers.get(roomCode);
  if (existing) {
    clearTimeout(existing);
    cleanupTimers.delete(roomCode);
  }
}

function scheduleCleanup(roomCode) {
  clearCleanupTimer(roomCode);
  const timer = setTimeout(() => {
    const r = rooms.get(roomCode);
    if (r && r.users.length === 0) {
      rooms.delete(roomCode);
      cleanupTimers.delete(roomCode);
      console.log(`✦ Room ${roomCode} cleaned up (empty)`);
    }
  }, EMPTY_ROOM_TTL_MS);
  cleanupTimers.set(roomCode, timer);
}

// ─── Helper: compute estimated current time ────────────────────
function getEstimatedTime(room) {
  if (!room.isPlaying) return room.currentTime;
  const elapsed = (Date.now() - room.lastSyncAt) / 1000;
  return Math.max(0, room.currentTime + elapsed);
}

// ─── Helper: serialize & broadcast room state ──────────────────
function serializeRoomState(room) {
  return {
    code: room.code,
    users: room.users.map((u) => ({
      name: u.name,
      id: u.socketId,
      clientId: u.clientId || u.socketId,
    })),
    queue: room.queue,
    currentIndex: room.currentIndex,
    isPlaying: room.isPlaying,
    hasEnded: room.hasEnded,
    trackVersion: room.trackVersion,
    currentTime: getEstimatedTime(room),
    currentSong:
      room.currentIndex >= 0 && room.currentIndex < room.queue.length
        ? room.queue[room.currentIndex]
        : null,
    messages: room.messages,
  };
}

function broadcastRoomState(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return;
  io.to(roomCode).emit("room-state", serializeRoomState(room));
}

function pushSystemMessage(room, text) {
  const msg = {
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-sys`,
    sender: "system",
    senderId: "system",
    clientId: "system",
    text,
    timestamp: Date.now(),
    type: "system",
  };
  room.messages.push(msg);
  if (room.messages.length > MAX_MESSAGES) {
    room.messages = room.messages.slice(-MAX_MESSAGES);
  }
  io.to(room.code).emit("new-message", msg);
}

// ─── Helper: find room by socket ───────────────────────────────
function findRoomBySocket(socketId) {
  for (const [, room] of rooms) {
    if (room.users.some((u) => u.socketId === socketId)) {
      return room;
    }
  }
  return null;
}

// ─── Helper: normalize access code check ───────────────────────
function isAccessCodeValid(accessCode) {
  if (!ACCESS_CODE) return true;
  return String(accessCode || "").trim() === ACCESS_CODE.trim();
}

// ─── YouTube oEmbed proxy ──────────────────────────────────────
app.get("/api/oembed", async (req, res) => {
  const { url, videoId } = req.query;
  const youtubeUrl =
    url || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : "");
  if (!youtubeUrl) {
    return res.status(400).json({ error: "Missing url parameter" });
  }

  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      youtubeUrl
    )}&format=json`;
    const response = await fetch(oembedUrl);
    if (!response.ok) throw new Error("YouTube oEmbed failed");
    const data = await response.json();
    res.json(data);
  } catch {
    res.status(500).json({ error: "Failed to fetch video info" });
  }
});

// ─── Health check ──────────────────────────────────────────────
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", rooms: rooms.size, accessCodeRequired: Boolean(ACCESS_CODE) });
});

// ─── Socket.io Events ─────────────────────────────────────────
io.on("connection", (socket) => {
  console.log(`✦ Connected: ${socket.id}`);

  // ── Create room ───────────────────────────────────────────
  socket.on("create-room", ({ name, accessCode, clientId } = {}, callback) => {
    const safeName = String(name || "Guest").trim().slice(0, 32) || "Guest";
    const safeClientId = String(clientId || socket.id);

    if (!isAccessCodeValid(accessCode)) {
      return callback?.({
        success: false,
        error: "Invalid private passcode. Ask the host for the passcode.",
      });
    }
    if (rooms.size >= MAX_ROOMS) {
      return callback?.({
        success: false,
        error: "Server is busy right now. Please try again in a moment.",
      });
    }

    let code;
    do {
      code = generateRoomCode();
    } while (rooms.has(code));

    const room = createRoom(code);
    room.users.push({ socketId: socket.id, name: safeName, clientId: safeClientId });
    rooms.set(code, room);

    socket.join(code);
    console.log(`✦ Room ${code} created by "${safeName}" (${socket.id})`);

    const state = serializeRoomState(room);
    if (typeof callback === "function") {
      callback({ success: true, code, state });
    }
    broadcastRoomState(code);
  });

  // ── Join room ─────────────────────────────────────────────
  socket.on("join-room", ({ code, name, accessCode, clientId } = {}, callback) => {
    const safeName = String(name || "Guest").trim().slice(0, 32) || "Guest";
    const safeClientId = String(clientId || socket.id);

    if (!isAccessCodeValid(accessCode)) {
      return callback?.({
        success: false,
        error: "Invalid private passcode. Ask the host for the passcode.",
      });
    }

    const roomCode = String(code || "").trim().toUpperCase();
    const room = rooms.get(roomCode);

    if (!room) {
      return callback?.({
        success: false,
        error: `Room "${roomCode}" wasn't found. Double-check the code or start a new room.`,
      });
    }

    clearCleanupTimer(roomCode);

    // Allow replacing same clientId if they refreshed / reconnected
    const existingByClient = room.users.find((u) => u.clientId === safeClientId);
    if (existingByClient) {
      existingByClient.socketId = socket.id;
      existingByClient.name = safeName;
      socket.join(roomCode);
      const state = serializeRoomState(room);
      callback?.({ success: true, code: roomCode, state });
      broadcastRoomState(roomCode);
      return;
    }

    if (room.users.length >= 2) {
      return callback?.({
        success: false,
        error: "This room already has two listeners.",
      });
    }

    room.users.push({ socketId: socket.id, name: safeName, clientId: safeClientId });
    socket.join(roomCode);
    console.log(`✦ "${safeName}" joined room ${roomCode} (${socket.id})`);

    const state = serializeRoomState(room);
    if (typeof callback === "function") {
      callback({ success: true, code: roomCode, state });
    }

    io.to(roomCode).emit("user-joined", {
      name: safeName,
      id: socket.id,
      clientId: safeClientId,
    });
    pushSystemMessage(room, `${safeName} joined the room`);
    broadcastRoomState(roomCode);
  });

  // ── Rejoin room (after reconnect / ping timeout) ──────────
  socket.on("rejoin-room", ({ code, name, clientId } = {}, callback) => {
    const roomCode = String(code || "").trim().toUpperCase();
    const safeName = String(name || "Guest").trim().slice(0, 32) || "Guest";
    const safeClientId = String(clientId || socket.id);

    const room = rooms.get(roomCode);
    if (!room) {
      return callback?.({ success: false, error: "Room expired" });
    }

    clearCleanupTimer(roomCode);

    const existing = room.users.find(
      (u) => u.clientId === safeClientId || u.socketId === socket.id
    );

    if (existing) {
      existing.socketId = socket.id;
      existing.name = safeName;
    } else if (room.users.length < 2) {
      room.users.push({ socketId: socket.id, name: safeName, clientId: safeClientId });
    } else {
      return callback?.({ success: false, error: "Room is full" });
    }

    socket.join(roomCode);
    const state = serializeRoomState(room);
    callback?.({ success: true, code: roomCode, state });
    broadcastRoomState(roomCode);
  });

  // ── Get room state ────────────────────────────────────────
  socket.on("get-room-state", (_payload, callback) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return callback?.({ success: false, error: "Not in a room" });
    callback?.({ success: true, state: serializeRoomState(room) });
  });

  // ── Add song to queue ─────────────────────────────────────
  socket.on("add-song", ({ videoId, title, thumbnail, channelName, duration } = {}, callback) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return callback?.({ success: false, error: "Not connected to a room. Reconnecting…" });
    if (!videoId || typeof videoId !== "string") {
      return callback?.({ success: false, error: "Invalid YouTube link" });
    }

    const user = room.users.find((u) => u.socketId === socket.id);
    const song = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      videoId,
      title: String(title || "Untitled Song").trim() || "Untitled Song",
      thumbnail: thumbnail || "",
      channelName: channelName || "",
      addedBy: user?.name || "Guest",
      addedByClientId: user?.clientId || socket.id,
      duration: duration || 0,
    };

    room.queue.push(song);
    console.log(`✦ Song added to ${room.code}: "${song.title}" by ${song.addedBy}`);

    // Auto-start if nothing is selected, OR if previous song had already finished at the end of queue
    if (room.currentIndex === -1) {
      room.currentIndex = 0;
      room.isPlaying = true;
      room.hasEnded = false;
      room.currentTime = 0;
      room.trackVersion++;
      room.lastSyncAt = Date.now();
    } else if (room.hasEnded && room.currentIndex === room.queue.length - 2 && !room.isPlaying) {
      room.currentIndex = room.queue.length - 1;
      room.isPlaying = true;
      room.hasEnded = false;
      room.currentTime = 0;
      room.trackVersion++;
      room.lastSyncAt = Date.now();
    }

    broadcastRoomState(room.code);
    callback?.({ success: true, song, state: serializeRoomState(room) });
  });

  // ── Remove song from queue ────────────────────────────────
  socket.on("remove-song", ({ songId } = {}) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;

    const idx = room.queue.findIndex((s) => s.id === songId);
    if (idx === -1) return;

    if (idx === room.currentIndex) {
      room.queue.splice(idx, 1);
      if (room.queue.length === 0) {
        room.currentIndex = -1;
        room.isPlaying = false;
        room.hasEnded = false;
        room.currentTime = 0;
      } else {
        room.currentIndex = Math.min(idx, room.queue.length - 1);
        room.currentTime = 0;
        room.hasEnded = false;
        room.trackVersion++;
        room.lastSyncAt = Date.now();
      }
    } else {
      room.queue.splice(idx, 1);
      if (idx < room.currentIndex) {
        room.currentIndex--;
      }
    }

    broadcastRoomState(room.code);
  });

  // ── Reorder queue ─────────────────────────────────────────
  socket.on("reorder-queue", ({ fromIndex, toIndex } = {}) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;
    if (fromIndex < 0 || fromIndex >= room.queue.length) return;
    if (toIndex < 0 || toIndex >= room.queue.length) return;
    if (fromIndex === toIndex) return;

    const [moved] = room.queue.splice(fromIndex, 1);
    room.queue.splice(toIndex, 0, moved);

    if (room.currentIndex === fromIndex) {
      room.currentIndex = toIndex;
    } else if (fromIndex < room.currentIndex && toIndex >= room.currentIndex) {
      room.currentIndex--;
    } else if (fromIndex > room.currentIndex && toIndex <= room.currentIndex) {
      room.currentIndex++;
    }

    broadcastRoomState(room.code);
  });

  // ── Play ──────────────────────────────────────────────────
  socket.on("play", ({ time } = {}) => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.currentIndex < 0) return;

    if (room.hasEnded) {
      room.currentTime = 0;
      room.hasEnded = false;
      room.trackVersion++;
    } else if (typeof time === "number" && !isNaN(time)) {
      room.currentTime = Math.max(0, time);
    }

    room.isPlaying = true;
    room.lastSyncAt = Date.now();
    broadcastRoomState(room.code);
  });

  // ── Pause ─────────────────────────────────────────────────
  socket.on("pause", ({ time } = {}) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;

    room.isPlaying = false;
    if (typeof time === "number" && !isNaN(time)) {
      room.currentTime = Math.max(0, time);
    } else {
      room.currentTime = getEstimatedTime(room);
    }
    room.lastSyncAt = Date.now();
    broadcastRoomState(room.code);
  });

  // ── Seek ──────────────────────────────────────────────────
  socket.on("seek", ({ time } = {}) => {
    const room = findRoomBySocket(socket.id);
    if (!room || typeof time !== "number" || isNaN(time)) return;

    room.currentTime = Math.max(0, time);
    room.hasEnded = false;
    room.lastSyncAt = Date.now();
    broadcastRoomState(room.code);
  });

  // ── Skip (next) ───────────────────────────────────────────
  socket.on("skip", () => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.queue.length === 0) return;

    if (room.currentIndex < room.queue.length - 1) {
      room.currentIndex++;
      room.currentTime = 0;
      room.isPlaying = true;
      room.hasEnded = false;
      room.trackVersion++;
      room.lastSyncAt = Date.now();
      room.lastTransitionAt = Date.now();
    } else {
      // Loop back to first track if user manually hits Next on last song
      room.currentIndex = 0;
      room.currentTime = 0;
      room.isPlaying = true;
      room.hasEnded = false;
      room.trackVersion++;
      room.lastSyncAt = Date.now();
      room.lastTransitionAt = Date.now();
    }

    broadcastRoomState(room.code);
  });

  // ── Previous ──────────────────────────────────────────────
  socket.on("previous", () => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.queue.length === 0) return;

    const est = getEstimatedTime(room);
    if (room.currentIndex > 0 && est <= 3) {
      room.currentIndex--;
    }

    room.currentTime = 0;
    room.isPlaying = true;
    room.hasEnded = false;
    room.trackVersion++;
    room.lastSyncAt = Date.now();
    room.lastTransitionAt = Date.now();
    broadcastRoomState(room.code);
  });

  // ── Play specific song (click-to-play / replay from queue) ─
  socket.on("play-song", ({ index } = {}) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;
    if (typeof index !== "number" || index < 0 || index >= room.queue.length) return;

    // Clicking the currently playing song restarts if ended or paused, otherwise replays from start
    room.currentIndex = index;
    room.currentTime = 0;
    room.isPlaying = true;
    room.hasEnded = false;
    room.trackVersion++;
    room.lastSyncAt = Date.now();
    room.lastTransitionAt = Date.now();

    broadcastRoomState(room.code);
  });

  // ── Song ended (auto-advance with duplicate guard) ────────
  socket.on("song-ended", ({ songId, trackVersion } = {}) => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.currentIndex < 0) return;

    const current = room.queue[room.currentIndex];
    if (!current) return;

    // Guard against both clients firing song-ended for the same song
    if (songId && current.id !== songId) return;
    if (typeof trackVersion === "number" && trackVersion !== room.trackVersion) return;
    if (Date.now() - room.lastTransitionAt < 1500) return;

    room.lastTransitionAt = Date.now();

    if (room.currentIndex < room.queue.length - 1) {
      room.currentIndex++;
      room.currentTime = 0;
      room.isPlaying = true;
      room.hasEnded = false;
      room.trackVersion++;
      room.lastSyncAt = Date.now();
    } else {
      // Queue finished — mark as ended so user can tap to replay cleanly
      room.isPlaying = false;
      room.hasEnded = true;
      room.currentTime = 0;
      room.lastSyncAt = Date.now();
    }

    broadcastRoomState(room.code);
  });

  // ── Live Reactions ────────────────────────────────────────
  const ALLOWED_REACTIONS = new Set(["heart", "flame", "sparkles", "music"]);
  socket.on("send-reaction", ({ type } = {}) => {
    const room = findRoomBySocket(socket.id);
    if (!room || !ALLOWED_REACTIONS.has(type)) return;
    const user = room.users.find((u) => u.socketId === socket.id);
    io.to(room.code).emit("reaction", {
      id: `rx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      sender: user?.name || "Guest",
      senderClientId: user?.clientId || socket.id,
    });
  });

  // ── Chat: send message ────────────────────────────────────
  socket.on("send-message", ({ text } = {}, callback) => {
    const room = findRoomBySocket(socket.id);
    if (!room) {
      return callback?.({
        success: false,
        error: "Reconnecting to your room… try again in a second.",
      });
    }
    const trimmed = typeof text === "string" ? text.trim() : "";
    if (!trimmed) {
      return callback?.({ success: false, error: "Message is empty" });
    }

    const user = room.users.find((u) => u.socketId === socket.id);
    const message = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sender: user?.name || "Guest",
      senderId: socket.id,
      clientId: user?.clientId || socket.id,
      text: trimmed.slice(0, 500),
      timestamp: Date.now(),
      type: "user",
    };

    room.messages.push(message);
    if (room.messages.length > MAX_MESSAGES) {
      room.messages = room.messages.slice(-MAX_MESSAGES);
    }

    io.to(room.code).emit("new-message", message);
    callback?.({ success: true, message, state: serializeRoomState(room) });
  });

  // ── Disconnect ────────────────────────────────────────────
  socket.on("disconnect", (reason) => {
    console.log(`✦ Disconnected: ${socket.id} (${reason})`);

    const room = findRoomBySocket(socket.id);
    if (!room) return;

    const user = room.users.find((u) => u.socketId === socket.id);
    room.users = room.users.filter((u) => u.socketId !== socket.id);

    io.to(room.code).emit("user-left", {
      name: user?.name || "Guest",
      id: socket.id,
    });

    pushSystemMessage(room, `${user?.name || "Guest"} left the room`);

    if (room.users.length === 0) {
      scheduleCleanup(room.code);
    } else {
      if (room.isPlaying) {
        room.isPlaying = false;
        room.currentTime = getEstimatedTime(room);
        room.lastSyncAt = Date.now();
      }
      broadcastRoomState(room.code);
    }
  });
});

// ─── Start Server ──────────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`\n  ✦ SyncListen server running on http://localhost:${PORT}`);
  console.log(`  ✦ Private passcode: ${ACCESS_CODE ? "ENABLED" : "DISABLED (open access)"}\n`);
});
