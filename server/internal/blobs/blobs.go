// Package blobs handles content-addressed binary file storage (PDFs, EPUBs, covers).
// Every file is keyed by its lowercase hex SHA-256 hash so identical files are stored once.
package blobs

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
)

var (
	// ErrNotFound is returned when a blob hash does not exist in storage.
	ErrNotFound = errors.New("blob not found")
	// ErrHashMismatch is returned when uploaded bytes do not match the declared SHA-256 hash.
	ErrHashMismatch = errors.New("sha256 mismatch")
	// sha256Hex ensures hashes are strictly 64 lowercase hex chars (blocks path traversal).
	sha256Hex = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// BlobStore is the storage boundary. LocalDiskStore works today with zero cloud setup;
// R2Store (Cloudflare R2 / S3 / MinIO) can implement this exact interface later.
type BlobStore interface {
	Exists(hash string) (bool, error)
	Put(hash string, r io.Reader) (size int64, err error)
	Open(hash string) (rc io.ReadCloser, size int64, err error)
}

// LocalDiskStore saves content-addressed blobs under Dir/<sha256>.
type LocalDiskStore struct {
	Dir string
}

// NewLocalDiskStore creates the blob directory if needed, sweeps orphaned temp files,
// and returns a LocalDiskStore.
func NewLocalDiskStore(dir string) (*LocalDiskStore, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("create blob dir: %w", err)
	}
	if matches, err := filepath.Glob(filepath.Join(dir, ".upload-*")); err == nil {
		for _, m := range matches {
			_ = os.Remove(m)
		}
	}
	return &LocalDiskStore{Dir: dir}, nil
}

func (s *LocalDiskStore) path(hash string) string {
	return filepath.Join(s.Dir, hash)
}

func (s *LocalDiskStore) Exists(hash string) (bool, error) {
	if !sha256Hex.MatchString(hash) {
		return false, nil
	}
	_, err := os.Stat(s.path(hash))
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	return err == nil, err
}

func (s *LocalDiskStore) Put(hash string, r io.Reader) (int64, error) {
	if !sha256Hex.MatchString(hash) {
		return 0, errors.New("invalid sha256 hash")
	}

	// Write to a temp file in the same directory so the final rename is atomic.
	tmp, err := os.CreateTemp(s.Dir, ".upload-*")
	if err != nil {
		return 0, fmt.Errorf("create temp blob: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
	}

	h := sha256.New()
	n, err := io.Copy(tmp, io.TeeReader(r, h))
	if err != nil {
		cleanup()
		return 0, fmt.Errorf("write blob: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return 0, fmt.Errorf("close blob: %w", err)
	}

	got := hex.EncodeToString(h.Sum(nil))
	if got != hash {
		_ = os.Remove(tmpName)
		return 0, ErrHashMismatch
	}

	if err := os.Rename(tmpName, s.path(hash)); err != nil {
		_ = os.Remove(tmpName)
		return 0, fmt.Errorf("commit blob: %w", err)
	}
	return n, nil
}

func (s *LocalDiskStore) Open(hash string) (io.ReadCloser, int64, error) {
	if !sha256Hex.MatchString(hash) {
		return nil, 0, ErrNotFound
	}
	f, err := os.Open(s.path(hash))
	if errors.Is(err, os.ErrNotExist) {
		return nil, 0, ErrNotFound
	}
	if err != nil {
		return nil, 0, err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, 0, err
	}
	return f, info.Size(), nil
}

// Handler exposes HEAD/PUT/GET /v1/blobs/{sha256}.
type Handler struct {
	Store        BlobStore
	MaxSizeBytes int64
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (h *Handler) maxBytes() int64 {
	if h.MaxSizeBytes > 0 {
		return h.MaxSizeBytes
	}
	return 250 << 20 // 250 MiB default ceiling per book
}

// HandleHead checks whether a blob already exists (deduplication before upload).
func (h *Handler) HandleHead(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("sha256")
	if !sha256Hex.MatchString(hash) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	ok, err := h.Store.Exists(hash)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	if !ok {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.WriteHeader(http.StatusOK)
}

// HandlePut streams a blob to storage and verifies its SHA-256 matches the URL.
// Short-circuits immediately if the blob already exists (idempotent deduplication).
func (h *Handler) HandlePut(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("sha256")
	if !sha256Hex.MatchString(hash) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid sha256 hash"})
		return
	}
	if exists, err := h.Store.Exists(hash); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	} else if exists {
		writeJSON(w, http.StatusOK, map[string]any{"sha256": hash, "deduplicated": true})
		return
	}
	n, err := h.Store.Put(hash, http.MaxBytesReader(w, r.Body, h.maxBytes()))
	var maxErr *http.MaxBytesError
	if errors.As(err, &maxErr) {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "blob exceeds max allowed size"})
		return
	}
	if errors.Is(err, ErrHashMismatch) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "uploaded bytes do not match sha256"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"sha256": hash, "sizeBytes": n})
}

// HandleGet streams a blob back from storage.
func (h *Handler) HandleGet(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("sha256")
	if !sha256Hex.MatchString(hash) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid sha256 hash"})
		return
	}
	rc, size, err := h.Store.Open(hash)
	if errors.Is(err, ErrNotFound) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "blob not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rc.Close()

	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	_, _ = io.Copy(w, rc)
}
