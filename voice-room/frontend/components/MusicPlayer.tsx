"use client";

import { useEffect, useRef, useState } from "react";
import { createYouTubePlayer, type YouTubePlayer } from "@/lib/players";
import { expectedPosition, type MusicAction, type MusicState } from "@/lib/voice-session";

interface Props {
  music: MusicState | null;
  clockOffset: number;
  isHost: boolean;
  hostName?: string;
  pending: boolean;
  error?: string;
  disabled: boolean;
  onSet: (url: string) => void;
  onControl: (action: MusicAction, position: number) => void;
  onStop: () => void;
}

const VOLUME_KEY = "voice-room:music-volume";

/* Parâmetros da sincronização */
const SYNC_EVERY_MS = 250; // frequência da checagem
const TOLERANCE_S = 0.15; // diferença aceitável antes de corrigir
const HOLD_AFTER_SEEK_MS = 1000; // espera o player estabilizar depois de um seek
const MAX_LEAD_S = 1.5;

const Icon = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden style={{ display: "block" }}>
    <path d={d} />
  </svg>
);
const ICON_PLAY = "M7 4.5v15l13-7.5z";
const ICON_PAUSE = "M6 4h4v16H6zM14 4h4v16h-4z";
const ICON_STOP = "M6 6h12v12H6z";

function loadVolume() {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(v) && v > 0 ? Math.min(100, v) : 35;
  } catch {
    return 35;
  }
}

