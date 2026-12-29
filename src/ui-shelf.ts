// Adding books, and how they stand: grouped, in which order, on which of your own shelves.
import { ICON, nameIt } from './icons.ts';
import { GROUPS, ORDERS } from './arrange.ts';
import { collectAllTags, matchSmartShelf, SMART_SHELVES, type SmartShelfKey } from './tags.ts';
import { $, choose, esc, typing } from './ui-common.ts';
import type { BookMeta, Shelf } from './types.ts';

interface ArrangeOption {
  readonly key: string;
  readonly label: string;
}

interface ShelfRow {
  readonly shelfId?: string;
  readonly label?: string;
}

interface ShelfApp {
  readonly group: string;
  readonly sort: string;
  readonly reverse: boolean;
  readonly shelves: readonly Shelf[];
  readonly metas: readonly BookMeta[];
  readonly marks?: Map<string, number>;
  readonly shelf: {
    readonly rows: readonly ShelfRow[];
    goToRow(index: number): void;
  };
  pickFiles(): void;
  pickFolder(): void;
  setArrangement(patch: { group?: string; order?: string; reverse?: boolean }): void;
  createShelf(name: string): void;
  moveShelf(id: string, delta: number): void;
}

export class ShelfUI {
  declare app: ShelfApp;
  declare reading: boolean;
  declare pop: (id: string, force?: boolean) => boolean;
  declare placePop: () => void;
  declare openCatalogue: () => void;
  declare closePopovers: () => void;
  declare openShelfPanel: (row: ShelfRow) => void;

  initShelf(): void {
    const app = this.app;
    const files = (): void => {
      this.toggleAddMenu(false);
      app.pickFiles();
    };
    const folder = (): void => {
      this.toggleAddMenu(false);
      app.pickFolder();
    };
    $('add-btn')?.addEventListener('click', () => this.toggleAddMenu());
    $('add-files')?.addEventListener('click', files);
    $('add-folder-btn')?.addEventListener('click', folder);
    $('add-catalogue')?.addEventListener('click', () => this.openCatalogue());
    $('empty-catalogue')?.addEventListener('click', () => this.openCatalogue());
    $('empty-add')?.addEventListener('click', files);
    $('empty-folder')?.addEventListener('click', folder);

    $('sort-btn')?.addEventListener('click', () => this.toggleArrangePop());
    const menu = (box: HTMLElement | null, list: readonly ArrangeOption[], attr: string): void => {
      box?.insertAdjacentHTML(
        'beforeend',
        list.map((o) => `<button type="button" role="radio" data-${attr}="${o.key}">${ICON.check}<span>${esc(o.label)}</span></button>`).join(''),
      );
    };
    menu($('ap-group'), GROUPS, 'group');
    menu($('ap-order'), ORDERS, 'order');
    $('ap-group')?.addEventListener('click', (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest<HTMLElement>('[data-group]');
      if (!b) return;
      app.setArrangement({ group: b.dataset.group });
      this.syncArrangePop();
    });
    // the order: tap it once more to turn it round
    $('ap-order')?.addEventListener('click', (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest<HTMLElement>('[data-order]');
      if (!b) return;
      app.setArrangement(b.dataset.order === app.sort ? { reverse: !app.reverse } : { order: b.dataset.order, reverse: false });
      this.syncArrangePop();
    });
  }

  toggleAddMenu(force?: boolean): void {
    if (this.pop('add-menu', force)) this.placePop();
  }

  setSortLabel(label: string): void {
    const btn = $('sort-btn');
    if (btn) nameIt(btn, `Arrange the shelf: ${label.toLowerCase()}`);
  }

  toggleArrangePop(force?: boolean): void {
    if (this.reading && force !== false) return;
    if (!this.pop('arrange-pop', force)) return;
    this.syncArrangePop();
  }

