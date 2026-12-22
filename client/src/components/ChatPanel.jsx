import { useState, useRef, useEffect } from "react";
import { Send, MessageCircle } from "lucide-react";

/**
 * ChatPanel — real-time chat component for SyncListen.
 * Matches ownership via stable clientId (with socketId fallback) so reconnects
 * never flip message alignment.
 */
export default function ChatPanel({ messages, onSend, socketId, clientId, isConnected }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [isSending, setIsSending] = useState(false);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length]);

  const handleSend = async (e) => {
    e?.preventDefault?.();
    const trimmed = text.trim();
    if (!trimmed || isSending) return;

    if (!isConnected) {
      setError("Reconnecting to the room… wait a moment and try again.");
      return;
    }

    setIsSending(true);
    setError("");

    const result = await onSend(trimmed);
    setIsSending(false);

    if (result?.success) {
      setText("");
      inputRef.current?.focus();
      return;
    }

    setError(result?.error || "Couldn't send that message. Try again.");
    inputRef.current?.focus();
  };

  const formatTimestamp = (ts) => {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Messages list */}
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3"
      >
        {messages.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12">
            <div className="w-11 h-11 rounded-full bg-surface-raised border border-border-subtle flex items-center justify-center mb-3">
              <MessageCircle className="w-5 h-5 text-ink-dim" strokeWidth={1.6} />
            </div>
            <p className="text-sm font-medium text-ink-muted">No notes yet</p>
            <p className="text-xs text-ink-dim mt-1 max-w-[200px]">
              Drop a message while the track plays.
            </p>
          </div>
        )}

        {messages.map((msg) => {
          if (msg.type === "system") {
            return (
              <div key={msg.id} className="flex justify-center py-1">
                <span className="text-[11px] text-ink-dim bg-surface-raised/60 px-3 py-1 rounded-full border border-border-subtle">
                  {msg.text}
                </span>
              </div>
            );
          }

          const isSelf =
            (msg.clientId && clientId && msg.clientId === clientId) ||
            (socketId && msg.senderId === socketId);

          return (
            <div
              key={msg.id}
              className={`flex flex-col animate-enter ${isSelf ? "items-end" : "items-start"}`}
            >
              {!isSelf && (
                <span className="text-[10px] font-medium text-ink-dim mb-1 px-1">
                  {msg.sender}
                </span>
              )}
              <div
                className={`max-w-[82%] px-3.5 py-2.5 rounded-2xl text-[13.5px] leading-relaxed break-words ${
                  isSelf
                    ? "bg-accent text-[#0d0c0e] font-medium rounded-br-sm"
                    : "bg-surface-overlay text-ink border border-border-subtle rounded-bl-sm"
                }`}
              >
                <p>{msg.text}</p>
              </div>
              <span className="font-mono text-[9.5px] text-ink-dim mt-1 px-1">
                {formatTimestamp(msg.timestamp)}
              </span>
            </div>
          );
        })}
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSend}
        className="p-3 border-t border-border-subtle bg-surface/80 backdrop-blur-md"
      >
        <div className="flex items-center gap-2 bg-bg border border-border-subtle focus-within:border-accent/50 rounded-full pl-4 pr-1.5 py-1.5 transition-colors">
          <input
            ref={inputRef}
            id="chat-input"
            type="text"
            className="flex-1 min-w-0 bg-transparent border-none text-sm text-ink placeholder:text-ink-dim outline-none"
            placeholder={isConnected ? "Write a note…" : "Reconnecting…"}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError("");
            }}
            maxLength={500}
            autoComplete="off"
          />
          <button
            type="submit"
            disabled={!text.trim() || isSending}
            className="w-8 h-8 rounded-full bg-accent text-[#0d0c0e] flex items-center justify-center shrink-0 disabled:opacity-25 hover:bg-accent-soft active:scale-95 transition-all cursor-pointer disabled:cursor-not-allowed"
            title="Send message"
            aria-label="Send message"
          >
            <Send className="w-3.5 h-3.5" strokeWidth={2.2} />
          </button>
        </div>
        {error && (
          <p className="mt-2 px-2 text-[11px] font-medium text-danger">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
