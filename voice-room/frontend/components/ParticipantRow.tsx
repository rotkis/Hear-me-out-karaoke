"use client";

import { useEffect, useRef } from "react";
import { useSpeaking } from "@/lib/use-audio-level";

const connectionLabels: Record<RTCPeerConnectionState, [string, "ok" | "warn" | "bad" | ""]> = {
  new: ["Aguardando", ""],
  connecting: ["Conectando", "warn"],
  connected: ["Conectado", "ok"],
  disconnected: ["Instável", "warn"],
  failed: ["Falhou", "bad"],
  closed: ["Encerrado", "bad"],
};

interface Props {
  name: string;
  muted: boolean;
  host?: boolean;
  isSelf?: boolean;
  /** Para o próprio usuário: stream local (só medidor). Para os outros: stream remoto (tocado). */
  stream?: MediaStream;
  connection?: RTCPeerConnectionState;
}

export function ParticipantRow({ name, muted, host, isSelf, stream, connection }: Props) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const speaking = useSpeaking(stream, !muted);

  useEffect(() => {
    if (!isSelf && audioRef.current) audioRef.current.srcObject = stream ?? null;
  }, [stream, isSelf]);

  const [label, tone] = connection ? connectionLabels[connection] : ["", ""];

  return (
    <li className="participant">
      <div className={`avatar ${speaking ? "speaking" : ""}`} aria-hidden>
        {name.slice(0, 1).toUpperCase()}
      </div>
      <span className="name">
        {name} {isSelf && <span className="hint">(você)</span>}
      </span>
      {host && <span className="badge host">Host</span>}
      {muted && <span className="badge">🔇 Mudo</span>}
      {!isSelf && connection && (
        <span className="badge" title="Estado da conexão P2P">
          <span className={`dot ${tone}`} /> {label}
        </span>
      )}
      {!isSelf && <audio ref={audioRef} autoPlay playsInline />}
    </li>
  );
}
