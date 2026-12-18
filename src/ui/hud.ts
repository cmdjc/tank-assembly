import type { Finish } from './lastChance';
import { controlsHelp, gunStatusText, type CompRow } from './hudModel';

const CSS = `
.hud { position:absolute; inset:0; pointer-events:none; font:13px sans-serif; color:#f2f2f2; text-shadow:0 0 3px #000; }
.hud-top { position:absolute; top:10px; left:10px; width:250px; }
.hud-bar { position:relative; height:14px; background:rgba(0,0,0,.55); border:1px solid #888; border-radius:3px; overflow:hidden; margin:2px 0 7px; }
.hud-bar > div { height:100%; background:#e0b030; width:100%; }
.hud-bar.ready > div { background:#5fbf4f; }
.hud-bar.off > div { background:#555; }
.hud-gun { font-size:12px; }
.hud-right { position:absolute; top:10px; right:12px; text-align:right; }
.hud-enemies { font-size:18px; font-weight:bold; }
.hud-speed { font-size:15px; margin-top:4px; }
.hud-optics { font-size:13px; margin-top:4px; white-space:pre; }
.hud-smoke { font-size:13px; margin-top:4px; }
.hud-noise { font-size:13px; margin-top:4px; }
.hud-comps { position:absolute; left:10px; bottom:10px; width:250px; background:rgba(0,0,0,.5); padding:6px 8px; border-radius:4px; }
.hud-comp { display:flex; align-items:center; gap:6px; margin:2px 0; font-size:12px; }
.hud-comp .n { flex:1; white-space:nowrap; }
.hud-comp .d { color:#cdd; min-width:72px; text-align:right; }
.hud-comp .s { min-width:62px; text-align:center; border-radius:3px; padding:0 4px; font-size:11px; color:#fff; text-shadow:none; }
.hud-comp.ok .s { background:#3f8a3f; }
.hud-comp.damaged .s { background:#b8860b; }
.hud-comp.destroyed .s { background:#a33; }
.hud-comp.destroyed .n { text-decoration:line-through; color:#c88; }
.hud-feed { position:absolute; right:12px; bottom:40px; width:300px; text-align:right; }
.hud-feed div { margin:2px 0; padding:2px 8px; background:rgba(0,0,0,.5); border-radius:3px; border-right:3px solid #888; }
.hud-feed .dealt { border-right-color:#7fe07f; }
.hud-feed .taken { border-right-color:#ff7a6a; }
.hud-status { position:absolute; left:50%; top:46px; transform:translateX(-50%); font-size:17px; font-weight:bold; color:#ffb070; text-align:center; }
.hud-help { position:absolute; left:270px; right:12px; bottom:10px; text-align:right; font-size:12px; color:#ccc; }
.hud-overlay { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; background:rgba(0,0,0,.55); pointer-events:auto; z-index:20; }
.hud-card { background:#252a31; border:1px solid #4a525c; border-radius:8px; padding:24px 32px; min-width:300px; text-align:center; color:#eee; font:15px sans-serif; text-shadow:none; }
.hud-card h2 { margin:0 0 14px; font-size:28px; }
.hud-card h2.win { color:#7fe07f; }
.hud-card h2.lose { color:#ff8080; }
.hud-card button { display:block; width:100%; margin:8px 0; padding:10px 14px; font:inherit; background:#3a6ea5; color:#fff; border:0; border-radius:4px; cursor:pointer; }
.hud-card button:hover:not(:disabled) { background:#4a82c0; }
.hud-card button:disabled { background:#444; color:#888; cursor:not-allowed; }
.hud-card .note { color:#e9b; font-size:13px; margin:-2px 0 6px; }
`;

export interface HudGun {
  label: string;
  /** The gun type's name (Cannon, Howitzer ...), shown beside the label. */
  typeLabel?: string;
  /** Seconds until loaded. */
  reload: number;
  /** Full reload time in seconds. */
  reloadTotal: number;
  /** False when the barrel is destroyed or there is no ammo. */
  usable: boolean;
  /** A machine gun that cannot reach the aim point. */
  outOfArc?: boolean;
}

export interface HudFeedLine {
  text: string;
  /** Shots the player fired, or shots the player took. */
  side: 'dealt' | 'taken';
}

export interface HudView {
  guns: HudGun[];
  /** km/h */
  speed: number;
  enemiesAlive: number;
  enemiesTotal: number;
  rows: CompRow[];
  feed: HudFeedLine[];
  /** e.g. "Out of fuel", empty when all is well. */
  status: string;
  /** View magnification, 1 when not zoomed. */
  zoom: number;
  /** Whose eyes the screen shows, e.g. "Chase" or "Driver". */
  view: string;
  /** Hatches, visors and armoured optics. */
  open: boolean;
  /** The smoke launchers' state (smokeStatus); '' without any. */
  smoke: string;
  /** The noise row (noiseRow). */
  noise: string;
  /** The decoy line (decoyStatus); '' without a decoy fitted. */
  decoy: string;
  /** The blanket line (blanketStatus); '' or absent without one fitted. */
  blanket?: string;
}