  syncArrangePop(): void {
    const app = this.app;
    const apGroup = $('ap-group');
    const apOrder = $('ap-order');
    if (apGroup) choose(apGroup, 'group', app.group);
    if (apOrder) {
      choose(apOrder, 'order', app.sort);
      for (const b of apOrder.querySelectorAll<HTMLElement>('[data-order]')) {
        const on = b.dataset.order === app.sort;
        const svg = b.querySelector('svg');
        if (svg) svg.outerHTML = on && app.sort !== 'manual' ? ICON[app.reverse ? 'up' : 'down'] : ICON.check;
        nameIt(b, on && app.sort !== 'manual' ? `${b.textContent}${app.reverse ? ', reversed' : ''}: tap to turn round` : b.textContent ?? '');
      }
    }
    const box = $('ap-shelves');
    if (box) {
      box.hidden = app.group !== 'shelves';
      if (!box.hidden) {
        box.innerHTML = `<ul class="rows" style="margin:0">${app.shelves
          .map(
            (s, i) => `<li class="line" style="gap:0"><button type="button" data-shelf="${esc(s.id)}"><span>${esc(s.name)}</span><span class="n">${app.metas.filter((m) => m.shelf === s.id).length}</span></button>
              <button type="button" class="ib" style="width:42px" data-up="${esc(s.id)}" aria-label="${esc(s.name)}: up"${i ? '' : ' disabled'}>${ICON.up}</button><button type="button" class="ib" style="width:42px" data-down="${esc(s.id)}" aria-label="${esc(s.name)}: down"${i < app.shelves.length - 1 ? '' : ' disabled'}>${ICON.down}</button></li>`,
          )
          .join('')}</ul><div class="card with"><input id="ap-new-shelf" placeholder="New shelf" aria-label="Name of a new shelf" autocomplete="off" enterkeyhint="done"><button type="button" class="ib" data-add aria-label="Make the shelf">${ICON.plus}</button></div>`;
        const input = $('ap-new-shelf') as HTMLInputElement | null;
        const add = (): void => {
          if (!input) return;
          const name = input.value.trim();
          if (!name) return input.focus();
          app.createShelf(name);
          this.syncArrangePop();
        };
        if (input) typing(input, add);
        box.querySelector('[data-add]')?.addEventListener('click', add);
        box.querySelector('ul')?.addEventListener('click', (e: MouseEvent) => {
          const b = (e.target as Element | null)?.closest<HTMLButtonElement>('button');
          if (!b) return;
          const { shelf, up, down } = b.dataset;
          if (up || down) {
            app.moveShelf((up || down)!, up ? -1 : 1);
            this.syncArrangePop();
            return;
          }
          const s = app.shelves.find((x) => x.id === shelf);
          const ri = app.shelf.rows.findIndex((r) => r.shelfId === shelf);
          this.closePopovers();
          if (ri >= 0) app.shelf.goToRow(ri);
          if (app.shelf.rows[ri] || s) this.openShelfPanel(app.shelf.rows[ri] || { shelfId: s!.id, label: s!.name });
        });
      }
    }
    this.syncSmartSummary();
    this.placePop();
  }

  private syncSmartSummary(): void {
    const app = this.app;
    const pop = $('arrange-pop');
    const anchor = $('ap-shelves');
    if (!pop || !anchor) return;
    let smart = $('ap-smart');
    if (!smart) {
      smart = document.createElement('div');
      smart.id = 'ap-smart';
      smart.style.cssText = 'margin-top:8px;padding-top:6px;border-top:0.5px solid var(--line)';
      anchor.insertAdjacentElement('afterend', smart);
      smart.addEventListener('click', (e: MouseEvent) => {
        const smartBtn = (e.target as Element | null)?.closest<HTMLButtonElement>('[data-smart]');
        if (smartBtn) {
          const key = smartBtn.dataset.smart as SmartShelfKey;
          if (key === 'recent') app.setArrangement({ order: 'recent', reverse: false });
          else if (key === 'annotated') app.setArrangement({ order: 'marked', reverse: false });
          else app.setArrangement({ group: 'status' });
          this.closePopovers();
          return;
        }
        const tagBtn = (e.target as Element | null)?.closest<HTMLButtonElement>('[data-tag]');
        if (tagBtn) {
          app.setArrangement({ group: 'tag' });
          this.closePopovers();
        }
      });
    }
    const now = Date.now();
    const markCounts = app.marks ?? new Map<string, number>();
    const smartRows = SMART_SHELVES.map((s) => {
      const count = app.metas.filter((m) => matchSmartShelf(s.key, m, undefined, markCounts, now)).length;
      return `<li><button type="button" data-smart="${s.key}"><span>${esc(s.label)}</span><span class="n">${count}</span></button></li>`;
    }).join('');
    const tags = collectAllTags(app.metas);
    const tagBlock = tags.length
      ? `<h3 style="margin:8px 10px 2px;font-size:13px;font-weight:400;color:var(--text2)">Tags</h3><ul class="rows" style="margin:0">${tags
          .map((t) => `<li><button type="button" data-tag="${esc(t.tag)}"><span>#${esc(t.tag)}</span><span class="n">${t.count}</span></button></li>`)
          .join('')}</ul>`
      : '';
    smart.innerHTML = `<h3 style="margin:2px 10px 2px;font-size:13px;font-weight:400;color:var(--text2)">Smart shelves</h3><ul class="rows" style="margin:0">${smartRows}</ul>${tagBlock}`;
  }
}
