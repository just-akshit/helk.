// The pages' images: rendered by pdf.js finer than the screen shows them (finer still when zoomed in), put on the leaves,
// a few spreads kept either side of your place. A scan whose pages take long to unpack gets a second worker, the pages
// ahead are got ready while you read, and what is done is kept (pagestore.js). Mixed into Reader (reader.js).
import type * as THREE from 'three';
import { clamp } from './anim.ts';
import { canvasToBlob, innerMargin, innerOf, marginTone, PAINTS_ITSELF, openBookPdf, renderPageToCanvas, renderQueue, TONE_V, toneOf } from './pdfdoc.ts';
import { firstInside, onRight } from './leaves.ts';
import * as pagestore from './pagestore.ts';
import * as store from './store.ts';
import { Painter, type PaintedPage } from './painter.ts';
import { isLowMemoryDevice, readPowerSave } from './perf.ts';

const HEAVY = 330; // a page that takes longer than this (ms) is worth keeping
const FINER = 1.6; // a page's image against its size on the screen
const AHEAD = 4; // spreads got ready beyond the neighbours of the open one

interface PageCanvas extends HTMLCanvasElement {
  data?: Uint8ClampedArray | null;
  typed?: boolean;
  inStrips?: boolean;
  took?: number;
  inner?: number;
  tone?: number[] | null;
  later?: Promise<{ whole?: Blob; thumb?: Blob }>;
}

interface PaintedPageLike extends PaintedPage {
  inStrips?: boolean;
}

type PageImage = PageCanvas | PaintedPageLike;

interface PageRecord {
  tex: THREE.Texture | null;
  h: number;
  pending: number;
  fetched?: boolean;
  fails?: number;
  typed?: boolean;
}

interface PressConfig {
  key: string;
  spread?: number;
  uneven?: number;
  perCm?: number;
  [key: string]: unknown;
}

interface PagesBookMeta {
  id: string;
  size: number;
  pages?: number;
  pageTone?: string;
  toneV?: number;
  inner?: number | null;
  turned?: boolean;
  [key: string]: unknown;
}

interface PagesBookDims {
  Wp: number;
  Hp: number;
  pages: number;
  from: number;
}

interface PagesLeaf {
  k: number;
  setPages(front: THREE.Texture, back: THREE.Texture, inkFront: THREE.Texture | null, inkBack: THREE.Texture | null): void;
}

interface PagesInk {
  texture(n: number): THREE.Texture | null;
  evict(keep: Set<number>): void;
  sharpen(pages: number[]): void;
}

interface PagesCarrier {
  send(canvas: PageImage, urgent: () => boolean, done: (tex: THREE.Texture) => void): void;
  drop(): void;
}

interface PagesPdfDoc {
  destroy(): Promise<void> | void;
}

interface PagesApp {
  isTouch: boolean;
  width: number;
  height: number;
  camera: { fov: number };
  renderer: { capabilities: { maxTextureSize: number }; getPixelRatio(): number };
  magnifier: { enabled: boolean };
  invalidate(): void;
}

/** A page's picture isn't needed any more: a canvas, or what a painter has sent (painter.js). */
const letGo = (pic: PageImage): void => {
  if ('data' in pic && pic.data) pic.data = null;
  else pic.width = pic.height = 1;
};

export class Pages {
  declare app: PagesApp;
  declare meta: PagesBookMeta;
  declare d: PagesBookDims;
  declare active: boolean;
  declare doc: PagesPdfDoc | null;
  declare docs: PagesPdfDoc[];
  declare painters: Painter[];
  declare hiring: boolean;
  declare heavy: boolean;
  declare visit: number;
  declare press: PressConfig | null;
  declare kept: Map<number, number>;
  declare pages: Map<number, PageRecord>;
  declare leafOf: Map<number, PagesLeaf>;
  declare blankPaper: THREE.Texture;
  declare placeholder: THREE.Texture;
  declare ink: PagesInk;
  declare carrier: PagesCarrier;
  declare innerSamples: [number, number][] | null;
  declare scanSamples: number[][] | null;
  declare texH: number;
  declare texMax: number;
  declare alone: number;
  declare s: number;
  declare phase: string;
  declare zoom: number;
  declare pan: { x: number; y: number };
  declare search: unknown;
  declare _ahead: ReturnType<typeof setTimeout> | undefined;
  declare _neighborWarm: ReturnType<typeof setTimeout> | undefined;

