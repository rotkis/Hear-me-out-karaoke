import { API_URL } from "./config";
import type { MusicState, Participant } from "./voice-session";

export interface RoomInfo {
  code: string;
  capacity: number;
  full: boolean;
  participants: Participant[];
  createdAt: string;
  music: MusicState | null;
}

export async function createRoom(): Promise<RoomInfo & { hostToken: string }> {
  const res = await fetch(`${API_URL}/api/rooms`, { method: "POST" });
  if (!res.ok) throw new Error("Não foi possível criar a sala.");
  const room = await res.json();
  saveHostToken(room.code, room.hostToken);
  return room;
}

// O token de host fica no sessionStorage: vale só para a aba que criou a sala
// (sobrevive a recarregar a página, mas outra aba não vira host).
const hostKey = (code: string) => `voice-room:host:${code}`;

function saveHostToken(code: string, token: string) {
  try {
    sessionStorage.setItem(hostKey(code), token);
  } catch {
    /* ignore */
  }
}

export function loadHostToken(code: string): string {
  try {
    return sessionStorage.getItem(hostKey(code)) ?? "";
  } catch {
    return "";
  }
}

/** Retorna null se a sala não existir. */
export async function getRoom(code: string): Promise<RoomInfo | null> {
  const res = await fetch(`${API_URL}/api/rooms/${encodeURIComponent(code)}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Erro ao consultar a sala.");
  return res.json();
}

export function normalizeCode(code: string) {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Aceita tanto o código ("ABC123") quanto o link de convite (".../room/ABC123"). */
export function extractCode(input: string): string {
  const fromLink = input.match(/\/room\/([A-Za-z0-9]{6})/);
  if (fromLink) return fromLink[1].toUpperCase();
  return normalizeCode(input).slice(0, 6);
}

const NAME_KEY = "voice-room:name";

export function loadName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveName(name: string) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* ignore */
  }
}
