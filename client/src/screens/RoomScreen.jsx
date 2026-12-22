import { useState, useEffect, useRef, useCallback } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Disc3,
  Flame,
  Heart,
  Link2,
  ListMusic,
  LogOut,
  MessageCircle,
  Music2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import socket, { getClientId } from "../socket";
import Player from "../components/Player";
import ChatPanel from "../components/ChatPanel";
import {
  extractVideoId,
  fetchVideoInfo,
  getThumbnail,
  formatTime,
} from "../utils/youtube";

function mergeMessages(existing, incoming) {
  const byId = new Map();
  for (const msg of existing || []) byId.set(msg.id, msg);
  for (const msg of incoming || []) byId.set(msg.id, msg);
  return Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp);
}

const REACTION_META = {
  heart: { Icon: Heart, color: "text-accent", fill: true, label: "Love this" },
  flame: { Icon: Flame, color: "text-accent-soft", fill: true, label: "Fire" },
  sparkles: { Icon: Sparkles, color: "text-[#f3d18d]", fill: false, label: "Vibe" },
  music: { Icon: Music2, color: "text-sage", fill: false, label: "Jam" },
};

export default function RoomScreen({
  userName,
  roomCode,
  initialRoomState,
  onLeave,
}) {
  const [clientId] = useState(() => getClientId());
  const [roomState, setRoomState] = useState(initialRoomState || null);
  const [sideTab, setSideTab] = useState("queue"); // desktop: 'queue' | 'chat'
  const [mobileTab, setMobileTab] = useState("playing"); // mobile: 'playing' | 'queue' | 'chat'

  const [songUrl, setSongUrl] = useState("");
  const [isAddingSong, setIsAddingSong] = useState(false);
  const [addSongError, setAddSongError] = useState("");

  const [playerTime, setPlayerTime] = useState(0);
  const [playerDuration, setPlayerDuration] = useState(0);
  const [playerError, setPlayerError] = useState("");
  const [volume, setVolume] = useState(85);
  const [muted, setMuted] = useState(false);

  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [chatMessages, setChatMessages] = useState(
    initialRoomState?.messages || []
  );
  const [unreadCount, setUnreadCount] = useState(0);
  const [connectedSocketId, setConnectedSocketId] = useState(socket.id || null);
  const [isConnected, setIsConnected] = useState(socket.connected);
  const [reactions, setReactions] = useState([]);

  const playerRef = useRef(null);
  const lastVideoKeyRef = useRef(null); // `${videoId}:${trackVersion}`
  const isLoadingVideoRef = useRef(false);
  const syncTimeoutRef = useRef(null);
  const loadFallbackRef = useRef(null);
  const pendingSendsRef = useRef([]); // [{ text, resolve, timer }]
  const roomStateRef = useRef(roomState);
  roomStateRef.current = roomState;

  const sideTabRef = useRef(sideTab);
  sideTabRef.current = sideTab;
  const mobileTabRef = useRef(mobileTab);
  mobileTabRef.current = mobileTab;

  /* ─── Derived ────────────────────────────────── */
  const currentSong = roomState?.currentSong || null;
  const queue = roomState?.queue || [];
  const users = roomState?.users || [];
  const isPlaying = Boolean(roomState?.isPlaying);
  const hasEnded = Boolean(roomState?.hasEnded);
  const currentIndex = roomState?.currentIndex ?? -1;
  const trackVersion = roomState?.trackVersion ?? 0;
  const partnerUser = users.find(
    (u) => u.clientId !== clientId && u.id !== connectedSocketId
  );

  /* ─── Track connection + automatic rejoin on reconnect ── */
  useEffect(() => {
    const handleConnect = () => {
      setIsConnected(true);
      setConnectedSocketId(socket.id);
      socket.timeout(6000).emit(
        "rejoin-room",
        { code: roomCode, name: userName, clientId },
        (err, res) => {
          if (!err && res?.success && res.state) {
            setRoomState(res.state);
            setChatMessages((prev) =>
              mergeMessages(prev, res.state.messages || [])
            );
          }
        }
      );
    };

    const handleDisconnect = () => {
      setIsConnected(false);
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);

    if (socket.connected) {
      setIsConnected(true);
      setConnectedSocketId(socket.id);
    }

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
    };
  }, [roomCode, userName, clientId]);

  /* ─── Socket room events ─────────────────────── */
  useEffect(() => {
    const handleRoomState = (state) => {
      setRoomState(state);
      if (state?.messages) {
        setChatMessages((prev) => mergeMessages(prev, state.messages));
      }
    };

    const handleNewMessage = (msg) => {
      setChatMessages((prev) => mergeMessages(prev, [msg]));

      // Also resolve pending sends if the server broadcasted the message without calling the ack callback
      if (
        msg.type === "user" &&
        (msg.clientId === clientId || msg.senderId === socket.id)
      ) {
        const idx = pendingSendsRef.current.findIndex(
          (p) => p.text === msg.text
        );
        if (idx !== -1) {
          const [pending] = pendingSendsRef.current.splice(idx, 1);
          clearTimeout(pending.timer);
          pending.resolve({ success: true, message: msg });
        }
      }

      const isDesktop = window.innerWidth >= 1024;
      const viewingChat = isDesktop
        ? sideTabRef.current === "chat"
        : mobileTabRef.current === "chat";
      if (!viewingChat && msg.type === "user" && msg.clientId !== clientId && msg.senderId !== socket.id) {
        setUnreadCount((c) => c + 1);
      }
    };

    const handleReaction = (rx) => {
      const left = 18 + Math.random() * 64;
      setReactions((prev) => [...prev.slice(-12), { ...rx, left }]);
      setTimeout(() => {
        setReactions((prev) => prev.filter((item) => item.id !== rx.id));
      }, 2400);
    };

    socket.on("room-state", handleRoomState);
    socket.on("new-message", handleNewMessage);
    socket.on("reaction", handleReaction);

    return () => {
      socket.off("room-state", handleRoomState);
      socket.off("new-message", handleNewMessage);
      socket.off("reaction", handleReaction);
    };
  }, [clientId]);

  /* ─── Initial state fetch fallback ───────────── */
  useEffect(() => {
    if (initialRoomState) {
      setRoomState(initialRoomState);
      setChatMessages((prev) =>
        mergeMessages(prev, initialRoomState.messages || [])
      );
    }
    socket.timeout(5000).emit("get-room-state", {}, (err, res) => {
      if (!err && res?.success && res.state) {
        setRoomState(res.state);
        setChatMessages((prev) =>
          mergeMessages(prev, res.state.messages || [])
        );
      }
    });
  }, [initialRoomState]);

  /* ─── Sync YouTube player with server state ──── */
  useEffect(() => {
    if (!roomState || !playerRef.current) return;

    const player = playerRef.current;
    const serverVideoId = currentSong?.videoId;
    const serverTime = roomState.currentTime || 0;
    const serverPlaying = Boolean(roomState.isPlaying);
    const videoKey = serverVideoId ? `${serverVideoId}:${trackVersion}` : null;

    if (!serverVideoId) {
      lastVideoKeyRef.current = null;
      isLoadingVideoRef.current = false;
      player.pause?.();
      setPlayerTime(0);
      setPlayerDuration(0);
      setPlayerError("");
      return;
    }

    // Track changed OR explicit replay (trackVersion bumped!)
    if (videoKey !== lastVideoKeyRef.current) {
      lastVideoKeyRef.current = videoKey;
      isLoadingVideoRef.current = true;
      setPlayerError("");
      setPlayerTime(serverTime);

      if (loadFallbackRef.current) clearTimeout(loadFallbackRef.current);
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);

      player.loadVideo(serverVideoId, serverTime);

      loadFallbackRef.current = setTimeout(() => {
        isLoadingVideoRef.current = false;
        if (roomStateRef.current?.isPlaying) {
          player.play();
        } else {
          player.pause();
        }
      }, 4500);
      return;
    }

    if (isLoadingVideoRef.current) return;

    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    syncTimeoutRef.current = setTimeout(() => {
      const localState = player.getState();
      const isLocallyPlaying = localState === 1;

      if (serverPlaying && !isLocallyPlaying && localState !== 3) {
        if (localState === 0) {
          player.seekTo(0);
        }
        player.play();
      } else if (!serverPlaying && isLocallyPlaying) {
        player.pause();
      }

      if (!hasEnded) {
        const localTime = player.getCurrentTime();
        if (Math.abs(localTime - serverTime) > 3) {
          player.seekTo(serverTime);
        }
      }
    }, 220);

    return () => {
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    };
  }, [roomState, currentSong?.videoId, trackVersion, hasEnded]);

  /* ─── Sync volume ────────────────────────────── */
  useEffect(() => {
    playerRef.current?.setVolume?.(muted ? 0 : volume);
  }, [volume, muted]);

  /* ─── Player callbacks ───────────────────────── */
  const handlePlayerReady = useCallback(() => {
    playerRef.current?.setVolume?.(muted ? 0 : volume);
    // If a song was already in roomState before YT iframe finished loading, load it now
    const st = roomStateRef.current;
    if (st?.currentSong?.videoId) {
      lastVideoKeyRef.current = null;
      setRoomState({ ...st });
    }
  }, [muted, volume]);

  const handleTimeUpdate = useCallback((time, duration) => {
    setPlayerTime(time);
    if (duration > 0) setPlayerDuration(duration);
  }, []);

  const handleSongEnded = useCallback(() => {
    const st = roomStateRef.current;
    if (!st?.currentSong) return;
    socket.emit("song-ended", {
      songId: st.currentSong.id,
      trackVersion: st.trackVersion,
    });
  }, []);

  const handlePlayerStateChange = useCallback((ytState) => {
    if (ytState === 1 || ytState === 2 || ytState === -1) {
      isLoadingVideoRef.current = false;
      if (loadFallbackRef.current) clearTimeout(loadFallbackRef.current);
    }
  }, []);

  const handlePlayerError = useCallback((code) => {
    const messages = {
      101: "This video's owner disabled embedded playback.",
      150: "This video's owner disabled embedded playback.",
      100: "This video was removed or made private.",
      2: "Invalid YouTube video ID.",
    };
    setPlayerError(
      messages[code] || "Couldn't play this track. Try another YouTube link."
    );
  }, []);

  /* ─── Actions ────────────────────────────────── */
  const handleSendMessage = useCallback(
    (text) =>
      new Promise((resolve) => {
        let settled = false;
        const entry = {
          text,
          resolve: (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(entry.timer);
            pendingSendsRef.current = pendingSendsRef.current.filter(
              (p) => p !== entry
            );
            resolve(result);
          },
          timer: null,
        };

        entry.timer = setTimeout(() => {
          entry.resolve({
            success: false,
            error: "Couldn't reach the server to deliver this note.",
          });
        }, 10000);

        pendingSendsRef.current.push(entry);

        socket.emit("send-message", { text }, (res) => {
          if (res?.success) {
            if (res.message) {
              setChatMessages((prev) => mergeMessages(prev, [res.message]));
            }
            if (res.state) setRoomState(res.state);
            entry.resolve({ success: true, message: res.message });
          } else {
            entry.resolve(
              res || { success: false, error: "Message didn't send." }
            );
          }
        });
      }),
    []
  );

  const handlePlayPause = () => {
    if (!currentSong) return;
    const ytState = playerRef.current?.getState?.();
    if (isPlaying) {
      const time = playerRef.current?.getCurrentTime?.() || 0;
      socket.emit("pause", { time });
    } else if (hasEnded || ytState === 0) {
      socket.emit("play-song", { index: currentIndex });
    } else {
      const time = playerRef.current?.getCurrentTime?.() || 0;
      socket.emit("play", { time });
    }
  };

  const handleSkip = () => socket.emit("skip");
  const handlePrevious = () => socket.emit("previous");
  const handlePlaySong = (index) => socket.emit("play-song", { index });
  const handleRemoveSong = (songId) => socket.emit("remove-song", { songId });
  const handleMoveSong = (fromIndex, toIndex) =>
    socket.emit("reorder-queue", { fromIndex, toIndex });
  const handleReaction = (type) => socket.emit("send-reaction", { type });

  const handleSeek = (e) => {
    if (!playerDuration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const time = pct * playerDuration;
    setPlayerTime(time);
    socket.emit("seek", { time });
  };

  const handleAddSong = async (e) => {
    e?.preventDefault?.();
    const url = songUrl.trim();
    if (!url || isAddingSong) return;

    const videoId = extractVideoId(url);
    if (!videoId) {
      setAddSongError("Paste a valid YouTube or youtu.be link.");
      return;
    }

    setIsAddingSong(true);
    setAddSongError("");
    try {
      const info = await fetchVideoInfo(url, videoId);
      socket.timeout(10000).emit(
        "add-song",
        {
          videoId,
          title: info?.title || "Untitled Song",
          thumbnail: info?.thumbnail || getThumbnail(videoId),
          channelName: info?.channelName || "",
          duration: 0,
        },
        (err, res) => {
          setIsAddingSong(false);
          if (err || !res?.success) {
            setAddSongError(res?.error || "Couldn't add that song. Try again.");
            return;
          }
          if (res.state) setRoomState(res.state);
          setSongUrl("");
        }
      );
    } catch {
      setIsAddingSong(false);
      setAddSongError("Couldn't add that song. Try again.");
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      /* ignore */
    }
  };

  const handleCopyInviteLink = async () => {
    try {
      const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(
        roomCode
      )}`;
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      /* ignore */
    }
  };

  const openChatDesktop = () => {
    setSideTab("chat");
    setUnreadCount(0);
  };

  const openChatMobile = () => {
    setMobileTab("chat");
    setUnreadCount(0);
  };

  const seekPct =
    playerDuration > 0 ? Math.min(100, (playerTime / playerDuration) * 100) : 0;

  /* ─── Shared Queue Content ───────────────────── */
  const renderQueuePanel = () => (
    <div className="flex flex-col h-full min-h-0">
      {/* Add URL composer */}
      <form
        onSubmit={handleAddSong}
        className="p-3.5 border-b border-border-subtle"
      >
        <div className="flex items-center gap-2 bg-bg border border-border-subtle focus-within:border-accent/55 rounded-xl pl-3.5 pr-1.5 py-1.5 transition-colors">
          <Plus className="w-4 h-4 text-ink-dim shrink-0" />
          <input
            id="add-song-input"
            type="text"
            className="flex-1 min-w-0 bg-transparent text-sm text-ink placeholder:text-ink-dim outline-none"
            placeholder="Paste a YouTube link…"
            value={songUrl}
            onChange={(e) => {
              setSongUrl(e.target.value);
              if (addSongError) setAddSongError("");
            }}
          />
          <button
            type="submit"
            disabled={isAddingSong || !songUrl.trim()}
            className="px-3.5 py-1.5 rounded-lg bg-accent hover:bg-accent-soft text-[#0d0c0e] text-xs font-semibold disabled:opacity-30 transition-colors shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            {isAddingSong ? "Adding…" : "Add"}
          </button>
        </div>
        {addSongError && (
          <p className="mt-2 px-1 text-[11px] font-medium text-danger">
            {addSongError}
          </p>
        )}
      </form>

      {/* Queue list */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
        {queue.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12">
            <div className="w-11 h-11 rounded-full bg-surface-raised border border-border-subtle flex items-center justify-center mb-3">
              <ListMusic className="w-5 h-5 text-ink-dim" strokeWidth={1.6} />
            </div>
            <p className="text-sm font-medium text-ink-muted">Queue is empty</p>
            <p className="text-xs text-ink-dim mt-1 max-w-[210px]">
              Paste any YouTube song link above to start listening together.
            </p>
          </div>
        ) : (
          queue.map((song, idx) => {
            const isCurrent = idx === currentIndex;
            const isCurrentFinished = isCurrent && hasEnded && !isPlaying;

            return (
              <div
                key={song.id}
                onClick={() => handlePlaySong(idx)}
                className={`group flex items-center gap-3 p-2.5 rounded-2xl border transition-all cursor-pointer animate-enter ${
                  isCurrent
                    ? "bg-surface-overlay border-accent/35"
                    : "bg-surface-raised/60 border-transparent hover:bg-surface-raised hover:border-border-subtle"
                }`}
              >
                {/* Thumbnail */}
                <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-bg shrink-0">
                  <img
                    src={song.thumbnail || getThumbnail(song.videoId)}
                    alt=""
                    className={`w-full h-full object-cover transition-opacity ${
                      isCurrent ? "opacity-100" : "opacity-75 group-hover:opacity-100"
                    }`}
                  />
                  {isCurrent && isPlaying && (
                    <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                      <div className="flex items-end gap-[2.5px] h-3.5">
                        {[0, 1, 2].map((i) => (
                          <div
                            key={i}
                            className="eq-bar"
                            style={{ animationDelay: `${i * 0.16}s` }}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                  {isCurrentFinished && (
                    <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                      <RotateCcw className="w-4 h-4 text-accent-soft" />
                    </div>
                  )}
                </div>

                {/* Metadata */}
                <div className="flex-1 min-w-0">
                  <p
                    className={`text-[13px] font-medium truncate ${
                      isCurrent ? "text-ink" : "text-ink/85"
                    }`}
                  >
                    {song.title || "Untitled Song"}
                  </p>
                  <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-ink-dim truncate">
                    <span className="truncate">{song.channelName || "YouTube"}</span>
                    <span>·</span>
                    <span className="shrink-0 text-ink-muted">
                      {isCurrentFinished ? "Tap to replay" : song.addedBy}
                    </span>
                  </div>
                </div>

                {/* Reorder + remove controls */}
                <div
                  className="flex items-center gap-0.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => handleMoveSong(idx, idx - 1)}
                    disabled={idx === 0}
                    className="p-1 text-ink-dim hover:text-ink disabled:opacity-20 transition-colors cursor-pointer disabled:cursor-default"
                    title="Move up"
                    aria-label="Move song up"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMoveSong(idx, idx + 1)}
                    disabled={idx === queue.length - 1}
                    className="p-1 text-ink-dim hover:text-ink disabled:opacity-20 transition-colors cursor-pointer disabled:cursor-default"
                    title="Move down"
                    aria-label="Move song down"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveSong(song.id)}
                    className="p-1 text-ink-dim hover:text-danger transition-colors cursor-pointer ml-0.5"
                    title="Remove from queue"
                    aria-label="Remove song"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh lg:h-dvh lg:overflow-hidden bg-bg text-ink flex flex-col relative">
      <div className="grain-overlay" />

      {/* Subtle ambient backdrop tinted by current track */}
      {currentSong && (
        <div
          className="pointer-events-none fixed inset-0 opacity-20 blur-[100px] scale-110 transition-all duration-1000"
          style={{
            backgroundImage: `url(${currentSong.thumbnail || getThumbnail(currentSong.videoId)})`,
            backgroundSize: "cover",
            backgroundPosition: "center",
          }}
        />
      )}
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            "radial-gradient(circle at 35% 30%, rgba(232,106,90,0.06), rgba(13,12,14,0.88) 70%)",
        }}
      />

      {/* Hidden YouTube Player */}
      <Player
        ref={playerRef}
        onReady={handlePlayerReady}
        onEnded={handleSongEnded}
        onTimeUpdate={handleTimeUpdate}
        onStateChange={handlePlayerStateChange}
        onError={handlePlayerError}
      />

      {/* ── TOP HEADER ─────────────────────────────────── */}
      <header className="relative z-20 shrink-0 h-16 px-4 sm:px-6 border-b border-border-subtle bg-bg/70 backdrop-blur-xl flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-7 h-7 rounded-full border border-accent/50 flex items-center justify-center shrink-0">
            <Disc3
              className={`w-3.5 h-3.5 text-accent ${
                isPlaying ? "vinyl-spinning" : ""
              }`}
            />
          </div>
          <span className="font-sans font-semibold text-sm tracking-tight hidden sm:inline">
            SyncListen
          </span>

          <div className="h-4 w-px bg-border-strong hidden sm:block" />

          {/* Room code copy pill */}
          <button
            onClick={handleCopyCode}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-raised hover:bg-surface-overlay border border-border-subtle text-xs font-mono text-ink-muted hover:text-ink transition-colors cursor-pointer"
            title="Copy room code"
          >
            <span>{roomCode}</span>
            {copiedCode ? (
              <Check className="w-3 h-3 text-sage" />
            ) : (
              <Copy className="w-3 h-3 text-ink-dim" />
            )}
          </button>

          {/* Share invite link pill */}
          <button
            onClick={handleCopyInviteLink}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-accent/12 hover:bg-accent/20 border border-accent/25 text-xs font-medium text-accent-soft transition-colors cursor-pointer"
            title="Copy invite link for your partner"
          >
            {copiedLink ? (
              <>
                <Check className="w-3 h-3" />
                <span className="hidden sm:inline">Link copied</span>
              </>
            ) : (
              <>
                <Link2 className="w-3 h-3" />
                <span className="hidden sm:inline">Invite</span>
              </>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {/* Live sync / connection status */}
          <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-surface-raised border border-border-subtle text-[11px] font-medium">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                !isConnected
                  ? "bg-danger animate-pulse"
                  : users.length >= 2
                    ? "bg-sage"
                    : "bg-accent-soft animate-pulse"
              }`}
            />
            <span className="text-ink-muted hidden sm:inline">
              {!isConnected
                ? "Reconnecting…"
                : partnerUser
                  ? `With ${partnerUser.name}`
                  : "Waiting for partner"}
            </span>
            <span className="text-ink-muted sm:hidden">
              {!isConnected ? "Offline" : `${users.length}/2`}
            </span>
          </div>

          <button
            onClick={onLeave}
            className="p-2 rounded-lg text-ink-dim hover:text-ink hover:bg-surface-raised transition-colors cursor-pointer"
            title="Leave room"
            aria-label="Leave room"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* ── MAIN WORKSPACE ─────────────────────────────── */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[1fr_380px]">
        {/* LEFT: Turntable / Now Playing Stage */}
        <main
          className={`flex-1 min-h-0 flex flex-col items-center justify-center px-6 py-8 pb-28 lg:pb-8 relative overflow-hidden ${
            mobileTab !== "playing" ? "hidden lg:flex" : "flex"
          }`}
        >
          {/* Floating real-time reactions */}
          <div className="pointer-events-none fixed lg:absolute inset-0 overflow-hidden z-30">
            {reactions.map((rx) => {
              const meta = REACTION_META[rx.type] || REACTION_META.heart;
              const Icon = meta.Icon;
              return (
                <div
                  key={rx.id}
                  className="reaction-float absolute bottom-24 flex flex-col items-center gap-1"
                  style={{ left: `${rx.left}%` }}
                >
                  <Icon
                    className={`w-7 h-7 ${meta.color} drop-shadow-lg`}
                    fill={meta.fill ? "currentColor" : "none"}
                  />
                </div>
              );
            })}
          </div>

          {currentSong ? (
            <div className="w-full max-w-md flex flex-col items-center text-center animate-enter">
              {/* Tactile Vinyl Turntable */}
              <div className="relative w-64 h-64 sm:w-72 sm:h-72 mb-8 flex items-center justify-center">
                <div
                  className={`w-full h-full rounded-full vinyl-disc flex items-center justify-center vinyl-spinning ${
                    !isPlaying ? "vinyl-paused" : ""
                  }`}
                >
                  <div className="w-[44%] h-[44%] rounded-full overflow-hidden border-[3px] border-bg shadow-inner relative">
                    <img
                      src={
                        currentSong.thumbnail ||
                        getThumbnail(currentSong.videoId)
                      }
                      alt={currentSong.title}
                      className="w-full h-full object-cover"
                    />
                    <div className="w-3 h-3 rounded-full bg-bg border border-white/15 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
                  </div>
                </div>
              </div>

              {/* Song info */}
              <div className="space-y-1.5 mb-6 w-full px-2">
                <h1 className="font-display text-3xl sm:text-4xl leading-tight text-ink line-clamp-2">
                  {currentSong.title || "Untitled Song"}
                </h1>
                <p className="text-sm text-ink-muted truncate">
                  {currentSong.channelName || "YouTube"}
                  <span className="mx-2 text-ink-dim">·</span>
                  <span className="text-accent-soft">
                    Queued by {currentSong.addedBy}
                  </span>
                </p>
                {hasEnded && !isPlaying && (
                  <p className="text-xs font-mono uppercase tracking-[0.14em] text-accent-soft pt-1">
                    Track finished — tap to replay
                  </p>
                )}
                {playerError && (
                  <p className="text-xs text-danger pt-1">{playerError}</p>
                )}
              </div>

              {/* Hairline seek bar */}
              <div className="w-full space-y-2 mb-7">
                <div
                  className="seek-track h-4 flex items-center relative"
                  onClick={handleSeek}
                >
                  <div className="w-full h-[3px] rounded-full bg-border-strong relative overflow-visible">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-200 relative"
                      style={{ width: `${seekPct}%` }}
                    >
                      <span className="seek-knob absolute right-0 top-1/2 w-3 h-3 rounded-full bg-ink shadow-md" />
                    </div>
                  </div>
                </div>
                <div className="flex justify-between font-mono text-[11px] text-ink-dim">
                  <span>{formatTime(playerTime)}</span>
                  <span>{formatTime(playerDuration)}</span>
                </div>
              </div>

              {/* Primary playback controls */}
              <div className="flex items-center justify-center gap-7 mb-7">
                <button
                  onClick={handlePrevious}
                  className="p-2.5 text-ink-muted hover:text-ink transition-colors cursor-pointer"
                  title="Previous / restart"
                  aria-label="Previous song"
                >
                  <SkipBack className="w-5 h-5" fill="currentColor" />
                </button>

                <button
                  onClick={handlePlayPause}
                  className="w-16 h-16 rounded-full bg-ink hover:bg-accent-soft text-[#0d0c0e] flex items-center justify-center shadow-[0_12px_32px_rgba(0,0,0,0.45)] active:scale-95 transition-all cursor-pointer"
                  title={
                    isPlaying
                      ? "Pause"
                      : hasEnded
                        ? "Replay song"
                        : "Play"
                  }
                  aria-label={isPlaying ? "Pause" : hasEnded ? "Replay" : "Play"}
                >
                  {isPlaying ? (
                    <Pause className="w-6 h-6" fill="currentColor" />
                  ) : hasEnded ? (
                    <RotateCcw className="w-6 h-6" strokeWidth={2.2} />
                  ) : (
                    <Play className="w-6 h-6 ml-0.5" fill="currentColor" />
                  )}
                </button>

                <button
                  onClick={handleSkip}
                  className="p-2.5 text-ink-muted hover:text-ink transition-colors cursor-pointer"
                  title="Next song"
                  aria-label="Next song"
                >
                  <SkipForward className="w-5 h-5" fill="currentColor" />
                </button>
              </div>

              {/* Reaction strip + subtle volume */}
              <div className="w-full flex items-center justify-between gap-4 pt-4 border-t border-border-subtle">
                <div className="flex items-center gap-1">
                  {Object.entries(REACTION_META).map(([type, meta]) => {
                    const Icon = meta.Icon;
                    return (
                      <button
                        key={type}
                        onClick={() => handleReaction(type)}
                        className="p-2 rounded-full hover:bg-surface-raised text-ink-dim hover:text-ink active:scale-90 transition-all cursor-pointer"
                        title={meta.label}
                        aria-label={meta.label}
                      >
                        <Icon className="w-4 h-4" />
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setMuted((m) => !m)}
                    className="p-1.5 text-ink-dim hover:text-ink transition-colors cursor-pointer"
                    aria-label={muted ? "Unmute" : "Mute"}
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={muted ? 0 : volume}
                    onChange={(e) => {
                      setMuted(false);
                      setVolume(Number(e.target.value));
                    }}
                    className="w-20 accent-[#e86a5a] cursor-pointer"
                    aria-label="Volume"
                  />
                </div>
              </div>
            </div>
          ) : (
            /* Empty listening stage */
            <div className="max-w-sm text-center space-y-5 animate-enter">
              <div className="w-28 h-28 mx-auto rounded-full vinyl-disc flex items-center justify-center opacity-80">
                <div className="w-9 h-9 rounded-full bg-surface-raised border border-border-strong flex items-center justify-center">
                  <Music2 className="w-4 h-4 text-ink-dim" />
                </div>
              </div>
              <div className="space-y-2">
                <h2 className="font-display text-3xl text-ink">
                  Nothing spinning yet
                </h2>
                <p className="text-sm text-ink-muted leading-relaxed">
                  Paste a YouTube link in the queue to start the session.
                </p>
              </div>
              <button
                onClick={() => setMobileTab("queue")}
                className="lg:hidden inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-accent text-[#0d0c0e] text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add a song
              </button>
            </div>
          )}
        </main>

        {/* RIGHT (Desktop): Bordered Queue | Chat Sidebar */}
        <aside className="hidden lg:flex flex-col h-full min-h-0 border-l border-border-subtle bg-surface/75 backdrop-blur-xl">
          <div className="grid grid-cols-2 p-1.5 border-b border-border-subtle shrink-0">
            <button
              onClick={() => setSideTab("queue")}
              className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                sideTab === "queue"
                  ? "bg-surface-overlay text-ink border border-border-subtle"
                  : "text-ink-dim hover:text-ink-muted"
              }`}
            >
              <ListMusic className="w-3.5 h-3.5" />
              <span>Queue</span>
              {queue.length > 0 && (
                <span className="font-mono text-[10px] text-ink-dim">
                  {queue.length}
                </span>
              )}
            </button>
            <button
              onClick={openChatDesktop}
              className={`relative flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                sideTab === "chat"
                  ? "bg-surface-overlay text-ink border border-border-subtle"
                  : "text-ink-dim hover:text-ink-muted"
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Notes</span>
              {unreadCount > 0 && (
                <span className="min-w-4 h-4 px-1 rounded-full bg-accent text-[#0d0c0e] text-[10px] font-bold flex items-center justify-center">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex-1 min-h-0">
            {sideTab === "queue" ? (
              renderQueuePanel()
            ) : (
              <ChatPanel
                messages={chatMessages}
                onSend={handleSendMessage}
                socketId={connectedSocketId}
                clientId={clientId}
                isConnected={isConnected}
              />
            )}
          </div>
        </aside>

        {/* MOBILE: Queue / Chat views */}
        {mobileTab !== "playing" && (
          <section className="lg:hidden flex-1 min-h-0 flex flex-col pb-[76px] bg-surface/60 backdrop-blur-md">
            {/* Compact mini player strip */}
            {currentSong && (
              <div className="shrink-0 flex items-center gap-3 px-4 py-2.5 border-b border-border-subtle bg-bg/85">
                <img
                  src={currentSong.thumbnail || getThumbnail(currentSong.videoId)}
                  alt=""
                  className="w-9 h-9 rounded-lg object-cover shrink-0"
                />
                <div
                  className="flex-1 min-w-0 cursor-pointer"
                  onClick={() => setMobileTab("playing")}
                >
                  <p className="text-xs font-medium text-ink truncate">
                    {currentSong.title}
                  </p>
                  <p className="text-[10px] text-ink-dim truncate">
                    {hasEnded && !isPlaying
                      ? "Finished · Tap to replay"
                      : isPlaying
                        ? "Playing in sync"
                        : "Paused"}
                  </p>
                </div>
                <button
                  onClick={handlePlayPause}
                  className="w-8 h-8 rounded-full bg-ink text-[#0d0c0e] flex items-center justify-center shrink-0"
                  aria-label={isPlaying ? "Pause" : "Play"}
                >
                  {isPlaying ? (
                    <Pause className="w-3.5 h-3.5" fill="currentColor" />
                  ) : hasEnded ? (
                    <RotateCcw className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5 ml-0.5" fill="currentColor" />
                  )}
                </button>
              </div>
            )}

            <div className="flex-1 min-h-0">
              {mobileTab === "queue" ? (
                renderQueuePanel()
              ) : (
                <ChatPanel
                  messages={chatMessages}
                  onSend={handleSendMessage}
                  socketId={connectedSocketId}
                  clientId={clientId}
                  isConnected={isConnected}
                />
              )}
            </div>
          </section>
        )}
      </div>

      {/* ── MOBILE BOTTOM NAV ──────────────────────────── */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-[68px] px-4 pb-safe bg-bg/90 backdrop-blur-xl border-t border-border-subtle flex items-center justify-around">
        {[
          { id: "playing", label: "Playing", Icon: Disc3 },
          { id: "queue", label: "Queue", Icon: ListMusic, count: queue.length },
          { id: "chat", label: "Notes", Icon: MessageCircle, badge: unreadCount },
        ].map(({ id, label, Icon, count, badge }) => {
          const active = mobileTab === id;
          return (
            <button
              key={id}
              onClick={() => (id === "chat" ? openChatMobile() : setMobileTab(id))}
              className={`relative flex flex-col items-center gap-1 px-5 py-1.5 rounded-xl transition-colors ${
                active ? "text-accent" : "text-ink-dim"
              }`}
            >
              <Icon className="w-5 h-5" strokeWidth={active ? 2.2 : 1.7} />
              <span className="text-[10px] font-medium">
                {label}
                {count > 0 && id === "queue" ? ` (${count})` : ""}
              </span>
              {badge > 0 && !active && (
                <span className="absolute top-1 right-3 min-w-4 h-4 px-1 rounded-full bg-accent text-[#0d0c0e] text-[9px] font-bold flex items-center justify-center">
                  {badge > 9 ? "9+" : badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
