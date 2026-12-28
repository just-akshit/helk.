// How a book made from a text is set (textbook.js, js/type): what it looks like in each style, on small pictures of its own
// first page, and the few things there are to change about one. A book lying open is set anew where it lies.
import { ICON } from './icons.ts';
import { PAPER_TYPES } from './paper.ts';
import { openPdf, renderPageToCanvas } from './pdfdoc.ts';
import * as store from './store.ts';
import { abandon, keepChoice, newChoice, typeset, writtenIn } from './textbook.ts';
import { CURIOS, START, STEPS, STYLES, TYPES, lookFor } from './type/styles.ts';
import { $, choose, esc, fill, slider } from './ui-common.ts';
import { FACE_TILES, SKIN_TILES, tile } from './ui-pictures.ts';
import type { BookMeta } from './types.ts';

interface TypeChoice {
  style: string;
  type?: string;
  size?: number;
  lead?: number;
  wide?: number;
  easy?: boolean;
  even?: boolean;
  spaced?: boolean;
  endnotes?: boolean;
  head?: boolean;
  hyphens?: boolean;
  [key: string]: string | number | boolean | undefined;
}

interface BookText {
  readonly style: string;
  readonly choice?: Record<string, string | number | boolean | undefined>;
  readonly suits?: readonly string[];
  readonly lang?: string;
  readonly notes?: unknown;
}

interface TypeBookMeta extends BookMeta {
  readonly text?: BookText;
  readonly fingerprint?: string;
}

interface TypePicture {
  readonly canvas: HTMLCanvasElement;
  readonly under: string;
  readonly shape: string;
}

interface TypeState {
  readonly id: string;
  choice: TypeChoice;
  readonly seen: Map<string, TypePicture>;
  turn: number;
  sure: boolean;
  busy?: boolean;
  again?: boolean;
}

interface TypeStory {
  readonly lang?: string;
  readonly greek: number;
  readonly han: boolean;
}

interface StyleDef {
  readonly suits?: (story: TypeStory) => boolean;
}

interface TypeLook {
  readonly type: string;
  readonly han?: boolean;
  readonly justify?: boolean;
  readonly apart?: unknown;
  readonly notes?: string;
  readonly head?: string;
  readonly hyphens?: boolean;
}

interface TypeApp {
  readonly metas: readonly TypeBookMeta[];
  readonly reader: {
    readonly isOpen: boolean;
    readonly meta: TypeBookMeta;
    readonly ink: { readonly marks: unknown };
  };
  currentMeta(): TypeBookMeta | null;
  resetText(id: string, choice: TypeChoice, show: (x: number) => void): Promise<void>;
}

const START_MAP = START as unknown as Record<string, number>;
const WRITTEN_IN = writtenIn as (id: string, marks?: unknown) => Promise<boolean>;
const STEPS_MAP = STEPS as unknown as Record<string, number>;
const STYLE_MAP = STYLES as unknown as Record<string, StyleDef>;
const CURIO_MAP = CURIOS as unknown as Record<string, { readonly hidden?: boolean; readonly easy?: boolean } | undefined>;
const TYPE_MAP = TYPES as unknown as Record<string, { readonly name: string }>;
const PAPER_MAP = PAPER_TYPES as unknown as Record<string, { readonly tint: string } | undefined>;

