package sync

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	_ "modernc.org/sqlite"
)

const sqliteSchema = `
CREATE TABLE IF NOT EXISTS records (
  kind       TEXT NOT NULL,
  id         TEXT NOT NULL,
  payload    TEXT,
  deleted    INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  device_id  TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  PRIMARY KEY (kind, id)
);
CREATE INDEX IF NOT EXISTS idx_records_seq ON records (seq);
`

// SQLiteStore is a persistent, pure-Go (no CGO) Store backed by a single SQLite file.
type SQLiteStore struct {
	db    *sql.DB
	nowFn func() time.Time
}

// OpenSQLiteStore opens or creates the SQLite database at path and initializes the schema.
func OpenSQLiteStore(path string) (*SQLiteStore, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, fmt.Errorf("create sqlite dir: %w", err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	// SQLite allows one writer at a time; a single pooled connection avoids SQLITE_BUSY races.
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;` + sqliteSchema); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("init sqlite schema: %w", err)
	}
	return &SQLiteStore{db: db, nowFn: time.Now}, nil
}

// Close releases the underlying SQLite connection.
func (s *SQLiteStore) Close() error {
	return s.db.Close()
}

func (s *SQLiteStore) Push(deviceID string, changes []Record) ([]string, []string, int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, nil, 0, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var seq int64
	if err := tx.QueryRow(`SELECT COALESCE(MAX(seq), 0) FROM records`).Scan(&seq); err != nil {
		return nil, nil, 0, fmt.Errorf("read max seq: %w", err)
	}

	maxUpdatedAt := s.nowFn().Add(maxFutureSkew).UnixMilli()
	accepted := make([]string, 0, len(changes))
	rejected := make([]string, 0)

	for _, rec := range changes {
		keyStr, ok := validateRecord(&rec, deviceID, maxUpdatedAt)
		if !ok {
			rejected = append(rejected, keyStr)
			continue
		}

		var prevUpdatedAt int64
		var prevDeviceID string
		err := tx.QueryRow(
			`SELECT updated_at, device_id FROM records WHERE kind = ? AND id = ?`,
			rec.Kind, rec.ID,
		).Scan(&prevUpdatedAt, &prevDeviceID)
		if err == nil {
			if !wins(rec, Record{UpdatedAt: prevUpdatedAt, DeviceID: prevDeviceID}) {
				rejected = append(rejected, keyStr)
				continue
			}
		} else if !errors.Is(err, sql.ErrNoRows) {
			return nil, nil, 0, fmt.Errorf("query existing record: %w", err)
		}

		seq++
		rec.Seq = seq
		var payload any
		if !rec.Deleted && len(rec.Payload) > 0 {
			payload = string(rec.Payload)
		}
		deletedInt := 0
		if rec.Deleted {
			deletedInt = 1
		}
		if _, err := tx.Exec(
			`INSERT INTO records (kind, id, payload, deleted, updated_at, device_id, seq)
			 VALUES (?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(kind, id) DO UPDATE SET
			   payload = excluded.payload,
			   deleted = excluded.deleted,
			   updated_at = excluded.updated_at,
			   device_id = excluded.device_id,
			   seq = excluded.seq`,
			rec.Kind, rec.ID, payload, deletedInt, rec.UpdatedAt, rec.DeviceID, rec.Seq,
		); err != nil {
			return nil, nil, 0, fmt.Errorf("upsert record: %w", err)
		}
		accepted = append(accepted, keyStr)
	}

	if err := tx.Commit(); err != nil {
		return nil, nil, 0, fmt.Errorf("commit tx: %w", err)
	}
	return accepted, rejected, seq, nil
}

func (s *SQLiteStore) Pull(since int64, limit int) ([]Record, int64, bool, error) {
	if limit <= 0 || limit > 500 {
		limit = 500
	}

	rows, err := s.db.Query(
		`SELECT kind, id, payload, deleted, updated_at, device_id, seq
		 FROM records
		 WHERE seq > ?
		 ORDER BY seq ASC
		 LIMIT ?`,
		since, limit+1,
	)
	if err != nil {
		return nil, 0, false, fmt.Errorf("pull query: %w", err)
	}
	defer rows.Close()

	out := make([]Record, 0)
	for rows.Next() {
		var rec Record
		var payload sql.NullString
		var deletedInt int
		if err := rows.Scan(&rec.Kind, &rec.ID, &payload, &deletedInt, &rec.UpdatedAt, &rec.DeviceID, &rec.Seq); err != nil {
			return nil, 0, false, fmt.Errorf("scan record: %w", err)
		}
		rec.Deleted = deletedInt != 0
		if payload.Valid && !rec.Deleted {
			rec.Payload = json.RawMessage(payload.String)
		}
		out = append(out, rec)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, false, fmt.Errorf("iterate records: %w", err)
	}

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
