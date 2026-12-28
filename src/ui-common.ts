// Small things every part of the interface uses.
import { ICON } from '../js/icons.js';

const ICONS = ICON as Record<string, string>;
const ESC_MAP: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export interface SliderOptions {
  k: string;
  min: number;
  max: number;
  step: number;
  value: number;
  name: string;
  from?: string;
  to?: string;
  cls?: string;
  style?: string;
}

export const $ = (id: string): HTMLElement | null => document.getElementById(id);

export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ESC_MAP[c]);

export const books = (n: number): string => `${n} ${n === 1 ? 'book' : 'books'}`;

/** A slider's track fills up to its value. */
export const fill = (r: HTMLInputElement): void => {
  const min = Number(r.min);
  const max = Number(r.max);
  r.style.setProperty('--v', ((Number(r.value) - min) / (max - min || 1)).toFixed(4));
};

/** A slider: the names of its ends (icons), its range, what it sets. */
export const slider = ({ k, min, max, step, value, name, from = '', to = '', cls = '', style = '' }: SliderOptions): string =>
  `<div class="sl">${ICONS[from] || from}<span class="tk ${cls}"><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${esc(name)}" title="${esc(name)}" style="--v:${((value - min) / (max - min || 1)).toFixed(4)};${style}"></span>${ICONS[to] || to}</div>`;

/** Tick one of a set. */
export const choose = (box: ParentNode, attr: string, key: string | number, state = 'aria-checked'): void => {
  box.querySelectorAll<HTMLElement>(`[data-${attr}]`).forEach((b) => b.setAttribute(state, String(b.dataset[attr] === String(key))));
};

/** Keys typed into a field are the field's; Enter leaves it (or does `enter`). */
export function typing(field: HTMLElement, enter: () => void = () => field.blur()): void {
  field.addEventListener('keydown', (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Enter') enter();
    if (e.key === 'Escape') field.blur();
  });
}

/** A field to search with, as it stands in a panel's head. */
export const field = (id: string, name: string, value = ''): string =>
  `<label class="find">${ICON.loupe}<input type="search" id="${id}" value="${esc(value)}" aria-label="${name}" placeholder="" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search"><span class="n" aria-live="polite"></span></label>`;
