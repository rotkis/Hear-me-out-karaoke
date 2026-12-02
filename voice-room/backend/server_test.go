package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

type msg map[string]any

var lastHostToken string

func setup(t *testing.T) (*httptest.Server, string) {
	t.Helper()
	ts := httptest.NewServer(NewServer(NewHub(2, time.Minute, fakeMeta), []string{"*"}).Routes())
	t.Cleanup(ts.Close)
	res, err := http.Post(ts.URL+"/api/rooms", "application/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusCreated {
		t.Fatalf("status = %d", res.StatusCode)
	}
	var info CreatedRoom
	_ = json.NewDecoder(res.Body).Decode(&info)
	if len(info.Code) != codeLength || info.HostToken == "" {
		t.Fatalf("created = %+v", info)
	}
	lastHostToken = info.HostToken
	return ts, info.Code
}

func dial(t *testing.T, ts *httptest.Server, code, name string) *websocket.Conn {
	t.Helper()
	url := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws/" + strings.ToLower(code) + "?name=" + name
	conn, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	return conn
}

func read(t *testing.T, c *websocket.Conn) msg {
	t.Helper()
	_ = c.SetReadDeadline(time.Now().Add(2 * time.Second))
	var m msg
	if err := c.ReadJSON(&m); err != nil {
		t.Fatal(err)
	}
	return m
}

func TestRoomFlow(t *testing.T) {
	ts, code := setup(t)

	a := dial(t, ts, code, "Ana")
	welcomeA := read(t, a)
	if welcomeA["type"] != "welcome" || len(welcomeA["participants"].([]any)) != 0 {
		t.Fatalf("welcome A = %v", welcomeA)
	}
	idA := welcomeA["self"].(map[string]any)["id"].(string)

	b := dial(t, ts, code, "Bruno")
	welcomeB := read(t, b)
	others := welcomeB["participants"].([]any)
	if len(others) != 1 || others[0].(map[string]any)["id"] != idA {
		t.Fatalf("welcome B = %v", welcomeB)
	}
	idB := welcomeB["self"].(map[string]any)["id"].(string)

	joined := read(t, a)
	if joined["type"] != "participant-joined" || joined["participant"].(map[string]any)["name"] != "Bruno" {
		t.Fatalf("joined = %v", joined)
	}

	// sala cheia
	c := dial(t, ts, code, "Carla")
	if m := read(t, c); m["type"] != "error" || m["code"] != "room_full" {
		t.Fatalf("expected room_full, got %v", m)
	}

	// info REST
	res, _ := http.Get(ts.URL + "/api/rooms/" + code)
	var info RoomInfo
	_ = json.NewDecoder(res.Body).Decode(&info)
	res.Body.Close()
	if !info.Full || len(info.Participants) != 2 {
		t.Fatalf("info = %+v", info)
	}

	// relay de sinalização
	_ = b.WriteJSON(msg{"type": "signal", "to": idA, "data": msg{"type": "offer", "sdp": "x"}})
	sig := read(t, a)
	if sig["type"] != "signal" || sig["from"] != idB || sig["data"].(map[string]any)["sdp"] != "x" {
		t.Fatalf("signal = %v", sig)
	}

	// mute
	_ = a.WriteJSON(msg{"type": "mute", "muted": true})
	upd := read(t, b)
	if upd["type"] != "participant-updated" || upd["participant"].(map[string]any)["muted"] != true {
		t.Fatalf("update = %v", upd)
	}

	// saída
	b.Close()
	left := read(t, a)
	if left["type"] != "participant-left" || left["id"] != idB {
		t.Fatalf("left = %v", left)
	}
}

func TestRoomNotFound(t *testing.T) {
	ts, _ := setup(t)
	c := dial(t, ts, "ZZZZZZ", "x")
	if m := read(t, c); m["type"] != "error" || m["code"] != "room_not_found" {
		t.Fatalf("got %v", m)
	}
	res, _ := http.Get(ts.URL + "/api/rooms/ZZZZZZ")
	if res.StatusCode != http.StatusNotFound {
		t.Fatalf("status = %d", res.StatusCode)
	}
}
