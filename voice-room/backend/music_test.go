package main

import (
	"context"
	"testing"

	"github.com/gorilla/websocket"
)

func fakeMeta(_ context.Context, provider, canonical string) (MusicMeta, error) {
	return MusicMeta{Title: "Título de " + provider, Artist: "Artista"}, nil
}

func TestParseMusicURL(t *testing.T) {
	cases := []string{
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ",
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&t=42s",
		"youtube.com/watch?v=dQw4w9WgXcQ",
		"https://m.youtube.com/watch?v=dQw4w9WgXcQ",
		"https://music.youtube.com/watch?v=dQw4w9WgXcQ&si=abc",
		"https://youtu.be/dQw4w9WgXcQ?si=xyz",
		"https://www.youtube.com/shorts/dQw4w9WgXcQ",
		"https://www.youtube.com/embed/dQw4w9WgXcQ",
	}
	for _, in := range cases {
		p, id, _, err := ParseMusicURL(in)
		if err != nil || p != "youtube" || id != "dQw4w9WgXcQ" {
			t.Errorf("%s => %s %s %v", in, p, id, err)
		}
	}
	for _, bad := range []string{"", "https://example.com/x", "https://www.youtube.com/watch?v=short",
		"https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT", "https://youtube.com/@canal"} {
		if _, _, _, err := ParseMusicURL(bad); err == nil {
			t.Errorf("deveria rejeitar %q", bad)
		}
	}
}

func TestHostAndMusicFlow(t *testing.T) {
	ts, code := setup(t)
	host := lastHostToken

	a := dial(t, ts, code, "Ana&host="+host)
	if w := read(t, a); w["self"].(map[string]any)["host"] != true {
		t.Fatalf("criador deveria ser host: %v", w)
	}
	// mesma pessoa em outra aba com o token: não vira um segundo host
	b := dial(t, ts, code, "Bruno&host="+host)
	if w := read(t, b); w["self"].(map[string]any)["host"] != false {
		t.Fatalf("segundo host não permitido: %v", w)
	}
	read(t, a) // joined

	// convidado não pode colocar música
	_ = b.WriteJSON(msg{"type": "music-set", "url": "https://youtu.be/dQw4w9WgXcQ"})
	if m := read(t, b); m["type"] != "music-error" {
		t.Fatalf("convidado não deveria tocar: %v", m)
	}

	_ = a.WriteJSON(msg{"type": "music-set", "url": "https://example.com/nope"})
	if m := read(t, a); m["type"] != "music-error" {
		t.Fatalf("esperava music-error, veio %v", m)
	}

	_ = a.WriteJSON(msg{"type": "music-set", "url": "https://youtu.be/dQw4w9WgXcQ"})
	for _, c := range []*websocket.Conn{a, b} {
		m := read(t, c)
		music := m["music"].(map[string]any)
		if m["type"] != "music-state" || m["action"] != "set" || m["by"] != "Ana" ||
			music["id"] != "dQw4w9WgXcQ" || music["title"] != "Título de youtube" || music["paused"] != false {
			t.Fatalf("music-state = %v", m)
		}
	}

	// convidado tentando pausar é ignorado; host pausa
	_ = b.WriteJSON(msg{"type": "music-control", "action": "pause", "position": 1})
	_ = a.WriteJSON(msg{"type": "music-control", "action": "pause", "position": 42.5})
	m := read(t, b)
	music := m["music"].(map[string]any)
	if m["action"] != "pause" || music["paused"] != true || music["position"] != 42.5 {
		t.Fatalf("pause = %v", m)
	}
	read(t, a)

	// sincronização de relógio
	_ = b.WriteJSON(msg{"type": "time-ping", "t0": 123.5})
	if p := read(t, b); p["type"] != "time-pong" || p["t0"] != 123.5 || p["serverTime"].(float64) < 1e12 {
		t.Fatalf("pong = %v", p)
	}

	// host sai e volta: continua host; música continua na sala
	a.Close()
	read(t, b) // left
	a2 := dial(t, ts, code, "Ana&host="+host)
	w := read(t, a2)
	if w["self"].(map[string]any)["host"] != true || w["music"].(map[string]any)["position"] != 42.5 {
		t.Fatalf("host voltando: %v", w)
	}
	read(t, b) // joined

	_ = a2.WriteJSON(msg{"type": "music-stop"})
	if m := read(t, b); m["action"] != "stop" || m["music"] != nil {
		t.Fatalf("stop = %v", m)
	}
}
