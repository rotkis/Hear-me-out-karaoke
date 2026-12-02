package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
)

var (
	ErrRoomNotFound = errors.New("room_not_found")
	ErrRoomFull     = errors.New("room_full")
)

const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // sem 0/O/1/I para evitar confusão
const codeLength = 6

// Participant é a representação pública de alguém conectado a uma sala.
type Participant struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Muted    bool      `json:"muted"`
	Host     bool      `json:"host"`
	JoinedAt time.Time `json:"joinedAt"`
}

// RoomInfo é o que a API REST devolve sobre uma sala.
type RoomInfo struct {
	Code         string        `json:"code"`
	Capacity     int           `json:"capacity"`
	Full         bool          `json:"full"`
	Participants []Participant `json:"participants"`
	CreatedAt    time.Time     `json:"createdAt"`
	Music        *Music        `json:"music"`
}

type Room struct {
	Code       string
	CreatedAt  time.Time
	EmptySince time.Time
	clients    map[string]*Client
	music      *Music
	// HostToken é entregue só para quem criou a sala; quem conecta com ele vira host.
	HostToken string
	hostID    string // id do cliente host conectado ("" se o host não está na sala)
}

// CreatedRoom é a resposta do POST /api/rooms (inclui o segredo do host).
type CreatedRoom struct {
	RoomInfo
	HostToken string `json:"hostToken"`
}

func (r *Room) participants(except string) []Participant {
	out := make([]Participant, 0, len(r.clients))
	for id, c := range r.clients {
		if id != except {
			out = append(out, c.Participant)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].JoinedAt.Before(out[j].JoinedAt) })
	return out
}

// Hub guarda todas as salas em memória. Todas as mutações e envios
// acontecem sob o mesmo mutex, o que garante ordem consistente das mensagens.
type Hub struct {
	mu       sync.Mutex
	rooms    map[string]*Room
	capacity int
	emptyTTL time.Duration
	// fetchMeta busca título/artista das músicas (substituível nos testes).
	fetchMeta MetadataFetcher
}

func NewHub(capacity int, emptyTTL time.Duration, fetchMeta MetadataFetcher) *Hub {
	return &Hub{rooms: make(map[string]*Room), capacity: capacity, emptyTTL: emptyTTL, fetchMeta: fetchMeta}
}

func (h *Hub) CreateRoom() CreatedRoom {
	h.mu.Lock()
	defer h.mu.Unlock()
	var code string
	for {
		code = randomString(codeAlphabet, codeLength)
		if _, exists := h.rooms[code]; !exists {
			break
		}
	}
	now := time.Now()
	room := &Room{Code: code, CreatedAt: now, EmptySince: now, clients: make(map[string]*Client),
		HostToken: randomString(codeAlphabet, 32)}
	h.rooms[code] = room
	return CreatedRoom{RoomInfo: h.infoLocked(room), HostToken: room.HostToken}
}

func (h *Hub) Info(code string) (RoomInfo, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	room, ok := h.rooms[code]
	if !ok {
		return RoomInfo{}, false
	}
	return h.infoLocked(room), true
}

func (h *Hub) infoLocked(r *Room) RoomInfo {
	return RoomInfo{
		Code:         r.Code,
		Capacity:     h.capacity,
		Full:         len(r.clients) >= h.capacity,
		Participants: r.participants(""),
		CreatedAt:    r.CreatedAt,
		Music:        r.music,
	}
}

// Join registra o cliente na sala, envia o "welcome" para ele e avisa os demais.
func (h *Hub) Join(code, name, hostToken string, conn *websocket.Conn) (*Client, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	room, ok := h.rooms[code]
	if !ok {
		return nil, ErrRoomNotFound
	}
	if len(room.clients) >= h.capacity {
		return nil, ErrRoomFull
	}
	c := &Client{
		Participant: Participant{ID: randomString(codeAlphabet, 12), Name: name, JoinedAt: time.Now()},
		room:        room,
		conn:        conn,
		send:        make(chan []byte, 64),
	}
	// Só um host conectado por vez (ex.: a mesma pessoa com duas abas abertas).
	if room.hostID == "" && hostToken != "" && subtle.ConstantTimeCompare([]byte(hostToken), []byte(room.HostToken)) == 1 {
		c.Host = true
		room.hostID = c.ID
	}
	others := room.participants("")
	room.clients[c.ID] = c

	c.enqueue(mustJSON(map[string]any{
		"type":         "welcome",
		"self":         c.Participant,
		"participants": others,
		"capacity":     h.capacity,
		"room":         room.Code,
		"music":        room.music,
		"serverTime":   nowMs(),
	}))
	h.broadcastLocked(room, c.ID, map[string]any{"type": "participant-joined", "participant": c.Participant})
	log.Printf("room %s: %q (%s) entrou (%d/%d)", room.Code, c.Name, c.ID, len(room.clients), h.capacity)
	return c, nil
}

