// Calm keyboard-first Cmd/Ctrl+K library-wide search overlay (Slice 6A).
// Searches book titles/authors/tags, active notes/highlights, and cached full-text pages offline.

import { ICON } from './icons.ts';
import { searchLibrary, type LibrarySearchHit, type SearchHitKind } from './library-search.ts';
import * as store from './store.ts';
import { getAllText } from './textstore.ts';
import { esc } from './ui-common.ts';
import type { BookMeta, Note } from './types.ts';

export interface LibrarySearchHost {
  getBooks(): readonly BookMeta[];
  onOpenHit(hit: LibrarySearchHit): void;
}

const FILTERS: { key: SearchHitKind | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'book', label: 'Books' },
  { key: 'note', label: 'Notes' },
  { key: 'text', label: 'Text' },
];

const KIND_LABEL: Record<SearchHitKind, string> = {
  book: 'Book',
  note: 'Note',
  text: 'Page',
};

export class LibrarySearchUI {
  private root: HTMLElement | null = null;
  private input: HTMLInputElement | null = null;
  private listEl: HTMLElement | null = null;
  private host: LibrarySearchHost;
  private filter: SearchHitKind | 'all' = 'all';
  private hits: LibrarySearchHit[] = [];
  private activeIdx = 0;
  private timer: number | null = null;
  private cachedNotes: Note[] = [];
  private cachedTexts = new Map<string, string[]>();
  private loading = false;
  private openedOnce = false;

  constructor(host: LibrarySearchHost) {
    this.host = host;
    this.root = document.getElementById('lib-search');
    if (this.root) this.mount(this.root);
    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (this.isOpen()) this.close();
        else void this.open();
      }
    });
  }

  isOpen(): boolean {
    return Boolean(this.root && !this.root.hidden);
  }

  private mount(root: HTMLElement): void {
    root.innerHTML = `
      <div class="lib-search-backdrop" data-close></div>
      <div class="lib-search-card" role="document">
        <div class="lib-search-bar">
          <span class="lib-search-ico" aria-hidden="true">${ICON.loupe}</span>
          <input id="lib-search-input" type="search" placeholder="Search books, notes, and text…" autocomplete="off" spellcheck="false" aria-label="Search entire library">
          <kbd class="lib-search-kbd">Esc</kbd>
        </div>
        <div class="lib-search-filters" role="tablist" aria-label="Filter results">
          ${FILTERS.map(
            (f) =>
              `<button type="button" role="tab" class="lib-search-chip" data-kind="${f.key}" aria-selected="${f.key === this.filter}">${f.label}</button>`,
          ).join('')}
        </div>
        <div class="lib-search-results" id="lib-search-results" role="listbox"></div>
      </div>`;

    this.input = root.querySelector<HTMLInputElement>('#lib-search-input');
    this.listEl = root.querySelector<HTMLElement>('#lib-search-results');

    root.querySelector('[data-close]')?.addEventListener('click', () => this.close());
    root.querySelectorAll<HTMLElement>('[data-kind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filter = (btn.dataset.kind as SearchHitKind | 'all') || 'all';
        root.querySelectorAll<HTMLElement>('[data-kind]').forEach((b) =>
          b.setAttribute('aria-selected', String(b.dataset.kind === this.filter)),
        );
        this.run();
        this.input?.focus();
      });
    });

    this.input?.addEventListener('input', () => {
      if (this.timer !== null) window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.run(), 90);
    });

    this.input?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.hits.length) {
          this.activeIdx = (this.activeIdx + 1) % this.hits.length;
          this.renderActive();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.hits.length) {
          this.activeIdx = (this.activeIdx - 1 + this.hits.length) % this.hits.length;
          this.renderActive();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const hit = this.hits[this.activeIdx];
        if (hit) this.choose(hit);
      }
    });

    this.listEl?.addEventListener('click', (e) => {
      const btn = (e.target as Element | null)?.closest<HTMLElement>('[data-idx]');
      if (!btn) return;
      const hit = this.hits[Number(btn.dataset.idx)];
      if (hit) this.choose(hit);
    });
  }

  async open(): Promise<void> {
    if (!this.root) return;
    this.root.hidden = false;
    this.activeIdx = 0;
    this.input?.focus();
    this.input?.select();

    // Refresh notes & cached text in the background each time search opens.
    this.loading = true;
    if (!this.openedOnce) this.render();
    try {
      const books = this.host.getBooks();
      const [notes, texts] = await Promise.all([
        store.getAllActiveNotes(),
        getAllText(books.map((b) => b.id)),
      ]);
      this.cachedNotes = notes;
      this.cachedTexts = texts;
      this.openedOnce = true;
    } catch {
      /* keep previous cache */
    } finally {
      this.loading = false;
    }
    this.run();
  }

  close(): void {
    if (!this.root) return;
    this.root.hidden = true;
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private choose(hit: LibrarySearchHit): void {
    this.close();
    this.host.onOpenHit(hit);
  }

  private run(): void {
    const query = this.input?.value ?? '';
    this.hits = searchLibrary(query, this.host.getBooks(), this.cachedTexts, this.cachedNotes, {
      kind: this.filter,
      limit: 60,
    });
    this.activeIdx = 0;
    this.render();
  }

  private renderActive(): void {
    if (!this.listEl) return;
    this.listEl.querySelectorAll<HTMLElement>('[data-idx]').forEach((el) => {
      const on = Number(el.dataset.idx) === this.activeIdx;
      el.setAttribute('aria-selected', String(on));
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
  }

  private render(): void {
    if (!this.listEl) return;
    const query = (this.input?.value ?? '').trim();
    if (!query) {
      const hint = this.loading
        ? 'Indexing local library…'
        : 'Type to search titles, notes, highlights, and cached pages.';
      this.listEl.innerHTML = `<div class="lib-search-empty">${esc(hint)}</div>`;
      return;
    }
    if (!this.hits.length) {
      this.listEl.innerHTML = `<div class="lib-search-empty">${this.loading ? 'Searching…' : 'No matches found.'}</div>`;
      return;
    }
    this.listEl.innerHTML = this.hits
      .map((h, i) => {
        const badge = h.page ? `${KIND_LABEL[h.kind]} ${h.page}` : KIND_LABEL[h.kind];
        return `<button type="button" role="option" class="lib-search-item" data-idx="${i}" aria-selected="${i === this.activeIdx}">
          <span class="lib-search-top"><b>${esc(h.title)}</b><small>${esc(badge)}</small></span>
          ${h.snippet ? `<span class="lib-search-snippet">${esc(h.snippet)}</span>` : ''}
        </button>`;
      })
      .join('');
  }
}
