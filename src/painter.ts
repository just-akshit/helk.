// Someone else to paint the pages to come: a worker with the PDF open for itself (painter-worker.ts). Painting one takes the
// processor a tenth of a second or two, more for a scan, and on the main thread the book would stand still meanwhile. Only
// where that is needed (PAINTS_ITSELF); and where it doesn't work out, pages are painted here as they always were (pages.js).
import { PAINTS_ITSELF } from './pdfdoc.ts';

const LARGE = 150e6; // (it has the file in memory once more)

interface PainterMeta {
  turned?: boolean;
}

interface PainterMore {
  thumb?: Blob;
  whole?: Blob;
}

interface PainterPageRequest {
  n: number;
  W: number;
  H: number;
  press?: unknown;
  sample?: boolean;
  right?: boolean;
  thumb?: number;
  heavy?: number;
}

interface PainterPageResponse {
  width?: number;
  height?: number;
  data?: Uint8ClampedArray;
  typed?: unknown;
  took?: number;
  tone?: unknown;
  inner?: unknown;
  filtered?: boolean;
}

export interface PaintedPage extends PainterPageResponse {
  later: Promise<PainterMore>;
}

interface AskedJob {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  more: ((value: PainterMore) => void) | null;
}

interface WorkerResponse extends PainterPageResponse, PainterMore {
  id: number;
  more?: boolean;
  error?: string;
}

export class Painter {
  asked: Map<number, AskedJob>;
  count: number;
  worker: Worker | null;

  /** One for this book, or null. */
  static async hire(file: File, meta: PainterMeta): Promise<Painter | null> {
    if (!PAINTS_ITSELF || file.size > LARGE || typeof OffscreenCanvas === 'undefined') return null;
    let painter: Painter | null = null;
    try {
      painter = new Painter();
      await painter.ask('open', { file, turned: !!meta.turned });
      return painter;
    } catch (e) {
      console.warn('painter', e);
      if (painter) painter.leave();
      return null;
    }
  }

  constructor() {
    this.asked = new Map(); // number → { resolve, reject, more }
    this.count = 0;
    this.worker = new Worker(new URL('./painter-worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data: { id, more, error, ...out } }: MessageEvent<WorkerResponse>) => {
      const job = this.asked.get(id);
      if (!job) return;
      if (more) {
        this.asked.delete(id);
        return job.more!(out);
      }
      if (error || out.filtered || !job.more) this.asked.delete(id);
      if (error) job.reject(new Error(error));
      else job.resolve(out);
    };
    this.worker.onerror = (e: ErrorEvent) => {
      e.preventDefault();
      this.leave(new Error(e.message || 'painter'));
    };
  }

  ask<T = unknown>(what: string, how: object, more: ((value: PainterMore) => void) | null = null): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.worker) return reject(new Error('gone'));
      const id = ++this.count;
      this.asked.set(id, { resolve: resolve as (value: unknown) => void, reject, more });
      this.worker.postMessage({ id, what, ...how });
    });
  }

  /**
   * A page's picture: { width, height, data (RGBA), typed, took (ms), tone, inner, later: a promise of { thumb, whole } }; null
   * when it can't be painted there.
   */
  async page(how: PainterPageRequest): Promise<PaintedPage | null> {
    if (!this.worker) return null;
    let more!: (value: PainterMore) => void;
    const later = new Promise<PainterMore>((r) => (more = r));
    const out = await this.ask<PainterPageResponse>('page', how, more).catch((e) => (console.warn('painter', how.n, e), null));
    return out && !out.filtered ? { ...out, later } : null;
  }

  leave(why = new Error('gone')): void {
    if (this.worker) this.worker.terminate();
    this.worker = null;
    for (const { reject, more } of this.asked.values()) {
      reject(why);
      if (more) more({});
    }
    this.asked.clear();
  }
}
