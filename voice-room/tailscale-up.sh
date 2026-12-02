#!/usr/bin/env bash
# Sobe backend + frontend e publica os dois no tailnet com HTTPS (`tailscale serve`).
# O microfone do navegador só funciona em contexto seguro, por isso HTTPS é obrigatório.
set -euo pipefail
cd "$(dirname "$0")"

HOST="${TS_HOST:-$(tailscale status --json | grep -o '"DNSName": *"[^"]*"' | head -1 | sed -E 's/.*"([^"]+)".*/\1/' | sed 's/\.$//')}"
WEB_PORT="${WEB_PORT:-3000}"
API_PORT="${API_PORT:-8080}"
API_HTTPS_PORT="${API_HTTPS_PORT:-8443}"

[ -n "$HOST" ] || { echo "não consegui descobrir o nome MagicDNS do tailnet" >&2; exit 1; }

echo "-> backend :$API_PORT (origens: https://$HOST, http://localhost:$WEB_PORT)"
( cd backend && PORT="$API_PORT" ALLOWED_ORIGINS="https://$HOST,http://localhost:$WEB_PORT" exec go run . ) &
BACK_PID=$!

echo "-> frontend :$WEB_PORT (NEXT_PUBLIC_API_URL=https://$HOST:$API_HTTPS_PORT)"
( cd frontend && NEXT_PUBLIC_API_URL="https://$HOST:$API_HTTPS_PORT" exec npm run dev -- --hostname 127.0.0.1 --port "$WEB_PORT" ) &
FRONT_PID=$!

cleanup() {
  kill "$BACK_PID" "$FRONT_PID" 2>/dev/null || true
  wait "$BACK_PID" "$FRONT_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

for _ in $(seq 1 60); do
  curl -sf "http://127.0.0.1:$API_PORT/healthz" >/dev/null && break
  sleep 1
done

tailscale serve --bg --https=443 "http://127.0.0.1:$WEB_PORT"
tailscale serve --bg --https="$API_HTTPS_PORT" "http://127.0.0.1:$API_PORT"

cat <<EOF

Pronto. Abra em qualquer dispositivo do tailnet:

    https://$HOST

(backend: https://$HOST:$API_HTTPS_PORT — CORS liberado só para https://$HOST)

Para derrubar: Ctrl+C. Para desfazer a publicação: tailscale serve reset
EOF

wait
