package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	hblobs "github.com/just-akshit/helk/server/internal/blobs"
	hsync "github.com/just-akshit/helk/server/internal/sync"
)

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, nil))

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	dataDir := os.Getenv("DATA_DIR")
	if dataDir == "" {
		dataDir = "./data"
	}

	blobStore, err := hblobs.NewLocalDiskStore(filepath.Join(dataDir, "blobs"))
	if err != nil {
		logger.Error("init blob store failed", "err", err)
		os.Exit(1)
	}

	// NOTE: MemoryStore is ephemeral (local dev only) until SQLite/Postgres lands in the next phase.
	syncHandler := &hsync.Handler{Store: hsync.NewMemoryStore()}
	blobHandler := &hblobs.Handler{Store: blobStore}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "ok", "service": "helk-sync"})
	})
	mux.HandleFunc("POST /v1/sync/push", syncHandler.HandlePush)
	mux.HandleFunc("GET /v1/sync/pull", syncHandler.HandlePull)
	mux.HandleFunc("HEAD /v1/blobs/{sha256}", blobHandler.HandleHead)
	mux.HandleFunc("PUT /v1/blobs/{sha256}", blobHandler.HandlePut)
	mux.HandleFunc("GET /v1/blobs/{sha256}", blobHandler.HandleGet)

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           withCORS(mux),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		logger.Info("helk-sync listening", "addr", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Error("server failed", "err", err)
			os.Exit(1)
		}
	}()

	<-ctx.Done()
	logger.Info("shutting down helk-sync")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Error("graceful shutdown failed", "err", err)
	}
}

// NOTE: wildcard CORS is for local dev only; restrict to the deployed app origin when auth lands.
func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, PUT, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
