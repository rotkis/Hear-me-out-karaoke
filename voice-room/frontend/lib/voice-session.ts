/**
 * VoiceSession: encapsula a conexão de sinalização (WebSocket com o backend Go)
 * e as conexões WebRTC P2P de áudio com cada participante da sala.
 *
 * Fluxo de negociação (sem "glare"): quem acaba de entrar recebe a lista de
 * participantes no "welcome" e cria a offer para cada um; quem já estava na
 * sala apenas responde.
 */

export type SessionStatus =
  | "idle"
  | "requesting-mic"
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

export interface Participant {
  id: string;
  name: string;
  muted: boolean;
  host: boolean;
  joinedAt: string;
}

export interface PeerView extends Participant {
  /** Estado da RTCPeerConnection com este participante. */
  connection: RTCPeerConnectionState;
  stream?: MediaStream;
}

export interface MusicState {
  provider: "youtube";
  /** videoId do YouTube */
  id: string;
  url: string;
  title?: string;
  artist?: string;
  thumbnail?: string;
  addedBy: string;
  paused: boolean;
  /** Posição (s) no instante updatedAt. */
  position: number;
  /** Unix ms no relógio do servidor. */
  updatedAt: number;
}

export type MusicAction = "play" | "pause" | "seek";

/** Relógio local com resolução sub-milissegundo. */
export function clientNow(): number {
  return performance.timeOrigin + performance.now();
}

/** Posição esperada da música agora, no relógio do servidor. */
export function expectedPosition(m: MusicState, clockOffset: number): number {
  if (m.paused) return m.position;
  return m.position + (clientNow() + clockOffset - m.updatedAt) / 1000;
}

export interface RoomEvent {
  id: number;
  at: number;
  kind: "join" | "leave" | "info" | "error";
  text: string;
}

export interface SessionState {
  status: SessionStatus;
  error?: string;
  self?: Participant;
  muted: boolean;
  capacity?: number;
  localStream?: MediaStream;
  peers: PeerView[];
  events: RoomEvent[];
  music: MusicState | null;
  /** serverTime - Date.now() */
  clockOffset: number;
  musicPending: boolean;
  musicError?: string;
}

type ServerMessage =
  | { type: "welcome"; self: Participant; participants: Participant[]; capacity: number; music: MusicState | null; serverTime: number }
  | { type: "music-state"; music: MusicState | null; action: "set" | "stop" | MusicAction; by: string; serverTime: number }
  | { type: "music-error"; message: string }
  | { type: "time-pong"; t0: number; serverTime: number }
  | { type: "participant-joined"; participant: Participant }
  | { type: "participant-left"; id: string; name: string }
  | { type: "participant-updated"; participant: Participant }
  | { type: "signal"; from: string; data: SignalData }
  | { type: "error"; code: string; message: string };

type SignalData =
  | { type: "offer" | "answer"; sdp: string }
  | { type: "candidate"; candidate: RTCIceCandidateInit };

interface PeerEntry {
  info: Participant;
  pc?: RTCPeerConnection;
  initiator: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  stream?: MediaStream;
}

export interface VoiceSessionOptions {
  wsUrl: string;
  iceServers: RTCIceServer[];
  onChange: (state: SessionState) => void;
}

let eventSeq = 0;

export function initialSessionState(): SessionState {
  return { status: "idle", muted: false, peers: [], events: [], music: null, clockOffset: 0, musicPending: false };
}

export class VoiceSession {
  private ws?: WebSocket;
  private localStream?: MediaStream;
  private peers = new Map<string, PeerEntry>();
  private closed = false;
  private timeSamples: { rtt: number; offset: number }[] = [];
  private timeTimers: ReturnType<typeof setTimeout>[] = [];
  private state: SessionState = initialSessionState();

  constructor(private opts: VoiceSessionOptions) {}

  async start(): Promise<void> {
    this.set({ status: "requesting-mic", error: undefined });

    if (!navigator.mediaDevices?.getUserMedia) {
      this.fail("Seu navegador não permite acesso ao microfone nesta página (é necessário HTTPS ou localhost).");
      return;
    }
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } catch (err) {
      this.fail(micErrorMessage(err));
      return;
    }
    if (this.closed) {
      this.stopLocal();
      return;
    }
    this.set({ status: "connecting", localStream: this.localStream });
    this.log("info", "Microfone liberado. Conectando à sala…");

