// Small pictures of a book's pages, to find one by its looks (a scan often has no contents, but you know the page when you
// see it). Every page that is read leaves one behind; the others are made when they come into view, and all of them are
// kept (textstore.ts). Mixed into Reader (reader.js).
import { canvasToBlob, renderPageToCanvas, renderQueue, type PdfDocument } from './pdfdoc.ts';
import { getThumbs, putThumb } from './textstore.ts';

const HIGH = 300; // px

export interface ThumbMeta {
  id: string;
}

export interface ThumbDimensions {
  Wp: number;
  Hp: number;
}

export type ThumbCanvas = (HTMLCanvasElement | OffscreenCanvas) & {
  later?: Promise<{ thumb?: Blob | null }>;
};

export interface ThumbPainter {
  page(opts: { n: number; W: number; H: number; thumb: number }): Promise<ThumbCanvas | null>;
}

interface ThumbQueueJob {
  key: string;
  thumb?: boolean;
}

export class Thumbs {
  declare visit: number;
  declare meta: ThumbMeta;
  declare doc: PdfDocument | null;
  declare d: ThumbDimensions;
  declare painters: (ThumbPainter | undefined)[];
  declare thumbVisit: number | null | undefined;
  declare thumbs: Map<number, string> | null | undefined;
  declare thumbsKept: Promise<void>;

  /** What there is already: Map(page → address of its picture). */
  thumbsOf(): Promise<Map<number, string>> {
    const { visit, meta } = this;
    if (this.thumbVisit !== visit) {
      this.dropThumbs();
      this.thumbVisit = visit;
      const thumbs = new Map<number, string>();
      this.thumbs = thumbs;
      this.thumbsKept = getThumbs(meta.id).then((all) => {
        if (this.visit === visit) for (const [n, b] of all) if (!thumbs.has(n)) thumbs.set(n, URL.createObjectURL(b));
      });
    }
    const thumbs = this.thumbs!;
    return this.thumbsKept.then(() => thumbs);
  }

  dropThumbs(): void {
    for (const url of (this.thumbs || new Map<number, string>()).values()) URL.revokeObjectURL(url);
    this.thumbs = this.thumbVisit = null;
  }

  /** How high a small picture of page n is wanted; 0: there is one. */
  thumbSize(n: number): number {
    return this.thumbVisit === this.visit && this.thumbs?.has(n) ? 0 : HIGH;
  }

  /** A page has been drawn for reading: keep a small picture of it, if there's none. */
  async keepThumb(n: number, canvas: ThumbCanvas): Promise<void> {
    const { visit, meta } = this;
    if (this.thumbVisit === visit && this.thumbs?.has(n)) return;
    if (canvas.later) { // (a painter made one)
      const { thumb } = await canvas.later;
      const all = await this.thumbsOf();
      if (!thumb || this.visit !== visit || all.has(n)) return;
      all.set(n, URL.createObjectURL(thumb));
      putThumb(meta.id, n, thumb);
      return;
    }
    const small = document.createElement('canvas');
    small.height = HIGH;
    small.width = Math.round((HIGH * canvas.width) / canvas.height);
    const x = small.getContext('2d', { willReadFrequently: true }); // (or the whole page would go to the graphics chip for it)
    if (!x) return;
    x.imageSmoothingQuality = 'high';
    x.drawImage(canvas, 0, 0, small.width, small.height); // (at once: the large one is let go of)
    const all = await this.thumbsOf();
    if (this.visit !== visit || all.has(n)) return;
    const blob: Blob | null = await canvasToBlob(small, 'image/jpeg', 0.8);
    if (!blob || this.visit !== visit || all.has(n)) return;
    all.set(n, URL.createObjectURL(blob));
    putThumb(meta.id, n, blob);
  }

  /** The address of page n's small picture, made now if need be; null when it isn't wanted any more. */
  async thumb(n: number): Promise<string | null> {
    const { visit, meta } = this;
    const all = await this.thumbsOf();
    if (all.has(n)) return all.get(n) ?? null;
    if (this.visit !== visit || !this.doc) return null;
    try {
      const canvas: ThumbCanvas = await renderQueue.push({
        key: `${meta.id}:${n}:thumb`,
        thumb: true,
        priority: 40,
        run: async (lane: number) => {
          if (this.visit !== visit || !this.doc) throw new Error('stale');
          const W = Math.round((HIGH * this.d.Wp) / this.d.Hp);
          const painter = this.painters[lane] || this.painters[0];
          return (painter && (await painter.page({ n, W, H: HIGH, thumb: HIGH }))) || renderPageToCanvas(this.doc, n, W, HIGH);
        },
      });
      await this.keepThumb(n, canvas);
      return all.get(n) || null;
    } catch {
      return null;
    }
  }

  /** The list was scrolled on or closed: what isn't in view needn't be drawn. */
  forgetThumbs(keep: (n: number) => boolean = () => false): void {
    renderQueue.cancelWhere((j: ThumbQueueJob) => !!j.thumb && !keep(+j.key.split(':')[1]));
  }
}
