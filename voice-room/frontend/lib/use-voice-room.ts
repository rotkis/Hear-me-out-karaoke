"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadHostToken } from "./api";
import { ICE_SERVERS, WS_URL } from "./config";
import { initialSessionState, VoiceSession, type MusicAction, type SessionState } from "./voice-session";

const initial: SessionState = initialSessionState();

export function useVoiceRoom(code: string) {
  const [state, setState] = useState<SessionState>(initial);
  const session = useRef<VoiceSession | null>(null);

  const join = useCallback(
    (name: string) => {
      session.current?.stop();
      const s = new VoiceSession({
        wsUrl: `${WS_URL}/ws/${encodeURIComponent(code)}?name=${encodeURIComponent(name)}&host=${encodeURIComponent(loadHostToken(code))}`,
        iceServers: ICE_SERVERS,
        onChange: (next) => {
          if (session.current === s) setState(next);
        },
      });
      session.current = s;
      void s.start();
    },
    [code],
  );

  const leave = useCallback(() => {
    session.current?.stop();
    session.current = null;
    setState(initial);
  }, []);

  const toggleMute = useCallback(() => {
    const s = session.current;
    if (s) s.setMuted(!state.muted);
  }, [state.muted]);

  const music = {
    set: useCallback((url: string) => session.current?.setMusic(url), []),
    control: useCallback((action: MusicAction, position: number) => session.current?.controlMusic(action, position), []),
    stop: useCallback(() => session.current?.stopMusic(), []),
  };

  // Encerra tudo ao sair da página.
  useEffect(() => () => session.current?.stop(), []);

  return { state, join, leave, toggleMute, music };
}
