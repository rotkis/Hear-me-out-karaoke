package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"time"

	"github.com/gorilla/websocket"
)

type Server struct {
	hub            *Hub
	allowedOrigins []string // "*" libera qualquer origem
	upgrader       websocket.Upgrader
}

func NewServer(hub *Hub, allowedOrigins []string) *Server {
	s := &Server{hub: hub, allowedOrigins: allowedOrigins}
	s.upgrader = websocket.Upgrader{
		ReadBufferSize:  4096,
		WriteBufferSize: 4096,
		CheckOrigin: func(r *http.Request) bool {
			origin := r.Header.Get("Origin")
			return origin == "" || s.originAllowed(origin)
		},
	}
	return s
}

func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("POST /api/rooms", s.handleCreateRoom)
	mux.HandleFunc("GET /api/rooms/{code}", s.handleGetRoom)
	mux.HandleFunc("GET /ws/{code}", s.handleWS)
	return s.cors(mux)
}

func (s *Server) handleCreateRoom(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusCreated, s.hub.CreateRoom())
}

func (s *Server) handleGetRoom(w http.ResponseWriter, r *http.Request) {
	info, ok := s.hub.Info(NormalizeCode(r.PathValue("code")))
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": ErrRoomNotFound.Error()})
		return
	}
	writeJSON(w, http.StatusOK, info)
}

// handleWS faz o upgrade antes de validar a sala: o navegador não consegue ler
// o status HTTP de um handshake recusado, então o erro vai como mensagem WS.
func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	code := NormalizeCode(r.PathValue("code"))
	name := SanitizeName(r.URL.Query().Get("name"))

	client, err := s.hub.Join(code, name, r.URL.Query().Get("host"), conn)
	if err != nil {
		message := "Erro ao entrar na sala."
		switch {
		case errors.Is(err, ErrRoomNotFound):
			message = "Sala não encontrada."
		case errors.Is(err, ErrRoomFull):
			message = "A sala está cheia."
		}
		_ = conn.SetWriteDeadline(time.Now().Add(writeWait))
		_ = conn.WriteJSON(map[string]string{"type": "error", "code": err.Error(), "message": message})
		_ = conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.ClosePolicyViolation, err.Error()))
		conn.Close()
		return
	}
	go client.writePump()
	client.readPump(s.hub)
}

func (s *Server) originAllowed(origin string) bool {
	return slices.Contains(s.allowedOrigins, "*") || slices.Contains(s.allowedOrigins, origin)
}

func (s *Server) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if origin := r.Header.Get("Origin"); origin != "" && s.originAllowed(origin) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
