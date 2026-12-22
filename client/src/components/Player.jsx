import { useEffect, useRef, useImperativeHandle, forwardRef, useState } from "react";

/**
 * Hidden YouTube iFrame player.
 * Passes `origin: window.location.origin` to prevent postMessage origin mismatch errors.
 * Keeps latest callbacks in refs so stale closures never occur.
 */
const Player = forwardRef(function Player(
  { onEnded, onReady, onTimeUpdate, onStateChange, onError },
  ref
) {
  const containerRef = useRef(null);
  const playerRef = useRef(null);
  const [ready, setReady] = useState(false);
  const intervalRef = useRef(null);

  const callbacksRef = useRef({ onEnded, onReady, onTimeUpdate, onStateChange, onError });
  callbacksRef.current = { onEnded, onReady, onTimeUpdate, onStateChange, onError };

  useEffect(() => {
    let mounted = true;

    const createPlayer = () => {
      if (!containerRef.current || !mounted || playerRef.current) return;

      playerRef.current = new window.YT.Player(containerRef.current, {
        height: "200",
        width: "200",
        playerVars: {
          autoplay: 0,
          controls: 0,
          enablejsapi: 1,
          origin: window.location.origin,
          modestbranding: 1,
          rel: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          playsinline: 1,
        },
        events: {
          onReady: () => {
            if (!mounted) return;
            setReady(true);
            callbacksRef.current.onReady?.();
          },
          onStateChange: (e) => {
            if (!mounted) return;
            callbacksRef.current.onStateChange?.(e.data);
            if (e.data === 0) {
              callbacksRef.current.onEnded?.();
            }
          },
          onError: (e) => {
            if (!mounted) return;
            console.warn("YT Player error code:", e.data);
            callbacksRef.current.onError?.(e.data);
            callbacksRef.current.onStateChange?.(-1);
          },
        },
      });
    };

    if (window.YT?.Player) {
      createPlayer();
    } else {
      const existingScript = document.querySelector(
        'script[src*="youtube.com/iframe_api"]'
      );
      if (!existingScript) {
        const tag = document.createElement("script");
        tag.src = "https://www.youtube.com/iframe_api";
        tag.async = true;
        document.head.appendChild(tag);
      }

      const prevCallback = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prevCallback?.();
        createPlayer();
      };
    }

    return () => {
      mounted = false;
      if (intervalRef.current) clearInterval(intervalRef.current);
      try {
        playerRef.current?.destroy();
        playerRef.current = null;
      } catch {
        /* ignore */
      }
    };
  }, []);

  // Poll current time / duration smoothly
  useEffect(() => {
    if (!ready) return;

    intervalRef.current = setInterval(() => {
      const p = playerRef.current;
      if (p?.getCurrentTime && typeof p.getDuration === "function") {
        const time = p.getCurrentTime() || 0;
        const duration = p.getDuration() || 0;
        callbacksRef.current.onTimeUpdate?.(time, duration);
      }
    }, 350);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [ready]);

  useImperativeHandle(
    ref,
    () => ({
      isReady: () => ready,
      loadVideo: (videoId, startTime = 0) => {
        if (playerRef.current?.loadVideoById) {
          playerRef.current.loadVideoById({
            videoId,
            startSeconds: Math.max(0, startTime),
          });
        }
      },
      play: () => {
        playerRef.current?.playVideo?.();
      },
      pause: () => {
        playerRef.current?.pauseVideo?.();
      },
      seekTo: (time) => {
        playerRef.current?.seekTo?.(Math.max(0, time), true);
      },
      setVolume: (vol) => {
        playerRef.current?.setVolume?.(Math.max(0, Math.min(100, vol)));
      },
      getCurrentTime: () => playerRef.current?.getCurrentTime?.() ?? 0,
      getDuration: () => playerRef.current?.getDuration?.() ?? 0,
      getState: () => playerRef.current?.getPlayerState?.() ?? -1,
    }),
    [ready]
  );

  return (
    <div className="yt-player-wrapper" aria-hidden="true">
      <div ref={containerRef} />
    </div>
  );
});

export default Player;
