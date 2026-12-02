export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080").replace(/\/$/, "");

export const WS_URL = API_URL.replace(/^http/, "ws");

/**
 * Servidores ICE. Por padrão só STUN público; para redes restritivas (NAT simétrico)
 * configure um TURN via NEXT_PUBLIC_ICE_SERVERS, ex.:
 * [{"urls":"turn:turn.exemplo.com:3478","username":"u","credential":"p"}]
 */
export const ICE_SERVERS: RTCIceServer[] = (() => {
  const raw = process.env.NEXT_PUBLIC_ICE_SERVERS;
  if (raw) {
    try {
      return JSON.parse(raw) as RTCIceServer[];
    } catch {
      console.warn("NEXT_PUBLIC_ICE_SERVERS inválido, usando STUN padrão");
    }
  }
  return [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];
})();