const NAMES: Record<string, string | readonly [string, string]> = {
  novel: 'Novel',
  essay: 'Essay',
  modern: 'Modern',
  classic: 'Classic',
  critical: 'Critical',
  antique: 'Antique',
  press: 'Fine press',
  roll: ['Papyrus roll', 'c. 100'],
  eadui: ['English scribe', 'c. 1020'],
  gutenberg: ['Gutenberg', '1455'],
  alcala: ['Alcalá', '1514'],
  oxford: ['Oxford', '1670'],
  fraktur: ['Fraktur', 'c. 1900'],
  kurrent: ['Kurrent letter', 'c. 1850'],
  neue: ['New Typography', '1928'],
  typescript: ['Typescript', 'c. 1950'],
  song: ['Song print', 'c. 1100'],
  sutra: ['Gold on indigo', 'c. 1100'],
  shanghai: ['Shanghai', 'c. 1930'],
};
const nameOf = (id: string): string => {
  const entry = NAMES[id];
  return typeof entry === 'string' ? entry : (entry?.[0] ?? id);
};
const SWITCHES = [
  ['even', 'Even right edge'],
  ['spaced', 'Space between paragraphs'],
  ['endnotes', 'Notes at the end'],
  ['head', 'Title on every page'],
  ['hyphens', 'Divide words'],
] as const;
const tidy = (c: Record<string, string | number | boolean | undefined>): TypeChoice =>
  Object.fromEntries(Object.entries(c).filter(([k, v]) => v !== undefined && v !== START_MAP[k] && !(k === 'easy' && !v))) as TypeChoice;
const same = (a: Record<string, string | number | boolean | undefined>, b: Record<string, string | number | boolean | undefined>): boolean =>
  JSON.stringify(Object.entries(tidy(a)).sort()) === JSON.stringify(Object.entries(tidy(b)).sort());

export class TypeUI {
  declare app: TypeApp;
  declare panelBody: HTMLElement;
  declare panelMode: string | null;
  declare type: TypeState;
  declare pickType: ((e: MouseEvent) => void) | undefined;
  declare openPanel: (mode: string, name: string, html: string, tools?: string) => HTMLElement;
  declare tabs: (body: HTMLElement, tab: string, then?: () => void) => void;
  declare toast: (msg: string, ms?: number) => void;

