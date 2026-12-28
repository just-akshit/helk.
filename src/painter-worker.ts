// Paints a PDF's pages in a thread of its own, so that the one which moves the book never waits for a page (painter.ts asks
// for them). pdf.js wants a document for two things: its typefaces, which a worker has too, and filters, which it hasn't: a
// page that needs one (a see-through picture with a mask of greys) is handed back, to be painted on the main thread.
import { canvasToBlob, innerMargin, marginTone, openBookPdf, ownWorker, renderPageToCanvas } from './pdfdoc.ts';
import { makeCanvas } from './press.ts';

interface OpenPayload {
  file: File;
  turned: boolean;
}

interface PagePayload {
  n: number;
  W: number;
  H: number;
  press?: unknown;
  sample?: boolean;
  right?: boolean;
  thumb?: number;
  heavy?: number;
}

interface PageResult {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  typed?: unknown;
  took: number;
  tone?: unknown;
  inner?: unknown;
}

interface FilteredResult {
  filtered: true;
}

interface PageMore {
  id: number;
  more: true;
  thumb?: Blob;
  whole?: Blob;
}

interface PaintedCanvas extends OffscreenCanvas {
  typed?: unknown;
}

type WorkerRequest =
  | ({ id: number; what: 'open' } & OpenPayload)
  | ({ id: number; what: 'page' } & PagePayload);

const scope = self as unknown as DedicatedWorkerGlobalScope;

let doc: unknown = null;
let filtered = false;
const none = (): string => ((filtered = true), 'none');
class Filters {
  addFilter = (maps: unknown): string => (maps ? none() : 'none');
  addHCMFilter = none;
  addAlphaFilter = none;
  addLuminosityFilter = none;
  addHighlightHCMFilter = none;
  destroy(): void {}
}
const ownerDocument = { fonts: scope.fonts, createElement: () => makeCanvas(1, 1) };

const renderPage = renderPageToCanvas as (
  doc: unknown,
  pageNum: number,
  boxW: number,
  boxH: number,
  opts?: { background?: string; press?: unknown },
) => Promise<PaintedCanvas>;

const jobs = {
  async open({ file, turned }: OpenPayload): Promise<[Record<string, never>]> {
    doc = await openBookPdf(await file.arrayBuffer(), { turned }, { ownerDocument, worker: ownWorker(), FilterFactory: Filters, useWorkerFetch: true });
    return [{}];
  },

  /** sample: also what the page says about its book; right: it lies on the right; thumb: how high a small picture; keep: … and one of it as it is */
  async page({ n, W, H, press, sample, right, thumb, heavy }: PagePayload, id: number): Promise<[PageResult | FilteredResult, Transferable[]?] | [FilteredResult]> {
    const t = performance.now();
    filtered = false;
    const canvas = await renderPage(doc, n, W, H, { press });
    if (filtered) return [{ filtered }];
    const ctx = canvas.getContext('2d')!;
    const { data } = ctx.getImageData(0, 0, W, H);
    const took = performance.now() - t;
    const out: PageResult = { width: W, height: H, data, typed: canvas.typed, took };
    if (sample) {
      out.tone = marginTone(canvas);
      out.inner = innerMargin(canvas, right);
    }
    // (its small picture, and the one to be kept, aren't waited for)
    setTimeout(async () => {
      const more: PageMore = { id, more: true };
      try {
        if (thumb) {
          const small = makeCanvas(Math.round((thumb * W) / H), thumb) as OffscreenCanvas;
          const x = small.getContext('2d', { willReadFrequently: true })!;
          x.imageSmoothingQuality = 'high';
          x.drawImage(canvas, 0, 0, small.width, thumb);
          more.thumb = await canvasToBlob(small, 'image/jpeg', 0.8);
        }
        if (heavy && took > heavy) more.whole = await canvasToBlob(canvas, 'image/jpeg', 0.93);
      } catch {}
      canvas.width = canvas.height = 1;
      scope.postMessage(more);
    });
    return [out, [data.buffer]];
  },
};

scope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, what } = event.data;
  try {
    const [out, over = []] =
      what === 'open'
        ? await jobs.open(event.data)
        : await jobs.page(event.data, id);
    scope.postMessage({ id, ...out }, over);
  } catch (e) {
    const err = e as { stack?: unknown } | null | undefined;
    scope.postMessage({ id, error: String((err && err.stack) || e) });
  }
};
