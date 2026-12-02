package main

import (
	"encoding/json"
	"time"

	"github.com/gorilla/websocket"
)

const (
	writeWait      = 10 * time.Second
	pongWait       = 60 * time.Second
	pingPeriod     = 45 * time.Second
	maxMessageSize = 64 * 1024
)

// Client é uma conexão WebSocket de um participante.
type Client struct {
	Participant
	room *Room
	conn *websocket.Conn
	send chan []byte
}

type inbound struct {
	Type  string          `json:"type"`
	To    string          `json:"to,omitempty"`
	Data  json.RawMessage `json:"data,omitempty"`
	Muted bool            `json:"muted,omitempty"`
	// música
	URL      string  `json:"url,omitempty"`
	Action   string  `json:"action,omitempty"`
	Position float64 `json:"position,omitempty"`
	T0       float64 `json:"t0,omitempty"` // time-ping
}

// enqueue deve ser chamado com o mutex do Hub travado.
func (c *Client) enqueue(msg []byte) {
	select {
	case c.send <- msg:
	default:
		// Cliente lento demais: derruba a conexão; o readPump fará o Leave.
		go c.conn.Close()
	}
}

func (c *Client) readPump(h *Hub) {
	defer func() {
		h.Leave(c)
		c.conn.Close()
	}()
	c.conn.SetReadLimit(maxMessageSize)
	_ = c.conn.SetReadDeadline(time.Now().Add(pongWait))
	c.conn.SetPongHandler(func(string) error {
		return c.conn.SetReadDeadline(time.Now().Add(pongWait))
	})
	for {
		var msg inbound
		if err := c.conn.ReadJSON(&msg); err != nil {
			return
		}
		switch msg.Type {
		case "signal":
			if msg.To != "" && len(msg.Data) > 0 {
				h.Relay(c, msg.To, msg.Data)
			}
		case "mute":
			h.SetMuted(c, msg.Muted)
		case "music-set":
			h.SetMusic(c, msg.URL)
		case "music-control":
			h.ControlMusic(c, msg.Action, msg.Position)
		case "music-stop":
			h.StopMusic(c)
		case "time-ping":
			h.TimePong(c, msg.T0)
		}
	}
}

func (c *Client) writePump() {
	ticker := time.NewTicker(pingPeriod)
	defer func() {
		ticker.Stop()
		c.conn.Close()
	}()
	for {
		select {
		case msg, ok := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if !ok {
				_ = c.conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""))
				return
			}
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}
