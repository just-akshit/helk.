// Package sync implements delta push/pull sync with monotonic server cursors
// and last-write-wins (LWW) conflict resolution.
package sync

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"sync"
)

// Record mirrors the TypeScript SyncRecord in src/types.ts.
// Payload is raw JSON so the server stays agnostic to book/note shapes
// (and ready for future end-to-end encryption).
type Record struct {
	Kind      string          `json:"kind"`
	ID        string          `json:"id"`
	Payload   json.RawMessage `json:"payload"`
	Deleted   bool            `json:"deleted"`
	UpdatedAt int64           `json:"updatedAt"`
	DeviceID  string          `json:"deviceId"`
	Seq       int64           `json:"seq"`
}

// PushRequest is sent by a client with its local outbox changes.
type PushRequest struct {
	DeviceID string   `json:"deviceId"`
	Changes  []Record `json:"changes"`
}

// PushResponse tells the client which records were accepted and the latest server cursor.
type PushResponse struct {
	Accepted  []string `json:"accepted"`
	Rejected  []string `json:"rejected"`
	ServerSeq int64    `json:"serverSeq"`
}

// PullResponse returns records strictly after the client's `since` cursor.
type PullResponse struct {
	Changes []Record `json:"changes"`
	NextSeq int64    `json:"nextSeq"`
	HasMore bool     `json:"hasMore"`
}

// Store is the persistence boundary. MemoryStore implements it today;
// Step 3.3 adds PostgresStore implementing this exact interface.
type Store interface {
	Push(deviceID string, changes []Record) (accepted []string, rejected []string, serverSeq int64, err error)
	Pull(since int64, limit int) (changes []Record, nextSeq int64, hasMore bool, err error)
}

type recordKey struct {
	kind string
	id   string
}

// MemoryStore is a concurrency-safe in-memory Store for local development and unit tests.
type MemoryStore struct {
	mu      sync.Mutex
	seq     int64
	records map[recordKey]Record
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		records: make(map[recordKey]Record),
	}
}

// wins reports whether incoming replaces existing under last-write-wins.
// Ties break deterministically on deviceID so every device converges identically.
func wins(incoming, existing Record) bool {
	if incoming.UpdatedAt != existing.UpdatedAt {
		return incoming.UpdatedAt > existing.UpdatedAt
	}
	return incoming.DeviceID > existing.DeviceID
}

func (m *MemoryStore) Push(deviceID string, changes []Record) ([]string, []string, int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	accepted := make([]string, 0, len(changes))
	rejected := make([]string, 0)

	for _, rec := range changes {
		if rec.Kind == "" || rec.ID == "" {
			rejected = append(rejected, rec.Kind+":"+rec.ID)
			continue
		}
		if rec.DeviceID == "" {
			rec.DeviceID = deviceID
		}
		key := recordKey{kind: rec.Kind, id: rec.ID}
		if prev, exists := m.records[key]; exists && !wins(rec, prev) {
			rejected = append(rejected, rec.Kind+":"+rec.ID)
			continue
		}
		m.seq++
		rec.Seq = m.seq
		if rec.Deleted {
			rec.Payload = nil
		}
		m.records[key] = rec
		accepted = append(accepted, rec.Kind+":"+rec.ID)
	}

	return accepted, rejected, m.seq, nil
}

func (m *MemoryStore) Pull(since int64, limit int) ([]Record, int64, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if limit <= 0 || limit > 500 {
		limit = 500
	}

	out := make([]Record, 0)
	for _, rec := range m.records {
		if rec.Seq > since {
			out = append(out, rec)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Seq < out[j].Seq })

	hasMore := len(out) > limit
	if hasMore {
		out = out[:limit]
	}

	nextSeq := since
	if len(out) > 0 {
		nextSeq = out[len(out)-1].Seq
	}

	return out, nextSeq, hasMore, nil
}

// Handler exposes the HTTP endpoints for delta sync.
type Handler struct {
	Store Store
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// HandlePush handles POST /v1/sync/push.
func (h *Handler) HandlePush(w http.ResponseWriter, r *http.Request) {
	var req PushRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON body"})
		return
	}
	if req.DeviceID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "deviceId is required"})
		return
	}
	accepted, rejected, serverSeq, err := h.Store.Push(req.DeviceID, req.Changes)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": fmt.Sprintf("push failed: %v", err)})
		return
	}
	writeJSON(w, http.StatusOK, PushResponse{
		Accepted:  accepted,
		Rejected:  rejected,
		ServerSeq: serverSeq,
	})
}

// HandlePull handles GET /v1/sync/pull?since=N&limit=M.
func (h *Handler) HandlePull(w http.ResponseWriter, r *http.Request) {
	var since int64
	if raw := r.URL.Query().Get("since"); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || n < 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "since must be a non-negative integer"})
			return
		}
		since = n
	}

	limit := 500
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "limit must be a positive integer"})
			return
		}
		limit = n
	}

	changes, nextSeq, hasMore, err := h.Store.Pull(since, limit)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": fmt.Sprintf("pull failed: %v", err)})
		return
	}
	writeJSON(w, http.StatusOK, PullResponse{
		Changes: changes,
		NextSeq: nextSeq,
		HasMore: hasMore,
	})
}
