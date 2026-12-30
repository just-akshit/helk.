// The panel: every book, one book, one of your shelves, the settings. What a book is made of is shown as swatches of the
// real thing and as this very book's covers and spines.
import { ICON, nameIt } from './icons.ts';
import { loadShelves, saveShelves, sectionsOf } from './arrange.ts';
import { fromOf, pageOf, readTo } from './leaves.ts';
import { BINDINGS, bindingKind, defaultBinding, setDefaultBinding } from './binding.ts';
import { GSM_RANGE, PAPER_ORDER, PAPER_TYPES, fullSettings } from './paper.ts';
import { SPINES } from './stamping.ts';
import * as store from './store.ts';
import { CLOTHS, CLOTH_NAMES } from './textures.ts';
import { flagsOf } from './markers.ts';
import { addTag, collectAllTags, removeTag } from './tags.ts';
import { computeSummary, formatDuration, localDateKey, pickCommonplaceNote, type ReadingDay } from './stats.ts';
import { exportCollectionMarkdown, exportNotesMarkdown } from './notes.ts';

function downloadMarkdown(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
import { Numbers, fold } from './text.ts';
import { $, books, choose, esc, field, fill, slider, typing } from './ui-common.ts';
import { SKIN_TILES, coverPic, spinePic, spineSize, tile } from './ui-pictures.ts';
import type { BookMeta, Shelf } from './types.ts';
import type { StoreBridge } from './sync-runtime.ts';

interface BookLook {
  readonly cloth: string;
  readonly coverMode?: string;
  readonly spineStyle?: string;
  readonly material?: string;
  readonly [key: string]: unknown;
}

interface OutlineItem {
  readonly title: string;
  readonly page?: number;
  readonly depth: number;
}

interface PanelBookMeta extends BookMeta {
  readonly look: BookLook;
  readonly outline?: readonly OutlineItem[];
  readonly turned?: number;
  readonly text?: { readonly sheet?: PaperSettings };
  readonly paper?: PaperSettings;
}

interface PaperSettings {
  readonly type: string;
  gsm: number;
  age: number;
  wear: number;
  [key: string]: string | number;
}

interface ShelfRow {
  readonly shelfId?: string;
  readonly label?: string;
}

interface PanelFlag {
  readonly page: number;
  readonly label: string;
  readonly name?: string;
}

interface PanelApp {
  readonly tabbing: boolean;
  readonly livingWear: boolean;
  readonly strongThrough: boolean;
  readonly powerSave: boolean;
  readonly libraryPaper: PaperSettings;
  readonly shelves: readonly Shelf[];
  readonly metas: readonly PanelBookMeta[];
  readonly reader: {
    readonly isOpen: boolean;
    readonly meta?: PanelBookMeta | null;
    readonly s: number;
    forgetThumbs(): void;
  };
  paperFor(meta: BookMeta): { readonly calRel: number };
  sortedMetas(): PanelBookMeta[];
  currentMeta(): PanelBookMeta | null;
  openBookById(id: string, page?: number): void;
  selectBook(id: string): void;
  removeBooks(list: PanelBookMeta[]): void;
  removeBook(meta: PanelBookMeta): void;
  createShelf(name: string): Shelf;
  renameShelf(id: string, name: string): void;
  deleteShelf(id: string): Promise<void>;
  renameSection(shelfId: string, from: string, to: string): Promise<void>;
  setBookShelf(meta: PanelBookMeta, shelfId: string | null): Promise<void>;
  setBookSection(meta: PanelBookMeta, section: string): void;
  updateMeta(meta: PanelBookMeta, opts: { retexture?: boolean }): void;
  setLivingWear(on: boolean): void;
  setStrongThrough(on: boolean): void;
  setPowerSave(on: boolean): void;
  setLibraryPaper(st: PaperSettings, opts: { final: boolean }): void;
  setBookPaper(meta: PanelBookMeta, st: PaperSettings | null, opts?: { final: boolean }): void;
  setLook(meta: PanelBookMeta, patch: Partial<BookLook>): void;
  setOwnCover(meta: PanelBookMeta, file: File): Promise<void>;
  setMaterialAll(kind: string): void;
  turnBook(id: string): Promise<void>;
  exportBook(meta: PanelBookMeta): void;
  backUp(): void;
}

const PAPER_TYPE_MAP = PAPER_TYPES as unknown as Record<string, { readonly label: string }>;
const BINDING_MAP = BINDINGS as unknown as Record<string, { readonly label: string }>;
const CLOTH_NAME_MAP = CLOTH_NAMES as unknown as Record<string, string | undefined>;
const SPINE_LIST = SPINES as unknown as readonly { readonly key: string; readonly label: string }[];
const FULL_SETTINGS = fullSettings as unknown as (st: Partial<PaperSettings>) => PaperSettings;
const SECTIONS_OF = sectionsOf as unknown as (metas: readonly BookMeta[], shelfId?: string) => string[];
const FLAGS_OF = flagsOf as unknown as (meta: BookMeta) => PanelFlag[];
const STORE_MARKS = store as unknown as {
  getMarks(id: string): Promise<Map<number, unknown[]>>;
  getOwnCover(id: string): Promise<Blob | undefined>;
};
const NUMS_CTOR = Numbers as unknown as new (meta: BookMeta) => { name(page: number): string };
const FOLD = fold as unknown as (text: string) => { readonly f: string };
const PAGE_OF = pageOf as unknown as (from: number, pages: number, spread: number) => number;
const FROM_OF = fromOf as unknown as (meta: BookMeta) => number;
const READ_TO = readTo as unknown as (meta: BookMeta) => number;

const bytes = (n?: number): string =>
  (n ?? 0) > 1e9 ? `${((n ?? 0) / 1e9).toFixed(1)} GB` : (n ?? 0) > 1e6 ? `${((n ?? 0) / 1e6).toFixed((n ?? 0) > 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round((n || 0) / 1e3))} KB`;
const byTitle = (a: BookMeta, b: BookMeta): number => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base', numeric: true });
const read = (m: BookMeta): number => (m.pages ? Math.min(100, Math.round((100 * READ_TO(m)) / m.pages)) : 0);

/** A bin that asks before it acts: ✓ does it, × doesn't. */
const binRow = (act: string, name: string, sure: string): string => `<div class="confirm" data-ask="${act}">
  <button type="button" class="btn" data-act="${act}" aria-label="${name}" title="${name}">${ICON.trash}</button>
  <button type="button" class="btn red" data-act="${act}-yes" aria-label="${sure}" title="${sure}" hidden>${ICON.trash}${ICON.check}</button>
  <button type="button" class="btn" data-act="${act}-no" aria-label="Keep it" hidden>${ICON.close}</button></div>`;
function ask(body: HTMLElement, act: string, go: () => void): void {
  const row = body.querySelector(`[data-ask="${act}"]`);
  if (!row) return;
  const [bin, yes, no] = Array.from(row.children) as HTMLElement[];
  const open = (on: boolean): void => {
    bin.hidden = on;
    yes.hidden = no.hidden = !on;
  };
  bin.addEventListener('click', () => open(true));
  no.addEventListener('click', () => open(false));
  yes.addEventListener('click', go);
}

export class PanelUI {
  declare app: PanelApp;
  declare panel: HTMLElement;
  declare panelBody: HTMLElement;
  declare panelMode: string | null;
  declare reading: boolean;
  declare opener: Element | null;
  declare detailsTab: string | undefined;
  declare detailsOf: string | undefined;
  declare goPage: ((e: MouseEvent) => void) | undefined;
  declare closePopovers: () => void;
  declare openBook: () => void;
  declare openType: (meta?: PanelBookMeta | null) => void;
  declare syncFinder: () => void;
  declare syncName: () => void;
  declare pokeChrome: () => void;
  declare toast: (msg: string, ms?: number) => void;

  initPanel(): void {
    const toggle = (id: string, mode: string, open: () => void): void => {
      $(id)?.addEventListener('click', () => (this.panelMode === mode ? this.closePanel() : open()));
    };
    $('now-btn')?.addEventListener('click', () => {
      if (this.panelMode === 'index' || this.panelMode === 'book') this.closePanel();
      else if (this.reading) this.openBook();
      else this.openIndex();
    });
    toggle('details-btn', 'details', () => void this.openDetails(this.app.currentMeta()));
    toggle('type-btn', 'type', () => this.openType());
    toggle('settings-btn', 'settings', () => this.openSettings());
    $('panel-close')?.addEventListener('click', () => this.closePanel());
    // (a book's own head scrolls away: then its name stands beside the ×, on a strip of its own)
    this.panelBody.addEventListener('scroll', () => this.panel.toggleAttribute('data-scrolled', this.panelBody.scrollTop > 12), { passive: true });
    this.panel.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && (e.target as Element | null)?.matches('input, select')) e.stopPropagation();
    });
  }

  openPanel(mode: string, name: string, html: string, tools = ''): HTMLElement {
    if (!this.panel.contains(document.activeElement)) this.opener = this.app.tabbing ? document.activeElement : null;
    const inside = this.app.tabbing;
    this.closePopovers();
    this.panelMode = mode;
    this.panel.dataset.side = mode === 'index' || mode === 'book' ? 'left' : 'right';
    this.panel.setAttribute('aria-label', name || 'About this book');
    this.panel.toggleAttribute('data-bare', !name && !tools);
    const panelName = $('panel-name');
    const panelTools = $('panel-tools');
    if (panelName) {
      panelName.hidden = tools.includes('class="find"');
      panelName.textContent = name;
    }
    if (panelTools) panelTools.innerHTML = tools;
    this.panelBody.innerHTML = html;
    this.panel.hidden = false;
    this.panelBody.scrollTop = 0;
    this.panel.removeAttribute('data-scrolled');
    if (inside) this.panel.focus({ preventScroll: true });
    for (const [id, m] of [
      ['now-btn', 'index'],
      ['now-btn', 'book'],
      ['details-btn', 'details'],
      ['type-btn', 'type'],
      ['settings-btn', 'settings'],
    ] as const) {
      if (id !== 'now-btn' || m === mode || m === 'index') $(id)?.setAttribute('aria-pressed', String(m === mode));
    }
    return this.panelBody;
  }

  closePanel(): void {
    const was = this.panelMode;
    if (this.panel.contains(document.activeElement) && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur(); // (a name being typed is kept)
    }
    this.panel.hidden = true;
    this.panelMode = null;
    if (this.opener instanceof HTMLElement && this.app.tabbing && this.opener.isConnected) this.opener.focus();
    this.opener = null;
    if (was === 'book') {
      this.app.reader.forgetThumbs();
      this.syncFinder();
    }
    for (const id of ['now-btn', 'details-btn', 'type-btn', 'settings-btn']) $(id)?.setAttribute('aria-pressed', 'false');
  }

  // ------------------------------------------------------------------ every book
  /** Tap one to go to it. With the ticks: tap several (or tick them all), and the bin takes them. */
  openIndex(): void {
    const app = this.app;
    const metas = app.sortedMetas();
    const cur = app.currentMeta();
    const body = this.openPanel(
      'index',
      books(metas.length),
      `<div id="idx-journal"></div>
       <div class="confirm" id="bulk-confirm" style="margin:4px 0 12px" hidden><button type="button" class="btn red" data-act="yes" aria-label="Delete them">${ICON.trash}<b class="count"></b>${ICON.check}</button><button type="button" class="btn" data-act="no" aria-label="Keep them">${ICON.close}</button></div>
       <ul class="rows books">${metas
         .map((m) => {
           const s = spineSize(app, m);
           const p = read(m);
           return `<li><button type="button" data-id="${esc(m.id)}" class="${cur && cur.id === m.id ? 'here' : ''}"><span class="tick" aria-hidden="true">${ICON.check}</span><span class="sp" aria-hidden="true"><i class="cloth" data-kind="${bindingKind(m.look)}" style="--w:${s.w};--h:${s.h};--c:${m.look.cloth}"></i></span><span class="w"><b>${esc(m.title)}</b>${m.author ? `<small>${esc(m.author)}</small>` : ''}</span>${p ? `<span class="ring" style="--p:${p}" role="img" aria-label="${p} percent read"></span>` : ''}</button></li>`;
         })
         .join('')}</ul>`,
      `${field('f-books', 'Search your books')}<button type="button" class="ib" data-act="delete" aria-label="Delete the ticked books" title="Delete the ticked books" hidden>${ICON.trash}<b class="count"></b></button>
       <button type="button" class="ib" data-act="all" aria-label="Tick all" title="Tick all" hidden>${ICON.all}</button>
       <button type="button" class="ib" data-act="select" aria-label="Tick several" title="Tick several" aria-pressed="false">${ICON.select}</button>`,
    );
    const list = body.querySelector<HTMLElement>('.rows');
    if (!list) return;
    const here = list.querySelector('.here');
    if (here) here.scrollIntoView({ block: 'center' });
    const find = $('f-books') as HTMLInputElement | null;
    if (find) {
      find.addEventListener('input', () => {
        const words = FOLD(find.value).f.split(' ').filter(Boolean);
        const its = new Map(metas.map((m) => [m.id, FOLD(`${m.title} ${m.author || ''}`).f]));
        let n = 0;
        for (const b of list.querySelectorAll<HTMLElement>('[data-id]')) {
          const hit = words.every((w) => (its.get(b.dataset.id ?? '') ?? '').includes(w));
          if (b.parentElement) b.parentElement.hidden = !hit;
          n += Number(hit);
        }
        const countEl = this.panel.querySelector('.find .n');
        if (countEl) countEl.textContent = words.length ? String(n) : '';
      });
      typing(find, () => {
        const b = [...list.querySelectorAll<HTMLElement>('[data-id]')].find((x) => !x.parentElement?.hidden);
        if (b && !on()) b.click();
        else find.blur();
      });
    }
    const picked = new Set<string>();
    const act = (a: string): HTMLElement | null => this.panel.querySelector<HTMLElement>(`[data-act="${a}"]`);
    const on = (): boolean => list.classList.contains('selecting');
    const sync = (): void => {
      act('select')?.setAttribute('aria-pressed', String(on()));
      const allBtn = act('all');
      if (allBtn) allBtn.hidden = !on();
      if (find?.parentElement) find.parentElement.hidden = on();
      const panelName = $('panel-name');
      if (panelName) panelName.hidden = !!find && !on();
      const delBtn = act('delete');
      if (delBtn) delBtn.hidden = !on() || !picked.size;
      this.panel.querySelectorAll('.count').forEach((c) => (c.textContent = picked.size ? String(picked.size) : ''));
      list.querySelectorAll<HTMLElement>('[data-id]').forEach((b) => b.parentElement?.classList.toggle('picked', picked.has(b.dataset.id ?? '')));
      const bulk = $('bulk-confirm');
      if (!picked.size && bulk) bulk.hidden = true;
    };
    act('select')?.addEventListener('click', () => {
      list.classList.toggle('selecting');
      picked.clear();
      sync();
    });
    act('all')?.addEventListener('click', () => {
      // (after a search: the ones it left)
      const seen = metas.filter((m) => !list.querySelector(`[data-id="${CSS.escape(m.id)}"]`)?.parentElement?.hidden);
      const every = picked.size === seen.length;
      picked.clear();
      if (!every) for (const m of seen) picked.add(m.id);
      sync();
    });
    act('delete')?.addEventListener('click', () => {
      const bulk = $('bulk-confirm');
      if (bulk) bulk.hidden = false;
      body.scrollTop = 0;
    });
    act('no')?.addEventListener('click', () => {
      const bulk = $('bulk-confirm');
      if (bulk) bulk.hidden = true;
    });
    act('yes')?.addEventListener('click', () => {
      const gone = metas.filter((m) => picked.has(m.id));
      this.closePanel();
      app.removeBooks(gone);
    });
    list.addEventListener('click', (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest<HTMLElement>('[data-id]');
      if (!b?.dataset.id) return;
      const { id } = b.dataset;
      if (on()) {
        if (!picked.delete(id)) picked.add(id);
        sync();
        return;
      }
      this.closePanel();
      if (app.reader.isOpen) app.openBookById(id);
      else app.selectBook(id);
    });

    // Calm Reading Journal & daily Commonplace Card (Slice 6C) + tag export (Slice 6D).
    const journalEl = body.querySelector<HTMLElement>('#idx-journal');
    if (journalEl) {
      let days: ReadingDay[] = [];
      try {
        const raw = JSON.parse(localStorage.getItem('helk.readingDays') || '[]');
        if (Array.isArray(raw)) days = raw as ReadingDay[];
      } catch {
        days = [];
      }
      const today = localDateKey();
      const summary = computeSummary(days, metas, today);
      const tags = collectAllTags(metas);
      const statsHtml = `<div class="journal-grid">
        <div class="journal-stat"><b>${esc(formatDuration(summary.todayMs))}</b><small>Today</small></div>
        <div class="journal-stat"><b>${summary.streakDays > 0 ? `${summary.streakDays} d` : '—'}</b><small>Streak</small></div>
        <div class="journal-stat"><b>${summary.booksFinished}</b><small>Finished</small></div>
      </div>`;
      const tagRowHtml = tags.length
        ? `<div class="tag-list">${tags
            .slice(0, 12)
            .map((t) => `<button type="button" class="tag-chip" data-export-tag="${esc(t.tag)}" title="Export notes for #${esc(t.tag)}">#${esc(t.tag)} <small>${t.count}</small></button>`)
            .join('')}</div>`
        : '';
      journalEl.innerHTML = statsHtml + tagRowHtml;

      journalEl.querySelectorAll<HTMLElement>('[data-export-tag]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const tag = btn.dataset.exportTag ?? '';
          if (!tag) return;
          const matching = metas.filter((m) => Array.isArray(m.tags) && m.tags.some((t) => t.toLowerCase() === tag.toLowerCase()));
          const items = await Promise.all(matching.map(async (book) => ({ book, notes: await store.getNotes(book.id) })));
          const md = exportCollectionMarkdown(`#${tag}`, items);
          downloadMarkdown(`${tag.toLowerCase().replace(/[^a-z0-9]+/gi, '-')}-notes.md`, md);
          this.toast(`Exported #${tag} notes`);
        });
      });

      void store.getAllActiveNotes().then((allNotes) => {
        if (this.panelMode !== 'index' || !journalEl.isConnected) return;
        const pick = pickCommonplaceNote(allNotes, today);
        if (!pick) return;
        const book = metas.find((m) => m.id === pick.bookId);
        if (!book) return;
        const quote = (pick.anchor.kind === 'text' ? pick.anchor.quote.trim() : '') || pick.body.trim();
        if (!quote) return;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'commonplace-card';
        card.innerHTML = `<blockquote>“${esc(quote.slice(0, 180))}${quote.length > 180 ? '…' : ''}”</blockquote><small>${esc(book.title)} · p. ${pick.page}</small>`;
        card.addEventListener('click', () => {
          this.closePanel();
          app.openBookById(book.id, pick.page);
        });
        journalEl.appendChild(card);
      }).catch(() => {});
    }
  }

  // ------------------------------------------------------------------ one of your shelves
  openShelfPanel(row: ShelfRow | null | undefined): void {
    const app = this.app;
    if (!row) return;
    const s = app.shelves.find((x) => x.id === row.shelfId);
    if (!s) {
      // the books that stand on no shelf yet: they can be given one
      const body = this.openPanel(
        'shelf',
        row.label || 'On no shelf',
        `<div class="card with"><input id="f-new" placeholder="New shelf" aria-label="Name of a new shelf" autocomplete="off" enterkeyhint="done"><button type="button" class="ib" data-act="create" aria-label="Make the shelf">${ICON.plus}</button></div>`,
      );
      const f = body.querySelector<HTMLInputElement>('#f-new');
      if (!f) return;
      const make = (): void => {
        const v = f.value.trim();
        if (!v) return f.focus();
        const made = app.createShelf(v);
        this.openShelfPanel({ shelfId: made.id, label: made.name });
      };
      body.querySelector('[data-act="create"]')?.addEventListener('click', make);
      typing(f, make);
      return;
    }
    const secs = SECTIONS_OF(app.metas, s.id);
    const nameOf = (id: string): string => (app.shelves.find((x) => x.id === id) || {}).name || '';
    const body = this.openPanel(
      'shelf',
      s.name,
      `<section><div class="card"><input id="f-shelf-name" value="${esc(s.name)}" aria-label="The shelf's name" autocomplete="off" enterkeyhint="done"></div></section>
       ${secs.length ? `<section><h3>Sections</h3><div class="card">${secs.map((x) => `<input data-sec="${esc(x)}" value="${esc(x)}" placeholder="No section" aria-label="A section's name" autocomplete="off" enterkeyhint="done">`).join('')}</div></section>` : ''}
       <section><ul class="rows checks">${[...app.metas]
         .sort(byTitle)
         .map((m) => `<li><label><input type="checkbox" data-id="${esc(m.id)}"${m.shelf === s.id ? ' checked' : ''}><span class="tick" aria-hidden="true">${ICON.check}</span><span class="w">${esc(m.title)}</span>${m.shelf && m.shelf !== s.id ? `<span class="n">${esc(nameOf(m.shelf))}</span>` : ''}</label></li>`)
         .join('')}</ul></section>
       <section>${binRow('shelf', 'Remove the shelf; its books stay', 'Remove the shelf')}</section>`,
    );
    body.querySelectorAll<HTMLInputElement>('[data-sec]').forEach((f) => {
      typing(f);
      f.addEventListener('change', async () => {
        await app.renameSection(s.id, f.dataset.sec ?? '', f.value);
        f.dataset.sec = f.value.trim();
      });
    });
    const name = body.querySelector<HTMLInputElement>('#f-shelf-name');
    if (name) {
      typing(name);
      name.addEventListener('change', () => {
        app.renameShelf(s.id, name.value);
        const panelName = $('panel-name');
        if (panelName) panelName.textContent = s.name;
      });
    }
    body.querySelectorAll<HTMLInputElement>('[type="checkbox"]').forEach((c) =>
      c.addEventListener('change', async () => {
        const m = app.metas.find((x) => x.id === c.dataset.id);
        if (!m) return;
        await app.setBookShelf(m, c.checked ? s.id : null);
        c.parentElement?.querySelector('.n')?.remove();
      }),
    );
    ask(body, 'shelf', async () => {
      this.closePanel();
      await app.deleteShelf(s.id);
    });
  }

  // ------------------------------------------------------------------ settings
  openSettings(tab = 'app'): void {
    const app = this.app;
    const body = this.openPanel(
      'settings',
      'Settings',
      `<div class="seg" role="tablist"><button type="button" role="tab" data-tab="app" aria-label="Settings">${ICON.settings}</button><button type="button" role="tab" data-tab="help" aria-label="How to">${ICON.help}</button></div>
       <div data-pane="app">
         <section><h3>Paper</h3><div id="pe-lib"></div></section>
         <section><div class="line"><span>Wears as you read</span><button type="button" class="switch" id="st-wear" role="switch" aria-checked="${app.livingWear}" aria-label="Books wear as you read them"></button></div>
         <div class="line"><span>Strong shine-through</span><button type="button" class="switch" id="st-through" role="switch" aria-checked="${app.strongThrough}" aria-label="The other side’s print shows through more strongly"></button></div>
         <div class="line"><span>Battery / Old Laptop Mode</span><button type="button" class="switch" id="st-power" role="switch" aria-checked="${app.powerSave}" aria-label="Lower GPU resolution and texture cache for older laptops or battery"></button></div></section>
         <section><h3>New books</h3><div class="kinds" id="st-bind" role="radiogroup" aria-label="Binding for new books">${this.kinds(defaultBinding(), '#6b2238')}</div></section>
         <section><div class="line"><span>Storage</span><span class="quiet" id="st-storage"></span></div><div class="meter"><i id="st-bar"></i></div><div class="line" style="margin-top:6px"><span>Backup</span><span style="display:flex"><button type="button" class="ib" id="st-save" aria-label="Save everything in one file" title="Save everything in one file"${app.metas.length ? '' : ' disabled'}>${ICON.keep}</button><button type="button" class="ib" id="st-back" aria-label="Bring a backup back" title="Bring a backup back">${ICON.bring}</button></span></div><p class="quiet" id="st-keep" hidden>Add Helk to the Home Screen to keep your books safe.</p></section>
         <section><h3>Sync (optional)</h3>
           <div class="card">
             <input id="st-sync-url" type="url" placeholder="https://sync.example.com" aria-label="Sync server URL" autocomplete="off">
             <input id="st-sync-token" type="password" placeholder="Bearer token" aria-label="Sync bearer token" autocomplete="off">
             <input id="st-sync-pass" type="password" placeholder="Encryption passphrase (optional)" aria-label="Sync encryption passphrase" autocomplete="off">
           </div>
           <p class="quiet" style="margin-top:4px">Optional E2E encryption. Losing your passphrase makes synced data unrecoverable. Enable on one device and wait for Sync: ok before connecting a second device.</p>
           <div class="line" style="margin-top:8px;gap:6px;flex-wrap:wrap">
             <button type="button" class="btn" id="st-sync-save">Save</button>
             <button type="button" class="btn" id="st-sync-test">Test</button>
             <button type="button" class="btn" id="st-sync-now">Sync now</button>
             <button type="button" class="btn" id="st-sync-off">Disconnect</button>
           </div>
           <p class="quiet" id="st-sync-msg" aria-live="polite" style="margin-top:6px"></p>
         </section>
       </div>
       <div data-pane="help">${HOW}</div>`,
    );
    this.tabs(body, tab);
    const peLib = body.querySelector<HTMLElement>('#pe-lib');
    if (peLib) this.mountPaperEditor(peLib, app.libraryPaper, (st, final) => app.setLibraryPaper(st, { final }));
    const wear = body.querySelector('#st-wear');
    wear?.addEventListener('click', () => {
      app.setLivingWear(!app.livingWear);
      wear.setAttribute('aria-checked', String(app.livingWear));
    });
    const through = body.querySelector('#st-through');
    through?.addEventListener('click', () => {
      app.setStrongThrough(!app.strongThrough);
      through.setAttribute('aria-checked', String(app.strongThrough));
    });
    const power = body.querySelector('#st-power');
    power?.addEventListener('click', () => {
      app.setPowerSave(!app.powerSave);
      power.setAttribute('aria-checked', String(app.powerSave));
    });
    body.querySelector('#st-save')?.addEventListener('click', () => app.backUp());
    body.querySelector('#st-back')?.addEventListener('click', () => $('backup-input')?.click());
    const bind = body.querySelector<HTMLElement>('#st-bind');
    bind?.addEventListener('click', (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest<HTMLElement>('[data-material]');
      if (!b?.dataset.material) return;
      setDefaultBinding(b.dataset.material);
      choose(bind, 'material', b.dataset.material);
    });
    const { storage } = navigator;
    Promise.all([storage && storage.estimate ? storage.estimate() : null, storage && storage.persisted ? storage.persisted() : null])
      .then(([est, kept]) => {
        if (est && est.usage != null) {
          const stStorage = body.querySelector('#st-storage');
          if (stStorage) stStorage.textContent = est.quota ? `${bytes(est.usage)} of ${bytes(est.quota)}` : bytes(est.usage);
          const stBar = body.querySelector<HTMLElement>('#st-bar');
          if (est.quota && stBar) stBar.style.width = `${Math.max(1, (100 * est.usage) / est.quota).toFixed(1)}%`;
        }
        // (the one thing that has to be said: the browser may clear it all unless the app is on the Home Screen)
        const stKeep = body.querySelector<HTMLElement>('#st-keep');
        if (stKeep) stKeep.hidden = kept !== false;
      })
      .catch(() => {});

    const syncUrlEl = body.querySelector<HTMLInputElement>('#st-sync-url');
    const syncTokenEl = body.querySelector<HTMLInputElement>('#st-sync-token');
    const syncPassEl = body.querySelector<HTMLInputElement>('#st-sync-pass');
    const syncMsg = body.querySelector<HTMLElement>('#st-sync-msg');
    if (!syncUrlEl || !syncTokenEl || !syncPassEl || !syncMsg) return;
    const setMsg = (txt: string): void => {
      syncMsg.textContent = txt;
    };
    const loadSync = () => import('./sync-runtime.ts');
    loadSync()
      .then((m) => {
        const cfg = m.readSyncConfig();
        syncUrlEl.value = cfg.url;
        syncTokenEl.value = cfg.token;
        syncPassEl.value = cfg.passphrase || '';
        setMsg(cfg.url ? 'Configured.' : 'Offline only (not connected).');
      })
      .catch(() => {});
    body.querySelector('#st-sync-save')?.addEventListener('click', async () => {
      try {
        const m = await loadSync();
        const clean = m.saveSyncConfig(syncUrlEl.value, syncTokenEl.value, syncPassEl.value);
        syncUrlEl.value = clean;
        m.initSync({ ...(store as unknown as StoreBridge), loadShelves, saveShelves });
        setMsg('Saved and syncing.');
      } catch (err) {
        setMsg((err as Error)?.message || 'Could not save sync settings.');
      }
    });
    body.querySelector('#st-sync-test')?.addEventListener('click', async () => {
      setMsg('Testing…');
      const m = await loadSync();
      const res = await m.testSyncConnection(syncUrlEl.value, syncTokenEl.value);
      setMsg(res.message);
    });
    body.querySelector('#st-sync-now')?.addEventListener('click', async () => {
      setMsg('Syncing…');
      const m = await loadSync();
      const res = await m.triggerSyncNow();
      setMsg(res.ok ? 'Sync complete.' : res.error || 'Sync failed.');
    });
    body.querySelector('#st-sync-off')?.addEventListener('click', async () => {
      const m = await loadSync();
      m.clearSyncConfig();
      syncUrlEl.value = '';
      syncTokenEl.value = '';
      syncPassEl.value = '';
      setMsg('Disconnected. Local books were kept.');
    });
  }

  tabs(body: HTMLElement, tab: string, then?: (t: string) => void): void {
    const show = (t: string): void => {
      choose(body, 'tab', t, 'aria-selected');
      body.querySelectorAll<HTMLElement>('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== t));
      if (then) then(t);
    };
    body.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.addEventListener('click', () => show(b.dataset.tab ?? '')));
    show(tab);
  }

  kinds(now: string | null, cloth: string): string {
    return Object.entries(BINDING_MAP)
      .map(([k, b]) => `<button type="button" role="radio" class="pic cloth" data-material="${k}" data-kind="${k}" style="--c:${cloth}" aria-checked="${k === now}" aria-label="${b.label}" title="${b.label}"></button>`)
      .join('');
  }

  // ------------------------------------------------------------------ paper
  /**
   * What a book is printed on, for the library (Settings) or one book (its details): the sheet, then what may be changed
   * about it. onChange(settings, final): final=false while a slider moves (an open book shows it at once).
   */
  mountPaperEditor(host: HTMLElement, settings: PaperSettings, onChange: (st: PaperSettings, final: boolean) => void, more: string | null = null): void {
    const all = more && !PAPER_ORDER.includes(more) ? [more, ...PAPER_ORDER] : PAPER_ORDER; // (what its style is written on, papyrus say)
    const s = FULL_SETTINGS(settings);
    const own = FULL_SETTINGS({ type: s.type });
    // weight on a logarithmic scale (20 … 300 g/m²), the rest 0 … 1
    const [g0, g1] = GSM_RANGE;
    const pos = (k: string, v: number): number => (k === 'gsm' ? Math.log(v / g0) / Math.log(g1 / g0) : v);
    const val = (k: string, p: number): number => (k === 'gsm' ? Math.round(g0 * Math.pow(g1 / g0, p)) : Math.round(p * 100) / 100);
    const said = (k: string): string => (k === 'gsm' ? `${Math.round(s.gsm)} g` : '');
    const row = (k: string, name: string): string =>
      slider({ k, min: 0, max: 1, step: 0.005, value: pos(k, Number(s[k])), name, from: `<span>${name}</span>`, to: `<span data-v="${k}">${said(k)}</span>` }).replace(
        '</span><span data-v',
        `<i style="left:calc(13px + (100% - 26px) * ${pos(k, Number(own[k])).toFixed(4)})"></i></span><span data-v`,
      );
    host.innerHTML = `<div class="papers" role="radiogroup" aria-label="Paper">${all.map((k) => `<button type="button" role="radio" data-ptype="${k}" aria-checked="${k === s.type}"><span class="pic" style="${PAPER_ORDER.includes(k) ? tile('papers', PAPER_ORDER.indexOf(k), PAPER_ORDER.length) : tile('skins', SKIN_TILES.indexOf(k), SKIN_TILES.length).replace(/100%;/, 'auto;')}"></span><small>${PAPER_TYPE_MAP[k].label}</small></button>`).join('')}
      <button type="button" class="ib" data-act="pe-reset" aria-label="${esc(PAPER_TYPE_MAP[s.type].label)} as it came" title="${esc(PAPER_TYPE_MAP[s.type].label)} as it came" style="justify-self:center;align-self:center">${ICON.reset}</button></div>
      ${row('gsm', 'Weight')}${row('surface', 'Tooth')}${row('sheen', 'Sheen')}${row('shade', 'Shade')}${row('age', 'Age')}${row('wear', 'Wear')}`;
    host.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach((f) => {
      const k = f.dataset.k;
      if (!k) return;
      f.addEventListener('input', () => {
        s[k] = val(k, parseFloat(f.value));
        // close to the paper's own value it falls into place, so that is easy to find again
        if (Math.abs(parseFloat(f.value) - pos(k, Number(own[k]))) < 0.012) s[k] = Number(own[k]);
        fill(f);
        const readout = host.querySelector(`[data-v="${k}"]`);
        if (readout) readout.textContent = said(k);
        onChange({ ...s }, false);
      });
      f.addEventListener('change', () => onChange({ ...s }, true));
    });
    const next = (st: Partial<PaperSettings>): void => {
      this.mountPaperEditor(host, FULL_SETTINGS(st), onChange, more);
      onChange(FULL_SETTINGS(st), true);
    };
    host.querySelectorAll<HTMLElement>('[data-ptype]').forEach((b) =>
      b.addEventListener('click', () => {
        // another sheet comes with its own weight, tooth, sheen and shade; the book's age and wear stay
        if (b.dataset.ptype && b.dataset.ptype !== s.type) next({ type: b.dataset.ptype, age: s.age, wear: s.wear });
      }),
    );
    host.querySelector('[data-act="pe-reset"]')?.addEventListener('click', () => next({ type: s.type }));
  }

  // ------------------------------------------------------------------ one book
  async openDetails(meta: PanelBookMeta | null | undefined): Promise<void> {
    if (!meta) return;
    const app = this.app;
    const reading = !!(app.reader.isOpen && app.reader.meta && app.reader.meta.id === meta.id);
    const spread = reading ? app.reader.s : meta.spread || 0;
    const page = PAGE_OF(FROM_OF(meta), meta.pages, spread);
    // (an open book has its contents and notes in a panel of their own: ui-book.js)
    const outline = reading ? [] : (meta.outline || []).slice(0, 400);
    let here = -1;
    outline.forEach((o, i) => {
      if (o.page && o.page <= page + 1) here = i;
    });
    const flags = reading ? [] : FLAGS_OF(meta);
    const nums = new NUMS_CTOR(meta);
    const { look } = meta;
    const go = spread ? `Go on reading at page ${nums.name(page)}` : 'Open the book';

    const body = this.openPanel(
      'details',
      '',
      `<div class="this-book"><div id="d-cover"></div><div><h1>${esc(meta.title)}</h1>${meta.author ? `<p>${esc(meta.author)}</p>` : ''}</div></div>
       <div class="goon">${reading ? '' : `<button type="button" class="btn main" data-act="open" aria-label="${go}" title="${go}">${ICON.open}${spread ? nums.name(page) : ''}</button>`}<div class="meter"><i style="width:${read({ ...meta, spread })}%"></i></div><span class="quiet">${reading ? `${nums.name(page)} / ` : ''}${reading ? nums.name(meta.pages) : meta.pages}</span></div>
       <div class="seg" role="tablist" style="margin-top:22px"${reading ? ' hidden' : ''}><button type="button" role="tab" data-tab="reading" aria-label="Contents and marks" title="Contents and marks">${ICON.index}</button><button type="button" role="tab" data-tab="book" aria-label="The book itself" title="The book itself">${ICON.book}</button></div>
       <div data-pane="reading">
         <section id="d-flags"${flags.length ? '' : ' hidden'}><div class="chips">${flags.map((f) => `<button type="button" class="strip" data-page="${f.page}" aria-label="Bookmark, page ${esc(f.label)}">${esc(f.name || f.label)}</button>`).join('')}</div></section>
         <section id="d-marks" hidden></section>
         ${outline.length ? `<section><ul class="rows">${outline.map((o, i) => `<li><button type="button" class="d${Math.min(3, o.depth)}${i === here ? ' here' : ''}" data-page="${o.page || ''}"><span>${esc(o.title)}</span><span class="n">${o.page ? esc(nums.name(o.page)) : ''}</span></button></li>`).join('')}</ul></section>` : ''}
       </div>
       <div data-pane="book">
         <section><div class="card"><input id="f-title" value="${esc(meta.title)}" aria-label="Title" autocomplete="off" enterkeyhint="done"><input id="f-author" value="${esc(meta.author)}" placeholder="Author" aria-label="Author" autocomplete="off" enterkeyhint="done"></div></section>
         <section><div class="card">
           <select id="f-shelf" aria-label="Shelf"><option value="">On no shelf</option>${app.shelves.map((x) => `<option value="${esc(x.id)}"${meta.shelf === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}<option value="__new">New shelf …</option></select>
           <input id="f-new-shelf" placeholder="Its name" aria-label="Name of the new shelf" autocomplete="off" enterkeyhint="done" hidden>
           <input id="f-section" value="${esc(meta.section || '')}" placeholder="Section" aria-label="Section" autocomplete="off" enterkeyhint="done" list="f-sections"${meta.shelf ? '' : ' hidden'}>
           <datalist id="f-sections">${SECTIONS_OF(app.metas, meta.shelf).map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div></section>
         <section><h3>Tags</h3><div class="tag-list" id="d-tags"></div><div class="card"><input id="f-tag-add" placeholder="Add tag and press Enter" aria-label="Add tag" autocomplete="off" enterkeyhint="done"></div></section>
         <section><div class="cloths" role="radiogroup" aria-label="Colour">${this.clothTiles(look)}</div></section>
         <section><div class="kinds" role="radiogroup" aria-label="Bound in">${this.kinds(bindingKind(look), look.cloth)}<button type="button" class="btn" data-act="material-all">All books</button></div></section>
         <section><div class="covers" id="d-covers"></div></section>
         ${meta.text ? '' : `<section><div class="line"><span>Right to left</span><button type="button" class="switch" id="d-rtl" role="switch" aria-checked="${!!meta.turned}" aria-label="The book is read from right to left"></button></div></section>`}
         ${meta.text ? `<section><button type="button" class="more" data-act="type">${ICON.type}<span>Type</span>${ICON.right}</button></section>` : ''}
         <section><h3>Paper</h3><div id="pe-book"></div><button type="button" class="btn" data-act="paper-lib"${meta.paper ? '' : ' hidden'}>Like the others</button></section>
         <section><p class="quiet">${esc(meta.fileName || '')}<br>${bytes(meta.size)}, ${meta.turned || meta.pages} pages</p>
           <div class="confirm" style="margin-top:12px;gap:6px"><button type="button" class="btn" data-act="export-notes" aria-label="Export notes as Markdown" title="Export notes as Markdown" style="flex:1">Notes .md</button><button type="button" class="btn" data-act="export" aria-label="Export the PDF with its marks" title="Export the PDF with its marks" style="flex:1">${ICON.share}</button><div style="flex:1">${binRow('remove', 'Remove the book', 'Remove it, with its marks')}</div></div></section>
       </div>`,
    );
    const panelName = $('panel-name');
    if (panelName) panelName.textContent = meta.title;
    const q = <T extends Element = HTMLElement>(sel: string): T | null => body.querySelector<T>(sel);
    const cover = q('#d-cover');
    const still = (): boolean => this.panelMode === 'details' && !!cover && body.contains(cover);
    const showCover = async (): Promise<void> => {
      const c = await coverPic(app, meta, meta.look, 116);
      if (still() && cover) cover.replaceChildren(c);
    };
    void showCover();
    let made = false;
    this.tabs(body, reading ? 'book' : this.detailsTab || 'reading', (t) => {
      if (!reading) this.detailsTab = t;
      if (t === 'book' && !made) {
        made = true;
        this.bookLooks(meta, body, showCover);
      }
    });

    if (!reading) {
      q('[data-act="open"]')?.addEventListener('click', () => {
        this.closePanel();
        app.openBookById(meta.id);
      });
    }
    body.addEventListener(
      'click',
      (this.goPage ??= (e: MouseEvent) => {
        const b = (e.target as Element | null)?.closest<HTMLElement>('[data-page]');
        const p = b && parseInt(b.dataset.page ?? '', 10);
        if (!p || !this.detailsOf) return;
        this.closePanel();
        app.openBookById(this.detailsOf, p);
      }),
    );
    this.detailsOf = meta.id;

    const titleEl = q<HTMLInputElement>('#f-title');
    const authorEl = q<HTMLInputElement>('#f-author');
    const saveText = (): void => {
      if (!titleEl || !authorEl) return;
      const t = titleEl.value.trim();
      const a = authorEl.value.trim();
      if (!((t && t !== meta.title) || a !== (meta.author || ''))) return;
      if (t) meta.title = t;
      meta.author = a;
      app.updateMeta(meta, { retexture: true });
      const h1 = q('h1');
      if (h1) h1.textContent = meta.title;
      void showCover();
      this.syncName();
    };
    for (const el of [titleEl, authorEl]) {
      if (!el) continue;
      el.addEventListener('change', saveText);
      typing(el);
    }
    const sel = q<HTMLSelectElement>('#f-shelf');
    const sec = q<HTMLInputElement>('#f-section');
    const newShelf = q<HTMLInputElement>('#f-new-shelf');
    sel?.addEventListener('change', async () => {
      const fresh = sel.value === '__new';
      if (newShelf) newShelf.hidden = !fresh;
      if (fresh) return newShelf?.focus();
      await app.setBookShelf(meta, sel.value || null);
      if (sec) {
        sec.hidden = !meta.shelf;
        sec.value = '';
      }
      const list = q('#f-sections');
      if (list) list.innerHTML = SECTIONS_OF(app.metas, meta.shelf).map((x) => `<option value="${esc(x)}">`).join('');
    });
    if (newShelf) {
      typing(newShelf, async () => {
        const v = newShelf.value.trim();
        if (!v) return;
        await app.setBookShelf(meta, app.createShelf(v).id);
        void this.openDetails(meta);
      });
    }
    if (sec) {
      typing(sec);
      sec.addEventListener('change', () => app.setBookSection(meta, sec.value));
    }
    if (meta.text) q('[data-act="type"]')?.addEventListener('click', () => this.openType(meta));
    q('[data-act="export"]')?.addEventListener('click', () => app.exportBook(meta));
    q('[data-act="export-notes"]')?.addEventListener('click', async () => {
      const notes = await store.getNotes(meta.id);
      const md = exportNotesMarkdown(meta.title, notes);
      downloadMarkdown(`${(meta.title || 'book').toLowerCase().replace(/[^a-z0-9]+/gi, '-')}-notes.md`, md);
      this.toast('Exported notes');
    });
    const tagsEl = q<HTMLElement>('#d-tags');
    const tagInput = q<HTMLInputElement>('#f-tag-add');
    const renderTags = (): void => {
      if (!tagsEl) return;
      const list = Array.isArray(meta.tags) ? meta.tags : [];
      tagsEl.innerHTML = list
        .map((t) => `<span class="tag-chip">#${esc(t)}<button type="button" data-rm-tag="${esc(t)}" aria-label="Remove tag ${esc(t)}">×</button></span>`)
        .join('');
    };
    renderTags();
    tagsEl?.addEventListener('click', (e: MouseEvent) => {
      const rm = (e.target as Element | null)?.closest<HTMLElement>('[data-rm-tag]');
      if (!rm?.dataset.rmTag) return;
      meta.tags = removeTag(meta.tags, rm.dataset.rmTag);
      renderTags();
      void app.updateMeta(meta, {});
    });
    if (tagInput) {
      typing(tagInput, () => {
        const next = addTag(meta.tags, tagInput.value);
        if (next.length !== (meta.tags?.length ?? 0)) {
          meta.tags = next;
          renderTags();
          void app.updateMeta(meta, {});
        }
        tagInput.value = '';
      });
    }
    const rtl = q<HTMLButtonElement>('#d-rtl');
    if (rtl) {
      rtl.addEventListener('click', async () => {
        if (rtl.disabled) return;
        rtl.disabled = true;
        rtl.setAttribute('aria-checked', String(rtl.getAttribute('aria-checked') !== 'true'));
        await app.turnBook(meta.id);
        rtl.disabled = false;
      });
    }
    ask(body, 'remove', () => {
      this.closePanel();
      app.removeBook(meta);
    });

    // the pages you wrote on
    if (reading) return;
    const marks = await STORE_MARKS.getMarks(meta.id);
    if (!still()) return;
    const on = [...marks.keys()].filter((p) => (marks.get(p) ?? []).length > 0).sort((a, b) => a - b);
    const box = q('#d-marks');
    if (!box) return;
    box.hidden = !on.length;
    box.innerHTML = `<div class="chips"><span style="align-self:center;color:var(--text2)">${ICON.mark}</span>${on.slice(0, 300).map((p) => `<button type="button" data-page="${p}" aria-label="Your marks on page ${esc(nums.name(p))}">${esc(nums.name(p))}</button>`).join('')}</div>`;
  }

  /** The colours a binding comes in; one of its own stands first. */
  clothTiles(look: BookLook): string {
    const cloths = CLOTHS.includes(look.cloth) ? CLOTHS : [look.cloth, ...CLOTHS];
    return cloths.map((c) => `<button type="button" role="radio" class="pic cloth" data-cloth="${c}" data-kind="${bindingKind(look)}" style="--c:${c}" aria-checked="${c === look.cloth}" aria-label="${CLOTH_NAME_MAP[c] || 'Its own colour'}" title="${CLOTH_NAME_MAP[c] || 'Its own colour'}"></button>`).join('');
  }
  cloths(box: HTMLElement, look: BookLook): void {
    box.innerHTML = this.clothTiles(look);
  }

  /** How it is bound and what it is printed on. */
  bookLooks(meta: PanelBookMeta, body: HTMLElement, showCover: () => Promise<void>): void {
    const app = this.app;
    const q = <T extends Element = HTMLElement>(sel: string): T | null => body.querySelector<T>(sel);
    const box = q('#d-covers');
    if (!box) return;
    let turn = 0;
    // its covers (the PDF's first page, a stamped one, a picture of yours), and its spine in the three ways there are
    const covers = async (): Promise<void> => {
      const t = ++turn;
      const { look } = meta;
      const pics: [string, string, boolean, HTMLElement][] = [];
      for (const [mode, name] of [
        ['image', "The PDF's first page"],
        ['cloth', 'Stamped'],
      ] as const) {
        pics.push([`data-cover="${mode}"`, name, look.coverMode === mode, await coverPic(app, meta, { ...look, coverMode: mode }, 104)]);
      }
      const own = await STORE_MARKS.getOwnCover(meta.id).catch(() => null);
      const place = document.createElement('span');
      if (own) place.append(await coverPic(app, meta, { ...look, coverMode: 'own' }, 104));
      else place.style.width = pics[1][3].style.width;
      place.insertAdjacentHTML('beforeend', ICON.picture);
      pics.push([`data-cover="own" class="own${own ? '' : ' empty'}"`, 'A picture of your own', look.coverMode === 'own', place]);
      for (const s of SPINE_LIST) pics.push([`data-spine="${s.key}"`, s.label, look.spineStyle === s.key, await spinePic(app, meta, { ...look, spineStyle: s.key }, 104)]);
      if (t !== turn || this.panelMode !== 'details' || !document.contains(box)) return;
      box.replaceChildren(
        ...pics.flatMap(([attr, name, on, pic], i) => {
          const b = document.createElement('div');
          b.innerHTML = `<button type="button" ${attr} aria-pressed="${on}"></button>`;
          const k = b.firstChild as HTMLElement;
          nameIt(k, name);
          k.appendChild(pic);
          if (i !== 3) return [k];
          const gap = document.createElement('span');
          gap.className = 'gap';
          return [gap, k];
        }),
      );
    };
    void covers();
    const change = (patch: Partial<BookLook>): void => {
      app.setLook(meta, patch);
      void covers();
      void showCover();
    };
    box.addEventListener('click', (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest<HTMLElement>('button');
      // (yours, for the first time or once more: which picture?)
      if (b && b.dataset.cover === 'own' && (b.classList.contains('empty') || b.getAttribute('aria-pressed') === 'true')) return $('cover-input')?.click();
      if (b) change(b.dataset.cover ? { coverMode: b.dataset.cover } : { spineStyle: b.dataset.spine });
    });
    const coverInput = $('cover-input') as HTMLInputElement | null;
    if (coverInput) {
      coverInput.onchange = async (e: Event) => {
        const input = e.target as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        try {
          await app.setOwnCover(meta, file);
        } catch {
          this.toast(`Can’t read ${file.name}`, 3000);
          return;
        }
        if (this.panelMode !== 'details' || !document.contains(box)) return;
        void covers();
        void showCover();
        const clothsBox = q('.cloths');
        if (clothsBox) this.cloths(clothsBox, meta.look);
        q('.kinds')?.querySelectorAll<HTMLElement>('.pic').forEach((x) => x.style.setProperty('--c', meta.look.cloth));
      };
    }
    q('.cloths')?.addEventListener('click', (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest<HTMLElement>('[data-cloth]');
      if (!b?.dataset.cloth) return;
      change({ cloth: b.dataset.cloth });
      const clothsBox = q('.cloths');
      if (clothsBox) choose(clothsBox, 'cloth', b.dataset.cloth);
      q('.kinds')?.querySelectorAll<HTMLElement>('.pic').forEach((x) => x.style.setProperty('--c', b.dataset.cloth ?? ''));
    });
    q('.kinds')?.addEventListener('click', (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest<HTMLElement>('[data-material]');
      if (!b?.dataset.material) return;
      change({ material: b.dataset.material });
      const kindsBox = q('.kinds');
      if (kindsBox) choose(kindsBox, 'material', b.dataset.material);
      q('.cloths')?.querySelectorAll<HTMLElement>('.pic').forEach((x) => (x.dataset.kind = b.dataset.material));
    });
    q('[data-act="material-all"]')?.addEventListener('click', () => app.setMaterialAll(bindingKind(meta.look)));

    // its paper: the library's, until changed here
    const back = q('[data-act="paper-lib"]');
    const peBook = q('#pe-book');
    if (!back || !peBook) return;
    const own = (st: PaperSettings, final: boolean): void => {
      app.setBookPaper(meta, st, { final });
      back.hidden = false;
    };
    const base = (): PaperSettings => (meta.text && meta.text.sheet) || app.libraryPaper;
    const sheet = meta.text && meta.text.sheet ? meta.text.sheet.type : null;
    this.mountPaperEditor(peBook, meta.paper || base(), own, sheet);
    back.addEventListener('click', () => {
      app.setBookPaper(meta, null);
      this.mountPaperEditor(peBook, base(), own, sheet);
      back.hidden = true;
    });
  }

  onOutline(): void {
    if (this.panelMode === 'details') void this.openDetails(this.app.currentMeta());
  }

  onOpened(): void {
    this.pokeChrome();
  }
}

