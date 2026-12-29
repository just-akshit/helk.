// Offline-friendly inline dictionary lookup (Phase 6).
// Pure normalization, response parsing, and bounded cache helpers with injectable fetch for testing.

export interface DictDefinition {
  definition: string;
  example?: string;
  synonyms?: string[];
}

export interface DictMeaning {
  partOfSpeech: string;
  definitions: DictDefinition[];
}

export interface DictEntry {
  word: string;
  phonetic?: string;
  meanings: DictMeaning[];
}

export type DictLookupResult =
  | { ok: true; entry: DictEntry; cached: boolean }
  | { ok: false; reason: 'empty' | 'not-found' | 'offline'; word: string; message: string };

const MAX_CACHE = 100;
const memoryCache = new Map<string, DictEntry>();

/** Extract a clean single lookup word from a raw text selection. */
export function normalizeLookupWord(raw: string): string {
  const first = (raw || '')
    .trim()
    .split(/\s+/)[0] || '';
  return first
    .replace(/^[^A-Za-zÀ-ÖØ-öø-ÿ]+|[^A-Za-zÀ-ÖØ-öø-ÿ]+$/g, '')
    .toLowerCase();
}

/** Parse a Free Dictionary API (dictionaryapi.dev) response payload safely. */
export function parseDictionaryApiResponse(fallbackWord: string, raw: unknown): DictEntry | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const first = raw[0] as Record<string, unknown> | null;
  if (!first || typeof first !== 'object') return null;

  const word = typeof first.word === 'string' && first.word.trim() ? first.word.trim() : fallbackWord;
  let phonetic = typeof first.phonetic === 'string' && first.phonetic.trim() ? first.phonetic.trim() : undefined;
  if (!phonetic && Array.isArray(first.phonetics)) {
    for (const p of first.phonetics) {
      const text = (p as Record<string, unknown> | null)?.text;
      if (typeof text === 'string' && text.trim()) {
        phonetic = text.trim();
        break;
      }
    }
  }

  const rawMeanings = Array.isArray(first.meanings) ? first.meanings : [];
  const meanings: DictMeaning[] = [];
  for (const m of rawMeanings) {
    const obj = m as Record<string, unknown> | null;
    if (!obj || typeof obj !== 'object') continue;
    const pos = typeof obj.partOfSpeech === 'string' ? obj.partOfSpeech.trim() : '';
    const rawDefs = Array.isArray(obj.definitions) ? obj.definitions : [];
    const definitions: DictDefinition[] = [];
    for (const d of rawDefs.slice(0, 4)) {
      const dobj = d as Record<string, unknown> | null;
      if (!dobj || typeof dobj.definition !== 'string' || !dobj.definition.trim()) continue;
      const syns = Array.isArray(dobj.synonyms)
        ? dobj.synonyms.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 5)
        : [];
      definitions.push({
        definition: dobj.definition.trim(),
        ...(typeof dobj.example === 'string' && dobj.example.trim() ? { example: dobj.example.trim() } : {}),
        ...(syns.length ? { synonyms: syns } : {}),
      });
    }
    if (definitions.length) {
      meanings.push({ partOfSpeech: pos || 'definition', definitions });
    }
  }

  if (!meanings.length) return null;
  return { word, phonetic, meanings };
}

function readPersistedCache(key: string): DictEntry | null {
  try {
    const raw = localStorage.getItem('helk.dictCache');
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, DictEntry>;
    return map && typeof map === 'object' ? (map[key] ?? null) : null;
  } catch {
    return null;
  }
}

function writePersistedCache(key: string, entry: DictEntry): void {
  try {
    const raw = localStorage.getItem('helk.dictCache');
    const map: Record<string, DictEntry> = raw ? (JSON.parse(raw) as Record<string, DictEntry>) : {};
    delete map[key];
    map[key] = entry;
    const keys = Object.keys(map);
    if (keys.length > MAX_CACHE) {
      for (const old of keys.slice(0, keys.length - MAX_CACHE)) delete map[old];
    }
    localStorage.setItem('helk.dictCache', JSON.stringify(map));
  } catch {}
}

/** Clear the in-memory dictionary cache (used in tests). */
export function clearDictionaryCache(): void {
  memoryCache.clear();
}

/** Look up a word via cache first, falling back to dictionaryapi.dev. */
export async function lookupWord(raw: string, fetchImpl: typeof fetch = fetch): Promise<DictLookupResult> {
  const word = normalizeLookupWord(raw);
  if (!word) {
    return { ok: false, reason: 'empty', word: '', message: 'Select or enter a single word to look up.' };
  }

  const mem = memoryCache.get(word);
  if (mem) return { ok: true, entry: mem, cached: true };

  const stored = readPersistedCache(word);
  if (stored) {
    memoryCache.set(word, stored);
    return { ok: true, entry: stored, cached: true };
  }

  try {
    const res = await fetchImpl(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
    if (res.status === 404) {
      return { ok: false, reason: 'not-found', word, message: `No definition found for “${word}”.` };
    }
    if (!res.ok) {
      return { ok: false, reason: 'offline', word, message: `Could not reach dictionary (${res.status}).` };
    }
    const json: unknown = await res.json();
    const entry = parseDictionaryApiResponse(word, json);
    if (!entry) {
      return { ok: false, reason: 'not-found', word, message: `No definition found for “${word}”.` };
    }
    memoryCache.set(word, entry);
    writePersistedCache(word, entry);
    return { ok: true, entry, cached: false };
  } catch {
    return {
      ok: false,
      reason: 'offline',
      word,
      message: 'Dictionary lookup requires an internet connection the first time a word is looked up.',
    };
  }
}
