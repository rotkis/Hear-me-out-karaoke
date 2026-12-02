package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// Music é a música compartilhada da sala. A posição atual é calculada assim:
//
//	paused ? Position : Position + (agora - UpdatedAt) / 1000
//
// usando o relógio do servidor (o cliente corrige com serverTime).
type Music struct {
	Provider  string  `json:"provider"` // "youtube"
	ID        string  `json:"id"`       // videoId
	URL       string  `json:"url"`
	Title     string  `json:"title,omitempty"`
	Artist    string  `json:"artist,omitempty"`
	Thumbnail string  `json:"thumbnail,omitempty"`
	AddedBy   string  `json:"addedBy"`
	Paused    bool    `json:"paused"`
	Position  float64 `json:"position"`  // segundos no instante UpdatedAt
	UpdatedAt int64   `json:"updatedAt"` // unix ms (relógio do servidor)
}

type MusicMeta struct {
	Title, Artist, Thumbnail string
}

// MetadataFetcher busca título/artista/capa de um link já normalizado.
type MetadataFetcher func(ctx context.Context, provider, canonicalURL string) (MusicMeta, error)

var ErrUnsupportedLink = errors.New("unsupported_link")

var (
	youtubeIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)
)

// ParseMusicURL aceita links do YouTube (watch, youtu.be, shorts, embed, live,
// music.youtube.com).
func ParseMusicURL(raw string) (provider, id, canonical string, err error) {
	raw = strings.TrimSpace(raw)
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, perr := url.Parse(raw)
	if perr != nil {
		return "", "", "", ErrUnsupportedLink
	}
	host := strings.ToLower(u.Hostname())
	for _, p := range []string{"www.", "m.", "music."} {
		host = strings.TrimPrefix(host, p)
	}
	segs := strings.FieldsFunc(u.Path, func(r rune) bool { return r == '/' })

	switch host {
	case "youtube.com", "youtube-nocookie.com":
		var vid string
		if len(segs) == 1 && segs[0] == "watch" {
			vid = u.Query().Get("v")
		} else if len(segs) >= 2 && (segs[0] == "shorts" || segs[0] == "embed" || segs[0] == "live" || segs[0] == "v") {
			vid = segs[1]
		}
		if youtubeIDRe.MatchString(vid) {
			return "youtube", vid, "https://www.youtube.com/watch?v=" + vid, nil
		}
	case "youtu.be":
		if len(segs) >= 1 && youtubeIDRe.MatchString(segs[0]) {
			return "youtube", segs[0], "https://www.youtube.com/watch?v=" + segs[0], nil
		}
	}
	return "", "", "", ErrUnsupportedLink
}

// OEmbedFetcher usa o endpoint público de oEmbed do YouTube.
func OEmbedFetcher(client *http.Client) MetadataFetcher {
	endpoints := map[string]string{
		"youtube": "https://www.youtube.com/oembed?format=json&url=",
	}
	return func(ctx context.Context, provider, canonical string) (MusicMeta, error) {
		base, ok := endpoints[provider]
		if !ok {
			return MusicMeta{}, ErrUnsupportedLink
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+url.QueryEscape(canonical), nil)
		if err != nil {
			return MusicMeta{}, err
		}
		res, err := client.Do(req)
		if err != nil {
			return MusicMeta{}, err
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return MusicMeta{}, fmt.Errorf("oembed %s: status %d", provider, res.StatusCode)
		}
		var body struct {
			Title        string `json:"title"`
			AuthorName   string `json:"author_name"`
			ThumbnailURL string `json:"thumbnail_url"`
		}
		if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body); err != nil {
			return MusicMeta{}, err
		}
		return MusicMeta{Title: body.Title, Artist: body.AuthorName, Thumbnail: body.ThumbnailURL}, nil
	}
}

func nowMs() int64 { return time.Now().UnixMilli() }

// preciseNowMs tem resolução de microssegundos, usado na sincronização de relógio.
func preciseNowMs() float64 { return float64(time.Now().UnixMicro()) / 1000 }

func (m *Music) currentPosition(now int64) float64 {
	if m.Paused {
		return m.Position
	}
	return m.Position + float64(now-m.UpdatedAt)/1000
}

func clampPosition(p float64) float64 {
	if math.IsNaN(p) || math.IsInf(p, 0) || p < 0 {
		return 0
	}
	return math.Min(p, 24*3600)
}
