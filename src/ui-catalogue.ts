// The catalogue: free libraries searched from inside Folio (catalogue.js). A tap on a text brings it onto the shelf; one that is
// there already is opened.
import { ICON } from './icons.ts';
import { $, esc, field, typing } from './ui-common.ts';
import type { BookMeta } from './types.ts';

interface CatalogueLibrary {
  readonly key: string;
  readonly name: string;
  readonly live?: boolean;
}

interface CatalogueRow {
  readonly lib: string;
  readonly key: string;
  readonly title: string;
  readonly author?: string;
  readonly lang?: string;
  readonly more?: string;
  readonly volume?: string;
  readonly year?: string | number;
}

type LangCount = readonly [string, number];

interface CatalogueGroup {
  readonly lib: string;
  readonly total: number;
  readonly rows: readonly CatalogueRow[];
}

interface CatalogueSearchResult {
  readonly total: number;
  readonly rows: readonly CatalogueRow[];
  readonly langs?: readonly LangCount[];
  readonly groups?: readonly CatalogueGroup[];
  readonly lost?: boolean;
}

interface CatalogueSearchParams {
  readonly words: string;
  readonly lib?: string | null;
  readonly lang: string | null;
  readonly from?: number;
  readonly many: number;
  readonly signal?: AbortSignal;
}

interface CatalogueModule {
  readonly LIBRARIES: readonly CatalogueLibrary[];
  search(params: CatalogueSearchParams): Promise<CatalogueSearchResult>;
  searchArchive(params: CatalogueSearchParams): Promise<CatalogueSearchResult>;
  searchWiki(params: CatalogueSearchParams): Promise<CatalogueSearchResult>;
  sourceOf(row: CatalogueRow): string;
}

interface CatalogueJob {
  p: number;
  readonly stop: AbortController;
}

interface CatalogueState {
  words: string;
  lib: string | null;
  lang: string | null;
  readonly jobs: Map<string, CatalogueJob>;
}

interface CatalogueBox extends HTMLElement {
  turn?: number;
  rows: CatalogueRow[];
  more: (() => Promise<void>) | null;
}

interface CatalogueApp {
  readonly metas: ReadonlyArray<BookMeta & { readonly source?: string }>;
  readonly reader: { readonly isOpen: boolean };
  openBookById(id: string): void;
  selectBook(id: string): void;
  fetchBook(row: CatalogueRow, opts: { step: (p: number) => void; signal: AbortSignal }): Promise<void>;
}

let C: CatalogueModule | null = null; // (catalogue.js, fetched when it is first wanted)
const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' });
const tongue = (l?: string): string => (l === 'grc' ? 'Ancient Greek' : l === 'el' ? 'Greek' : l ? names.of(l) ?? l : '');
const PAGE = 60;

export class CatalogueUI {
  declare app: CatalogueApp;
  declare panel: HTMLElement;
  declare panelBody: HTMLElement;
  declare panelMode: string | null;
  declare cat: CatalogueState;
  declare catStop: AbortController | null | undefined;
  declare pop: (id: string, force?: boolean) => boolean;
  declare openPanel: (mode: string, name: string, html: string, tools?: string) => HTMLElement;
  declare closePanel: () => void;
  declare toast: (msg: string, ms?: number) => void;

  async openCatalogue(): Promise<void> {
    this.pop('add-menu', false);
    C ||= (await import('./catalogue.ts')) as unknown as CatalogueModule;
    const c = (this.cat ||= { words: '', lib: null, lang: null, jobs: new Map() });
    const body = this.openPanel(
      'catalogue',
      'Catalogue',
      '<div class="strips"><div class="strip" data-k="lib" role="group" aria-label="Library"></div><div class="strip" data-k="lang" role="group" aria-label="Language" hidden></div></div><div class="found"></div>',
      field('f-cat', 'Search free libraries', c.words),
    );
    const input = $('f-cat') as HTMLInputElement | null;
    const box = body.querySelector<CatalogueBox>('.found');
    if (!input || !box) return;
    const here = (): boolean => this.panelMode === 'catalogue' && body.contains(box);
    let wait = 0;
    const ask = (ms = 0): void => {
      clearTimeout(wait);
      wait = window.setTimeout(() => here() && this.lookUp(box), ms);
    };
    input.addEventListener('input', () => {
      c.words = input.value;
      ask(260);
    });
    typing(input, () => {
      input.blur();
      ask();
    });
    body.querySelector('.strips')?.addEventListener('click', (e: Event) => {
      const b = (e.target as Element | null)?.closest<HTMLElement>('button');
      if (!b) return;
      const k = b.parentElement?.dataset.k;
      if (k !== 'lib' && k !== 'lang') return;
      c[k] = c[k] === b.dataset.v ? null : b.dataset.v || null;
      if (k === 'lib') c.lang = null;
      body.scrollTop = 0;
      ask();
    });
    box.addEventListener('click', (e: MouseEvent) => {
      const more = (e.target as Element | null)?.closest<HTMLElement>('[data-lib]');
      if (more) {
        c.lib = more.dataset.lib ?? null;
        body.scrollTop = 0;
        return ask();
      }
      const b = (e.target as Element | null)?.closest<HTMLElement>('[data-row]');
      if (b?.dataset.row) this.takeRow(box.rows[+b.dataset.row], b);
    });
    body.onscroll = () => {
      if (here() && box.more && body.scrollTop + body.clientHeight > body.scrollHeight - 500) void box.more();
    };
    void this.lookUp(box);
    if (!matchMedia('(pointer: coarse)').matches || !c.words) input.focus({ preventScroll: true });
  }

