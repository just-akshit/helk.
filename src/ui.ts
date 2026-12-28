// The interface over the room: the bar, the tray under an open book, what opens from them, and messages. Its parts: light and room (ui-room.ts), arranging and adding (ui-shelf.ts), the tools (ui-ink.ts), the
// panel with every book, one book, a shelf or the settings (ui-panel.ts), an open book's search, contents and notes
// (ui-book.ts), how a book made from a text is set (ui-type.ts). Its pictures: ui-pictures.ts.

import { ICON, setIcon, nameIt } from './icons.ts';
import { clamp } from './anim.ts';
import { pageOf } from './leaves.ts';
import { $, books, esc, fill, typing } from './ui-common.ts';
import { RoomUI } from './ui-room.ts';
import { ShelfUI } from './ui-shelf.ts';
import { InkUI } from './ui-ink.ts';
import { PanelUI } from './ui-panel.ts';
import { BookUI } from './ui-book.ts';
import { TypeUI } from './ui-type.ts';
import { CatalogueUI } from './ui-catalogue.ts';
import type { BookMeta } from './types.ts';

interface PopState {
  readonly id: string;
  readonly by: string | null;
}

interface ReaderBarState {
  readonly left?: number | null;
  readonly right?: number | null;
  readonly bookmarked: boolean;
  readonly canPrev: boolean;
  readonly canNext: boolean;
  readonly undo: boolean;
  readonly redo: boolean;
  readonly tool: string | null;
  readonly first: number;
  readonly pages: number;
}

interface FlagTipInfo {
  readonly name?: string;
  readonly label: string;
}

interface ScreenBox {
  readonly l: number;
  readonly r: number;
  readonly t: number;
}

interface UiBookMeta extends BookMeta {
  readonly rtl?: boolean;
  readonly text?: unknown;
}

interface UiReader {
  readonly isOpen: boolean;
  readonly phase?: string;
  readonly meta?: UiBookMeta | null;
  readonly d: { readonly from: number };
  readonly nums: { page(value: string, fallback: number): number | null };
  close(): void;
  prev(): void;
  next(): void;
  toggleBookmark(): void;
  returnToFinger(): void;
  undo(redo?: boolean): void;
  goToPage(page: number): void;
  pageName(page: number): string;
  numberPage(page: number, printed: number | null): void;
}

interface UiApp {
  readonly reader: UiReader;
  readonly shelf: { readonly rows: readonly unknown[]; readonly r: number };
  readonly tabbing: boolean;
  readonly binMs?: number;
  toggleMagnifier(): void;
}

// what opens from a button, and that button
const POPS: Record<string, string | null> = {
  'add-menu': 'add-btn',
  'arrange-pop': 'sort-btn',
  'light-pop': 'light-btn',
  goto: 'rb-pages',
  'ink-pop': null,
};
const PAGE_OF = pageOf as unknown as (from: number, pages: number, spread: unknown) => number;
const SET_ICON = setIcon as unknown as (el: Element, name: string, label?: string) => void;

export class UI {
  app: UiApp;
  body: HTMLElement;
  panel: HTMLElement | null;
  panelBody: HTMLElement | null;
  panelMode: string | null;
  popped: PopState | null;
  shelfName = '';
  chromeHover = false;
  chromeT = 0;
  toastT = 0;
  barState: ReaderBarState | null = null;
  flagTipGo: (() => void) | null = null;
  taken: ((yes: boolean) => void) | null = null;

  declare initShelf: () => void;
  declare initRoom: () => void;
  declare initInk: () => void;
  declare initPanel: () => void;
  declare initBook: () => void;
  declare openBook: () => void;
  declare openShelfPanel: (row: unknown) => void;
  declare closePanel: () => void;
  declare syncRoom: () => void;
  declare syncTools: (tool: string | null) => void;
  declare syncFinder: () => void;

  constructor(app: UiApp) {
    this.app = app;
    this.body = document.body;
    this.panel = $('panel');
    this.panelBody = $('panel-body');
    this.panelMode = null;
    this.popped = null; // the popover that is open: { id, by }
    for (const el of document.querySelectorAll<HTMLElement>('[data-i]')) SET_ICON(el, el.dataset.i ?? '', el.dataset.n);
    this.bind();
    this.initShelf();
    this.initRoom();
    this.initInk();
    this.initPanel();
    this.initBook();
  }