  /** The styles, and what can be changed about the one it has. */
  openType(meta: TypeBookMeta | null = this.app.reader.isOpen ? this.app.reader.meta : this.app.currentMeta()): void {
    if (!meta || !meta.text) return;
    const { text } = meta;
    const t: TypeState = (this.type = {
      id: meta.id,
      choice: { ...text.choice, style: text.style },
      seen: this.type && this.type.id === meta.id ? this.type.seen : new Map(),
      turn: 0,
      sure: false,
    });
    const pic = (id: string): string => {
      const entry = NAMES[id];
      return `<button type="button" role="radio" data-style="${id}" aria-checked="false"><span class="pg" style="--shape:0.65"></span><small>${esc(nameOf(id))}${Array.isArray(entry) ? `<br>${entry[1]}` : ''}</small></button>`;
    };
    const suits = (text.suits || []).filter((k) => CURIO_MAP[k] && !CURIO_MAP[k]?.hidden);
    const body = this.openPanel(
      'type',
      'Type',
      `<section id="ty-steps">${(
        [
          ['size', 'Size', 'small', 'large'],
          ['lead', 'Space between lines', 'tight', 'airy'],
          ['wide', 'Margins', 'narrow', 'broad'],
        ] as const
      )
        .map(([k, name, from, to]) =>
          slider({ k, min: 0, max: STEPS_MAP[k] - 1, step: 1, value: Number(t.choice[k] ?? START_MAP[k]), name, from, to }).replace(
            '</span>',
            `<i style="left:calc(13px + (100% - 26px) * ${(START_MAP[k] / (STEPS_MAP[k] - 1)).toFixed(4)})"></i></span>`,
          ),
        )
        .join('')}</section>
       <div data-pane="now">
         <section><div class="styles" role="radiogroup" aria-label="Style">${this.stylesFor(text).map(pic).join('')}</div></section>
         ${suits.length ? `<section><button type="button" class="more" data-tab="then"><span>Curiosities</span>${ICON.right}</button></section>` : ''}
         <section id="ty-faces"><div class="faces" role="radiogroup" aria-label="Typeface">${Object.keys(TYPE_MAP)
           .map((k) => `<button type="button" role="radio" data-face="${k}" aria-checked="false"><i style="${tile('faces', FACE_TILES.indexOf(k), FACE_TILES.length).replace('background-image', '--m').replace('background-size', '--s').replace('background-position', '--at')}"></i><small>${esc(TYPE_MAP[k].name)}</small></button>`)
           .join('')}</div></section>
       </div>
       ${suits.length ? `<div data-pane="then"><button type="button" class="more back" data-tab="now">${ICON.left}<span>Curiosities</span></button><section><div class="styles" role="radiogroup" aria-label="Curiosities">${suits.map(pic).join('')}</div></section></div>` : ''}
       <section class="line" id="ty-easy" hidden><span>Easier to read</span><button type="button" class="switch" role="switch" aria-label="Easier to read"></button></section>
       <details id="ty-more"><summary>${ICON.right}<span>Details</span></summary>${SWITCHES.map(([k, name]) => `<div class="line" data-line="${k}"><span>${name}</span><button type="button" class="switch" role="switch" data-k="${k}" aria-label="${name}"></button></div>`).join('')}</details>
       <section class="line"><span>New books too</span><button type="button" class="switch" id="ty-new" role="switch" aria-label="Set new books like this"></button></section>
       <div class="confirm" id="ty-sure" hidden><span>Your handwriting moves along with its lines</span><button type="button" class="btn main" data-act="yes" aria-label="Go ahead">${ICON.check}</button><button type="button" class="btn" data-act="no" aria-label="Leave it as it is">${ICON.close}</button></div>`,
      `<button type="button" class="ib" id="ty-own" aria-label="The style as it came" title="The style as it came">${ICON.reset}</button>`,
    );
    this.tabs(body, CURIO_MAP[t.choice.style] ? 'then' : 'now', () => void this.typePictures());
    // (the panel's body stays when what is in it goes: listened to once)
    body.addEventListener(
      'click',
      (this.pickType ??= (e: MouseEvent) => {
        const b = (e.target as Element | null)?.closest<HTMLButtonElement>('button');
        if (!b || this.panelMode !== 'type') return;
        const { style, face, k } = b.dataset;
        // (another style comes with its own face and manners; how large you like it, stays)
        if (style && style !== this.type.choice.style) this.setType({ style, type: undefined, easy: undefined, even: undefined, spaced: undefined, endnotes: undefined, head: undefined, hyphens: undefined });
        else if (face) this.setType({ type: face });
        else if (b.role === 'switch' && k) this.setType({ [k]: b.getAttribute('aria-checked') !== 'true' });
      }),
    );
    body.querySelector('#ty-easy button')?.addEventListener('click', () => this.setType({ easy: !t.choice.easy }));
    body.querySelectorAll<HTMLInputElement>('#ty-steps input').forEach((f) => {
      f.addEventListener('input', () => fill(f));
      f.addEventListener('change', () => {
        if (f.dataset.k) this.setType({ [f.dataset.k]: +f.value });
      });
    });
    $('ty-own')?.addEventListener('click', () => this.setType(Object.fromEntries(Object.keys(t.choice).filter((k) => k !== 'style').map((k) => [k, undefined]))));
    $('ty-new')?.addEventListener('click', () => {
      keepChoice(same(newChoice() as Record<string, string | number | boolean | undefined>, t.choice) ? null : tidy(t.choice));
      this.syncType();
    });
    this.syncType();
  }

  /** What the book is, told as styles.js wants to know it. */
  typeStory(text: BookText): TypeStory {
    const suits = text.suits || [];
    return { lang: text.lang, greek: suits.includes('roll') ? 1 : 0, han: suits.includes('song') };
  }

  /** The styles there are for a text: what is made for Greek and Latin only stands first there, and nowhere else. */
  stylesFor(text: BookText): string[] {
    const story = this.typeStory(text);
    const own = Object.keys(STYLE_MAP).filter((k) => !STYLE_MAP[k].suits || STYLE_MAP[k].suits!(story));
    return own.sort((a, b) => Number(!!STYLE_MAP[b].suits) - Number(!!STYLE_MAP[a].suits));
  }