  declare sidesOf: (k: number) => [number | null, number | null];
  declare leafWith: (page: number) => number;
  declare ageLeaf: (leaf: PagesLeaf) => void;
  declare ageAhead: () => void;
  declare applyPaper: () => void;
  declare readFit: () => { scale: number; dist: number };
  declare keepThumb: (n: number, canvas: PageImage) => void;
  declare thumbSize: (n: number) => number;
  declare markFinds: () => void;
  declare readyWords: () => void;

  assignLeafTextures(leaf: PagesLeaf): void {
    const [front, back] = this.sidesOf(leaf.k);
    const pic = (n: number | null): THREE.Texture => (n ? this.pageTexture(n) : this.blankPaper);
    const ink = (n: number | null): THREE.Texture | null => (n ? this.ink.texture(n) : null);
    leaf.setPages(pic(front), pic(back), ink(front), ink(back));
    this.ageLeaf(leaf);
  }


  /** Is there something about the book that this page can still tell? */
  sampling(n: number): boolean {
    return !(this.meta.pageTone && (this.meta.toneV ?? 0) >= TONE_V && this.meta.inner != null) && n >= Math.min(9, this.d.pages / 8);
  }

  /** What a page says about its book, if that isn't known yet (samplePages, in the background, usually saw to it). */
  samplePage(canvas: PageImage, n: number): void {
    this.sampleScanTone(canvas, n);
    if (this.meta.inner != null || !this.innerSamples || n < Math.min(9, this.d.pages / 8) || this.innerSamples.some(([p]) => p === n)) return;
    try {
      this.innerSamples.push([n, 'inner' in canvas ? (canvas.inner as number) : (innerMargin(canvas as HTMLCanvasElement, onRight(this.d.from, n)) as number)]);
    } catch {
      return;
    }
    const of = (odd: number): number => this.innerSamples!.filter(([p]) => p % 2 === odd).length;
    if (of(0) < 2 || of(1) < 2) return;
    this.meta.inner = innerOf(this.innerSamples) as number;
    store.putBook(this.meta).catch(() => {});
    this.app.invalidate(); // (its fold eases to that: Reader.dive)
  }


  /**
   * A scan shows its own paper: measure it on the first few pages (the margins' colour, not the ink or a dark
   * scanner border) so the paper isn't tinted and toned twice. Stored with the book; white pages count too.
   */
  sampleScanTone(canvas: PageImage, n: number): void {
    if ((this.meta.pageTone && (this.meta.toneV ?? 0) >= TONE_V) || n < Math.min(9, this.d.pages / 8) || !this.scanSamples || this.scanSamples.length >= 3) return;
    try {
      const t = 'tone' in canvas ? (canvas.tone as number[] | null | undefined) : marginTone(canvas as HTMLCanvasElement);
      if (t) this.scanSamples.push(t);
    } catch {
      return;
    }
    if (this.scanSamples.length < 3) return;
    this.meta.pageTone = toneOf(this.scanSamples as unknown as readonly (readonly [number, number, number])[]) ?? undefined;
    this.meta.toneV = TONE_V;
    store.putBook(this.meta).catch(() => {});
    this.applyPaper();
  }


  refreshLeafTexturesFor(page: number): void {
    const leaf = this.leafOf.get(this.leafWith(page));
    if (leaf) this.assignLeafTextures(leaf);
  }


  refreshAllLeafTextures(): void {
    if (!this.active) return;
    for (const leaf of this.leafOf.values()) this.assignLeafTextures(leaf);
    this.app.invalidate();
  }


  onInkChanged(page: number): void {
    this.refreshLeafTexturesFor(page);
    this.app.invalidate();
  }


  // =============================================================== page textures
  computeTexHeight(): void {
    const app = this.app;
    const isTouch = app.isTouch;
    const max = Math.min(app.renderer.capabilities.maxTextureSize, isTouch ? 3072 : 4096);
    // how high a page stands on the screen, in its pixels; an image made just that size would be blurred once more as it
    // is laid on the tilted page, so it is made finer
    const fit = this.readFit();
    const onScreen = ((this.d.Hp * fit.scale) / (2 * Math.tan((app.camera.fov * Math.PI) / 360) * fit.dist)) * app.height * app.renderer.getPixelRatio();
    // (a page alone fills the screen: finer than this it needn't be, and the images are large)
    this.texH = Math.round(clamp(this.alone ? Math.max(onScreen * FINER, onScreen * this.alone * 1.25) : onScreen * FINER, 1600, max));
    this.texMax = max;
  }


