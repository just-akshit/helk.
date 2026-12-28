// The room: what light you read by, the wall, the board the books stand on.
import { ICON, nameIt } from './icons.ts';
import { DIM, LIGHTS } from './lighting.ts';
import { PLANK_STYLES } from './shelfdeco.ts';
import { WALLS } from './palette.ts';
import { themePalette } from './textures.ts';
import { $, choose, fill, slider } from './ui-common.ts';
import { BOARD_TILES, LIGHT_TILES, tile } from './ui-pictures.ts';
import type { BookMeta } from './types.ts';

type Range = readonly [number, number];

interface LightDef {
  readonly label: string;
  readonly brightness: Range;
  readonly warmth?: Range;
  readonly time?: Range;
  readonly liveliness?: Range;
  readonly timer?: boolean;
}

interface LightSettings {
  readonly clock?: boolean;
  readonly time: number;
  readonly [key: string]: number | boolean | undefined;
}

interface LightingState {
  choice: string;
  room: string | null;
  daylight: number;
  dark: boolean;
  readonly candleLit: { readonly remaining: number } | null;
  isOn(id: string): boolean;
  setChoice(id: string): void;
  snuffCandle(): void;
  lightCandle(minutes: number): void;
  addCandleTime(minutes: number): void;
  toggle(id: string, on: boolean): void;
  set(id: string, key: string, value: number | boolean): void;
  settings(id: string): LightSettings;
  sideOf(id: string): number;
}

interface RoomApp {
  readonly lighting: LightingState;
  readonly theme: string;
  readonly plank: string;
  readonly shelf: unknown;
  readonly reader: unknown;
  setWall(key: string): void;
  setArrangement(patch: { plank: string }): void;
  currentMeta(): BookMeta | null;
}

const LIGHT_DEFS = LIGHTS as unknown as Record<string, LightDef>;
const CANDLE_KEY = 'folio.candle.min';
const MINUTES: readonly number[] = [10, 15, 25, 45];
// what the brightness and the liveliness of a light are called: its wick, its flames …
const BRIGHT: Record<string, string> = { candle: 'Brightness', oil: 'Wick', desk: 'Dimmer', fire: 'Fire', sun: 'Sun', rain: 'Daylight' };
const LIVELY: Record<string, string> = { candle: 'Flicker', oil: 'Flicker', fire: 'Flames', sun: 'Breeze', rain: 'Rain' };
const DAYLONG = 'linear-gradient(90deg,#f3a77c,#ffe9c4 22%,#fffdf4 46%,#ffe6ae 70%,#ff9c55 88%,#b8567a)';

/** A black body's colour at T kelvin, roughly (for the warmth slider's track). */
function glow(T: number): string {
  const t = T / 100;
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * Math.pow(t - 60, -0.0755);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332);
  return `rgb(${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v)))).join(',')})`;
}

export class RoomUI {
  declare app: RoomApp;
  declare rowsFor: string | null | undefined;
  declare pop: (id: string, force?: boolean) => boolean;
  declare placePop: () => void;