// ------------------------------------------------------------------ how it is done: each with a small drawing
const draw = (d: string): string => `<svg viewBox="0 0 74 52" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path opacity=".45" d="M37 46c-6-4-17-5-30-3V11c13-2 24-1 30 3 6-4 17-5 30-3v32c-13-2-24-1-30 3zM37 14v32"/>${d}</svg>`;
const tip = (x: number, y: number): string => `<circle cx="${x}" cy="${y}" r="5" fill="currentColor" stroke="none"/>`;
const HOW = `<section><div class="how">
  ${draw(`${tip(61, 29)}<path d="M53 29H33M38 24l-5 5 5 5"/>`)}<span>Swipe, tap a side, or take the page by a corner</span>
  ${draw(`${tip(37, 27)}<circle cx="37" cy="27" r="9.5"/>`)}<span>Tap the middle to show or hide the buttons</span>
  ${draw(`${tip(28, 34)}${tip(46, 20)}<path d="M23 38l-5 4M51 16l5-4"/>`)}<span>Pinch, or tap the text twice</span>
  ${draw(`<path d="M16 24h12M54 24h12"/><path d="M30 16h22v16H30z" fill="currentColor" fill-opacity=".3" stroke="none"/><path d="M34 24h14"/>${tip(43, 31)}`)}<span>Hold a word to copy, mark or look it up; draw on for more</span>
  ${draw(`<path d="M37 14C42 5 50 2 58 4c-7 7-12 17-21 42"/>${tip(54, 12)}`)}<span>Touch a page in the air and it stops</span>
  ${draw('<path d="M50 12V3h6v8" fill="var(--flag)" stroke="none"/><path d="M50 12V3h6v8" stroke="var(--flag)"/>')}<span>Tap a flag, then once more to go there</span>
  ${draw('<path d="M17 34c4-6 7-6 9-2s5 1 7-1"/><path d="M33 31l3-6L52 9l4 4-16 16z"/>')}<span>Hold a tool for its colours and more</span>
  ${draw(`<path d="M30 16h9v26h-9z" fill="var(--panel)"/>${tip(34.5, 29)}<path d="M21 29h-7M17 25l-4 4 4 4M48 29h8M53 25l4 4-4 4"/>`)}<span>Hold a book to move it along the shelf</span>
</div></section>
<section class="keys">${[
  ['← →', 'Page, or book'],
  ['Enter', 'Open'],
  ['Esc', 'Close'],
  ['H P G E', 'Highlighter, pen, pencil, eraser'],
  ['⌘ F', 'Search'],
  ['⌘ Z', 'Undo; with ⇧, redo'],
  ['B', 'Bookmark'],
  ['R', 'Back to where you were'],
  ['+ − 0', 'Zoom'],
  ['M', 'Reading glass'],
  ['L', 'Light and room'],
]
  .map(([k, w]) => `<kbd>${k}</kbd><span>${w}</span>`)
  .join('')}</section>`;