  syncType(): void {
    const { type: t, panelBody: body } = this;
    const meta = this.app.metas.find((m) => m.id === t.id);
    if (!meta || !meta.text || this.panelMode !== 'type') return;
    const { style } = t.choice;
    const look = lookFor(t.choice, this.typeStory(meta.text)) as unknown as TypeLook;
    const old = !STYLE_MAP[style];
    choose(body, 'style', style);
    choose(body, 'face', look.type);
    body.querySelectorAll<HTMLElement>('[data-pane="now"] #ty-faces').forEach((s) => (s.hidden = old || !!look.han));
    const tyEasy = $('ty-easy');
    if (tyEasy) {
      tyEasy.hidden = !old || !CURIO_MAP[style]?.easy; // (a style there is no longer has none)
      tyEasy.lastElementChild?.setAttribute('aria-checked', String(!!t.choice.easy));
    }
    body.querySelectorAll<HTMLInputElement>('#ty-steps input').forEach((f) => {
      const k = f.dataset.k;
      if (!k) return;
      f.value = String(t.choice[k] ?? START_MAP[k]);
      fill(f);
    });
    const now: Record<(typeof SWITCHES)[number][0], boolean> = {
      even: !!look.justify,
      spaced: !!look.apart,
      endnotes: look.notes === 'end',
      head: look.head !== 'folio' && look.head !== 'none',
      hyphens: !!look.hyphens,
    };
    const tyMore = $('ty-more');
    if (tyMore) tyMore.hidden = old;
    for (const [k] of SWITCHES) {
      const line = body.querySelector<HTMLElement>(`[data-line="${k}"]`);
      if (!line) continue;
      line.hidden = (k === 'endnotes' && !meta.text.notes) || (!!look.han && (k === 'hyphens' || k === 'even'));
      line.lastElementChild?.setAttribute('aria-checked', String(!!now[k]));
    }
    $('ty-new')?.setAttribute('aria-checked', String(same(newChoice() as Record<string, string | number | boolean | undefined>, t.choice)));
  }

  setType(patch: Record<string, string | number | boolean | undefined>): void {
    const t = this.type;
    t.choice = tidy({ ...t.choice, ...patch });
    this.syncType();
    void this.resetType();
  }

  /** Set the book as it is asked for now; asked for something else meanwhile, begin again. */
  async resetType(): Promise<void> {
    const t = this.type;
    if (t.busy) {
      t.again = true;
      return abandon();
    }
    const { app } = this;
    const meta = app.metas.find((m) => m.id === t.id);
    if (!meta || !meta.text || same({ ...meta.text.choice, style: meta.text.style }, t.choice)) {
      await this.typePictures();
      return;
    }
    t.busy = true;
    if (!t.sure) {
      const r = app.reader;
      if (await WRITTEN_IN(t.id, r.isOpen && r.meta.id === t.id ? r.ink.marks : null)) {
        if (!(await this.typeSure())) {
          t.busy = t.again = false;
          t.choice = { ...meta.text.choice, style: meta.text.style };
          return this.syncType();
        }
      }
      t.sure = true;
    }
    const box = (): HTMLElement | null =>
      this.panelMode === 'type' && this.type === t ? this.panelBody.querySelector<HTMLElement>(`[data-style="${t.choice.style}"]`) : null;
    const show = (x: number): void => {
      const b = box();
      if (!b) return;
      b.setAttribute('aria-busy', 'true');
      b.style.setProperty('--done', x.toFixed(3));
    };
    show(0);
    try {
      await app.resetText(t.id, t.choice, show);
    } catch (err) {
      if (!t.again) {
        console.error(err);
        this.toast('It could not be set like this', 5000);
        t.choice = { ...meta.text.choice, style: meta.text.style };
      }
    }
    t.busy = false;
    this.panelBody.querySelectorAll('[aria-busy]').forEach((b) => b.removeAttribute('aria-busy'));
    if (t.again) {
      t.again = false;
      return this.resetType();
    }
    if (this.panelMode === 'type' && this.type === t) {
      this.syncType();
      await this.typePictures();
    }
  }

