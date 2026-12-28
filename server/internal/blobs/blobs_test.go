package blobs

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func hashBytes(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func TestBlobPutHeadGetRoundTrip(t *testing.T) {
	store, err := NewLocalDiskStore(t.TempDir())
	if err != nil {
		t.Fatalf("new store: %v", err)
	}
	h := &Handler{Store: store}

	mux := http.NewServeMux()
	mux.HandleFunc("HEAD /v1/blobs/{sha256}", h.HandleHead)
	mux.HandleFunc("PUT /v1/blobs/{sha256}", h.HandlePut)
	mux.HandleFunc("GET /v1/blobs/{sha256}", h.HandleGet)

	data := []byte("%PDF-1.4 sample book content")
	hash := hashBytes(data)

	// 1. Before upload: HEAD returns 404.
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodHead, "/v1/blobs/"+hash, nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 before upload, got %d", rec.Code)
	}

	// 2. Upload with matching hash: 201 Created.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/v1/blobs/"+hash, bytes.NewReader(data)))
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 on put, got %d: %s", rec.Code, rec.Body.String())
	}

	// 3. After upload: HEAD returns 200 (deduplication works).
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodHead, "/v1/blobs/"+hash, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 after upload, got %d", rec.Code)
	}

	// 4. GET returns exact bytes.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/blobs/"+hash, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on get, got %d", rec.Code)
	}
	got, _ := io.ReadAll(rec.Body)
	if !bytes.Equal(got, data) {
		t.Fatalf("round-trip mismatch: got %q want %q", got, data)
	}
}

func TestBlobRejectsBadHashAndMismatch(t *testing.T) {
	store, err := NewLocalDiskStore(t.TempDir())
	if err != nil {
		t.Fatalf("new store: %v", err)
	}
	h := &Handler{Store: store}

	mux := http.NewServeMux()
	mux.HandleFunc("PUT /v1/blobs/{sha256}", h.HandlePut)
	mux.HandleFunc("GET /v1/blobs/{sha256}", h.HandleGet)

	// Path traversal / invalid hash rejected with 400.
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/blobs/not-a-hash", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for bad hash, got %d", rec.Code)
	}

	// Mismatched payload rejected with 400 and never saved.
	wrongHash := hashBytes([]byte("expected"))
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/v1/blobs/"+wrongHash, bytes.NewReader([]byte("actual"))))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for hash mismatch, got %d", rec.Code)
	}
	exists, _ := store.Exists(wrongHash)
	if exists {
		t.Fatal("mismatched blob must not persist on disk")
	}
}
