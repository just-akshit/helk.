package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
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
	authToken := os.Getenv("HELK_AUTH_TOKEN")
	if authToken == "" {
		logger.Warn("HELK_AUTH_TOKEN is unset — running without auth (local dev only)")
	}
	corsOrigins := parseOrigins(os.Getenv("HELK_CORS_ORIGINS"))

	syncStore, err := hsync.OpenSQLiteStore(filepath.Join(dataDir, "helk.db"))
	if err != nil {
		logger.Error("init sqlite store failed", "err", err)
		os.Exit(1)
	}
	defer func() {
		if err := syncStore.Close(); err != nil {
			logger.Error("close sqlite store failed", "err", err)
		}
	}()

	blobStore, err := hblobs.NewLocalDiskStore(filepath.Join(dataDir, "blobs"))
	if err != nil {
		logger.Error("init blob store failed", "err", err)
		os.Exit(1)
	}

	syncHandler := &hsync.Handler{Store: syncStore}
	blobHandler := &hblobs.Handler{Store: blobStore}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "ok", "service": "helk-sync"})
	})
	mux.Handle("POST /v1/sync/push", withAuth(authToken, http.HandlerFunc(syncHandler.HandlePush)))
	mux.Handle("GET /v1/sync/pull", withAuth(authToken, http.HandlerFunc(syncHandler.HandlePull)))
	mux.Handle("HEAD /v1/blobs/{sha256}", withAuth(authToken, http.HandlerFunc(blobHandler.HandleHead)))
	mux.Handle("PUT /v1/blobs/{sha256}", withAuth(authToken, http.HandlerFunc(blobHandler.HandlePut)))
	mux.Handle("GET /v1/blobs/{sha256}", withAuth(authToken, http.HandlerFunc(blobHandler.HandleGet)))

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           withCORS(corsOrigins, mux),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		logger.Info("helk-sync listening", "addr", srv.Addr, "dataDir", dataDir)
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

func parseOrigins(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if trimmed := strings.TrimSpace(p); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func withAuth(token string, next http.Handler) http.Handler {
	if token == "" {
		return next
	}
	expected := []byte("Bearer " + token)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got := []byte(r.Header.Get("Authorization"))
		if len(got) != len(expected) || subtle.ConstantTimeCompare(got, expected) != 1 {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusUnauthorized)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "unauthorized"})
			return
		}
		next.ServeHTTP(w, r)
	})
}

// withCORS allows '*' only when origins is empty (local dev).
// When HELK_CORS_ORIGINS is set, only matching Origin headers are echoed back.
func withCORS(origins []string, next http.Handler) http.Handler {
	allowed := make(map[string]bool, len(origins))
	for _, o := range origins {
		allowed[o] = true
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if len(allowed) == 0 {
			w.Header().Set("Access-Control-Allow-Origin", "*")
		} else {
			w.Header().Set("Vary", "Origin")
			if origin := r.Header.Get("Origin"); allowed[origin] {
				w.Header().Set("Access-Control-Allow-Origin", origin)
			}
		}
		w.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, PUT, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
