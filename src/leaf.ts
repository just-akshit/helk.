// One leaf of the open book: its two printed sides, lying on a stack or in the air (airleaf.js draws it, bookmats.js
// is its paper). The reader keeps a few and hands them out to whichever leaves can be seen.

import type * as THREE from 'three';
import { LeafMesh } from './airleaf.ts';
import { blankWhite, clearInk, leafUniforms, makePageMaterials } from './bookmats.ts';
import { BEND_FULL, CLEAN } from './years.ts';

// Whatever covers other things is drawn before them: leaves in the air, then the pages, then the block and the boards
// (0). What is hidden then costs nothing; the other way round a big screen would draw nearly everything twice.
const PAGE = -20;

export interface LeafUniforms {
  mapFront: THREE.IUniform<THREE.Texture>;
  mapBack: THREE.IUniform<THREE.Texture>;
  inkFront: THREE.IUniform<THREE.Texture>;
  inkBack: THREE.IUniform<THREE.Texture>;
  paperSeed: THREE.IUniform<THREE.Vector2>;
  laid2: THREE.IUniform<THREE.Vector3>;
  tStain: THREE.IUniform<THREE.Texture>;
  tBend: THREE.IUniform<THREE.Texture>;
  bendAt: THREE.IUniform<THREE.Vector4>;
  bendK: THREE.IUniform<number>;
  chart: THREE.IUniform<number>;
  leafTint: THREE.IUniform<THREE.Color>;
  hairSide: THREE.IUniform<number>;
}

export interface LeafPaper {
  cockle: { texture: THREE.Texture };
}

export interface LeafPast {
  stain: { texture: THREE.Texture };
  bend: { texture: THREE.Texture };
  W: number;
  H: number;
}

export interface LeafRestState {
  key: string;
}

const LeafMeshBase = LeafMesh as new (rest: THREE.Material[], air: THREE.Material[]) => {
  mesh: THREE.Mesh;
  lie(rest: LeafRestState, sd: number, H: number): void;
  paste(rest: LeafRestState, sd: number, H: number, over: number): void;
};

/** How far off a sheet was laid (−1 … 1, mostly little): the same for a leaf every time. */
function off(k: number, n: number): number {
  const r = (m: number): number => {
    let h = Math.imul((k + 1) * 31 + m, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
  };
  return r(2 * n) + r(2 * n + 1) - 1;
}

export class Leaf extends LeafMeshBase {
  u: LeafUniforms;
  paper: LeafPaper;
  past: LeafPast | null;
  k: number | null;
  side: number;
  key: string;

  constructor(paper: LeafPaper) {
    const u: LeafUniforms = leafUniforms();
    const { rest, air }: { rest: THREE.Material[]; air: THREE.Material[] } = makePageMaterials(paper, u);
    super(rest, air);
    this.u = u;
    this.paper = paper;
    this.past = null; // what years and hands left on it (years.js), if anything
    this.k = null; // which leaf of the book (leaves.js says which pages those are); −1: what is pasted inside the front board
    this.side = 0; // lying on the right (0) or the left (1); −1 in the air
    this.key = ''; // how it lies now (so it's laid down again only when the stack under it changes)
  }

  get resting(): boolean {
    return this.side >= 0;
  }

  /** Its place on the paper roll, so no two sheets look alike. */
  become(k: number): void {
    this.k = k;
    this.key = '';
    this.u.paperSeed.value.set((k * 0.6180339) % 1, (k * 0.4142136 + 0.37) % 1);
    this.u.laid2.value.set(off(k, 1), off(k, 2), off(k, 3));
    this.u.hairSide.value = k % 2; // (hair faces hair, flesh faces flesh)
  }

  setPages(
    front: THREE.Texture | null | undefined,
    back: THREE.Texture | null | undefined,
    inkFront: THREE.Texture | null | undefined,
    inkBack: THREE.Texture | null | undefined,
  ): void {
    const { u } = this;
    u.mapFront.value = front || blankWhite;
    u.mapBack.value = back || blankWhite;
    u.inkFront.value = inkFront || clearInk;
    u.inkBack.value = inkBack || clearInk;
  }

  /** What years and hands left on it; null: nothing, and it only waves a little (`cockle`: how much). */
  setPast(past: LeafPast | null, cockle = 0): void {
    const { u } = this;
    const s = u.paperSeed.value;
    this.past = past;
    u.tStain.value = past ? past.stain.texture : CLEAN;
    u.tBend.value = past ? past.bend.texture : this.paper.cockle.texture;
    if (past) u.bendAt.value.set(1 / past.W, 1 / past.H, 0, 0);
    else u.bendAt.value.set(1 / 19, 1 / 19, s.y, s.x);
    u.bendK.value = past ? BEND_FULL : 0.72 * cockle;
  }

  /** Lie on a side of the block. */
  rest(rest: LeafRestState, sd: number, H: number): void {
    const key = `${rest.key}|${sd}`;
    if (key === this.key) return;
    this.key = key;
    this.side = sd;
    this.mesh.renderOrder = PAGE;
    this.lie(rest, sd, H);
  }

  /** Lie on the board itself, pasted down over all of it that the cloth leaves free: H high, `over` wider than a page. */
  stick(rest: LeafRestState, sd: number, H: number, over: number): void {
    if (rest.key === this.key) return;
    this.key = rest.key;
    this.side = sd;
    this.mesh.renderOrder = PAGE;
    this.paste(rest, sd, H, over);
  }

  /** In the air: `chart` its place among the leaves in the air (0 nearest the right-hand side), `order` when it's drawn. */
  fly(chart: number, order: number): void {
    this.key = '';
    this.side = -1;
    this.u.chart.value = 2 + 2 * chart;
    this.mesh.renderOrder = PAGE - 1 - order;
  }
}
