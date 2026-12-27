package sync

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestMemoryStorePushPullAndConflicts(t *testing.T) {
	store := NewMemoryStore()

	// 1. Mac pushes a new note.
	accepted, rejected, seq, err := store.Push("mac", []Record{
		{Kind: "note", ID: "n1", Payload: json.RawMessage(`{"body":"hello"}`), UpdatedAt: 100},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(accepted) != 1 || len(rejected) != 0 || seq != 1 {
		t.Fatalf("got accepted=%v rejected=%v seq=%d", accepted, rejected, seq)
	}

	// 2. iPhone pushes a stale update (older updatedAt) -> rejected.
	accepted, rejected, seq, err = store.Push("iphone", []Record{
		{Kind: "note", ID: "n1", Payload: json.RawMessage(`{"body":"stale"}`), UpdatedAt: 90},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(accepted) != 0 || len(rejected) != 1 || seq != 1 {
		t.Fatalf("expected stale write rejected, got accepted=%v rejected=%v seq=%d", accepted, rejected, seq)
	}

	// 3. iPhone pushes a newer tombstone delete -> accepted, payload cleared, seq advances.
	accepted, rejected, seq, err = store.Push("iphone", []Record{
		{Kind: "note", ID: "n1", Payload: json.RawMessage(`{"body":"ignored"}`), Deleted: true, UpdatedAt: 120},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(accepted) != 1 || len(rejected) != 0 || seq != 2 {
		t.Fatalf("expected tombstone accepted, got accepted=%v rejected=%v seq=%d", accepted, rejected, seq)
	}

	// 4. Pull from cursor 0 returns the tombstone with seq 2 and nil payload.
	changes, nextSeq, hasMore, err := store.Pull(0, 50)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(changes) != 1 || nextSeq != 2 || hasMore {
		t.Fatalf("got len=%d nextSeq=%d hasMore=%v", len(changes), nextSeq, hasMore)
	}
	if !changes[0].Deleted || changes[0].Payload != nil {
		t.Fatalf("expected cleared tombstone, got %+v", changes[0])
	}

	// 5. Pull from nextSeq returns nothing.
	changes, nextSeq, hasMore, err = store.Pull(nextSeq, 50)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(changes) != 0 || nextSeq != 2 || hasMore {
		t.Fatalf("expected empty pull, got len=%d nextSeq=%d hasMore=%v", len(changes), nextSeq, hasMore)
	}
}

func TestHTTPPushAndPull(t *testing.T) {
	h := &Handler{Store: NewMemoryStore()}

	body := []byte(`{"deviceId":"mac","changes":[{"kind":"book","id":"b1","payload":{"title":"Dune"},"updatedAt":1000}]}`)
	pushReq := httptest.NewRequest(http.MethodPost, "/v1/sync/push", bytes.NewReader(body))
	pushRec := httptest.NewRecorder()
	h.HandlePush(pushRec, pushReq)
	if pushRec.Code != http.StatusOK {
		t.Fatalf("push status=%d body=%s", pushRec.Code, pushRec.Body.String())
	}

	pullReq := httptest.NewRequest(http.MethodGet, "/v1/sync/pull?since=0&limit=10", nil)
	pullRec := httptest.NewRecorder()
	h.HandlePull(pullRec, pullReq)
	if pullRec.Code != http.StatusOK {
		t.Fatalf("pull status=%d body=%s", pullRec.Code, pullRec.Body.String())
	}

	var resp PullResponse
	if err := json.Unmarshal(pullRec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode pull response: %v", err)
	}
	if len(resp.Changes) != 1 || resp.Changes[0].ID != "b1" || resp.NextSeq != 1 {
		t.Fatalf("unexpected pull response: %+v", resp)
	}
}
