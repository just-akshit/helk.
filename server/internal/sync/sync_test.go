package sync

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

func TestMemoryStorePushPullAndConflicts(t *testing.T) {
	store := NewMemoryStore()
	fixedNow := time.UnixMilli(1_000_000)
	store.nowFn = func() time.Time { return fixedNow }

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

func TestValidationSpoofingAndTieBreak(t *testing.T) {
	store := NewMemoryStore()
	now := time.Now().UnixMilli()

	// Invalid kind, bad ID with ':', non-positive or far-future UpdatedAt are rejected.
	accepted, rejected, _, err := store.Push("mac", []Record{
		{Kind: "bogus", ID: "1", UpdatedAt: now},
		{Kind: "note", ID: "bad:id", UpdatedAt: now},
		{Kind: "note", ID: "zero", UpdatedAt: 0},
		{Kind: "note", ID: "future", UpdatedAt: now + int64(48*time.Hour/time.Millisecond)},
		{Kind: "note", ID: "ok", DeviceID: "zzz-spoof", UpdatedAt: now},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(accepted) != 1 || len(rejected) != 4 {
		t.Fatalf("expected 1 accepted / 4 rejected, got accepted=%v rejected=%v", accepted, rejected)
	}

	// Spoofed DeviceID was overwritten with request deviceID ("mac").
	changes, _, _, _ := store.Pull(0, 10)
	if changes[0].DeviceID != "mac" {
		t.Fatalf("expected deviceId=mac, got %q", changes[0].DeviceID)
	}

	// Tie-break on identical UpdatedAt: "zzz" > "mac" wins; "aaa" < "zzz" loses.
	accepted, rejected, _, _ = store.Push("zzz", []Record{{Kind: "note", ID: "ok", UpdatedAt: now}})
	if len(accepted) != 1 || len(rejected) != 0 {
		t.Fatalf("expected tie-break winner accepted, got %v / %v", accepted, rejected)
	}
	accepted, rejected, _, _ = store.Push("aaa", []Record{{Kind: "note", ID: "ok", UpdatedAt: now}})
	if len(accepted) != 0 || len(rejected) != 1 {
		t.Fatalf("expected tie-break loser rejected, got %v / %v", accepted, rejected)
	}
}

func TestPullPagination(t *testing.T) {
	store := NewMemoryStore()
	now := time.Now().UnixMilli()
	for i := 0; i < 5; i++ {
		_, _, _, err := store.Push("mac", []Record{{Kind: "book", ID: fmt.Sprintf("b%d", i), UpdatedAt: now}})
		if err != nil {
			t.Fatalf("push %d: %v", i, err)
		}
	}

	p1, c1, more1, _ := store.Pull(0, 2)
	if len(p1) != 2 || !more1 || c1 != 2 {
		t.Fatalf("page1 got len=%d cursor=%d more=%v", len(p1), c1, more1)
	}
	p2, c2, more2, _ := store.Pull(c1, 2)
	if len(p2) != 2 || !more2 || c2 != 4 {
		t.Fatalf("page2 got len=%d cursor=%d more=%v", len(p2), c2, more2)
	}
	p3, c3, more3, _ := store.Pull(c2, 2)
	if len(p3) != 1 || more3 || c3 != 5 {
		t.Fatalf("page3 got len=%d cursor=%d more=%v", len(p3), c3, more3)
	}
}

func TestConcurrentPushPull(t *testing.T) {
	store := NewMemoryStore()
	now := time.Now().UnixMilli()
	var wg sync.WaitGroup
	for g := 0; g < 8; g++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for i := 0; i < 20; i++ {
				_, _, _, _ = store.Push(fmt.Sprintf("dev-%d", id), []Record{
					{Kind: "note", ID: fmt.Sprintf("n-%d-%d", id, i), UpdatedAt: now},
				})
				_, _, _, _ = store.Pull(0, 10)
			}
		}(g)
	}
	wg.Wait()
	all, _, hasMore, _ := store.Pull(0, 500)
	if len(all) != 160 || hasMore {
		t.Fatalf("expected 160 records, got %d (hasMore=%v)", len(all), hasMore)
	}
}

func TestHTTPPushAndPullErrors(t *testing.T) {
	h := &Handler{Store: NewMemoryStore()}

	// Valid push & pull.
	now := time.Now().UnixMilli()
	body := []byte(fmt.Sprintf(`{"deviceId":"mac","changes":[{"kind":"book","id":"b1","payload":{"title":"Dune"},"updatedAt":%d}]}`, now))
	pushRec := httptest.NewRecorder()
	h.HandlePush(pushRec, httptest.NewRequest(http.MethodPost, "/v1/sync/push", bytes.NewReader(body)))
	if pushRec.Code != http.StatusOK {
		t.Fatalf("push status=%d body=%s", pushRec.Code, pushRec.Body.String())
	}

	pullRec := httptest.NewRecorder()
	h.HandlePull(pullRec, httptest.NewRequest(http.MethodGet, "/v1/sync/pull?since=0&limit=10", nil))
	if pullRec.Code != http.StatusOK {
		t.Fatalf("pull status=%d body=%s", pullRec.Code, pullRec.Body.String())
	}

	// Bad JSON -> 400.
	rec := httptest.NewRecorder()
	h.HandlePush(rec, httptest.NewRequest(http.MethodPost, "/v1/sync/push", bytes.NewReader([]byte(`{bad`))))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad json expected 400, got %d", rec.Code)
	}

	// Missing deviceId -> 400.
	rec = httptest.NewRecorder()
	h.HandlePush(rec, httptest.NewRequest(http.MethodPost, "/v1/sync/push", bytes.NewReader([]byte(`{"changes":[]}`))))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("missing deviceId expected 400, got %d", rec.Code)
	}

	// Oversized push body -> 413.
	big := append([]byte(`{"deviceId":"`), bytes.Repeat([]byte("a"), (4<<20)+64)...)
	big = append(big, []byte(`"}`)...)
	rec = httptest.NewRecorder()
	h.HandlePush(rec, httptest.NewRequest(http.MethodPost, "/v1/sync/push", bytes.NewReader(big)))
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized body expected 413, got %d", rec.Code)
	}

	// Invalid pull query params -> 400.
	for _, q := range []string{"since=-1", "since=abc", "limit=0", "limit=abc"} {
		rec = httptest.NewRecorder()
		h.HandlePull(rec, httptest.NewRequest(http.MethodGet, "/v1/sync/pull?"+q, nil))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("query %s expected 400, got %d", q, rec.Code)
		}
	}
}
