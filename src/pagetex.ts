// Page pictures on their way to the graphics chip. Handing over a whole one takes twice as long as a picture on the screen
// stands, and three.js does it the first time a leaf is drawn: just when it starts to turn. Here a page goes over ahead of
// time and in strips, a few milliseconds a frame, and what a page leafed past took up on the chip is used again.
//
// That is for the pages a painter has sent (painter.ts) and those kept from another time. One painted on the main thread is handed to three.js as it is: in
// Safari, and the finer ones for a closer look, which are to be there at once while nothing is moving.

import * as THREE from 'three';
import { canvasTexture } from './textures.ts';

const STRIP = 3e5; // pixels in one go (2–3 ms)
const SPARE = 3; // textures kept for the next pages

interface PageCanvas {
  width: number;
  height: number;
  data?: Uint8ClampedArray | null;
  inStrips?: boolean;
  getContext(contextId: '2d'): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
}

interface PageTextureData {
  gl: WebGLTexture | null;
  W: number;
  H: number;
  life: number;
}

interface PageTextureJob {
  data: Uint8ClampedArray | null;
  waited: () => boolean;
  there: (tex: THREE.Texture) => void;
  W: number;
  H: number;
  row: number;
  tex: THREE.Texture | null;
}

interface ThreeTextureProperties {
  __webglInit?: boolean;
  __webglTexture?: WebGLTexture | null;
}

export class PageTextures {
  renderer: THREE.WebGLRenderer;
  aniso: number;
  jobs: PageTextureJob[];
  spare: THREE.Texture[];
  life: number;

  constructor(renderer: THREE.WebGLRenderer, aniso: number) {
    this.renderer = renderer;
    this.aniso = aniso;
    this.jobs = [];
    this.spare = [];
    this.life = 0; // (textures from before the chip was taken away are gone)
  }

  /**
   * Bring a page over (its canvas, or the dots a painter has sent), then `there(texture)`; it is let go of. waited: () =>
   * whether someone is looking at the empty page.
   */
  send(canvas: PageCanvas, waited: () => boolean, there: (tex: THREE.Texture) => void): void {
    const { width: W, height: H } = canvas;
    const data = canvas.data || (canvas.inStrips && canvas.getContext('2d')!.getImageData(0, 0, W, H).data);
    if (data) {
      this.jobs.push({ data, waited, there, W, H, row: 0, tex: null });
      if (canvas.data) canvas.data = null;
      else canvas.width = canvas.height = 1;
      return;
    }
    const tex = canvasTexture(canvas as HTMLCanvasElement, { aniso: this.aniso });
    tex.onUpdate = () => {
      // the pixels live on the GPU now: free the canvas memory (matters on iPad)
      canvas.width = canvas.height = 1;
      (tex as { onUpdate: (() => void) | null }).onUpdate = null;
    };
    there(tex);
  }

  /** Once a frame: a little more of what's waiting. busy: something is moving. */
  step(busy: boolean): void {
    if (!this.jobs.length) return;
    const end = performance.now() + (busy ? 2 : 9);
    let job: PageTextureJob | null = null;
    do {
      job = this.jobs.find((j) => j.waited()) || this.jobs[0];
      if (!this.strip(job)) continue;
      this.jobs.splice(this.jobs.indexOf(job), 1);
      job.data = null;
      job.there(job.tex!);
    } while (this.jobs.length && (performance.now() < end || (job.waited() && performance.now() < end + 8)));
  }

  /** The next strip of a page; true once all of it is there. */
  strip(job: PageTextureJob): boolean {
    const { renderer } = this;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const { W, H } = job;
    if (!job.tex) job.tex = this.take(W, H);
    const meta = job.tex.userData as PageTextureData;
    renderer.state.bindTexture(gl.TEXTURE_2D, meta.gl);
    if (job.row >= H) {
      gl.generateMipmap(gl.TEXTURE_2D);
      return true;
    }
    const h = Math.min(H - job.row, Math.max(16, Math.round(STRIP / W)));
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    // (a texture's rows are counted from the bottom)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, H - job.row - h, W, h, gl.RGBA, gl.UNSIGNED_BYTE, job.data!, job.row * W * 4);
    job.row += h;
    return false;
  }

  /** A texture of that size, new or used before, as three.js takes one that is already filled. */
  take(W: number, H: number): THREE.Texture {
    const at = this.spare.findIndex((t) => {
      const meta = t.userData as PageTextureData;
      return meta.W === W && meta.H === H;
    });
    if (at >= 0) return this.spare.splice(at, 1)[0];
    const { renderer } = this;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const own = gl.createTexture();
    renderer.state.bindTexture(gl.TEXTURE_2D, own);
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(W, H))) + 1, gl.SRGB8_ALPHA8, W, H);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const fine = gl.getExtension('EXT_texture_filter_anisotropic');
    if (fine && this.aniso > 1) gl.texParameterf(gl.TEXTURE_2D, fine.TEXTURE_MAX_ANISOTROPY_EXT, this.aniso);
    const tex = new THREE.Texture();
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData = { gl: own, W, H, life: this.life } satisfies PageTextureData;
    const known = renderer.properties.get(tex) as ThreeTextureProperties;
    known.__webglInit = true;
    known.__webglTexture = own;
    tex.dispose = () => this.give(tex);
    return tex;
  }

  /** Done with: kept for another page, if there's room. */
  give(tex: THREE.Texture): void {
    const meta = tex.userData as PageTextureData;
    if (this.spare.includes(tex) || meta.life !== this.life) return;
    this.spare.push(tex);
    if (this.spare.length > SPARE) this.free(this.spare.shift()!);
  }

  free(tex: THREE.Texture): void {
    const meta = tex.userData as PageTextureData;
    this.renderer.getContext().deleteTexture(meta.gl);
    this.renderer.properties.remove(tex);
    meta.life = -1;
  }

  /** What's on its way isn't wanted any more. */
  drop(): void {
    for (const { tex } of this.jobs.splice(0)) if (tex) this.give(tex);
  }

  /** The book is closed. */
  clear(): void {
    this.drop();
    for (const tex of this.spare.splice(0)) this.free(tex);
  }

  /** The graphics chip was taken away and has come back empty. */
  restore(): void {
    this.life++;
    this.spare.length = 0;
    for (const job of this.jobs) {
      job.tex = null;
      job.row = 0;
    }
  }
}
