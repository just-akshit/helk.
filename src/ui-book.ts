// An open book's own panel: a search through its words, its contents, small pictures of its pages, and your notes in it.
// And two small things over the page: the finds to step through, and what can be done with words picked up.
import { ICON, nameIt } from './icons.ts';
import { clamp } from './anim.ts';
import { drawStroke, inkSettings } from './ink.ts';
import * as store from './store.ts';
import { firstInside, pageOf } from './leaves.ts';
import { notesOn } from './textmarks.ts';
import { $, esc, field, typing } from './ui-common.ts';
import { wordsUnder } from './words.ts';
import { HIGHLIGHT_COLORS, activeNotes, createNote, exportNotesMarkdown, tombstoneNote, updateNote } from './notes.ts';
import { lookupWord, normalizeLookupWord } from './dictionary.ts';
import type { BookMeta, Note } from './types.ts';

interface OutlineItem {
  readonly title: string;
  readonly page?: number;
  readonly depth: number;
}

interface ReaderBookMeta extends BookMeta {
  readonly outline?: readonly OutlineItem[];
  readonly rtl?: boolean;
}

interface SearchHit {
  readonly n: number;
}

interface ReaderSearch {
  readonly q: string;
  readonly hits: readonly SearchHit[];
  readonly at: number;
}

interface ReaderText {
  readonly ready: boolean;
  readonly empty: boolean;
  readonly done: number;
  around(hit: SearchHit): readonly [string, string, string];
  words(page: number, cb: (words: unknown) => void): unknown;
}

interface InkNoteStroke {
  readonly t?: string | null;
}

interface InkNoteGroup {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly y?: number;
  readonly color?: readonly number[];
  readonly strokes: readonly InkNoteStroke[];
}

interface MarkRow extends Partial<InkNoteGroup> {
  readonly page: number;
  readonly flag?: number;
  text?: string;
}

interface NoteDraft {
  readonly bookId: string;
  readonly editId?: string;
  readonly page: number;
  readonly quote: string;
  readonly color: string;
}

interface BookReader {
  readonly isOpen: boolean;
  readonly phase?: string;
  readonly visit: number;
  readonly solo: boolean;
  readonly meta: ReaderBookMeta;
  readonly outline?: readonly OutlineItem[];
  readonly d: { readonly Wp: number; readonly Hp: number; readonly from: number; readonly pages: number };
  readonly search: ReaderSearch | null;
  readonly text: ReaderText | null;
  readonly doc: unknown;
  readonly picked: unknown;
  readonly ink: {
    readonly aspect: number;
    readonly marks: Map<number, unknown[]>;
    pagesWithMarks(): Iterable<number>;
  };
  pickedText(): string;
  pickedBox(): { readonly l: number; readonly r: number; readonly t: number; readonly b: number } | null;
  dropPicked(): void;
  markPicked(mark: string): void;
  nextFind(delta: number): void;
  endSearch(): void;
  findHere(): number;
  lookFor(q: string, same?: boolean): void;
  goToFind(index: number): void;
  goToPage(page: number): void;
  pageHere(): number;
  pageName(page: number): string;
  spreadPages(): Record<string, number>;
  thumb(page: number): Promise<string | null>;
  forgetThumbs(keep?: (n: number) => boolean): void;
  syncFlags(): void;
}

interface BookApp {
  readonly reader: BookReader;
}

const ICONS = ICON as Record<string, string>;
const INK_SETTINGS = inkSettings as unknown as { markerColor(id: string): { readonly ui: string; readonly name: string } };
const STORE = store as unknown as {
  getNotes(bookId: string): Promise<Note[]>;
  putNote(note: Note): Promise<void>;
  putBook(meta: BookMeta, opts?: { syncKind?: string }): Promise<void>;
};
const NOTES_ON = notesOn as unknown as (strokes: unknown[] | undefined, aspect: number) => InkNoteGroup[];
const PAGE_OF = pageOf as unknown as (from: number, pages: number, spread: unknown) => number;
const WORDS_UNDER = wordsUnder as unknown as (words: unknown, stroke: InkNoteStroke) => string;

const AT_ONCE = 120; // rows of finds laid out at a time