  pageTexture(n: number): THREE.Texture {
    const rec = this.pages.get(n);
    if (rec && rec.tex) return rec.tex;
    this.requestPage(n, 3);
    return this.placeholder;
  }


  /** Have page n's image ready, at least this high; one kept from another time comes at once. */
  requestPage(n: number, priority = 2, height = this.texH): void {
    if (n < firstInside(this.d.from) || n > this.d.pages) return;
    const kept = this.kept && this.kept.get(n);
    if (!this.doc && !kept) return;
    let rec = this.pages.get(n);
    if (!rec) {
      rec = { tex: null, h: 0, pending: 0 };
      this.pages.set(n, rec);
    }
    const enough = height * 0.92;
    if (rec.h >= enough || rec.pending >= enough) return;
    const { visit, press } = this;
    if (kept && !rec.tex && !rec.fetched) {
      rec.fetched = true;
      rec.pending = kept;
      // (one that can't be had back is drawn again)
      const had = this.keptPage(n, kept).catch(() => null);
      had.then((canvas) => {
        if (this.visit !== visit || this.pages.get(n) !== rec) return;
        rec.pending = 0;
        if (canvas && canvas.typed && press !== this.press) canvas = null;
        if (canvas) this.showPage(n, canvas, kept);
        else this.kept.delete(n);
        this.requestPage(n, priority, height); // (sharper, if need be)
      });
      return;
    }
    if (!this.doc) return;
    rec.pending = height;
    this.renderPage(n, priority, height)
      .then((canvas) => {
        if (this.visit === visit) this.showPage(n, canvas, height);
      })
      .catch((e: unknown) => {
        if (rec.pending !== height) return; // (a finer one has been asked for since)
        rec.pending = 0;
        if (rec.tex || this.visit !== visit || (e instanceof Error && e.message === 'stale') || (rec.fails = (rec.fails || 0) + 1) > 4) return;
        console.warn('page', n, e);
        setTimeout(() => this.visit === visit && this.pages.get(n) === rec && !rec.tex && this.requestPage(n, 0, Math.round(height * ((rec.fails || 0) > 1 ? 0.6 : 1))), 400 * rec.fails);
      });
  }

  /** A page's image is there: onto its leaf. */
  showPage(n: number, canvas: PageImage, height: number): void {
    let rec = this.pages.get(n);
    if (!rec) this.pages.set(n, (rec = { tex: null, h: 0, pending: 0 }));
    this.samplePage(canvas, n);
    this.keepThumb(n, canvas);
    if (rec.tex && rec.h >= height) {
      if (rec.pending === height) rec.pending = 0;
      letGo(canvas); // (zoomed in meanwhile: the finer one was done first, and stays)
      return;
    }
    const typed = Boolean(canvas.typed ?? true); // (not counted: there may be)
    this.carrier.send(canvas, () => !rec.tex && this.leafOf.has(this.leafWith(n)), (tex) => {
      if (rec.pending === height) rec.pending = 0;
      if (this.pages.get(n) !== rec || (rec.tex && rec.h >= height)) return tex.dispose();
      if (rec.tex) rec.tex.dispose();
      rec.tex = tex;
      rec.h = height;
      rec.typed = typed;
      this.refreshLeafTexturesFor(n);
      this.evictPages();
      this.app.invalidate();
    });
  }

  /** What its type is printed on has changed: the pages with type on them are printed again, those in view first. */
  setPress(press: PressConfig | null): void {
    if ((press && press.key) === (this.press && this.press.key)) return;
    this.press = press;
    if (!this.pages.size) return;
    this.carrier.drop(); // (printed the old way)
    for (const rec of this.pages.values()) {
      rec.pending = 0;
      if (rec.typed || !rec.tex) rec.h = 0;
    }
    this.listKept().then(() => this.prefetchSpread(this.s, 0));
  }

