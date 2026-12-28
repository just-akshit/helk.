package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestWithCORS(t *testing.T) {
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	// Empty origins -> wildcard '*' (local dev default).
	h := withCORS(nil, inner)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodOptions, "/v1/sync/push", nil))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("OPTIONS expected 204, got %d", rec.Code)
	}
	if rec.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal("missing CORS allow-origin header")
	}

	// Explicit allowlist echoes allowed origin and omits disallowed origin.
	h = withCORS(parseOrigins("https://helk.app, https://dev.helk.app"), inner)
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	req.Header.Set("Origin", "https://helk.app")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || rec.Header().Get("Access-Control-Allow-Origin") != "https://helk.app" {
		t.Fatalf("expected allowed origin echoed, got code=%d origin=%q", rec.Code, rec.Header().Get("Access-Control-Allow-Origin"))
	}

	req = httptest.NewRequest(http.MethodGet, "/healthz", nil)
	req.Header.Set("Origin", "https://evil.example")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("disallowed origin must not be echoed, got %q", rec.Header().Get("Access-Control-Allow-Origin"))
	}
}

func TestWithAuth(t *testing.T) {
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	h := withAuth("secret-token", inner)

	// Missing header -> 401.
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/sync/pull", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("missing token expected 401, got %d", rec.Code)
	}

	// Wrong header -> 401.
	req := httptest.NewRequest(http.MethodGet, "/v1/sync/pull", nil)
	req.Header.Set("Authorization", "Bearer wrong")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong token expected 401, got %d", rec.Code)
	}

	// Valid header -> 200.
	req = httptest.NewRequest(http.MethodGet, "/v1/sync/pull", nil)
	req.Header.Set("Authorization", "Bearer secret-token")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("valid token expected 200, got %d", rec.Code)
	}

	// Empty token disables auth (local dev).
	rec = httptest.NewRecorder()
	withAuth("", inner).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/sync/pull", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("empty token expected 200, got %d", rec.Code)
	}
}
