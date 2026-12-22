import { useState, useEffect } from "react";
import { ArrowRight, Disc3, Lock, Radio, Users } from "lucide-react";
import socket, { SERVER_URL, getClientId } from "../socket";

export default function LobbyScreen({ onJoined }) {
  const [mode, setMode] = useState("create"); // "create" | "join"
  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem("synclisten_name") || "";
    } catch {
      return "";
    }
  });
  const [roomInput, setRoomInput] = useState("");
  const [accessCode, setAccessCode] = useState(
    import.meta.env.VITE_ACCESS_CODE || ""
  );
  const [accessCodeRequired, setAccessCodeRequired] = useState(false);
  const [serverStatus, setServerStatus] = useState("checking"); // checking | online | waking
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const hasBakedAccessCode = Boolean(import.meta.env.VITE_ACCESS_CODE);

  // Auto-fill room code from ?room=ROSE-4821 invite link
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const roomParam = params.get("room");
      if (roomParam) {
        setRoomInput(roomParam.toUpperCase());
        setMode("join");
      }
    } catch {
      /* ignore */
    }
  }, []);

  // Probe server health so we know if a private passcode is required & wake sleeping Render dyno
  useEffect(() => {
    let active = true;
    const wakeTimer = setTimeout(() => {
      if (active) setServerStatus("waking");
    }, 2500);

    fetch(`${SERVER_URL}/api/health`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        clearTimeout(wakeTimer);
        setServerStatus("online");
        if (data && typeof data.accessCodeRequired === "boolean") {
          setAccessCodeRequired(data.accessCodeRequired);
        }
      })
      .catch(() => {
        if (!active) return;
        clearTimeout(wakeTimer);
        setServerStatus("waking");
      });

    return () => {
      active = false;
      clearTimeout(wakeTimer);
    };
  }, []);

  useEffect(() => {
    const onConnect = () => setServerStatus("online");
    socket.on("connect", onConnect);
    if (socket.connected) setServerStatus("online");
    return () => socket.off("connect", onConnect);
  }, []);

  const persistName = (val) => {
    setName(val);
    try {
      localStorage.setItem("synclisten_name", val);
    } catch {
      /* ignore */
    }
  };

  const emitWithTimeout = (event, payload, callback) => {
    socket.timeout(12000).emit(event, payload, (err, res) => {
      if (err) {
        callback({
          success: false,
          error: "Server is taking a moment to respond. Please try again.",
        });
        return;
      }
      callback(res);
    });
  };

  const handleSubmit = (e) => {
    e?.preventDefault?.();
    const safeName = name.trim();
    if (!safeName) {
      setError("Please enter your name first.");
      return;
    }

    const clientId = getClientId();

    if (mode === "create") {
      setLoading(true);
      setError("");
      emitWithTimeout(
        "create-room",
        { name: safeName, accessCode: accessCode.trim(), clientId },
        (res) => {
          setLoading(false);
          if (res?.success) {
            onJoined(safeName, res.code, res.state);
          } else {
            if (res?.error?.toLowerCase().includes("passcode")) {
              setAccessCodeRequired(true);
            }
            setError(res?.error || "Could not create a room. Try again.");
          }
        }
      );
      return;
    }

    const safeCode = roomInput.trim().toUpperCase();
    if (!safeCode) {
      setError("Enter the room code your partner shared (e.g. ROSE-4821).");
      return;
    }

    setLoading(true);
    setError("");
    emitWithTimeout(
      "join-room",
      {
        code: safeCode,
        name: safeName,
        accessCode: accessCode.trim(),
        clientId,
      },
      (res) => {
        setLoading(false);
        if (res?.success) {
          onJoined(safeName, res.code, res.state);
        } else {
          if (res?.error?.toLowerCase().includes("passcode")) {
            setAccessCodeRequired(true);
          }
          setError(res?.error || "Could not join that room. Check the code.");
        }
      }
    );
  };

  const showPasscodeField = accessCodeRequired && !hasBakedAccessCode;

  return (
    <div className="min-h-dvh bg-bg text-ink relative overflow-hidden flex flex-col">
      <div className="grain-overlay" />

      {/* Subtle warm radial glow — restrained, non-slop */}
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            "radial-gradient(ellipse 65% 50% at 50% 0%, rgba(232,106,90,0.09), transparent 70%), radial-gradient(ellipse 40% 40% at 85% 90%, rgba(242,158,116,0.05), transparent 70%)",
        }}
      />

      {/* Minimal top header */}
      <header className="relative z-10 w-full max-w-5xl mx-auto px-6 py-6 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-full border border-accent/50 flex items-center justify-center">
            <Disc3 className="w-3.5 h-3.5 text-accent" />
          </div>
          <span className="font-sans font-semibold text-sm tracking-tight text-ink">
            SyncListen
          </span>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-medium text-ink-dim bg-surface/70 border border-border-subtle px-3 py-1.5 rounded-full">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              serverStatus === "online"
                ? "bg-sage"
                : "bg-accent-soft animate-pulse"
            }`}
          />
          <span>
            {serverStatus === "online"
              ? "Ready"
              : serverStatus === "waking"
                ? "Waking server…"
                : "Connecting…"}
          </span>
        </div>
      </header>

      {/* Main split / editorial hero */}
      <main className="relative z-10 flex-1 w-full max-w-5xl mx-auto px-6 py-6 lg:py-12 grid lg:grid-cols-[1.1fr_0.9fr] gap-12 lg:gap-16 items-center">
        {/* Left editorial story */}
        <section className="space-y-6 text-center lg:text-left">
          <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.18em] text-accent-soft">
            <Radio className="w-3.5 h-3.5" />
            <span>Listening room for two</span>
          </div>

          <h1 className="font-display text-5xl sm:text-6xl lg:text-[68px] leading-[1.02] tracking-tight text-ink">
            Same song,
            <br />
            <em className="italic text-accent-soft">same second.</em>
          </h1>

          <p className="text-[15px] sm:text-base text-ink-muted leading-relaxed max-w-md mx-auto lg:mx-0">
            Open a private room, drop in YouTube links, and listen together in
            tight sync — with a shared queue, live notes, and instant reactions.
          </p>

          {/* Subtle how-it-works */}
          <div className="hidden lg:flex items-center gap-6 pt-4 text-xs text-ink-dim">
            <div className="flex items-center gap-2">
              <span className="font-mono text-ink-muted">01</span>
              <span>Start a room</span>
            </div>
            <span className="w-4 h-px bg-border-strong" />
            <div className="flex items-center gap-2">
              <span className="font-mono text-ink-muted">02</span>
              <span>Share the link or code</span>
            </div>
            <span className="w-4 h-px bg-border-strong" />
            <div className="flex items-center gap-2">
              <span className="font-mono text-ink-muted">03</span>
              <span>Press play together</span>
            </div>
          </div>
        </section>

        {/* Right card: crystal-clear Start / Join tabs */}
        <section className="w-full max-w-[420px] mx-auto lg:ml-auto lg:mr-0">
          <div className="bg-surface/90 backdrop-blur-xl border border-border-subtle rounded-3xl p-6 sm:p-7 shadow-[0_24px_80px_rgba(0,0,0,0.5)]">
            {/* Segmented control: no confusion between Start & Join */}
            <div className="grid grid-cols-2 p-1 rounded-2xl bg-bg border border-border-subtle mb-6">
              <button
                type="button"
                id="tab-create"
                onClick={() => {
                  setMode("create");
                  setError("");
                }}
                className={`py-2.5 px-3 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                  mode === "create"
                    ? "bg-surface-overlay text-ink shadow-sm border border-border-subtle"
                    : "text-ink-dim hover:text-ink-muted"
                }`}
              >
                Start a room
              </button>
              <button
                type="button"
                id="tab-join"
                onClick={() => {
                  setMode("join");
                  setError("");
                }}
                className={`py-2.5 px-3 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                  mode === "join"
                    ? "bg-surface-overlay text-ink shadow-sm border border-border-subtle"
                    : "text-ink-dim hover:text-ink-muted"
                }`}
              >
                Join a room
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Name field */}
              <div>
                <label
                  htmlFor="username"
                  className="block text-[11px] font-medium uppercase tracking-[0.14em] text-ink-dim mb-2"
                >
                  Your name
                </label>
                <input
                  id="username"
                  type="text"
                  className="w-full bg-bg border border-border-subtle focus:border-accent/60 rounded-xl px-4 py-3 text-sm text-ink placeholder:text-ink-dim outline-none transition-colors"
                  placeholder="e.g. Aarav"
                  value={name}
                  onChange={(e) => {
                    persistName(e.target.value);
                    if (error) setError("");
                  }}
                  maxLength={32}
                  autoComplete="given-name"
                />
              </div>

              {/* Join room code — ONLY shown on Join tab so it's unmistakable */}
              {mode === "join" && (
                <div className="animate-enter">
                  <label
                    htmlFor="room-code-input"
                    className="flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.14em] text-ink-dim mb-2"
                  >
                    <span>Room code</span>
                    <span className="normal-case tracking-normal text-[10px] text-ink-dim">
                      From your partner's invite
                    </span>
                  </label>
                  <input
                    id="room-code-input"
                    type="text"
                    className="w-full bg-bg border border-border-subtle focus:border-accent/60 rounded-xl px-4 py-3 text-sm font-mono uppercase tracking-[0.18em] text-ink placeholder:text-ink-dim/60 outline-none transition-colors"
                    placeholder="ROSE-4821"
                    value={roomInput}
                    onChange={(e) => {
                      setRoomInput(e.target.value.toUpperCase());
                      if (error) setError("");
                    }}
                    autoComplete="off"
                    autoFocus
                  />
                </div>
              )}

              {/* Optional server-level private passcode (clearly distinct from Room code) */}
              {showPasscodeField && (
                <div className="animate-enter">
                  <label
                    htmlFor="access-code"
                    className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-ink-dim mb-2"
                  >
                    <Lock className="w-3 h-3" />
                    <span>Private passcode</span>
                  </label>
                  <input
                    id="access-code"
                    type="password"
                    className="w-full bg-bg border border-border-subtle focus:border-accent/60 rounded-xl px-4 py-3 text-sm text-ink placeholder:text-ink-dim outline-none transition-colors"
                    placeholder="Server passcode (not the room code)"
                    value={accessCode}
                    onChange={(e) => {
                      setAccessCode(e.target.value);
                      if (error) setError("");
                    }}
                  />
                </div>
              )}

              {/* Error banner */}
              {error && (
                <div className="rounded-xl bg-danger/10 border border-danger/25 px-3.5 py-2.5 text-xs text-danger font-medium">
                  {error}
                </div>
              )}

              {/* Submit button */}
              <button
                type="submit"
                id="btn-submit-lobby"
                disabled={loading}
                className="w-full mt-2 bg-accent hover:bg-accent-soft text-[#0d0c0e] font-semibold text-sm py-3.5 px-5 rounded-xl flex items-center justify-center gap-2 transition-all active:scale-[0.985] disabled:opacity-50 cursor-pointer"
              >
                <span>
                  {loading
                    ? mode === "create"
                      ? "Creating room…"
                      : "Joining room…"
                    : mode === "create"
                      ? "Create room"
                      : "Join room"}
                </span>
                {!loading && <ArrowRight className="w-4 h-4" strokeWidth={2.2} />}
              </button>
            </form>

            {/* Reassuring footer note */}
            <div className="mt-5 pt-4 border-t border-border-subtle flex items-center justify-center gap-2 text-[11px] text-ink-dim">
              <Users className="w-3.5 h-3.5" />
              <span>
                {mode === "create"
                  ? "You'll get a shareable link & code inside."
                  : "No account needed — just paste the code."}
              </span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
