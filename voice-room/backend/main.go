package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func main() {
	port := env("PORT", "8080")
	capacity, err := strconv.Atoi(env("ROOM_CAPACITY", "2"))
	if err != nil || capacity < 2 {
		log.Fatalf("ROOM_CAPACITY inválido: %q", os.Getenv("ROOM_CAPACITY"))
	}
	origins := strings.Split(env("ALLOWED_ORIGINS", "http://localhost:3000"), ",")
	for i := range origins {
		origins[i] = strings.TrimSpace(origins[i])
	}

	hub := NewHub(capacity, 30*time.Minute, OEmbedFetcher(&http.Client{Timeout: 5 * time.Second}))
	stop := make(chan struct{})
	go hub.Janitor(stop)

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           NewServer(hub, origins).Routes(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("signaling server ouvindo em :%s (capacidade %d, origens %v)", port, capacity, origins)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	<-sig
	close(stop)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