  /** What there is, for what stands in the field. */
  async lookUp(box: CatalogueBox): Promise<void> {
    if (!C) return;
    const cat = C;
    const c = this.cat;
    const turn = (box.turn = (box.turn || 0) + 1);
    if (this.catStop) this.catStop.abort();
    const { signal } = (this.catStop = new AbortController());
    const now = (): boolean => box.turn === turn && this.panelMode === 'catalogue';
    const words = c.words.trim();
    const { lib, lang } = c;
    const live = (key: string): boolean => !!cat.LIBRARIES.find((l) => l.key === key)?.live;
    this.catStrips(lib, []);
    box.more = null;
    if (!words && (!lib || live(lib))) {
      // (nothing asked yet: the libraries themselves)
      box.rows = [];
      box.innerHTML = lib ? '' : `<ul class="rows">${cat.LIBRARIES.map((l) => `<li><button type="button" data-lib="${l.key}"><span class="w">${esc(l.name)}</span>${ICON.right}</button></li>`).join('')}</ul>`;
      return;
    }
    const online: Record<string, CatalogueModule['search']> = { archive: cat.searchArchive, wikisource: cat.searchWiki };
    box.setAttribute('aria-busy', 'true');
    if (lib) {
      // one library, all of it
      let from = 0;
      let total = 1;
      let busy = false;
      box.rows = [];
      const list = document.createElement('ul');
      list.className = 'rows books cat';
      const next = async (): Promise<void> => {
        if (busy || from >= total) return;
        busy = true;
        try {
          const many = lib === 'archive' ? 25 : PAGE;
          const r = online[lib] ? await online[lib]({ words, lang, from, many, signal }) : await cat.search({ words, lib, lang, from, many });
          if (!now()) return;
          if (!from) box.replaceChildren(list);
          total = r.lost ? 0 : r.total;
          if (r.lost) throw new Error('lost');
          from += many;
          if (r.langs) this.catStrips(lib, r.langs);
          else this.catStrips(lib, lang ? [[lang, 0]] : [...new Set(r.rows.map((x) => x.lang).filter((x): x is string => Boolean(x)))].map((x) => [x, 0] as const));
          this.catCount(total);
          list.insertAdjacentHTML('beforeend', r.rows.map((x) => this.catRow(x, box)).join(''));
          if (!total) box.innerHTML = this.catNone();
        } catch (e) {
          if (now() && (e as { name?: string })?.name !== 'AbortError') box.innerHTML = this.catNone(true);
          total = 0;
        }
        busy = false;
        box.removeAttribute('aria-busy');
      };
      box.more = next;
      return next();
    }
    // all of them: the best of each, and how many more it has
    const part = new Map<string, HTMLElement>();
    const show = (key: string, r: { total: number; rows: readonly CatalogueRow[] }): void => {
      if (!now()) return;
      if (!part.size) {
        box.innerHTML = '';
        box.rows = [];
      }
      if (part.has(key) || !r.rows.length) return;
      const l = cat.LIBRARIES.find((x) => x.key === key);
      const el = document.createElement('section');
      const more = r.total > r.rows.length;
      el.innerHTML = `<h3><button type="button" data-lib="${key}">${esc(l?.name ?? key)}${more ? `<span class="n">${r.total.toLocaleString('en')}</span>${ICON.right}` : ''}</button></h3><ul class="rows books cat">${r.rows.map((x) => this.catRow(x, box)).join('')}</ul>`;
      part.set(key, el);
      box.append(el);
    };
    const own = await cat.search({ words, lib: null, lang, many: 4 });
    if (!now()) return;
    for (const g of own.groups || []) show(g.lib, g);
    this.catStrips(null, own.langs || []);
    let failed = 0;
    await Promise.all(
      Object.entries(online).map(([key, fn]) =>
        fn({ words, lang, from: 0, many: key === 'archive' ? 25 : 12, signal })
          .then((r) => show(key, { total: r.total, rows: r.rows.slice(0, 4) }))
          .catch((e: { name?: string }) => {
            if (e?.name !== 'AbortError') failed++;
          }),
      ),
    );
    if (!now()) return;
    box.removeAttribute('aria-busy');
    if (!part.size) box.innerHTML = this.catNone(failed > 1);
  }