  typeSure(): Promise<boolean> {
    const box = $('ty-sure');
    if (!box) return Promise.resolve(false);
    box.hidden = false;
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return new Promise((ok) => {
      box.onclick = (e: MouseEvent) => {
        const b = (e.target as Element | null)?.closest<HTMLElement>('[data-act]');
        if (!b) return;
        box.hidden = true;
        ok(b.dataset.act === 'yes');
      };
    });
  }

  /** The styles' pictures: this book's first page in each, the one it has first. */
  async typePictures(): Promise<void> {
    const { type: t, panelBody: body } = this;
    const turn = ++t.turn;
    const meta = this.app.metas.find((m) => m.id === t.id);
    const here = (): boolean => this.panelMode === 'type' && this.type === t && t.turn === turn && !t.busy;
    if (!meta || !here()) return;
    const { size, lead, wide } = t.choice;
    const pics = [...body.querySelectorAll<HTMLElement>('[data-pane]:not([hidden]) [data-style]')].sort(
      (a, b) => Number(b.dataset.style === t.choice.style) - Number(a.dataset.style === t.choice.style),
    );
    for (const b of pics) {
      const style = b.dataset.style ?? '';
      const choice = style === t.choice.style ? t.choice : tidy({ style, size, lead, wide });
      const key = JSON.stringify(Object.entries(choice).sort());
      let c = t.seen.get(key);
      if (!c) {
        try {
          c = await this.typePicture(meta, choice);
        } catch (err) {
          if (here()) console.warn('sample', style, err);
        }
        if (!c) continue;
        t.seen.set(key, c);
        if (t.seen.size > 60) {
          const oldest = t.seen.keys().next().value;
          if (oldest !== undefined) t.seen.delete(oldest);
        }
      }
      if (!here()) return;
      const pg = b.querySelector<HTMLElement>('.pg');
      if (pg) {
        pg.style.cssText = `--shape:${c.shape};${c.under}`;
        pg.replaceChildren(c.canvas);
      }
    }
  }

  async typePicture(meta: TypeBookMeta, choice: TypeChoice): Promise<TypePicture> {
    const file = async (): Promise<{ name: string; bytes: ArrayBuffer }> => {
      const { src, srcName } = (await store.getMade(meta.id)) as { src: Blob; srcName: string };
      return { name: srcName, bytes: await src.arrayBuffer() };
    };
    const made = (await typeset({ key: meta.fingerprint, file, choice, only: 1 })) as {
      pdf: Uint8Array;
      rtl?: boolean;
      sheet?: { type?: string };
    };
    const doc = await openPdf(made.pdf);
    try {
      const n = made.rtl ? doc.numPages : 1;
      const vp = (await doc.getPage(n)).getViewport({ scale: 1 });
      const w = Math.round(112 * Math.min(3, window.devicePixelRatio || 1));
      const canvas = (await renderPageToCanvas(doc, n, w, Math.round((w * vp.height) / vp.width))) as HTMLCanvasElement;
      const sheet = made.sheet?.type ?? '';
      const k = SKIN_TILES.indexOf(sheet);
      // (gold is laid on its blue, not printed into it)
      if (sheet === 'indigo') canvas.style.mixBlendMode = 'screen';
      const under = k >= 0 ? tile('skins', k, SKIN_TILES.length, 0.015) : `background:${(PAPER_MAP[sheet] ?? PAPER_TYPES.wove).tint}`;
      return { canvas, under, shape: (vp.width / vp.height).toFixed(4) };
    } finally {
      doc.destroy();
    }
  }
}