func (h *Hub) Leave(c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	room := c.room
	if _, ok := room.clients[c.ID]; !ok {
		return
	}
	delete(room.clients, c.ID)
	close(c.send)
	if room.hostID == c.ID {
		room.hostID = ""
	}
	if len(room.clients) == 0 {
		room.EmptySince = time.Now()
		room.music = nil // sala vazia: a música para
	}
	h.broadcastLocked(room, c.ID, map[string]any{"type": "participant-left", "id": c.ID, "name": c.Name})
	log.Printf("room %s: %q (%s) saiu (%d/%d)", room.Code, c.Name, c.ID, len(room.clients), h.capacity)
}

// Relay repassa mensagens de sinalização WebRTC (offer/answer/candidate) para outro participante.
func (h *Hub) Relay(from *Client, to string, data json.RawMessage) {
	h.mu.Lock()
	defer h.mu.Unlock()
	target, ok := from.room.clients[to]
	if !ok || to == from.ID {
		return
	}
	if _, stillIn := from.room.clients[from.ID]; !stillIn {
		return
	}
	target.enqueue(mustJSON(map[string]any{"type": "signal", "from": from.ID, "data": data}))
}

func (h *Hub) SetMuted(c *Client, muted bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, ok := c.room.clients[c.ID]; !ok {
		return
	}
	c.Muted = muted
	h.broadcastLocked(c.room, c.ID, map[string]any{"type": "participant-updated", "participant": c.Participant})
}

// SetMusic troca a música da sala. A busca de metadados acontece fora do lock;
// se falhar, a música toca mesmo assim, só sem título.
func (h *Hub) SetMusic(c *Client, rawURL string) {
	if !h.isHost(c) {
		h.sendTo(c, map[string]any{"type": "music-error", "message": "Só o host da sala pode colocar músicas."})
		return
	}
	provider, id, canonical, err := ParseMusicURL(rawURL)
	if err != nil {
		h.sendTo(c, map[string]any{"type": "music-error", "message": "Link não suportado. Use um link de vídeo do YouTube."})
		return
	}
	var meta MusicMeta
	if h.fetchMeta != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		meta, err = h.fetchMeta(ctx, provider, canonical)
		cancel()
		if err != nil {
			log.Printf("metadados indisponíveis para %s: %v", canonical, err)
		}
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	if c.room.hostID != c.ID {
		return
	}
	c.room.music = &Music{
		Provider: provider, ID: id, URL: canonical,
		Title: meta.Title, Artist: meta.Artist, Thumbnail: meta.Thumbnail,
		AddedBy: c.Name, UpdatedAt: nowMs(),
	}
	log.Printf("room %s: %q colocou %s", c.room.Code, c.Name, canonical)
	h.broadcastMusicLocked(c, "set")
}

// ControlMusic aplica play/pause/seek. A posição vem do player de quem clicou.
func (h *Hub) ControlMusic(c *Client, action string, position float64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	m := c.room.music
	if c.room.hostID != c.ID || m == nil {
		return
	}
	position = clampPosition(position)
	switch action {
	case "pause":
		m.Paused = true
	case "play":
		m.Paused = false
	case "seek":
	default:
		return
	}
	m.Position = position
	m.UpdatedAt = nowMs()
	h.broadcastMusicLocked(c, action)
}

func (h *Hub) StopMusic(c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.room.hostID != c.ID || c.room.music == nil {
		return
	}
	c.room.music = nil
	h.broadcastMusicLocked(c, "stop")
}

func (h *Hub) broadcastMusicLocked(by *Client, action string) {
	h.broadcastLocked(by.room, "", map[string]any{
		"type": "music-state", "music": by.room.music, "action": action,
		"by": by.Name, "serverTime": nowMs(),
	})
}

func (h *Hub) isHost(c *Client) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return c.room.hostID == c.ID
}

// TimePong responde a sincronização de relógio (estilo NTP) do cliente.
func (h *Hub) TimePong(c *Client, t0 float64) {
	h.sendTo(c, map[string]any{"type": "time-pong", "t0": t0, "serverTime": preciseNowMs()})
}

func (h *Hub) sendTo(c *Client, msg any) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, ok := c.room.clients[c.ID]; ok {
		c.enqueue(mustJSON(msg))
	}
}

func (h *Hub) broadcastLocked(room *Room, except string, msg any) {
	payload := mustJSON(msg)
	for id, c := range room.clients {
		if id != except {
			c.enqueue(payload)
		}
	}
}

// Janitor remove salas vazias há mais tempo que emptyTTL.
func (h *Hub) Janitor(stop <-chan struct{}) {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-stop:
			return
		case <-t.C:
			h.sweep(time.Now())
		}
	}
}

func (h *Hub) sweep(now time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for code, room := range h.rooms {
		if len(room.clients) == 0 && now.Sub(room.EmptySince) > h.emptyTTL {
			delete(h.rooms, code)
		}
	}
}

func NormalizeCode(code string) string {
	return strings.ToUpper(strings.TrimSpace(code))
}

func SanitizeName(name string) string {
	name = strings.Join(strings.Fields(name), " ")
	if utf8.RuneCountInString(name) > 32 {
		name = string([]rune(name)[:32])
	}
	if name == "" {
		return "Convidado"
	}
	return name
}

func randomString(alphabet string, n int) string {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		panic(err)
	}
	for i := range buf {
		buf[i] = alphabet[int(buf[i])%len(alphabet)]
	}
	return string(buf)
}

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}