  catNone(lost = false): string {
    return `<p class="none">${lost ? 'No connection' : 'Nothing found'}</p>`;
  }

  catCount(n: number): void {
    const el = this.panel.querySelector('.find .n');
    if (el) el.textContent = n ? n.toLocaleString('en') : '';
  }

  /** The libraries, and the languages of what was found. */
  catStrips(lib: string | null, langs: readonly LangCount[]): void {
    if (!C) return;
    const c = this.cat;
    const [a, b] = this.panelBody.querySelectorAll<HTMLElement>('.strips .strip');
    if (!a) return;
    this.catCount(0);
    a.hidden = !c.words.trim() && !lib;
    const chip = (v: string, on: boolean, text: string): string => `<button type="button" data-v="${v}" aria-pressed="${on}">${esc(text)}</button>`;
    const libs = C.LIBRARIES.map((l) => chip(l.key, l.key === lib, l.name)).join('');
    if (a.dataset.now !== `${lib}`) {
      a.innerHTML = libs;
      a.dataset.now = `${lib}`;
      a.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    }
    const some = langs.slice(0, 14);
    if (c.lang && !some.some(([l]) => l === c.lang)) some.unshift([c.lang, 0]);
    if (b) {
      b.hidden = some.length < 2 && !c.lang;
      b.innerHTML = some.map(([l]) => chip(l, l === c.lang, tongue(l))).join('');
    }
  }

  catRow(row: CatalogueRow, box: CatalogueBox): string {
    const i = box.rows.push(row) - 1;
    const about = [row.author, tongue(row.lang), row.more && !/^(?:eulogikon|greeklibrary|idealism)$/.test(row.lib) ? `tr. ${row.more}` : row.more, row.volume, row.year].filter(Boolean).join(' · ');
    const pic = row.lib === 'archive' ? `<span class="pic"><img src="https://archive.org/services/img/${encodeURIComponent(row.key)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>` : '';
    return `<li><button type="button" data-row="${i}" data-src="${esc(C!.sourceOf(row))}">${pic}<span class="w"><b>${esc(row.title)}</b><small>${esc(about)}</small></span><span class="state">${this.catState(row)}</span></button></li>`;
  }

  catState(row: CatalogueRow): string {
    const src = C!.sourceOf(row);
    const job = this.cat.jobs.get(src);
    if (job) return `<i class="ring" style="--p:${Math.round(job.p * 100)}" role="progressbar" aria-label="Fetching it"></i>`;
    return this.app.metas.some((m) => m.source === src) ? `<span role="img" aria-label="On the shelf">${ICON.book}</span>` : `<span role="img" aria-label="Fetch it">${ICON.fetch}</span>`;
  }

  /** A tap: fetch it, stop fetching it, or go to it. */
  async takeRow(row: CatalogueRow, _el?: HTMLElement): Promise<void> {
    if (!C) return;
    const src = C.sourceOf(row);
    const { jobs } = this.cat;
    const mark = (): void => {
      this.panel.querySelectorAll(`[data-src="${CSS.escape(src)}"] .state`).forEach((s) => (s.innerHTML = this.catState(row)));
    };
    const has = this.app.metas.find((m) => m.source === src);
    if (has) {
      this.closePanel();
      return this.app.reader.isOpen ? this.app.openBookById(has.id) : this.app.selectBook(has.id);
    }
    const existing = jobs.get(src);
    if (existing) return existing.stop.abort();
    const job: CatalogueJob = { p: 0.02, stop: new AbortController() };
    jobs.set(src, job);
    mark();
    let drawn = 0;
    const step = (p: number): void => {
      job.p = Math.max(job.p, p);
      if (performance.now() - drawn < 90) return;
      drawn = performance.now();
      this.panel.querySelectorAll<HTMLElement>(`[data-src="${CSS.escape(src)}"] .ring`).forEach((r) => r.style.setProperty('--p', String(Math.round(job.p * 100))));
    };
    try {
      await this.app.fetchBook(row, { step, signal: job.stop.signal });
    } catch (e) {
      const err = e as { name?: string; status?: number };
      if (err?.name !== 'AbortError') {
        console.warn('catalogue', src, e);
        this.toast(err?.status === 404 ? `Not to be had: ${row.title}` : navigator.onLine === false || !err?.status ? 'No connection' : `${row.title}: ${err.status}`, 4200);
      }
    } finally {
      jobs.delete(src);
      mark();
    }
  }
}