  /** Which of its pages were kept from another time, as they'd be printed now. */
  async listKept(): Promise<Map<number, number>> {
    const { visit } = this;
    const kept = await pagestore.list(this.meta.id, this.press ? this.press.key : '', !this.press || this.meta.size / this.d.pages > 24e3);
    if (this.visit === visit) this.kept = kept;
    return kept;
  }


  /** Render a page through the queue; one that took long is kept for another time. */
  renderPage(n: number, priority: number, height: number, ahead = false): Promise<PageImage> {
    const { visit, meta, press } = this;
    const aspect = this.d.Wp / this.d.Hp;
    return renderQueue.push({
      key: `${meta.id}:${n}:${height}:${press ? press.key : ''}`,
      page: n,
      priority,
      ahead,
      run: async (lane: number): Promise<PageImage> => {
        if (this.visit !== visit || !this.doc) throw new Error('stale');
        const t = performance.now();
        const W = Math.round(height * aspect);
        const how = { press: press && { ...press, perCm: height / this.d.Hp } };
        // (a finer one, for a closer look, is painted here: nothing is turning then, and it is to be there at once)
        const painter = height <= this.texH && (this.painters[lane] || this.painters[0]);
        const keep = height <= this.texH && this.kept;
        const canvas: PageImage =
          (painter && (await painter.page({ n, W, H: height, ...how, sample: this.sampling(n), right: onRight(this.d.from, n), thumb: this.thumbSize(n), heavy: keep ? HEAVY : 0 }))) ||
          ((await renderPageToCanvas((this.docs[lane] || this.doc) as unknown as Parameters<typeof renderPageToCanvas>[0], n, W, height, how as { press?: null })) as PageCanvas);
        if (this.visit !== visit) throw new Error('stale');
        if (canvas.typed && press !== this.press) throw new Error('stale'); // (on another paper by now: asked for again)
        const took = canvas.took || performance.now() - t;
        if (took > HEAVY && keep) {
          this.heavy = true;
          this.moreHands();
          const blob: Promise<Blob | null | undefined> = canvas.later
            ? canvas.later.then((m) => m.whole)
            : canvasToBlob(canvas as PageCanvas, 'image/jpeg', 0.93); // (as the canvas is now: it may be let go of right after)
          blob.then((b) => b && pagestore.put(meta.id, n, height, b, canvas.typed && press ? press.key : null)).then((ok) => ok && this.visit === visit && this.kept.set(n, height));
        }
        return canvas;
      },
    }) as Promise<PageImage>;
  }

  async keptPage(n: number, height: number): Promise<PageCanvas | null> {
    const { blob, typed } = (await pagestore.get(this.meta.id, n, height, this.press ? this.press.key : '')) || {};
    if (!blob) return null;
    try {
      const img = await createImageBitmap(blob);
      const c = document.createElement('canvas') as PageCanvas;
      c.width = img.width;
      c.height = img.height;
      c.typed = typed;
      c.inStrips = PAINTS_ITSELF; // (pagetex.js)
      c.getContext('2d', { willReadFrequently: PAINTS_ITSELF })?.drawImage(img, 0, 0);
      img.close && img.close();
      return c;
    } catch {
      return null;
    }
  }

  /**
   * Unpacking a big scan's page keeps one worker busy for a second or more: a second worker does the page beside it. It
   * needs the file in memory once more, so not for the very large ones.
   */
  async moreHands(): Promise<void> {
    if (Math.max(this.docs.length, this.painters.length) > 1 || this.hiring || this.meta.size > 150e6 || (navigator.hardwareConcurrency || 4) < 4) return;
    this.hiring = true;
    const { visit } = this;
    try {
      const blob = (await store.getFile(this.meta.id)) as File;
      if (this.painters.length) {
        const painter = await Painter.hire(blob, this.meta);
        if (!painter) return;
        if (this.visit !== visit) return painter.leave();
        this.painters.push(painter);
      } else {
        const doc = (await openBookPdf(await blob.arrayBuffer(), this.meta)) as PagesPdfDoc;
        if (this.visit !== visit) {
          doc.destroy();
          return;
        }
        this.docs.push(doc);
      }
      renderQueue.lanes = 2;
      renderQueue.pump();
    } catch {
    } finally {
      this.hiring = false;
    }
  }