    const ws = new WebSocket(this.opts.wsUrl);
    this.ws = ws;
    ws.onmessage = (ev) => {
      try {
        this.handle(JSON.parse(ev.data) as ServerMessage);
      } catch (err) {
        console.error("mensagem inválida", err);
      }
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.closeAllPeers();
      if (this.state.status !== "error") {
        this.set({ status: "disconnected" });
        this.log("error", "Conexão com o servidor perdida.");
      }
    };
  }

  setMuted(muted: boolean) {
    this.localStream?.getAudioTracks().forEach((t) => (t.enabled = !muted));
    this.set({ muted, self: this.state.self && { ...this.state.self, muted } });
    this.send({ type: "mute", muted });
  }

  setMusic(url: string) {
    this.set({ musicPending: true, musicError: undefined });
    this.send({ type: "music-set", url });
  }

  controlMusic(action: MusicAction, position: number) {
    this.send({ type: "music-control", action, position });
  }

  stopMusic() {
    this.send({ type: "music-stop" });
  }

  stop() {
    if (this.closed) return;
    this.closed = true;
    this.timeTimers.forEach((t) => clearTimeout(t));
    this.closeAllPeers();
    this.ws?.close();
    this.stopLocal();
  }

  private startClockSync() {
    const ping = () => this.send({ type: "time-ping", t0: clientNow() });
    for (let i = 0; i < 6; i++) this.timeTimers.push(setTimeout(ping, i * 150));
    const loop = () => {
      ping();
      this.timeTimers.push(setTimeout(loop, 15000));
    };
    this.timeTimers.push(setTimeout(loop, 15000));
  }

  // ---------- sinalização ----------

  private handle(msg: ServerMessage) {
    switch (msg.type) {
      case "welcome": {
        this.set({
          status: "connected",
          self: msg.self,
          capacity: msg.capacity,
          music: msg.music,
          clockOffset: msg.serverTime - clientNow(), // estimativa inicial; refinada pelo time-ping
        });
        this.startClockSync();
        this.log("info", "Você entrou na sala.");
        if (msg.music) this.log("info", `Tocando agora: ${musicLabel(msg.music)}.`);
        // Reaplica o estado de mute caso o usuário tenha mutado antes de conectar.
        if (this.state.muted) this.send({ type: "mute", muted: true });
        for (const p of msg.participants) {
          this.peers.set(p.id, { info: p, initiator: true, pendingCandidates: [] });
          this.startPeer(p.id);
        }
        this.emitPeers();
        break;
      }
      case "participant-joined":
        this.peers.set(msg.participant.id, { info: msg.participant, initiator: false, pendingCandidates: [] });
        this.log("join", `${msg.participant.name} entrou na sala.`);
        this.emitPeers();
        break;
      case "participant-left":
        this.closePeer(msg.id);
        this.log("leave", `${msg.name} saiu da sala.`);
        this.emitPeers();
        break;
      case "participant-updated": {
        const entry = this.peers.get(msg.participant.id);
        if (entry) {
          entry.info = msg.participant;
          this.emitPeers();
        }
        break;
      }
      case "music-state": {
        this.set({ music: msg.music, musicPending: false, musicError: undefined });
        const text = {
          set: msg.music && `${msg.by} colocou ${musicLabel(msg.music)} para tocar.`,
          play: `${msg.by} retomou a música.`,
          pause: `${msg.by} pausou a música.`,
          seek: null,
          stop: `${msg.by} removeu a música.`,
        }[msg.action];
        if (text) this.log("info", text);
        break;
      }
      case "time-pong": {
        // Sincronização estilo NTP: offset = servidor - ponto médio da ida e volta;
        // usa a amostra com menor RTT (a mais confiável).
        const t1 = clientNow();
        const rtt = t1 - msg.t0;
        this.timeSamples = [...this.timeSamples, { rtt, offset: msg.serverTime - (msg.t0 + t1) / 2 }].slice(-10);
        const best = this.timeSamples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
        this.set({ clockOffset: best.offset });
        break;
      }
      case "music-error":
        this.set({ musicPending: false, musicError: msg.message });
        break;
      case "signal":
        void this.handleSignal(msg.from, msg.data);
        break;
      case "error":
        this.fail(msg.message);
        break;
    }
  }

  private async handleSignal(from: string, data: SignalData) {
    const entry = this.peers.get(from);
    if (!entry) return;
    try {
      if (data.type === "offer") {
        const pc = entry.pc ?? this.startPeer(from);
        await pc.setRemoteDescription({ type: "offer", sdp: data.sdp });
        await this.flushCandidates(entry);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.send({ type: "signal", to: from, data: { type: "answer", sdp: answer.sdp } });
      } else if (data.type === "answer") {
        if (!entry.pc || entry.pc.signalingState !== "have-local-offer") return;
        await entry.pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
        await this.flushCandidates(entry);
      } else if (data.type === "candidate") {
        if (entry.pc?.remoteDescription) {
          await entry.pc.addIceCandidate(data.candidate);
        } else {
          entry.pendingCandidates.push(data.candidate);
        }
      }
    } catch (err) {
      console.error("erro de sinalização", err);
      this.log("error", `Falha na negociação com ${entry.info.name}.`);
    }
  }

  private async flushCandidates(entry: PeerEntry) {
    const pending = entry.pendingCandidates.splice(0);
    for (const c of pending) await entry.pc?.addIceCandidate(c);
  }

  // ---------- WebRTC ----------

  private startPeer(id: string): RTCPeerConnection {
    const entry = this.peers.get(id)!;
    const pc = new RTCPeerConnection({ iceServers: this.opts.iceServers });
    entry.pc = pc;

    this.localStream?.getTracks().forEach((t) => pc.addTrack(t, this.localStream!));

    pc.onicecandidate = (e) => {
      if (e.candidate) this.send({ type: "signal", to: id, data: { type: "candidate", candidate: e.candidate.toJSON() } });
    };
    pc.ontrack = (e) => {
      entry.stream = e.streams[0] ?? new MediaStream([e.track]);
      this.emitPeers();
    };
    pc.onconnectionstatechange = () => {
      if (entry.pc !== pc) return;
      if (pc.connectionState === "connected") this.log("info", `Áudio conectado com ${entry.info.name}.`);
      if (pc.connectionState === "failed") {
        this.log("error", `Conexão com ${entry.info.name} falhou. Tentando reiniciar ICE…`);
        if (entry.initiator) void this.negotiate(id, true);
      }
      this.emitPeers();
    };

    if (entry.initiator) void this.negotiate(id, false);
    return pc;
  }

  private async negotiate(id: string, iceRestart: boolean) {
    const entry = this.peers.get(id);
    if (!entry?.pc) return;
    try {
      const offer = await entry.pc.createOffer({ iceRestart });
      await entry.pc.setLocalDescription(offer);
      this.send({ type: "signal", to: id, data: { type: "offer", sdp: offer.sdp } });
    } catch (err) {
      console.error("erro ao criar offer", err);
    }
  }

  private closePeer(id: string) {
    const entry = this.peers.get(id);
    if (!entry) return;
    entry.pc?.close();
    this.peers.delete(id);
  }

  private closeAllPeers() {
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    this.emitPeers();
  }

  private stopLocal() {
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = undefined;
  }

  // ---------- helpers ----------

  private send(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private fail(message: string) {
    this.set({ status: "error", error: message });
    this.log("error", message);
    this.stopLocal();
    this.closeAllPeers();
  }

  private log(kind: RoomEvent["kind"], text: string) {
    const events = [...this.state.events, { id: ++eventSeq, at: Date.now(), kind, text }].slice(-50);
    this.set({ events });
  }

  private emitPeers() {
    const peers: PeerView[] = [...this.peers.values()].map((e) => ({
      ...e.info,
      connection: e.pc?.connectionState ?? "new",
      stream: e.stream,
    }));
    this.set({ peers });
  }

  private set(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch };
    this.opts.onChange(this.state);
  }
}

export function musicLabel(m: MusicState): string {
  if (!m.title) return "um vídeo do YouTube";
  return `"${m.title}"`;
}

function micErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Permissão do microfone negada. Libere o acesso nas configurações do navegador e tente novamente.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "Nenhum microfone encontrado.";
    case "NotReadableError":
      return "O microfone está sendo usado por outro aplicativo.";
    default:
      return "Não foi possível acessar o microfone.";
  }
}