export class BookUI {
  declare app: BookApp;
  declare panel: HTMLElement;
  declare panelBody: HTMLElement;
  declare panelMode: string | null;
  declare noteDraft: NoteDraft | null | undefined;
  declare bookTab: string | null | undefined;
  declare findsFrom: number | null | undefined;
  declare findsMore: IntersectionObserver | null | undefined;
  declare goInBook: ((e: MouseEvent) => void) | undefined;
  declare _onNotesChanged: ((e: Event) => void) | null | undefined;
  declare openPanel: (mode: string, name: string, html: string, tools?: string) => HTMLElement;
  declare closePanel: () => void;
  declare openIndex: () => void;
  declare closePopovers: () => void;
  declare tabs: (body: HTMLElement, tab: string, then?: (k: string) => void) => void;
  declare toast: (msg: string, ms?: number) => void;

  initBook(): void {
    $('find-btn')?.addEventListener('click', () => this.openSearch());
    $('find-prev')?.addEventListener('click', () => this.app.reader.nextFind(-1));
    $('find-next')?.addEventListener('click', () => this.app.reader.nextFind(1));
    $('find-end')?.addEventListener('click', () => this.app.reader.endSearch());
    $('find-what')?.addEventListener('click', () => this.openSearch());
    $('picked')?.addEventListener('click', (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest<HTMLElement>('button');
      const r = this.app.reader;
      if (!b || !r.picked) return;
      if (b.dataset.mark) return r.markPicked(b.dataset.mark);
      const text = r.pickedText();
      if (b.dataset.act === 'find') {
        r.dropPicked();
        return this.openSearch(text);
      }
      if (b.dataset.act === 'note') {
        this.noteDraft = { bookId: r.meta.id, page: r.pageHere(), quote: text, color: HIGHLIGHT_COLORS[0].hex };
        r.dropPicked();
        return this.openBook('notes');
      }
      if (b.dataset.act === 'define') {
        r.dropPicked();
        return this.openDefinition(text);
      }
      this.copyPicked();
    });
  }

  copyPicked(): void {
    const r = this.app.reader;
    void this.copy(r.pickedText()).then((ok) => ok && r.dropPicked());
  }