  /** While you read a heavy scan, the pages to come are got ready one by one, and kept. */
  readAhead(): void {
    if (!this.active || !this.doc || !this.heavy || this.phase !== 'reading' || document.hidden) return;
    const { visit } = this;
    const want: number[] = [];
    const l = 2 * this.s + this.d.from - 1; // (the left-hand page)
    for (let i = 2; i <= AHEAD; i++) want.push(l + 2 * i, l + 2 * i + 1);
    want.push(l - 4, l - 3);
    want.forEach((n, i) => {
      if (n < firstInside(this.d.from) || n > this.d.pages || this.kept.has(n) || this.pages.has(n)) return;
      this.renderPage(n, 10 + i, this.texH, true)
        .then((canvas) => {
          const rec = this.pages.get(n);
          if (this.visit === visit && rec && rec.pending) return; // (it's wanted by now: its own request takes it)
          this.samplePage(canvas, n);
          setTimeout(() => letGo(canvas), 1500); // (once it has been put away)
        })
        .catch(() => {});
    });
  }


  prefetchSpread(s: number, priority = 1): void {
    const { visit } = this;
    const l = 2 * s + this.d.from - 1;
    const r = l + 1;
    // the place you are at comes first: what was meant for later, or for pages already leafed past, can go
    renderQueue.cancelWhere((j: { ahead?: boolean; page?: number }) => !!j.ahead || (j.page ?? 0) < l - 4 || (j.page ?? 0) > r + 4);
    clearTimeout(this._ahead);
    clearTimeout(this._neighborWarm);
    this._ahead = setTimeout(() => this.readAhead(), 1800);
    this.ageAhead();
    this.requestPage(r, priority);
    this.requestPage(l, priority);
    // neighbours (what the next turn reveals) wait until open/turn motion settles so animations stay fluid
    const warmNeighbors = (): void => {
      if (!this.active || this.visit !== visit) return;
      if (this.phase === 'opening' || this.phase === 'closing') {
        this._neighborWarm = setTimeout(warmNeighbors, 150);
        return;
      }
      this.requestPage(r + 2, priority + 2);
      this.requestPage(r + 1, priority + 2);
      this.requestPage(l - 1, priority + 3);
      this.requestPage(l - 2, priority + 3);
    };
    this._neighborWarm = setTimeout(warmNeighbors, this.phase === 'opening' ? 280 : 100);
    if (this.search) this.markFinds();
    this.readyWords();
  }


  evictPages(): void {
    // ink layers (two page-sized canvases each) only for the pages on the leaves in use
    if (this.ink) {
      const keep = new Set<number>();
      for (const k of this.leafOf.keys()) for (const n of this.sidesOf(k)) if (n != null) keep.add(n);
      this.ink.evict(keep);
    }
    // page images kept: this spread and two either side (or 1 either side on <=8GB / power-save)
    const lean = isLowMemoryDevice() || readPowerSave();
    const two = !lean && this.texH < 2700; // (one of the larger ones: that many more bytes)
    if (this.pages.size <= (two ? 10 : 6)) return;
    const l = 2 * this.s + this.d.from - 1;
    const lo = l - (two ? 4 : 2);
    const hi = l + (two ? 5 : 3);
    for (const [n, rec] of this.pages) {
      if ((n < lo || n > hi) && rec.tex) {
        let inUse = false;
        if (this.leafOf.has(this.leafWith(n))) inUse = true;
        if (!inUse) {
          rec.tex.dispose();
          this.pages.delete(n);
        }
      }
    }
  }


  onZoomSettled(): void {
    if (!this.doc) return;
    const glass = this.app.magnifier.enabled ? 1.9 : 1;
    const near = (this.zoom / (this.alone || 1)) * glass;
    const want = Math.round(clamp(this.texH * Math.max(1, near * 0.95), 0, this.texMax));
    const l = 2 * this.s + this.d.from - 1;
    this.ink.sharpen(this.zoom * glass > 1.25 ? [l, l + 1] : []);
    if (want > this.texH * 1.1) {
      const right = this.pan.x > 0 ? 1 : 0; // (the one you look at comes first)
      this.requestPage(l + right, 0, want);
      this.requestPage(l + 1 - right, 0, want);
    }
  }

}
