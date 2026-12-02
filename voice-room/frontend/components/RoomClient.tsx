"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getRoom, loadName, saveName, type RoomInfo } from "@/lib/api";
import { useVoiceRoom } from "@/lib/use-voice-room";
import type { SessionStatus } from "@/lib/voice-session";
import { MusicPlayer } from "./MusicPlayer";
import { ParticipantRow } from "./ParticipantRow";

const statusLabels: Record<SessionStatus, [string, "ok" | "warn" | "bad" | ""]> = {
  idle: ["Fora da sala", ""],
  "requesting-mic": ["Aguardando microfone", "warn"],
  connecting: ["Conectando", "warn"],
  connected: ["Conectado", "ok"],
  disconnected: ["Desconectado", "bad"],
  error: ["Erro", "bad"],
};

export function RoomClient({ code }: { code: string }) {
  const { state, join, leave, toggleMute, music } = useVoiceRoom(code);
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<RoomInfo | null | undefined>(undefined);
  const [copied, setCopied] = useState<"code" | "link" | null>(null);
  const inRoom = state.status !== "idle";

  useEffect(() => setName(loadName()), []);

  // Prévia da sala (existe? cheia? quem está?) enquanto ainda não entrou.
  useEffect(() => {
    if (inRoom) return;
    let cancelled = false;
    const load = () =>
      getRoom(code)
        .then((r) => !cancelled && setPreview(r))
        .catch(() => !cancelled && setPreview(undefined));
    load();
    const t = setInterval(load, 4000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [code, inRoom]);

  function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    saveName(trimmed);
    join(trimmed);
  }

  async function copy(kind: "code" | "link") {
    const text = kind === "code" ? code : `${window.location.origin}/room/${code}`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard API indisponível (ex.: página em http fora do localhost): fallback antigo.
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(kind);
    setTimeout(() => setCopied(null), 1500);
  }

  const [statusLabel, statusTone] = statusLabels[state.status];
  const canInteract = state.status === "connected";

  return (
    <>
      <div className="row spread" style={{ marginBottom: 16 }}>
        <Link href="/" className="hint">← Início</Link>
        <span className="badge" aria-live="polite">
          <span className={`dot ${statusTone}`} /> {statusLabel}
        </span>
      </div>

      <section className="card">
        <div className="row spread">
          <div>
            <h2 style={{ marginBottom: 4 }}>Sala</h2>
            <span className="code-big">{code}</span>
          </div>
          <div className="row">
            <button className="secondary" onClick={() => copy("code")}>
              {copied === "code" ? "Código copiado!" : "Copiar código"}
            </button>
            <button className="secondary" onClick={() => copy("link")}>
              {copied === "link" ? "Link copiado!" : "Copiar link"}
            </button>
          </div>
        </div>
      </section>

      {!inRoom && (
        <section className="card">
          {preview === null ? (
            <p className="error" style={{ margin: 0 }}>
              Sala não encontrada. <Link href="/">Criar uma nova</Link>
            </p>
          ) : (
            <>
              <h2>Entrar na sala</h2>
              {preview && (
                <p className="hint" style={{ marginTop: 0 }}>
                  {preview.participants.length === 0
                    ? "Ninguém na sala ainda."
                    : `Na sala: ${preview.participants.map((p) => p.name).join(", ")}`}{" "}
                  ({preview.participants.length}/{preview.capacity})
                  {preview.music && (
                    <>
                      <br />🎵 Tocando: {preview.music.title || "música"}
                    </>
                  )}
                </p>
              )}
              <form className="row" onSubmit={handleJoin}>
                <input
                  placeholder="Seu nome"
                  maxLength={32}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-label="Seu nome"
                  autoFocus
                />
                <button type="submit" disabled={!name.trim() || preview?.full}>
                  {preview?.full ? "Sala cheia" : "Entrar com microfone"}
                </button>
              </form>
              <p className="hint">O navegador vai pedir permissão para usar o microfone.</p>
            </>
          )}
        </section>
      )}

      {inRoom && (
        <>
          <section className="card">
            <div className="row spread" style={{ marginBottom: 12 }}>
              <h2 style={{ margin: 0 }}>
                Participantes ({(state.self ? 1 : 0) + state.peers.length}
                {state.capacity ? `/${state.capacity}` : ""})
              </h2>
              <div className="row">
                <button
                  className={state.muted ? "muted" : "secondary"}
                  onClick={toggleMute}
                  disabled={!canInteract}
                  aria-pressed={state.muted}
                >
                  {state.muted ? "🔇 Ativar microfone" : "🎙️ Desativar microfone"}
                </button>
                <button className="danger" onClick={leave}>Sair</button>
              </div>
            </div>

            {state.error && <p className="error" style={{ marginTop: 0 }}>{state.error}</p>}
            {(state.status === "error" || state.status === "disconnected") && (
              <div className="row" style={{ marginBottom: 12 }}>
                <button onClick={() => join(name.trim() || "Convidado")}>Tentar novamente</button>
              </div>
            )}

            <ul className="participants">
              {state.self && (
                <ParticipantRow
                  name={state.self.name}
                  muted={state.muted}
                  host={state.self.host}
                  isSelf
                  stream={state.localStream}
                />
              )}
              {state.peers.map((p) => (
                <ParticipantRow
                  key={p.id}
                  name={p.name}
                  muted={p.muted}
                  host={p.host}
                  stream={p.stream}
                  connection={p.connection}
                />
              ))}
              {state.status === "connected" && state.peers.length === 0 && (
                <li className="empty">Aguardando outra pessoa entrar… compartilhe o convite.</li>
              )}
            </ul>
          </section>

          <MusicPlayer
            music={state.music}
            clockOffset={state.clockOffset}
            isHost={!!state.self?.host}
            hostName={state.peers.find((p) => p.host)?.name}
            pending={state.musicPending}
            error={state.musicError}
            disabled={!canInteract}
            onSet={music.set}
            onControl={music.control}
            onStop={music.stop}
          />

          <section className="card">
            <h2>Atividade</h2>
            <ul className="events">
              {[...state.events].reverse().map((ev) => (
                <li key={ev.id}>
                  <time>{new Date(ev.at).toLocaleTimeString("pt-BR")}</time>
                  <span className={ev.kind}>{ev.text}</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </>
  );
}