  async copy(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      this.toast('Copied', 1200);
      return true;
    } catch {
      this.toast('Could not copy', 2400);
      return false;
    }
  }

  /** Calm inline dictionary lookup panel for selected or typed words (Phase 6). */
  openDefinition(rawText = ''): void {
    const initial = normalizeLookupWord(rawText);
    const body = this.openPanel(
      'define',
      'Dictionary',
      `<div class="dict-search"><input id="dict-input" type="search" value="${esc(initial)}" placeholder="Look up a word…" autocomplete="off" spellcheck="false" aria-label="Word to define"></div>
       <div id="dict-body" class="dict-body"></div>`,
    );
    const input = body.querySelector<HTMLInputElement>('#dict-input');
    const out = body.querySelector<HTMLElement>('#dict-body');
    if (!input || !out) return;

    let seq = 0;
    const run = async (query: string): Promise<void> => {
      const mine = ++seq;
      const word = normalizeLookupWord(query);
      if (!word) {
        out.innerHTML = `<p class="dict-empty">Select a word while reading or type one above.</p>`;
        return;
      }
      out.innerHTML = `<p class="dict-empty">Looking up “${esc(word)}”…</p>`;
      const res = await lookupWord(word);
      if (mine !== seq || !out.isConnected) return;
      if (!res.ok) {
        out.innerHTML = `<p class="dict-empty">${esc(res.message)}</p>`;
        return;
      }
      const { entry, cached } = res;
      out.innerHTML = `
        <div class="dict-head">
          <h3>${esc(entry.word)}</h3>
          ${entry.phonetic ? `<span class="dict-phon">${esc(entry.phonetic)}</span>` : ''}
          ${cached ? `<small class="dict-badge">saved offline</small>` : ''}
        </div>
        ${entry.meanings
          .map(
            (m) => `<section class="dict-meaning">
              <div class="dict-pos">${esc(m.partOfSpeech)}</div>
              <ol class="dict-defs">
                ${m.definitions
                  .map(
                    (d) => `<li>
                      <p>${esc(d.definition)}</p>
                      ${d.example ? `<blockquote>“${esc(d.example)}”</blockquote>` : ''}
                      ${d.synonyms?.length ? `<small class="dict-syn">Similar: ${esc(d.synonyms.join(', '))}</small>` : ''}
                    </li>`,
                  )
                  .join('')}
              </ol>
            </section>`,
          )
          .join('')}`;
    };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void run(input.value);
      }
    });
    void run(initial);
    input.focus();
    input.select();
  }

  /** The loupe: through the open book, or on the shelf through all of them. */
  openSearch(q: string | null = null): void {
    const r = this.app.reader;
    if (!r.isOpen) {
      if (this.panelMode !== 'index') this.openIndex();
      $('f-books')?.focus();
      return;
    }
    if (this.panelMode !== 'book') this.openBook(null, true);
    const f = $('f-q') as HTMLInputElement | null;
    if (!f) return;
    if (q != null) {
      f.value = q;
      this.runSearch();
    }
    f.focus();
    f.select();
  }

  // ------------------------------------------------------------------ the panel
  /** This book: its contents, pages and your notes; `finding`: at what was looked for last. */
  openBook(tab: string | null = null, finding = false): void {
    const { app } = this;
    const r = app.reader;
    const { meta } = r;
    const outline = (r.outline || meta.outline || []).slice(0, 400);
    const page = r.pageHere();
    let here = -1;
    outline.forEach((o, i) => {
      if (o.page && (meta.rtl ? o.page >= page : o.page <= page + (r.solo ? 0 : 1))) here = i;
    });
    const t = (key: string, icon: string, name: string): string =>
      `<button type="button" role="tab" data-tab="${key}" aria-label="${name}" title="${name}">${ICONS[icon]}</button>`;
    const body = this.openPanel(
      'book',
      '',
      `<div class="meter" id="f-way" hidden><i></i></div>
       <div id="f-finds" hidden></div>
       <div id="f-rest">
         <div class="seg" role="tablist">${outline.length ? t('contents', 'index', 'Contents') : ''}${t('pages', 'pages', 'Pages')}${t('notes', 'mark', 'Your notes')}<button type="button" data-act="all" aria-label="All books" title="All books">${ICON.shelf}</button></div>
         <div data-pane="contents"><ul class="rows">${outline.map((o, i) => `<li><button type="button" class="d${Math.min(3, o.depth)}${i === here ? ' here' : ''}" data-page="${o.page || ''}"><span>${esc(o.title)}</span><span class="n">${o.page ? r.pageName(o.page) : ''}</span></button></li>`).join('')}</ul></div>
         <div data-pane="pages"><div class="thumbs" style="--shape:${(r.d.Wp / r.d.Hp).toFixed(4)}"></div></div>
         <div data-pane="notes"></div>
       </div>`,
      field('f-q', 'Search in this book', finding && r.search ? r.search.q : ''),
    );
    this.panel.setAttribute('aria-label', meta.title);
    const f = $('f-q') as HTMLInputElement | null;
    let wait = 0;
    if (f) {
      f.addEventListener('input', () => {
        clearTimeout(wait);
        wait = window.setTimeout(() => this.runSearch(), 90);
      });
      typing(f, () => {
        clearTimeout(wait);
        this.runSearch();
        const s = r.search;
        if (!s || !s.hits.length) return;
        this.closePanel();
        r.goToFind(s.at < 0 ? r.findHere() : s.at + 1);
      });
    }
    body.querySelector('[data-act="all"]')?.addEventListener('click', () => this.openIndex());
    body.addEventListener(
      'click',
      (this.goInBook ??= (e: MouseEvent) => {
        if (this.panelMode !== 'book') return;
        const b = (e.target as Element | null)?.closest<HTMLElement>('[data-page], [data-find]');
        if (!b) return;
        if (b.dataset.find) {
          this.closePanel();
          app.reader.goToFind(+b.dataset.find);
          return;
        }
        const p = parseInt(b.dataset.page ?? '', 10);
        if (!p) return;
        this.closePanel();
        app.reader.goToPage(p);
      }),
    );
    const made: Record<string, boolean> = {};
    if (tab === 'contents' && !outline.length) tab = 'pages';
    const first = tab || (outline.length ? this.bookTab : this.bookTab === 'notes' ? 'notes' : 'pages') || 'contents';
    this.tabs(body, first, (k) => {
      if (k !== 'pages' || outline.length) this.bookTab = k;
      if (!made[k]) {
        made[k] = true;
        if (k === 'pages') {
          const thumbs = body.querySelector<HTMLElement>('.thumbs');
          if (thumbs) this.fillPages(thumbs);
        }
        if (k === 'notes') {
          const notesPane = body.querySelector<HTMLElement>('[data-pane="notes"]');
          if (notesPane) this.fillNotes(notesPane);
        }
      }
      const at = body.querySelector(`[data-pane="${k}"] .here`);
      if (at) at.scrollIntoView({ block: 'center' });
    });
    if (finding && r.search) this.runSearch();
    this.syncFinder();
  }

  // ------------------------------------------------------------------ the search
  runSearch(): void {
    const r = this.app.reader;
    const f = $('f-q') as HTMLInputElement | null;
    if (!f || !r.text) return;
    const q = f.value.trim();
    if (q) r.lookFor(q, !!r.search && r.search.q === q);
    else r.endSearch();
    this.showFinds();
  }

  /** The finds, each in the words around it; the list opens at your place. */
  showFinds(keep = false): void {
    const r = this.app.reader;
    const box = $('f-finds');
    const rest = $('f-rest');
    if (!box || !rest || !r.text) return;
    const { search: s, text } = r;
    rest.hidden = !!s;
    box.hidden = !s;
    const n = this.panel.querySelector('.find .n');
    if (n) n.textContent = s && (s.hits.length || text.ready) ? String(s.hits.length) : '';
    const way = $('f-way');
    if (way) {
      way.hidden = !s || text.ready;
      const bar = way.firstElementChild as HTMLElement | null;
      if (bar) bar.style.width = `${(100 * text.done) / r.meta.pages}%`;
    }
    if (!s) return;
    if (!s.hits.length) {
      box.innerHTML = text.ready && text.empty ? '<p class="quiet">This scan has pictures of its pages, but no words to search.</p>' : '';
      return;
    }
    const row = (h: SearchHit, i: number): string => {
      const [a, b, c] = text.around(h);
      return `<li><button type="button" data-find="${i}"${i === s.at ? ' class="here"' : ''}><span class="w">${a ? '… ' : ''}${esc(a)}<b>${esc(b)}</b>${esc(c)}</span><span class="n">${esc(r.pageName(h.n))}</span></button></li>`;
    };
    const from = keep && this.findsFrom != null ? this.findsFrom : Math.max(0, (s.at >= 0 ? s.at : r.findHere()) - 30);
    this.findsFrom = from;
    let to = Math.min(s.hits.length, from + AT_ONCE);
    const rows = (a: number, b: number): string => s.hits.slice(a, b).map((h, k) => row(h, a + k)).join('');
    const top = this.panelBody.scrollTop;
    box.innerHTML = `${from ? `<button type="button" class="btn more" aria-label="The ones before">${ICON.up}</button>` : ''}<ul class="rows finds">${rows(from, to)}</ul><i class="end"></i>`;
    const list = box.querySelector('ul');
    const before = box.querySelector('.more');
    if (before && list) {
      before.addEventListener('click', (e: Event) => {
        e.stopPropagation();
        before.remove();
        const h = list.scrollHeight;
        list.insertAdjacentHTML('afterbegin', rows(0, from));
        this.panelBody.scrollTop += list.scrollHeight - h;
      });
    }
    this.findsMore?.disconnect();
    this.findsMore = new IntersectionObserver(
      (all) => {
        if (!all.some((x) => x.isIntersecting) || to >= s.hits.length || !list) return;
        list.insertAdjacentHTML('beforeend', rows(to, to + AT_ONCE));
        to = Math.min(s.hits.length, to + AT_ONCE);
      },
      { root: this.panelBody, rootMargin: '400px' },
    );
    const end = box.querySelector('.end');
    if (end) this.findsMore.observe(end);
    if (keep) this.panelBody.scrollTop = top;
    else {
      const i = s.at >= 0 ? s.at : r.findHere();
      this.panelBody.scrollTop = 0;
      if (i > 2) list?.querySelector(`[data-find="${i}"]`)?.scrollIntoView({ block: 'start' });
    }
  }

  /** More of the book has been read. */
  onText(): void {
    if (this.panelMode === 'book' && this.app.reader.search) this.showFinds(true);
    this.syncFinder();
  }

  /** The finds to step through, over the page while the panel is shut. */
  syncFinder(): void {
    const r = this.app.reader;
    const s = r.isOpen && r.phase !== 'closing' ? r.search : null;
    const on = !!(s && this.panelMode !== 'book');
    const finder = $('finder');
    const barName = $('bar-name');
    if (finder) finder.hidden = !on;
    if (barName) barName.hidden = on || !barName.textContent;
    if (!on || !s) return;
    const findWhat = $('find-what');
    if (findWhat) {
      findWhat.innerHTML = `<span>${esc(s.q)}</span><small>${s.at >= 0 ? `${s.at + 1} / ` : ''}${s.hits.length}</small>`;
      nameIt(findWhat, `${s.q}: ${s.at >= 0 ? `${s.at + 1} of ` : ''}${s.hits.length}`);
    }
    for (const id of ['find-prev', 'find-next']) {
      const btn = $(id) as HTMLButtonElement | null;
      if (btn) btn.disabled = !s.hits.length;
    }
  }

  /** What the pages are called has been found out: the lists that name them say it. */
  onNumbers(): void {
    if (this.panelMode !== 'book') return;
    const r = this.app.reader;
    for (const b of this.panelBody.querySelectorAll<HTMLElement>('[data-pane="contents"] [data-page]')) {
      if (b.dataset.page && b.lastElementChild) b.lastElementChild.textContent = r.pageName(+b.dataset.page);
    }
    for (const b of this.panelBody.querySelectorAll<HTMLElement>('.thumbs [data-page]')) {
      const name = r.pageName(+(b.dataset.page ?? 0));
      if (b.lastChild) b.lastChild.textContent = name;
      b.setAttribute('aria-label', `Page ${name}`);
    }
  }

  // ------------------------------------------------------------------ pages, by their looks
  fillPages(box: HTMLElement): void {
    const r = this.app.reader;
    const { visit } = r;
    const { from, pages } = r.d;
    const now = new Set(r.solo ? [r.pageHere()] : Object.values(r.spreadPages()));
    const parts: string[] = [];
    const flags = new Set((r.meta.bookmarks || []).map((s) => PAGE_OF(from, pages, s)));
    for (let n = firstInside(from); n <= pages; n++) {
      parts.push(`<button type="button" data-page="${n}"${now.has(n) ? ' class="here"' : ''} aria-label="Page ${esc(r.pageName(n))}"><i${flags.has(n) ? ' class="flagged"' : ''}></i>${esc(r.pageName(n))}</button>`);
    }
    if (r.meta.rtl) parts.reverse();
    box.innerHTML = parts.join('');
    const seen = new Set<number>();
    const eye = new IntersectionObserver(
      (all) => {
        if (r.visit !== visit || !box.isConnected) {
          eye.disconnect();
          r.forgetThumbs();
          return;
        }
        for (const x of all) {
          const target = x.target as HTMLElement;
          const n = +(target.dataset.page ?? 0);
          if (!x.isIntersecting) seen.delete(n);
          else {
            seen.add(n);
            void r.thumb(n).then((url) => {
              if (!url) return;
              const pic = target.firstElementChild as HTMLElement | null;
              if (pic) pic.style.backgroundImage = `url(${url})`;
              eye.unobserve(target);
            });
          }
        }
        r.forgetThumbs((n) => seen.has(n));
      },
      { root: this.panelBody, rootMargin: '250px' },
    );
    for (const b of Array.from(box.children)) eye.observe(b);
  }

  // ------------------------------------------------------------------ what you marked and wrote
  /** In the order of the pages: bookmarks (with a name, if you give them one), highlighted words, a look at what you wrote. */
  fillNotes(box: HTMLElement): void {
    const r = this.app.reader;
    const { meta, ink } = r;
    const outline = r.outline || meta.outline || [];
    const chapter = (p: number): string => {
      let t = '';
      for (const o of outline) if (o.page && (meta.rtl ? o.page >= p : o.page <= p + 1)) t = o.title;
      return t;
    };
    const typedWrap = document.createElement('div');
    typedWrap.className = 'typed-notes';
    const marksWrap = document.createElement('div');
    box.innerHTML = '';
    box.append(typedWrap, marksWrap);

    const safeHex = (c?: string): string => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : HIGHLIGHT_COLORS[0].hex);

    const renderTyped = async (): Promise<Note[]> => {
      let all: Note[] = [];
      let loadErr = '';
      try {
        all = await STORE.getNotes(meta.id);
      } catch (err) {
        console.error('load notes failed', err);
        loadErr = 'Could not load notes.';
      }
      const list = activeNotes(all);
      const draft: NoteDraft =
        this.noteDraft && this.noteDraft.bookId === meta.id
          ? this.noteDraft
          : { bookId: meta.id, page: r.pageHere(), quote: '', color: HIGHLIGHT_COLORS[0].hex };
      const editing = draft.editId ? all.find((n) => n.id === draft.editId && !n.deleted) : null;
      const pickedColor = safeHex(editing ? editing.color : draft.color);
      typedWrap.innerHTML = `
        ${loadErr ? `<p class="note-body">${esc(loadErr)}</p>` : ''}
        <form class="note-form">
          ${draft.quote ? `<blockquote class="note-quote">${esc(draft.quote)}</blockquote>` : ''}
          <textarea class="note-input" rows="2" placeholder="Write a note for page ${esc(r.pageName(draft.page))}…">${esc(editing ? editing.body : '')}</textarea>
          <div class="note-actions">
            <div class="note-colors">${HIGHLIGHT_COLORS.map((c) => `<button type="button" class="note-dot${pickedColor === c.hex ? ' on' : ''}" data-nc="${c.hex}" aria-label="${c.label}" style="background:${c.hex}"></button>`).join('')}</div>
            <div class="note-btns">
              ${editing ? '<button type="button" class="note-btn" data-nact="cancel">Cancel</button>' : ''}
              <button type="submit" class="note-btn primary">${editing ? 'Save' : 'Add note'}</button>
            </div>
          </div>
        </form>
        ${list.length ? `<div class="note-head"><span>Notes (${list.length})</span><button type="button" class="note-btn" data-nact="export">Export .md</button></div>
        <ul class="note-list">${list
          .map(
            (n) => `<li class="note-item" style="--nc:${safeHex(n.color)}">
              <div class="note-item-top">
                <button type="button" class="n" data-page="${n.page}">p. ${esc(r.pageName(n.page))}</button>
                <span class="note-item-btns">
                  <button type="button" class="note-btn" data-nedit="${esc(n.id)}">Edit</button>
                  <button type="button" class="note-btn" data-ndel="${esc(n.id)}">Delete</button>
                </span>
              </div>
              ${n.anchor && n.anchor.kind === 'text' && n.anchor.quote ? `<blockquote class="note-quote">${esc(n.anchor.quote)}</blockquote>` : ''}
              ${n.body ? `<p class="note-body">${esc(n.body)}</p>` : ''}
            </li>`,
          )
          .join('')}</ul>` : ''}`;

      const form = typedWrap.querySelector<HTMLFormElement>('.note-form');
      const ta = form?.querySelector<HTMLTextAreaElement>('textarea');
      if (form && ta) {
        typing(ta);
        let color = pickedColor;
        for (const dot of form.querySelectorAll<HTMLElement>('[data-nc]')) {
          dot.addEventListener('click', () => {
            color = dot.dataset.nc ?? pickedColor;
            for (const d of form.querySelectorAll('[data-nc]')) d.classList.toggle('on', d === dot);
          });
        }
        form.querySelector('[data-nact="cancel"]')?.addEventListener('click', () => {
          this.noteDraft = null;
          void renderTyped();
        });
        form.addEventListener('submit', async (e: SubmitEvent) => {
          e.preventDefault();
          const body = ta.value.trim();
          if (!body && !draft.quote) return;
          const saved = editing
            ? updateNote(editing, { body, color })
            : createNote({
                bookId: meta.id,
                page: draft.page,
                anchor: draft.quote ? { kind: 'text', quote: draft.quote } : { kind: 'rect', x: 0, y: 0, w: 1, h: 1 },
                body,
                color,
              });
          await STORE.putNote(saved);
          this.noteDraft = null;
          this.toast(editing ? 'Note updated' : 'Note saved', 1200);
          void renderTyped();
        });
      }
      typedWrap.querySelector('[data-nact="export"]')?.addEventListener('click', () => void this.copy(exportNotesMarkdown(meta.title, all)));
      for (const b of typedWrap.querySelectorAll<HTMLElement>('[data-nedit]')) {
        b.addEventListener('click', () => {
          const target = all.find((n) => n.id === b.dataset.nedit);
          if (!target) return;
          this.noteDraft = {
            bookId: meta.id,
            editId: target.id,
            page: target.page,
            quote: target.anchor && target.anchor.kind === 'text' ? target.anchor.quote : '',
            color: target.color,
          };
          void renderTyped().then(() => {
            typedWrap.querySelector<HTMLTextAreaElement>('textarea')?.focus();
          });
        });
      }
      for (const b of typedWrap.querySelectorAll<HTMLElement>('[data-ndel]')) {
        b.addEventListener('click', async () => {
          const target = all.find((n) => n.id === b.dataset.ndel);
          if (!target) return;
          await STORE.putNote(tombstoneNote(target));
          if (this.noteDraft && this.noteDraft.editId === target.id) this.noteDraft = null;
          this.toast('Note deleted', 1200);
          void renderTyped();
        });
      }
      return all;
    };
    void renderTyped();

    if (this._onNotesChanged) window.removeEventListener('helk-notes-changed', this._onNotesChanged);
    this._onNotesChanged = (e: Event) => {
      if (!box.isConnected) {
        if (this._onNotesChanged) window.removeEventListener('helk-notes-changed', this._onNotesChanged);
        this._onNotesChanged = null;
        return;
      }
      const detail = (e as CustomEvent<{ bookIds?: unknown }>).detail;
      const ids = detail && detail.bookIds;
      if (!Array.isArray(ids) || !ids.includes(meta.id)) return;
      const activeTa = typedWrap.querySelector<HTMLTextAreaElement>('.note-input');
      const prevText = activeTa ? activeTa.value : '';
      const hadFocus = !!(activeTa && document.activeElement === activeTa);
      const selStart = hadFocus ? activeTa.selectionStart : null;
      const selEnd = hadFocus ? activeTa.selectionEnd : null;
      const editId = this.noteDraft && this.noteDraft.bookId === meta.id ? this.noteDraft.editId : null;
      void renderTyped().then((all) => {
        if (editId && !all.some((n) => n.id === editId && !n.deleted)) {
          this.noteDraft = null;
          this.toast('This note was deleted on another device.', 2400);
          void renderTyped();
          return;
        }
        if (!prevText && !hadFocus) return;
        const nextTa = typedWrap.querySelector<HTMLTextAreaElement>('.note-input');
        if (!nextTa) return;
        if (prevText) nextTa.value = prevText;
        const active = document.activeElement;
        if (hadFocus && (!active || active === document.body || typedWrap.contains(active))) {
          nextTa.focus();
          if (selStart != null && selEnd != null) {
            try {
              nextTa.setSelectionRange(selStart, selEnd);
            } catch {
              /* ignore unsupported range */
            }
          }
        }
      });
    };
    window.addEventListener('helk-notes-changed', this._onNotesChanged);

    const rows: MarkRow[] = [];
    for (const s of (meta.bookmarks || []) as number[]) rows.push({ page: PAGE_OF(r.d.from, meta.pages, s), flag: s });
    for (const page of ink.pagesWithMarks()) {
      for (const g of NOTES_ON(ink.marks.get(page), ink.aspect)) rows.push({ page, ...g });
    }
    rows.sort((a, b) => (meta.rtl ? b.page - a.page : a.page - b.page) || (a.flag != null ? -1 : a.y ?? 0) - (b.flag != null ? -1 : b.y ?? 0));
    if (!rows.length) {
      marksWrap.innerHTML = `<div class="none" role="img" aria-label="No bookmarks or marks yet">${ICON.flag}${ICON.mark}</div>`;
      return;
    }
    marksWrap.innerHTML = `<div class="line" style="justify-content:flex-end" hidden><button type="button" class="ib" data-act="copy-notes" aria-label="Copy the highlighted words" title="Copy the highlighted words">${ICON.copy}</button></div>
      <ul class="rows notes">${rows
        .map((x, i) =>
          x.flag != null
            ? `<li class="flag"><i></i><input data-flag="${x.flag}" value="${esc((meta.flagNames || {})[x.flag] || '')}" placeholder="${esc(chapter(x.page) || 'Bookmark')}" aria-label="The bookmark's name" autocomplete="off" enterkeyhint="done"><button type="button" class="n" data-page="${x.page}" aria-label="Go to page ${esc(r.pageName(x.page))}">${esc(r.pageName(x.page))}</button></li>`
            : `<li><button type="button" data-page="${x.page}" data-note="${i}"${x.color ? ` style="--c:rgb(${x.color.join(',')})"` : ''}>${x.color ? '<span class="w lit"></span>' : '<canvas></canvas>'}<span class="n">${esc(r.pageName(x.page))}</span></button></li>`,
        )
        .join('')}</ul>`;
    const tools = marksWrap.firstElementChild as HTMLElement | null;
    for (const b of marksWrap.querySelectorAll<HTMLElement>('[data-note]')) {
      const x = rows[+(b.dataset.note ?? 0)];
      const el = b.firstElementChild as HTMLElement | null;
      if (!el || !x.strokes) continue;
      if (!x.color) {
        scrap(el as HTMLCanvasElement, x as InkNoteGroup, ink.aspect);
        continue;
      }
      const say = (t: unknown): void => {
        x.text = (x.strokes ?? [])
          .map((s) => (s.t != null || !t ? s.t : WORDS_UNDER(t, s)))
          .filter(Boolean)
          .join(' ')
          .replace(/(\p{L})[-\u00ad¬] (?=\p{Ll})/gu, '$1');
        if (x.text) {
          el.innerHTML = `<mark>${esc(x.text)}</mark>`;
          if (tools) tools.hidden = false;
          return;
        }
        // (no words there: a scan without any) — as it looks
        const c = document.createElement('canvas');
        el.replaceWith(c);
        scrap(c, x as InkNoteGroup, ink.aspect);
      };
      if (x.strokes.every((s) => s.t != null)) say(null);
      else {
        const t = r.text?.words(x.page, say);
        if (t) say(t);
        else if (!r.doc) say(null);
      }
    }
    tools?.firstElementChild?.addEventListener('click', () => {
      const lines = rows.filter((x) => x.text).map((x) => `${x.text} (${r.pageName(x.page)})`);
      void this.copy(`${[meta.author, meta.title].filter(Boolean).join(', ')}\n\n${lines.join('\n\n')}`);
    });
    for (const f of marksWrap.querySelectorAll<HTMLInputElement>('[data-flag]')) {
      typing(f);
      f.addEventListener('change', () => {
        const names = { ...(meta.flagNames || {}) };
        const v = f.value.trim();
        const key = f.dataset.flag ?? '';
        if (v) names[key] = v;
        else delete names[key];
        meta.flagNames = names;
        STORE.putBook(meta, { syncKind: 'bookmark' }).catch(() => {});
        r.syncFlags();
      });
    }
  }

  // ------------------------------------------------------------------ words picked up
  showPicked(): void {
    const el = $('picked');
    if (!el) return;
    for (const b of el.querySelectorAll<HTMLElement>('[data-mark]')) {
      const c = INK_SETTINGS.markerColor(b.dataset.mark ?? '');
      const dot = b.firstElementChild as HTMLElement | null;
      if (dot) dot.style.background = c.ui;
      nameIt(b, `Highlight, ${c.name.toLowerCase()}`);
    }
    this.closePopovers();
    el.hidden = false;
    this.placePicked();
  }

  hidePicked(): void {
    const el = $('picked');
    if (el) el.hidden = true;
  }

  /** Over the words, or under them where there is no room. */
  placePicked(): void {
    const el = $('picked');
    if (!el || el.hidden) return;
    const box = this.app.reader.pickedBox();
    if (!box) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const over = box.t - h - 22;
    const under = box.b + 26;
    el.style.left = `${Math.round(clamp((box.l + box.r) / 2 - w / 2, 8, W - w - 8))}px`;
    el.style.top = `${Math.round(over > 8 ? over : under + h < H - 8 ? under : clamp(over, 8, H - h - 8))}px`;
  }
}

/** A look at what was written: cut out of the page, on its own. */
function scrap(cv: HTMLCanvasElement, note: InkNoteGroup, aspect: number): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const pad = 0.012;
  const x0 = Math.max(0, note.x0 - pad);
  const y0 = Math.max(0, note.y0 - pad * aspect);
  const w = Math.min(1, note.x1 + pad) - x0;
  const h = Math.min(1, note.y1 + pad * aspect) - y0;
  // (as large as on the page, but no larger than the row)
  const page = Math.min(560, 284 / w, 110 / (h / aspect));
  const W = page * dpr;
  cv.width = Math.max(1, Math.round(w * W));
  cv.height = Math.max(1, Math.round((h * W) / aspect));
  cv.style.width = `${cv.width / dpr}px`;
  cv.style.height = `${cv.height / dpr}px`;
  const c = cv.getContext('2d');
  if (!c) return;
  c.fillStyle = '#eeedea';
  c.fillRect(0, 0, cv.width, cv.height);
  c.globalCompositeOperation = 'multiply';
  c.translate(-x0 * W, (-y0 * W) / aspect);
  for (const s of note.strokes) drawStroke(c, s, W, W / aspect);
}