export interface Hud {
  update(v: HudView): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(label: string, onClick: () => void, id?: string): HTMLButtonElement {
  const b = el('button', undefined, label);
  if (id) b.dataset.testid = id;
  b.addEventListener('click', onClick);
  return b;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** Fight HUD overlay: reload bars, speed, enemy count, component status, hit feed, pause menu. */
export function createHud(
  root: HTMLElement,
  opts: { onPause(): void; onResume(): void; onQuit(): void; onMenu(): void; daily?: boolean; onSurrender?(): void; onSmoke?(): void; onDecoy?(): void; mgs?: boolean; decoy?: boolean; blanket?: boolean },
): Hud {
  const wrap = el('div', 'hud');
  wrap.dataset.testid = 'hud';
  const style = el('style');
  style.textContent = CSS;
  wrap.appendChild(style);

  const top = el('div', 'hud-top');
  top.dataset.testid = 'hud-guns';
  const right = el('div', 'hud-right');
  const enemies = el('div', 'hud-enemies');
  enemies.dataset.testid = 'hud-enemies';
  const speed = el('div', 'hud-speed');
  speed.dataset.testid = 'hud-speed';
  const optics = el('div', 'hud-optics');
  optics.dataset.testid = 'hud-optics';
  const smoke = button('', () => {
    smoke.blur();
    opts.onSmoke?.();
  });
  smoke.className = 'hud-smoke';
  smoke.hidden = !opts.onSmoke;
  smoke.dataset.testid = 'hud-smoke';
  const noise = el('div', 'hud-noise');
  noise.dataset.testid = 'hud-noise';
  const decoy = button('', () => {
    decoy.blur();
    opts.onDecoy?.();
  });
  decoy.className = 'hud-smoke';
  decoy.hidden = true;
  decoy.dataset.testid = 'hud-decoy';
  const blanket = el('div', 'hud-noise');
  blanket.dataset.testid = 'hud-blanket';
  blanket.hidden = true;
  right.append(enemies, speed, optics, noise, smoke, decoy, blanket);
  let confirming = false;
  const flag = button(
    '⚑  Surrender',
    () => {
      confirming = true;
      opts.onPause();
    },
    'flag',
  );
  if (opts.onSurrender) right.append(flag);
  const comps = el('div', 'hud-comps');
  comps.dataset.testid = 'hud-components';
  const feed = el('div', 'hud-feed');
  feed.dataset.testid = 'hud-feed';
  const status = el('div', 'hud-status');
  status.dataset.testid = 'hud-status';
  const help = el('div', 'hud-help', controlsHelp(!!opts.mgs, !!opts.decoy, !!opts.blanket));
  wrap.append(top, right, status, comps, feed, help);

  let pauseOverlay: HTMLElement | null = null;
  let gunRows: { label: HTMLElement; fill: HTMLElement; bar: HTMLElement }[] = [];
  let compRows: { row: HTMLElement; name: HTMLElement; detail: HTMLElement; state: HTMLElement }[] = [];
  let feedKey = '';

  root.appendChild(wrap);

  return {
    update(v) {
      if (gunRows.length !== v.guns.length) {
        top.replaceChildren();
        gunRows = v.guns.map(() => {
          const label = el('div', 'hud-gun');
          const bar = el('div', 'hud-bar');
          const fill = el('div');
          bar.appendChild(fill);
          top.append(label, bar);
          return { label, fill, bar };
        });
      }
      v.guns.forEach((g, i) => {
        const r = gunRows[i];
        const ready = g.reload <= 0;
        const frac = ready || g.reloadTotal <= 0 ? 1 : 1 - g.reload / g.reloadTotal;
        r.fill.style.width = `${Math.round(clamp01(frac) * 100)}%`;
        r.bar.className = `hud-bar${!g.usable ? ' off' : ready ? ' ready' : ''}`;
        r.label.textContent = gunStatusText(g);
      });
      enemies.textContent = `Enemies left: ${v.enemiesAlive}/${v.enemiesTotal}`;
      speed.textContent = `${Math.round(Math.abs(v.speed))} km/h${v.zoom > 1.01 ? `  x${v.zoom.toFixed(1)}` : ''}`;
      status.textContent = v.status;
      optics.textContent = `View: ${v.view}  |  Hatches ${v.open ? 'OPEN' : 'shut'} (H)`;
      optics.dataset.open = String(v.open);
      smoke.textContent = v.smoke;
      noise.textContent = v.noise;
      decoy.textContent = v.decoy;
      decoy.hidden = !v.decoy;
      blanket.textContent = v.blanket ?? '';
      blanket.hidden = !v.blanket;

      if (compRows.length !== v.rows.length) {
        comps.replaceChildren();
        compRows = v.rows.map(() => {
          const row = el('div', 'hud-comp');
          const name = el('span', 'n');
          const detail = el('span', 'd');
          const state = el('span', 's');
          row.append(name, detail, state);
          comps.appendChild(row);
          return { row, name, detail, state };
        });
      }
      v.rows.forEach((r, i) => {
        const c = compRows[i];
        c.row.className = `hud-comp ${r.state}`;
        c.row.dataset.testid = `comp-${r.id}`;
        c.row.dataset.state = r.state;
        c.name.textContent = r.label;
        c.detail.textContent = r.detail;
        c.state.textContent = r.state;
      });

      const key = v.feed.map((f) => `${f.side}:${f.text}`).join('|');
      if (key !== feedKey) {
        feedKey = key;
        feed.replaceChildren();
        for (const f of v.feed) feed.appendChild(el('div', f.side, `${f.side === 'dealt' ? 'You: ' : 'Enemy: '}${f.text}`));
      }
    },
    setPaused(paused) {
      if (paused && !pauseOverlay) {
        const o = el('div', 'hud-overlay');
        o.dataset.testid = 'pause-menu';
        const card = el('div', 'hud-card');
        if (confirming && opts.onSurrender) {
          card.append(
            el('h2', undefined, 'Raise the white flag?'),
            el('p', undefined, 'This counts as a loss.'),
            button('Keep playing', opts.onResume, 'resume'),
            button('Surrender', opts.onSurrender, 'surrender'),
          );
        } else {
          card.appendChild(el('h2', undefined, 'Paused'));
          if (opts.mgs) card.appendChild(el('p', 'hud-controls', controlsHelp(true, !!opts.decoy, !!opts.blanket)));
          card.append(
            button('Resume', opts.onResume, 'resume'),
            button(opts.daily ? 'Return to rivalry' : 'Quit to builder', opts.onQuit, 'quit'),
          );
          if (opts.onSurrender) card.append(button('⚑  Surrender and lose', opts.onSurrender, 'surrender'));
        }
        card.append(button('Main menu', opts.onMenu, 'home'));
        o.appendChild(card);
        wrap.appendChild(o);
        pauseOverlay = o;
      } else if (!paused && pauseOverlay) {
        confirming = false;
        pauseOverlay.remove();
        pauseOverlay = null;
      }
    },
    dispose() {
      wrap.remove();
    },
  };
}

export interface ResultOpts {
  summary?: string;
  finish?: Finish;
  daily?: string;
  won: boolean;
  /** Set when there is a next level but it cannot be entered with this design. */
  nextBlocked: string | null;
  hasNext: boolean;
  onRetry(): void;
  onNext(): void;
  onBuilder(): void;
  onMenu(): void;
}

/** Result overlay (victory / defeat). Returns a handle to remove it. */
export function showResult(root: HTMLElement, o: ResultOpts): { dispose(): void } {
  const wrap = el('div', 'hud-overlay');
  wrap.dataset.testid = 'result';
  const style = el('style');
  style.textContent = CSS;
  const card = el('div', 'hud-card');
  card.appendChild(
    el(
      'h2',
      o.won ? 'win' : 'lose',
      o.summary
        ? 'Ridge Rally'
        : o.finish === 'draw'
          ? 'Draw'
          : o.finish === 'surrender'
            ? 'You surrendered'
            : o.finish === 'enemy-surrender'
              ? 'Enemy surrendered'
              : o.won
                ? 'Victory!'
                : 'Defeat',
    ),
  );
  if (o.finish === 'draw') card.appendChild(el('p', undefined, 'Neither side can fire.'));
  if (o.summary) card.appendChild(el('p', undefined, o.summary));
  if (o.daily) card.append(el('p', undefined, o.daily), button('Next day', o.onNext, 'next-day'));
  else card.appendChild(button('Retry', o.onRetry, 'retry'));
  if (o.won && o.hasNext) {
    const next = button('Next level', o.onNext, 'next');
    if (o.nextBlocked) {
      next.disabled = true;
      card.append(next, el('div', 'note', o.nextBlocked));
    } else card.appendChild(next);
  }
  if (!o.daily) card.appendChild(button('Back to builder', o.onBuilder, 'builder'));
  card.appendChild(button('Main menu', o.onMenu, 'home'));
  wrap.append(style, card);
  root.appendChild(wrap);
  return {
    dispose() {
      wrap.remove();
    },
  };
}
