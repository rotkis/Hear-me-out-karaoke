/** Wrapper do YouTube IFrame Player API. */

export interface YouTubePlayer {
  load(id: string, startAt: number, playing: boolean): void;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  /** Posição atual em segundos (null se ainda não sabe). */
  getTime(): number | null;
  getDuration(): number | null;
  /** Tocando ou carregando (buffering). */
  isPlaying(): boolean;
  /** Tocando de fato (não está em buffering): só aí a posição é confiável. */
  isSteady(): boolean;
  setVolume(volume: number): void; // 0-100
  destroy(): void;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const PLAYING = 1;
const BUFFERING = 3;

let ytReady: Promise<any> | null = null;

function loadYouTubeApi(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  ytReady ??= new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT);
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.async = true;
    document.head.appendChild(s);
  });
  return ytReady;
}

export async function createYouTubePlayer(container: HTMLElement): Promise<YouTubePlayer> {
  const YT = await loadYouTubeApi();
  const wrapper = document.createElement("div");
  wrapper.className = "player-frame";
  const mount = document.createElement("div");
  wrapper.appendChild(mount);
  container.appendChild(wrapper);

  const player: any = await new Promise((resolve) => {
    const p = new YT.Player(mount, {
      width: "100%",
      height: "100%",
      playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, modestbranding: 1, fs: 0, iv_load_policy: 3 },
      events: { onReady: () => resolve(p) },
    });
  });

  const state = () => player.getPlayerState?.();

  return {
    load(id, startAt, playing) {
      const opts = { videoId: id, startSeconds: Math.max(0, startAt) };
      if (playing) player.loadVideoById(opts);
      else player.cueVideoById(opts);
    },
    play: () => player.playVideo(),
    pause: () => player.pauseVideo(),
    seek: (s) => player.seekTo(Math.max(0, s), true),
    getTime: () => {
      const t = player.getCurrentTime?.();
      return typeof t === "number" ? t : null;
    },
    getDuration: () => player.getDuration?.() || null,
    isPlaying: () => [PLAYING, BUFFERING].includes(state()),
    isSteady: () => state() === PLAYING,
    setVolume: (v) => player.setVolume(v),
    destroy: () => {
      player.destroy();
      wrapper.remove();
    },
  };
}
