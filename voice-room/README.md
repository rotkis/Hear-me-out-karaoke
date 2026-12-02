# Voice Room — MVP

Salas de voz em tempo real com WebRTC P2P.

- **backend/** — Go: API REST de salas + servidor de sinalização WebSocket (`gorilla/websocket`)
- **frontend/** — Next.js 16 (App Router, TypeScript): UI das salas + WebRTC de áudio no navegador

## Como rodar

```bash
cd backend && go run .
```

```bash
cd frontend && npm install && npm run dev
```

Abra http://localhost:3000 em duas abas/navegadores, crie uma sala em uma e entre com o código (ou link de convite) na outra.

### Pelo Tailscale (outros dispositivos do tailnet)

O microfone só funciona em contexto seguro, então `http://100.x.y.z:3000` **não** serve — o acesso precisa ser HTTPS.
O jeito mais simples é publicar os dois serviços com `tailscale serve`:

```bash
./tailscale-up.sh
```

O script sobe backend e frontend, descobre o nome MagicDNS da máquina e publica:
`https://<host>.<tailnet>.ts.net` → frontend (443) e `https://<host>.<tailnet>.ts.net:8443` → backend.
O CORS/WebSocket do backend já é liberado para essa origem.

Pré-requisito: **Serve** habilitado no tailnet (painel → DNS/HTTPS, ou o link que o próprio comando
`tailscale serve` mostra na primeira execução) e MagicDNS ativo. Para desfazer: `tailscale serve reset`.

## Variáveis de ambiente

| Onde | Variável | Padrão | Descrição |
|---|---|---|---|
| backend | `PORT` | `8080` | Porta HTTP |
| backend | `ROOM_CAPACITY` | `2` | Máximo de participantes por sala |
| backend | `ALLOWED_ORIGINS` | `http://localhost:3000` | Origens liberadas (CORS + WebSocket), separadas por vírgula; `*` libera tudo |
| frontend | `NEXT_PUBLIC_API_URL` | `http://localhost:8080` | URL do backend (o WS é derivado: http→ws, https→wss) |
| frontend | `NEXT_PUBLIC_ICE_SERVERS` | STUN do Google | JSON de `RTCIceServer[]` — configure um TURN para redes com NAT restritivo |

## Arquitetura

```
Navegador A ──WS──┐                ┌──WS── Navegador B
                  ├── backend Go ──┤   (só sinalização: offer/answer/ICE, presença, mute)
                  └────────────────┘
Navegador A ◄════════ áudio WebRTC P2P (SRTP) ════════► Navegador B
```

O áudio **não passa pelo servidor**; o Go só troca as mensagens de sinalização.

### API REST

- `POST /api/rooms` → `201 { code, capacity, full, participants, createdAt }`
- `GET /api/rooms/{code}` → `200` mesma estrutura, ou `404`
- `GET /healthz`

### Protocolo WebSocket — `GET /ws/{code}?name=Fulano`

Servidor → cliente:

| type | campos | quando |
|---|---|---|
| `welcome` | `self`, `participants`, `capacity` | ao entrar (lista de quem já estava) |
| `participant-joined` | `participant` | alguém entrou |
| `participant-left` | `id`, `name` | alguém saiu / caiu |
| `participant-updated` | `participant` | mudou o mute |
| `signal` | `from`, `data` | offer / answer / candidate repassado |
| `error` | `code` (`room_not_found`, `room_full`), `message` | conexão recusada |

Cliente → servidor: `{ type: "signal", to, data }` e `{ type: "mute", muted }`.

**Negociação sem colisão:** quem entra recebe o `welcome` e cria a *offer* para cada participante existente; quem já estava só responde. Se a conexão P2P falhar, o lado que fez a offer tenta um *ICE restart*.

## Escopo do MVP

**Sala multiplayer**
- [x] Criar sala (código de 6 caracteres, sem caracteres ambíguos)
- [x] Entrar por código ou link (botões "Copiar código" e "Copiar link"; o campo aceita os dois)
- [x] Lista de participantes conectados (com prévia antes de entrar)
- [x] Dois participantes por sala (configurável); o terceiro vê "Sala cheia"
- [x] Aviso de entrada/saída no log de atividade

**Comunicação P2P**
- [x] Pedido de permissão do microfone, com mensagens de erro claras (negado, sem dispositivo, em uso, sem HTTPS)
- [x] Conexão WebRTC entre os participantes
- [x] Voz em tempo real (eco/ruído/ganho automáticos) + indicador de quem está falando
- [x] Ativar/desativar microfone (propagado aos outros)
- [x] Estado da conexão: servidor (badge no topo) e P2P por participante

**Host**
- [x] Quem cria a sala é o host (recebe um token secreto, guardado só na aba que criou a sala)
- [x] Só o host coloca, pausa, avança e remove músicas; o servidor também valida isso
- [x] Se o host recarregar a página ou sair e voltar pela mesma aba, continua host

**Reprodução musical (YouTube)**
- [x] Adicionar música por link do YouTube (watch, youtu.be, shorts, music.youtube.com)
- [x] Nome, canal e capa quando os metadados estão disponíveis (oEmbed, buscado pelo backend)
- [x] Toca no fundo para todos da sala, sincronizada; quem entra depois começa no ponto certo
- [x] Volume da música individual, para ficar por baixo da voz

**Sincronização:** os relógios são alinhados com o servidor (estilo NTP, usando a medição com menor latência).
A cada 250ms cada player compara a própria posição com a posição da sala. Se a diferença passar de 150ms,
ele faz um seek, adiantado pelo tempo que o player leva para retomar (esse tempo é aprendido a cada seek).
O valor "sync ±X ms" na tela mostra a diferença atual.

Mensagens WS: cliente → `music-set {url}`, `music-control {action: play|pause|seek, position}`, `music-stop`, `time-ping {t0}`;
servidor → `music-state {music, action, by, serverTime}`, `music-error {message}`, `time-pong {t0, serverTime}`.

### Limitações da música
- Playlists não são aceitas, só vídeos individuais. Alguns vídeos bloqueiam a reprodução fora do YouTube.
- Se o navegador bloquear o autoplay, aparece o botão "Clique para ouvir a música".
- Sem fone de ouvido, o microfone capta a música da caixa de som e manda para a outra pessoa pela chamada,
  e ela ouve a música repetida com atraso (eco). Com duas abas no mesmo computador isso sempre acontece.

## Testes

```bash
cd backend && go test -race ./...
```

Cobre criação de sala, entrada, sala cheia, sala inexistente, repasse de sinalização, mute e saída.

## Limitações conhecidas (próximos passos)

- Salas ficam em memória (reinício do servidor apaga tudo; uma instância só). Salas vazias somem após 30 min.
- Sem TURN próprio: em redes corporativas/4G com NAT simétrico a conexão P2P pode falhar — configure `NEXT_PUBLIC_ICE_SERVERS` com um TURN (ex.: coturn).
- Sem reconexão automática do WebSocket (há botão "Tentar novamente").
- Fora de `localhost`, o microfone exige HTTPS (e o backend precisa de `wss://`).