function fmt(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function MusicPlayer(props: Props) {
  const { music, clockOffset, isHost, hostName, pending, error, disabled, onSet, onControl, onStop } = props;
  const [url, setUrl] = useState("");
  const [volume, setVolume] = useState(35);
  const [blocked, setBlocked] = useState(false);
  const [progress, setProgress] = useState({ time: 0, duration: 0, drift: 0 });
  const [seekDraft, setSeekDraft] = useState<number | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const musicRef = useRef(music);
  const offsetRef = useRef(clockOffset);
  const volumeRef = useRef(volume);
  musicRef.current = music;
  offsetRef.current = clockOffset;
  volumeRef.current = volume;

  // Estado da sincronização
  const sync = useRef({
    lead: 0.15, // quanto adiantar no seek para compensar o tempo que o player leva para retomar (aprendido)
    holdUntil: 0,
    afterSeek: false,
    notPlayingSince: null as number | null,
  });

  useEffect(() => setVolume(loadVolume()), []);

  /** Alinha o player local à posição da sala. */
  const doSync = () => {
    const m = musicRef.current;
    const p = playerRef.current;
    const s = sync.current;
    if (!m || !p) return;
    const now = performance.now();
    const exp = expectedPosition(m, offsetRef.current);
    const dur = p.getDuration();
    const ended = dur != null && exp >= dur - 0.3;

    if (m.paused || ended) {
      if (p.isPlaying()) p.pause();
      const t = p.getTime();
      if (m.paused && t != null && Math.abs(t - exp) > 0.05) p.seek(exp);
      s.notPlayingSince = null;
      setBlocked(false);
      return;
    }

    if (!p.isPlaying()) {
      p.play();
      // Autoplay bloqueado pelo navegador: deveria tocar, mas não toca.
      s.notPlayingSince ??= now;
      if (now - s.notPlayingSince > 2500) setBlocked(true);
      return;
    }
    s.notPlayingSince = null;
    setBlocked(false);

    // Só mede quando está tocando de verdade (fora de buffering) e estabilizado.
    if (!p.isSteady() || now < s.holdUntil) return;
    const t = p.getTime();
    if (t == null) return;
    const diff = t - exp; // >0 adiantado, <0 atrasado

    if (s.afterSeek) {
      // Aprende quanto o player atrasa ao retomar depois de um seek.
      s.lead = Math.min(MAX_LEAD_S, Math.max(0, s.lead - diff));
      s.afterSeek = false;
    }
    if (Math.abs(diff) > TOLERANCE_S) {
      p.seek(exp + s.lead);
      s.holdUntil = now + HOLD_AFTER_SEEK_MS;
      s.afterSeek = true;
    }
  };

  // Troca de música.
  useEffect(() => {
    if (!music) {
      playerRef.current?.destroy();
      playerRef.current = null;
      setBlocked(false);
      setProgress({ time: 0, duration: 0, drift: 0 });
      return;
    }
    let cancelled = false;
    (async () => {
      if (!playerRef.current) {
        const p = await createYouTubePlayer(containerRef.current!);
        if (cancelled) {
          p.destroy();
          return;
        }
        p.setVolume(volumeRef.current);
        playerRef.current = p;
      }
      const m = musicRef.current;
      if (!m) return;
      const s = sync.current;
      s.holdUntil = performance.now() + HOLD_AFTER_SEEK_MS;
      s.afterSeek = true;
      s.notPlayingSince = null;
      playerRef.current.load(m.id, expectedPosition(m, offsetRef.current) + (m.paused ? 0 : s.lead), !m.paused);
    })();
    return () => {
      cancelled = true;
    };
  }, [music?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Play/pause/seek vindos do host: aplica na hora.
  useEffect(() => {
    sync.current.holdUntil = 0;
    doSync();
  }, [music?.paused, music?.position, music?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Loop de sincronização + barra de progresso.
  useEffect(() => {
    let tick = 0;
    const t = setInterval(() => {
      doSync();
      if (++tick % 2) return; // UI a cada 500ms
      const m = musicRef.current;
      const p = playerRef.current;
      if (!m) return;
      const exp = expectedPosition(m, offsetRef.current);
      const duration = p?.getDuration() ?? 0;
      const local = p?.getTime();
      setProgress({
        time: duration ? Math.min(exp, duration) : exp,
        duration,
        drift: local != null && p?.isSteady() ? local - exp : 0,
      });
    }, SYNC_EVERY_MS);
    return () => clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => playerRef.current?.destroy(), []);

  function changeVolume(v: number) {
    setVolume(v);
    playerRef.current?.setVolume(v);
    try {
      localStorage.setItem(VOLUME_KEY, String(v));
    } catch {
      /* ignore */
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    onSet(url.trim());
    setUrl("");
  }

  const ended = !!music && progress.duration > 0 && progress.time >= progress.duration - 0.5;
  const playing = !!music && !music.paused && !ended;

  // A posição enviada é a da sala (não a do player local), para não propagar atraso de buffering.
  const roomPos = () => (music ? expectedPosition(music, clockOffset) : 0);

  function togglePlay() {
    if (!music) return;
    if (playing) {
      playerRef.current?.pause();
      onControl("pause", roomPos());
    } else {
      playerRef.current?.play(); // dentro do clique: conta como gesto do usuário p/ autoplay
      onControl("play", ended ? 0 : roomPos());
    }
  }

  function commitSeek() {
    if (seekDraft == null) return;
    onControl("seek", seekDraft);
    setSeekDraft(null);
  }

  return (
    <section className="card">
      <h2>Música</h2>

      {isHost ? (
        <>
          <form className="row" onSubmit={submit}>
            <input
              placeholder="Cole um link do YouTube"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-label="Link da música"
              disabled={disabled}
            />
            <button type="submit" disabled={disabled || pending || !url.trim()}>
              {pending ? "Carregando…" : music ? "Trocar" : "Tocar"}
            </button>
          </form>
          {error && <p className="error">{error}</p>}
        </>
      ) : (
        <p className="hint" style={{ margin: 0 }}>
          Só o host{hostName ? ` (${hostName})` : ""} escolhe e controla as músicas.
        </p>
      )}

      {music && (
        <div className="now-playing">
          <div className="row" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
            {music.thumbnail && <img className="cover" src={music.thumbnail} alt="" />}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="track-title">{music.title || "Vídeo do YouTube"}</div>
              {music.artist && <div className="hint">{music.artist}</div>}
              <div className="hint">
                adicionada por {music.addedBy} ·{" "}
                <a href={music.url} target="_blank" rel="noreferrer">abrir no YouTube</a>
              </div>
            </div>
          </div>

          <div className="row" style={{ marginTop: 12 }}>
            {isHost && (
              <button className="secondary" onClick={togglePlay} aria-label={playing ? "Pausar" : "Tocar"}>
                <Icon d={playing ? ICON_PAUSE : ICON_PLAY} />
              </button>
            )}
            <span className="hint time">{fmt(seekDraft ?? progress.time)}</span>
            <input
              type="range"
              className="seek"
              min={0}
              max={progress.duration || 1}
              step={1}
              value={seekDraft ?? progress.time}
              disabled={!isHost || !progress.duration}
              onChange={(e) => setSeekDraft(Number(e.target.value))}
              onPointerUp={commitSeek}
              onKeyUp={commitSeek}
              aria-label="Posição da música"
            />
            <span className="hint time">{progress.duration ? fmt(progress.duration) : "--:--"}</span>
            {isHost && (
              <button className="secondary" onClick={onStop} aria-label="Remover música" title="Remover música">
                <Icon d={ICON_STOP} />
              </button>
            )}
          </div>

          <div className="row" style={{ marginTop: 8 }}>
            <span className="hint">Volume da música (só para você)</span>
            <input
              type="range"
              className="volume"
              min={0}
              max={100}
              value={volume}
              onChange={(e) => changeVolume(Number(e.target.value))}
              aria-label="Volume da música"
            />
            {playing && (
              <span className="hint" title="Diferença entre o seu player e a posição da sala">
                sync {progress.drift >= 0 ? "+" : ""}
                {Math.round(progress.drift * 1000)} ms
              </span>
            )}
          </div>

          {blocked && (
            <button style={{ marginTop: 8 }} onClick={() => playerRef.current?.play()}>
              Clique para ouvir a música
            </button>
          )}
        </div>
      )}

      <div ref={containerRef} className={`player-container ${music ? "" : "hidden"}`} />
      {!music && (
        <p className="hint">Nenhuma música tocando. Ela toca para todos da sala, por baixo da voz.</p>
      )}
    </section>
  );
}