  bind(): void {
    const r = (): UiReader => this.app.reader;
    const on = (id: string, fn: () => void): void => {
      $(id)?.addEventListener('click', fn);
    };
    on('rb-close', () => r().close());
    on('rb-prev', () => r().prev());
    on('rb-next', () => r().next());
    on('rb-bookmark', () => r().toggleBookmark());
    on('rb-back', () => r().returnToFinger());
    on('rb-undo', () => r().undo());
    on('rb-redo', () => r().undo(true));
    on('rb-mag', () => this.app.toggleMagnifier());
    on('rb-pages', () => this.toggleGoto());
    on('bar-name', () => {
      if (this.app.reader.isOpen) this.openBook();
      else this.openShelfPanel(this.app.shelf.rows[this.app.shelf.r]);
    });
    on('flag-tip', () => {
      if (this.flagTipGo) this.flagTipGo();
    });

    // to a page: slide, or type its number
    const range = $('goto-range') as HTMLInputElement | null;
    const num = $('goto-num') as HTMLInputElement | null;
    const go = (): void => {
      this.toggleGoto(false);
      if (range) r().goToPage(+range.value);
    };
    if (range && num) {
      range.addEventListener('input', () => {
        num.value = r().pageName(+range.value);
        fill(range);
      });
      num.addEventListener('input', () => {
        const p = num.value.trim() ? r().nums.page(num.value, +range.value) : null;
        if (!p) return;
        range.value = String(p);
        fill(range);
      });
      // a tap on the number empties it for a new one (the old one stays in grey, and comes back if none is typed)
      num.addEventListener('focus', () => {
        num.placeholder = num.value;
        num.value = '';
      });
      num.addEventListener('blur', () => {
        num.value ||= num.placeholder;
      });
      range.addEventListener('change', go);
      typing(num, go);
      range.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key !== 'Escape') e.stopPropagation();
      });
    }
    // what is printed on this page, where Folio couldn't tell: from here on the pages are called by that
    const own = $('goto-own') as HTMLInputElement | null;
    if (own && range) {
      typing(own);
      own.addEventListener('change', () => {
        const v = parseInt(own.value, 10);
        r().numberPage(+range.value, Number.isFinite(v) ? v : null);
        this.syncGoto();
      });
    }

    // a finger that came down on a slider but went on to scroll leaves it as it was
    let held: { readonly f: HTMLInputElement; readonly v: string } | null = null;
    document.addEventListener(
      'pointerdown',
      (e: PointerEvent) => {
        const target = e.target;
        held = e.pointerType === 'touch' && target instanceof HTMLInputElement && target.type === 'range' ? { f: target, v: target.value } : null;
      },
      true,
    );
    document.addEventListener(
      'pointercancel',
      () => {
        const h = held;
        held = null;
        if (!h) return;
        const back = (): void => {
          if (h.f.value === h.v || !h.f.isConnected) return;
          h.f.value = h.v;
          for (const t of ['input', 'change']) h.f.dispatchEvent(new Event(t, { bubbles: true }));
        };
        back();
        setTimeout(back, 60); // (a browser may set it once more as the touch ends)
      },
      true,
    );

    // the bars stay while the mouse is on them, or a finger holds a button
    for (const el of [$('bar'), $('tray')]) {
      if (!el) continue;
      el.addEventListener('pointerdown', () => {
        if (this.reading) this.pokeChrome();
      });
      el.addEventListener('pointerover', (e: PointerEvent) => {
        if (e.pointerType === 'mouse') this.chromeHover = true;
      });
      el.addEventListener('pointerleave', () => {
        this.chromeHover = false;
        if (this.reading) this.pokeChrome(1800);
      });
    }
  }

  get reading(): boolean {
    return this.body.dataset.mode === 'reading';
  }

  // ------------------------------------------------------------------ what opens from a button
  /** Open or close a popover beside the button it belongs to; opening one closes the others. */
  pop(id: string, force?: boolean, by: string | null = POPS[id]): boolean {
    const el = $(id);
    if (!el) return false;
    const show = force ?? el.hidden;
    for (const k in POPS) if (!show ? k === id : k !== id) this.shut(k);
    if (!show) return false;
    el.hidden = false;
    this.popped = { id, by };
    const btn = by ? $(by) : null;
    if (btn) btn.setAttribute('aria-expanded', 'true');
    if (this.app.tabbing) el.focus({ preventScroll: true });
    return true;
  }

  shut(id: string): void {
    const el = $(id);
    if (!el || el.hidden) return;
    el.hidden = true;
    const by = this.popped && this.popped.id === id ? this.popped.by : POPS[id];
    const btn = by ? $(by) : null;
    if (btn) {
      btn.setAttribute('aria-expanded', 'false');
      if (this.app.tabbing && (el.contains(document.activeElement) || document.activeElement === document.body)) btn.focus();
    }
    if (this.popped && this.popped.id === id) this.popped = null;
  }

  /** Stand it by its button: under one in the bar, over one in the tray. (Once its content is there.) */
  placePop(): void {
    if (!this.popped) return;
    const el = $(this.popped.id);
    const byEl = this.popped.by ? $(this.popped.by) : null;
    const tray = $('tray');
    if (!el || !byEl || !tray) return;
    const b = byEl.getBoundingClientRect();
    const W = window.innerWidth;
    const H = window.innerHeight;
    const w = el.offsetWidth;
    const top = b.top < H / 2;
    const x = !top ? b.left + b.width / 2 - w / 2 : b.left < W / 2 ? b.left - 4 : b.right - w + 4;
    el.style.left = `${Math.round(clamp(x, 10, Math.max(10, W - w - 10)))}px`;
    el.style.top = top ? `${Math.round(b.bottom + 9)}px` : 'auto';
    el.style.bottom = top ? 'auto' : `${Math.round(H - tray.getBoundingClientRect().top + (this.popped.id === 'ink-pop' ? 26 : 10))}px`;
    el.style.setProperty('--from', top ? '-8px' : '8px');
  }

  /** Close whatever popover is open. True if one was. */
  closePopovers(): boolean {
    const was = !!this.popped;
    for (const k in POPS) this.shut(k);
    return was;
  }

  /** Esc: close the last thing opened. True if there was one. */
  escape(): boolean {
    if (this.closePopovers()) return true;
    if (!this.panelMode) return false;
    this.closePanel();
    return true;
  }

  // ------------------------------------------------------------------ the bar
  /** In a bookcase, the name of the shelf you are at stands in the bar. */
  setShelfName(name?: string): void {
    this.shelfName = name || '';
    this.syncName();
  }

  syncName(): void {
    const m = this.reading ? this.app.reader.meta : null;
    const name = m ? m.title : this.reading ? '' : this.shelfName;
    const barName = $('bar-name');
    if (barName) {
      barName.textContent = name || '';
      barName.hidden = !name;
    }
    this.syncFinder();
    const typeBtn = $('type-btn');
    if (typeBtn) typeBtn.hidden = !(m && m.text);
    const nowBtn = $('now-btn');
    const findBtn = $('find-btn');
    if (nowBtn) nameIt(nowBtn, this.reading ? 'Contents and notes' : 'All books');
    if (findBtn) nameIt(findBtn, this.reading ? 'Search in this book' : 'Search your books');
  }

  setCount(n: number): void {
    const empty = $('empty');
    if (empty) empty.hidden = n > 0;
    for (const id of ['details-btn', 'now-btn', 'find-btn', 'sort-btn']) {
      const btn = $(id) as HTMLButtonElement | null;
      if (btn) btn.disabled = n === 0;
    }
  }

  setTheme(theme: string): void {
    this.body.dataset.theme = theme;
    this.syncRoom();
  }

  // ------------------------------------------------------------------ the bars over an open book
  // They fade after a few seconds of reading, at once when you turn a page or begin to write. Back they come for a tap in
  // the middle of the page, a touch at the top or bottom edge, the mouse near either, or a key. With a tool in hand, its
  // tip stays in view at the foot of the page; a tap on it brings back the tray.
  setReading(on: boolean): void {
    this.body.dataset.mode = on ? 'reading' : 'shelf';
    if (!on) delete this.body.dataset.tool;
    this.closePopovers();
    const tray = $('tray');
    if (tray) tray.hidden = !on;
    this.syncName();
    this.pokeChrome();
  }

  setChrome(shown: boolean): void {
    if (shown) delete this.body.dataset.chrome;
    else this.body.dataset.chrome = 'hidden';
  }

  get chromeHidden(): boolean {
    return this.body.dataset.chrome === 'hidden';
  }

  /** Show the bars, and let them fade after `ms` of quiet. */
  pokeChrome(ms = 3200): void {
    this.setChrome(true);
    clearTimeout(this.chromeT);
    if (this.reading) this.chromeT = window.setTimeout(() => this.restChrome(), ms);
  }

  /** Let the bars fade now, unless something holds them. */
  restChrome(): void {
    clearTimeout(this.chromeT);
    if (!this.reading) return this.setChrome(true);
    if (this.chromeHeld()) this.chromeT = window.setTimeout(() => this.restChrome(), 1200);
    else this.setChrome(false);
  }

  toggleChrome(): void {
    if (this.chromeHidden) this.pokeChrome();
    else if (!this.chromeHeld()) {
      clearTimeout(this.chromeT);
      this.setChrome(false);
    }
  }

  chromeHeld(): boolean {
    const r = this.app.reader;
    return !!(this.panelMode || this.chromeHover || this.popped || !r || !r.isOpen || r.phase !== 'reading');
  }

  /** A stroke begins: everything makes room. */
  writing(): void {
    this.closePopovers();
    clearTimeout(this.chromeT);
    this.setChrome(false);
  }

  updateReaderBar(s: ReaderBarState): void {
    this.barState = s;
    const { left, right } = s;
    const name = (n?: number | null): string => (n ? this.app.reader.pageName(n) : '');
    const rbLeft = $('rb-left');
    const rbRight = $('rb-right');
    const rbPages = $('rb-pages');
    if (rbLeft) rbLeft.textContent = name(left ?? right);
    if (rbRight) rbRight.textContent = left && right ? name(right) : '';
    const sep = rbPages?.querySelector('i');
    if (sep) sep.hidden = !(left && right);
    $('rb-bookmark')?.setAttribute('aria-pressed', String(s.bookmarked));
    const setDis = (id: string, dis: boolean): void => {
      const btn = $(id) as HTMLButtonElement | null;
      if (btn) btn.disabled = dis;
    };
    setDis('rb-prev', !s.canPrev);
    setDis('rb-next', !s.canNext);
    setDis('rb-undo', !s.undo);
    // (they come as a pair: were one alone, undoing would shift the other under your finger)
    const rbRedo = $('rb-redo') as HTMLButtonElement | null;
    if (rbRedo) {
      rbRedo.hidden = !s.undo && !s.redo;
      rbRedo.disabled = !s.redo;
    }
    // (as wide as it gets in this book: the tools beside it stay where they are)
    const { meta } = this.app.reader;
    const wide = meta ? `${2 * String(meta.pages).length + 3.4}ch` : '';
    if (rbPages && rbPages.style.minWidth !== wide) rbPages.style.minWidth = wide;
    this.syncTools(s.tool);
    if (this.popped && this.popped.id === 'goto') this.syncGoto();
  }

  /** After a jump: `page` is where you were reading, to go back to (null: you are there). */
  setFinger(page: number | null): void {
    const b = $('rb-back');
    if (!b) return;
    b.hidden = page == null;
    if (page == null) return;
    b.innerHTML = `${ICON.open}<span>${page}</span>`;
    nameIt(b, `Back to page ${page}, where you were reading`);
  }

  setMagnifier(on: boolean): void {
    $('rb-mag')?.setAttribute('aria-pressed', String(on));
  }

  toggleGoto(force?: boolean): void {
    if (!this.pop('goto', force)) return;
    this.syncGoto();
    this.placePop();
  }

  syncGoto(): void {
    const s = this.barState;
    if (!s) return;
    const at = s.right || s.left || 1;
    const num = $('goto-num') as HTMLInputElement | null;
    const range = $('goto-range') as HTMLInputElement | null;
    const own = $('goto-own') as HTMLInputElement | null;
    const name = (n: number): string => this.app.reader.pageName(n);
    if (range) {
      range.min = String(s.first);
      range.max = String(s.pages);
      range.value = String(at);
      fill(range);
    }
    if (num) {
      if (document.activeElement === num) num.placeholder = name(at); // (a number is being typed)
      else num.value = name(at);
    }
    const gotoOf = $('goto-of');
    if (gotoOf) gotoOf.textContent = `/ ${name(this.app.reader.meta?.rtl ? s.first : s.pages)}`;
    if (own && document.activeElement !== own) own.value = /^\(/.test(name(at)) ? '' : name(at);
    const flags = (this.app.reader.meta && this.app.reader.meta.bookmarks) || [];
    const { from } = this.app.reader.d;
    const gotoFlags = $('goto-flags');
    if (gotoFlags) {
      gotoFlags.innerHTML = flags.map((k) => `<i style="left:${((100 * (PAGE_OF(from, s.pages, k) - s.first)) / Math.max(1, s.pages - s.first)).toFixed(2)}%"></i>`).join('');
    }
  }

  // ------------------------------------------------------------------ a raised flag's label
  showFlagTip(flag: FlagTipInfo, go: () => void): void {
    const t = $('flag-tip');
    if (!t) return;
    t.innerHTML = `${flag.name ? `${esc(flag.name)}<span class="n">${esc(flag.label)}</span>` : esc(flag.label)}${ICON.right}`;
    nameIt(t, `Go to page ${flag.label}`);
    this.flagTipGo = go;
    t.hidden = false;
    t.classList.remove('on');
  }

  hideFlagTip(): void {
    const t = $('flag-tip');
    if (t) t.hidden = true;
    this.flagTipGo = null;
  }

  /** Beside the flag: to its right, or its left near the screen's edge. */
  placeFlagTip(box: ScreenBox): void {
    const t = $('flag-tip');
    if (!t || t.hidden) return;
    const w = t.offsetWidth;
    const x = box.r + 10 + w < window.innerWidth - 8 ? box.r + 10 : box.l - 10 - w;
    t.style.transform = `translate(${Math.round(x)}px, ${Math.round(clamp(box.t - 4, 8, window.innerHeight - 60))}px)`;
    t.classList.add('on');
  }

  // ------------------------------------------------------------------ messages
  /** A few words at the foot of the screen; `done` (0 … 1): how far along something is. */
  toast(msg: string, ms = 2200, done: number | null = null): void {
    const t = $('toast');
    if (!t) return;
    if (this.taken) this.taken(false);
    if (t.firstElementChild) t.firstElementChild.textContent = msg;
    t.style.setProperty('--p', done == null ? '0' : clamp(done, 0, 1).toFixed(3));
    t.classList.add('on');
    clearTimeout(this.toastT);
    this.toastT = window.setTimeout(() => t.classList.remove('on'), ms);
  }

  hideToast(): void {
    clearTimeout(this.toastT);
    if (this.taken) this.taken(false);
    $('toast')?.classList.remove('on');
  }

  /** A file that is ready and waits for a tap. → true once it's tapped, false if something else was said since. */
  offer(name: string): Promise<boolean> {
    this.toast(name, 300000);
    const t = $('toast');
    if (!t) return Promise.resolve(false);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn';
    b.textContent = 'Save';
    t.append(b);
    t.classList.add('offer');
    return new Promise((done) => {
      this.taken = (yes) => {
        this.taken = null;
        b.remove();
        t.classList.remove('offer');
        done(yes);
        if (yes) this.hideToast();
      };
      b.addEventListener('click', () => {
        if (this.taken) this.taken(true);
      });
    });
  }

  /** Books were removed: a moment to take that back. */
  removed(metas: readonly BookMeta[], undo: () => void): void {
    const t = $('toast');
    if (!t) return;
    this.toast('', this.app.binMs || 9000);
    const said = t.firstElementChild;
    if (said) {
      said.innerHTML = `<span class="bin" role="img" aria-label="Removed: ${esc(metas.length === 1 ? metas[0].title : books(metas.length))}">${ICON.trash}${metas.length > 1 ? `<b>${metas.length}</b>` : ''}</span>`;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn';
    SET_ICON(b, 'undo', 'Bring back');
    t.append(b);
    t.classList.add('offer');
    this.taken = (yes) => {
      this.taken = null;
      b.remove();
      t.classList.remove('offer');
      if (!yes) return;
      this.hideToast();
      undo();
    };
    b.addEventListener('click', () => {
      if (this.taken) this.taken(true);
    });
    clearTimeout(this.toastT);
    this.toastT = window.setTimeout(() => this.hideToast(), this.app.binMs || 9000);
  }

  nudge(which: string): void {
    const { meta } = this.app.reader;
    this.toast((which === 'end') !== !!(meta && meta.rtl) ? 'The end' : 'Front cover', 1400);
  }
}

for (const part of [ShelfUI, RoomUI, InkUI, PanelUI, BookUI, TypeUI, CatalogueUI]) {
  const props = Object.getOwnPropertyDescriptors(part.prototype);
  delete (props as { constructor?: PropertyDescriptor }).constructor;
  Object.defineProperties(UI.prototype, props);
}
