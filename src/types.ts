// Core shared data shapes for Helk.
// These match the IndexedDB schema (js/store.js) and the upcoming Go sync server JSON payloads.

export type ReadingStatus = 'unread' | 'reading' | 'finished';

export interface Bookmark {
  id: string;
  page: number;
  label?: string;
  createdAt: number;
  updatedAt: number;
  deviceId?: string;
  deleted?: boolean;
}

export interface Shelf {
  id: string;
  name: string;
  order?: number;
  style?: string;
  updatedAt?: number;
  deviceId?: string;
  deleted?: boolean;
}

export interface BookMeta {
  id: string;
  title: string;
  author?: string;
  pages: number;
  aspect: number;
  size: number;
  fileName: string;
  fileSha256?: string;
  fileEncSha256?: string;
  coverSha256?: string;
  coverEncSha256?: string;
  addedAt: number;
  openedAt?: number;
  spread?: number;
  side?: number;
  back?: unknown;
  near?: unknown;
  shelf?: string;
  section?: string;
  tags?: string[];
  finishedAt?: number;
  order?: number;
  bookmarks: Bookmark[] | number[];
  flagNames?: Record<string, string>;
  look?: Record<string, unknown>;
  updatedAt?: number;
  deviceId?: string;
  progressUpdatedAt?: number;
  progressDeviceId?: string;
  bookmarksUpdatedAt?: number;
  bookmarksDeviceId?: string;
  deleted?: boolean;
}

export type NoteAnchor =
  | { kind: 'text'; quote: string; prefix?: string; suffix?: string }
  | { kind: 'rect'; x: number; y: number; w: number; h: number };

export interface Note {
  id: string;
  bookId: string;
  page: number;
  anchor: NoteAnchor;
  color: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  deviceId?: string;
  deleted?: boolean;
}

export interface InkStroke {
  id: string;
  bookId: string;
  page: number;
  tool: 'pen' | 'pencil' | 'yellow' | 'pink' | 'eraser';
  color?: string;
  size?: number;
  pts: number[];
  updatedAt: number;
  deleted?: boolean;
}

export type SyncKind = 'book' | 'shelf' | 'progress' | 'bookmark' | 'note' | 'mark' | 'pref';

export interface SyncRecord<T = unknown> {
  kind: SyncKind;
  id: string;
  payload: T | null;
  deleted: boolean;
  updatedAt: number;
  deviceId: string;
  seq?: number;
}