  initRoom(): void {
    const L = (): LightingState => this.app.lighting;
    $('light-btn')?.addEventListener('click', () => this.toggleLightPop());
    const lpLights = $('lp-lights');
    if (lpLights) {
      lpLights.innerHTML = LIGHT_TILES.map((id, k) => `<button type="button" class="pic" data-light="${id}" aria-pressed="false" aria-label="${LIGHT_DEFS[id].label}" title="${LIGHT_DEFS[id].label}" style="${tile('lights', k, LIGHT_TILES.length)}"></button>`).join('');
      // a tap lights it, one more puts it out; a tap on one that burns while another's settings show brings up its own
      lpLights.addEventListener('click', (e: MouseEvent) => {
        const b = (e.target as Element | null)?.closest<HTMLElement>('[data-light]');
        if (!b?.dataset.light) return;
        const id = b.dataset.light;
        const out = L().isOn(id) && L().choice === id;
        L().setChoice(id);
        if (LIGHT_DEFS[id].timer) {
          if (out) L().snuffCandle();
          else if (!L().candleLit) L().lightCandle(this.minutes);
        } else L().toggle(id, !out);
        this.syncLight(L());
      });
    }
    const more = $('lp-more');
    more?.addEventListener('input', (e: Event) => {
      const target = e.target as HTMLInputElement | null;
      const k = target?.dataset.k;
      if (!target || !k) return;
      L().set(L().choice, k, parseFloat(target.value));
      fill(target);
      this.syncTime();
    });
    more?.addEventListener('click', (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest<HTMLElement>('button');
      if (!b) return;
      const id = L().choice;
      if (b.dataset.side) L().set(id, 'side', parseInt(b.dataset.side, 10));
      if (b.dataset.min) {
        this.minutes = parseInt(b.dataset.min, 10);
        L().lightCandle(this.minutes);
      }
      if (b.dataset.more) L().addCandleTime(5);
      if (b.dataset.clock) L().set(id, 'clock', !L().settings(id).clock);
      this.lightRows(true);
    });

    $('lp-day')?.addEventListener('input', (e: Event) => {
      const target = e.target as HTMLInputElement | null;
      if (!target) return;
      L().daylight = parseFloat(target.value);
      fill(target);
    });
    $('lp-dark')?.addEventListener('click', () => {
      L().dark = !L().dark;
      this.syncLight(L());
    });

    const lpWall = $('lp-wall');
    if (lpWall) {
      lpWall.innerHTML = WALLS.map((w) => `<button type="button" class="dot" role="radio" data-wall="${w.key}" aria-label="${w.label}" title="${w.label}"></button>`).join('');
      lpWall.addEventListener('click', (e: MouseEvent) => {
        const b = (e.target as Element | null)?.closest<HTMLElement>('[data-wall]');
        if (b?.dataset.wall) this.app.setWall(b.dataset.wall);
      });
    }
    const lpBoard = $('lp-board');
    if (lpBoard) {
      lpBoard.innerHTML = BOARD_TILES.map((k, i) => {
        const label = PLANK_STYLES.find((p) => p.key === k)?.label ?? k;
        return `<button type="button" class="pic" role="radio" data-board="${k}" aria-label="${label}" title="${label}" style="${tile('boards', i, BOARD_TILES.length)}"></button>`;
      }).join('');
      lpBoard.addEventListener('click', (e: MouseEvent) => {
        const b = (e.target as Element | null)?.closest<HTMLElement>('[data-board]');
        if (!b?.dataset.board) return;
        this.app.setArrangement({ plank: b.dataset.board });
        this.syncRoom();
      });
    }
    $('light-pop')?.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key !== 'Escape') e.stopPropagation();
    });
  }

  get minutes(): number {
    let m = 25;
    try {
      m = parseInt(localStorage.getItem(CANDLE_KEY) ?? '', 10);
    } catch {
      /* not remembered */
    }
    return MINUTES.includes(m) ? m : 25;
  }
  set minutes(m: number) {
    try {
      localStorage.setItem(CANDLE_KEY, String(m));
    } catch {
      /* not remembered */
    }
  }

  toggleLightPop(force?: boolean): void {
    if (!this.pop('light-pop', force)) return;
    const L = this.app.lighting;
    if (!L.isOn(L.choice) && (L.room || L.candleLit)) L.setChoice(L.room || 'candle');
    this.syncRoom();
    this.lightRows(true);
    this.syncLight(L);
  }

  /** The settings of the light that burns: what that real source can do, and no more. */
  lightRows(anew = false): void {
    const L = this.app.lighting;
    const id = L.isOn(L.choice) ? L.choice : null;
    if (!anew && this.rowsFor === id) return;
    this.rowsFor = id;
    const box = $('lp-more');
    const lpDay = $('lp-day');
    // (no light on: the day's own; one that is has its brightness among its settings)
    if (lpDay) lpDay.innerHTML = id ? '' : slider({ k: 'day', min: DIM[0], max: DIM[1], step: 0.02, value: L.daylight, name: 'Daylight', from: 'dim', to: 'bright' });
    if (!id || !box) {
      if (box) box.textContent = '';
      this.placePop();
      return;
    }
    const D = LIGHT_DEFS[id];
    const s = L.settings(id);
    const range = (k: string, [min, max]: Range, step: number, more: { name: string; from?: string; to?: string; style?: string }): string =>
      slider({ k, min, max, step, value: Number(s[k]), ...more });
    const side = L.sideOf(id);
    const seg = (b: string): string => `<button type="button" role="radio" ${b}</button>`;
    box.innerHTML = [
      range('brightness', D.brightness, 0.05, { name: BRIGHT[id], from: 'dim', to: 'bright' }),
      D.warmth ? range('warmth', D.warmth, 25, { name: 'Warmth', from: '<svg></svg>', to: '<svg></svg>', style: `--tr:linear-gradient(90deg,${glow(D.warmth[0])},color-mix(in srgb,${glow(D.warmth[1])},#fff 45%))` }) : '',
      D.time
        ? `<div class="sl"><button type="button" class="ib" data-clock="1" aria-pressed="${!!s.clock}" aria-label="Follow the clock" title="Follow the clock">${ICON.clock}</button>${slider({ k: 'time', min: D.time[0], max: D.time[1], step: 0.25, value: s.time, name: 'Time of day', style: `--tr:${DAYLONG}` })
            .replace(/^<div class="sl">/, '')
            .replace(/<\/div>$/, '')}<span id="lp-time"></span></div>`
        : '',
      D.liveliness ? range('liveliness', D.liveliness, 0.05, { name: LIVELY[id], from: 'calm', to: 'lively' }) : '',
      D.timer
        ? `<div class="line"><div class="seg" role="radiogroup" aria-label="Minutes" style="flex:1">${MINUTES.map((m) => seg(`data-min="${m}" aria-checked="${m === this.minutes}" aria-label="${m} minutes">${m}`)).join('')}</div><span id="lp-left" class="quiet" style="font-size:16px;font-variant-numeric:tabular-nums"></span><button type="button" class="btn" data-more="5" aria-label="Five more minutes" style="padding:0 14px">+5</button></div>`
        : '',
      `<div class="line" style="margin-top:4px"><div class="seg" role="radiogroup" aria-label="Side" style="width:112px">${seg(`data-side="-1" aria-checked="${side < 0}" aria-label="On the left" title="On the left">${ICON.lampLeft}`)}${seg(`data-side="1" aria-checked="${side > 0}" aria-label="On the right" title="On the right">${ICON.lampRight}`)}</div></div>`,
    ].join('');
    this.syncTime();
    this.placePop();
  }

  syncTime(): void {
    const L = this.app.lighting;
    const out = $('lp-time');
    if (out) {
      const s = L.settings(L.choice);
      const now = new Date();
      const h = s.clock ? now.getHours() + now.getMinutes() / 60 : s.time;
      out.textContent = `${Math.floor(h)}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
      const timeInput = $('lp-more')?.querySelector<HTMLInputElement>('[data-k="time"]');
      if (timeInput) timeInput.disabled = !!s.clock;
    }
    const left = $('lp-left');
    if (left && L.candleLit) {
      const t = L.candleLit.remaining;
      left.textContent = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    }
  }

  /** The bar's lamp and what is open under it (twice a second while the candle burns). */
  syncLight(L: LightingState | null | undefined): void {
    if (!L) return;
    const c = L.candleLit;
    const b = $('light-btn');
    if (b) b.dataset.on = String(!!(L.room || c));
    const m = c ? Math.ceil(c.remaining / 60) : 0;
    const lightTime = $('light-time');
    if (lightTime) lightTime.textContent = c ? `${m}′` : '';
    if (b) nameIt(b, ['Light and room', L.room && LIGHT_DEFS[L.room].label, c && `candle, ${m} minutes left`].filter(Boolean).join(': '));
    const pop = $('light-pop');
    if (!pop || pop.hidden) return;
    const lpLights = $('lp-lights');
    if (lpLights) {
      for (const t of Array.from(lpLights.children)) {
        const el = t as HTMLElement;
        el.setAttribute('aria-pressed', String(L.isOn(el.dataset.light ?? '')));
      }
    }
    $('lp-dark')?.setAttribute('aria-pressed', String(L.dark));
    this.lightRows();
    this.syncTime();
  }

  syncRoom(): void {
    const app = this.app;
    const lpWall = $('lp-wall');
    const lpBoard = $('lp-board');
    if (lpWall) choose(lpWall, 'wall', app.theme);
    if (lpBoard) choose(lpBoard, 'board', app.plank);
    if (!lpWall) return;
    const m = app.shelf && app.reader ? app.currentMeta() : null;
    for (const w of WALLS) {
      const dot = lpWall.querySelector<HTMLElement>(`[data-wall="${w.key}"]`);
      if (dot) dot.style.background = w.bg || (m?.look ? themePalette(m.look as { cloth: string; accent?: string }).bg : '#3a4a3f');
    }
  }
}
