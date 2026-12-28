package sync

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func TestSQLiteStorePersistenceAndReopen(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "helk.db")

	s, err := OpenSQLiteStore(dbPath)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	now := time.Now().UnixMilli()

	// Push initial note.
	accepted, rejected, seq, err := s.Push("mac", []Record{
		{Kind: "note", ID: "n1", Payload: json.RawMessage(`{"body":"persisted"}`), UpdatedAt: now},
	})
	if err != nil || len(accepted) != 1 || len(rejected) != 0 || seq != 1 {
		t.Fatalf("push failed: accepted=%v rejected=%v seq=%d err=%v", accepted, rejected, seq, err)
	}
	if err := s.Close(); err != nil {
		t.Fatalf("close sqlite: %v", err)
	}

	// Reopen DB and verify data + cursor survive restart.
	s2, err := OpenSQLiteStore(dbPath)
	if err != nil {
		t.Fatalf("reopen sqlite: %v", err)
	}
	defer s2.Close()

	changes, nextSeq, hasMore, err := s2.Pull(0, 10)
	if err != nil {
		t.Fatalf("pull after reopen: %v", err)
	}
	if len(changes) != 1 || nextSeq != 1 || hasMore || changes[0].ID != "n1" {
		t.Fatalf("unexpected pull after reopen: changes=%+v nextSeq=%d hasMore=%v", changes, nextSeq, hasMore)
	}
	if string(changes[0].Payload) != `{"body":"persisted"}` {
		t.Fatalf("unexpected payload: %s", string(changes[0].Payload))
	}

	// New push continues monotonic seq from 1 -> 2.
	_, _, seq2, err := s2.Push("iphone", []Record{
		{Kind: "note", ID: "n1", Payload: json.RawMessage(`{"body":"ignored"}`), Deleted: true, UpdatedAt: now + 10},
	})
	if err != nil || seq2 != 2 {
		t.Fatalf("expected seq=2 after reopen, got seq=%d err=%v", seq2, err)
	}
	changes, nextSeq, _, _ = s2.Pull(1, 10)
	if len(changes) != 1 || !changes[0].Deleted || changes[0].Payload != nil || nextSeq != 2 {
		t.Fatalf("expected tombstone after reopen, got %+v", changes)
	}
}

func TestSQLiteStoreValidationSpoofingTieBreakAndPagination(t *testing.T) {
	s, err := OpenSQLiteStore(filepath.Join(t.TempDir(), "helk.db"))
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer s.Close()

	now := time.Now().UnixMilli()
	accepted, rejected, _, err := s.Push("mac", []Record{
		{Kind: "invalid", ID: "1", UpdatedAt: now},
		{Kind: "note", ID: "bad:id", UpdatedAt: now},
		{Kind: "note", ID: "zero", UpdatedAt: 0},
		{Kind: "note", ID: "future", UpdatedAt: now + int64(48*time.Hour/time.Millisecond)},
		{Kind: "note", ID: "ok", DeviceID: "zzz-spoof", Payload: json.RawMessage(`{}`), UpdatedAt: now},
	})
	if err != nil {
		t.Fatalf("push: %v", err)
	}
	if len(accepted) != 1 || len(rejected) != 4 {
		t.Fatalf("expected 1 accepted / 4 rejected, got %v / %v", accepted, rejected)
	}

	changes, _, _, _ := s.Pull(0, 10)
	if changes[0].DeviceID != "mac" {
		t.Fatalf("expected spoofed deviceId overwritten to mac, got %q", changes[0].DeviceID)
	}

	// Tie-break on same UpdatedAt.
	a, r, _, _ := s.Push("zzz", []Record{{Kind: "note", ID: "ok", Payload: json.RawMessage(`{"v":2}`), UpdatedAt: now}})
	if len(a) != 1 || len(r) != 0 {
		t.Fatalf("expected zzz tie-break win, got %v / %v", a, r)
	}
	a, r, _, _ = s.Push("aaa", []Record{{Kind: "note", ID: "ok", Payload: json.RawMessage(`{"v":3}`), UpdatedAt: now}})
	if len(a) != 0 || len(r) != 1 {
		t.Fatalf("expected aaa tie-break loss, got %v / %v", a, r)
	}

	// Pagination.
	for i := 0; i < 4; i++ {
		if _, _, _, err := s.Push("mac", []Record{{Kind: "book", ID: fmt.Sprintf("b%d", i), UpdatedAt: now}}); err != nil {
			t.Fatalf("push book %d: %v", i, err)
		}
	}
	p1, c1, more1, _ := s.Pull(0, 2)
	if len(p1) != 2 || !more1 {
		t.Fatalf("page1 expected len=2 hasMore=true, got len=%d hasMore=%v", len(p1), more1)
	}
	p2, c2, more2, _ := s.Pull(c1, 2)
	if len(p2) != 2 || !more2 {
		t.Fatalf("page2 expected len=2 hasMore=true, got len=%d hasMore=%v", len(p2), more2)
	}
	p3, _, more3, _ := s.Pull(c2, 2)
	if len(p3) != 1 || more3 {
		t.Fatalf("page3 expected len=1 hasMore=false, got len=%d hasMore=%v", len(p3), more3)
	}
}

func TestSQLiteStoreConcurrentPushPull(t *testing.T) {
	s, err := OpenSQLiteStore(filepath.Join(t.TempDir(), "helk.db"))
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer s.Close()

	now := time.Now().UnixMilli()
	var wg sync.WaitGroup
	for g := 0; g < 6; g++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for i := 0; i < 15; i++ {
				_, _, _, _ = s.Push(fmt.Sprintf("dev-%d", id), []Record{
					{Kind: "note", ID: fmt.Sprintf("n-%d-%d", id, i), Payload: json.RawMessage(`{"ok":true}`), UpdatedAt: now},
				})
				_, _, _, _ = s.Pull(0, 10)
			}
		}(g)
	}
	wg.Wait()
	all, _, hasMore, err := s.Pull(0, 500)
	if err != nil {
		t.Fatalf("final pull: %v", err)
	}
	if len(all) != 90 || hasMore {
		t.Fatalf("expected 90 records, got %d (hasMore=%v)", len(all), hasMore)
	}
}
