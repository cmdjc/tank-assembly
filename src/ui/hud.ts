import type { PartDef } from '../parts/types';

const CSS = `
.hud { position:absolute; inset:0; pointer-events:none; font:13px sans-serif; color:#f2f2f2; text-shadow:0 0 3px #000; }
.hud-top { position:absolute; top:10px; left:10px; width:260px; }
.hud-bar { height:14px; background:rgba(0,0,0,.55); border:1px solid #888; border-radius:3px; overflow:hidden; margin:3px 0 8px; }
.hud-bar > div { height:100%; background:#5fbf4f; width:100%; }
.hud-bar.reload > div { background:#e0b030; }
.hud-enemies { position:absolute; top:10px; right:12px; font-size:18px; font-weight:bold; }
.hud-parts { position:absolute; left:10px; bottom:10px; width:230px; background:rgba(0,0,0,.45); padding:6px 8px; border-radius:4px; }
.hud-part { display:flex; align-items:center; gap:6px; margin:2px 0; font-size:12px; }
.hud-part .n { flex:1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.hud-part .b { width:70px; height:7px; background:rgba(0,0,0,.6); border:1px solid #777; }
.hud-part .b > div { height:100%; background:#5fbf4f; }
.hud-part.dead .n { text-decoration:line-through; color:#c66; }
.hud-help { position:absolute; right:12px; bottom:10px; font-size:12px; color:#ccc; }
.hud-overlay { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; background:rgba(0,0,0,.55); pointer-events:auto; z-index:20; }
.hud-card { background:#252a31; border:1px solid #4a525c; border-radius:8px; padding:24px 32px; min-width:280px; text-align:center; color:#eee; font:15px sans-serif; text-shadow:none; }
.hud-card h2 { margin:0 0 14px; font-size:28px; }
.hud-card h2.win { color:#7fe07f; }
.hud-card h2.lose { color:#ff8080; }
.hud-card button { display:block; width:100%; margin:8px 0; padding:10px 14px; font:inherit; background:#3a6ea5; color:#fff; border:0; border-radius:4px; cursor:pointer; }
.hud-card button:hover { background:#4a82c0; }
.hud-card ul { text-align:left; margin:8px 0 12px; padding-left:20px; }
`;

export interface HudView {
  /** 0..1 */
  hpFraction: number;
  /** Seconds until the gun is loaded (0 = ready). */
  reloadRemaining: number;
  /** Full reload time in seconds, for the indicator scale. */
  reloadTotal: number;
  enemiesAlive: number;
  enemiesTotal: number;
  parts: { name: string; hpFraction: number; destroyed: boolean }[];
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

/** Fight HUD overlay: HP bar, reload, enemy count, part list, pause menu. */
export function createHud(root: HTMLElement, opts: { onResume(): void; onQuit(): void }): Hud {
  const wrap = el('div', 'hud');
  const style = el('style');
  style.textContent = CSS;
  wrap.appendChild(style);

  const top = el('div', 'hud-top');
  const hpLabel = el('div', undefined, 'Armor');
  const hpBar = el('div', 'hud-bar');
  const hpFill = el('div');
  hpBar.appendChild(hpFill);
  const rlLabel = el('div', undefined, 'Reload');
  const rlBar = el('div', 'hud-bar reload');
  const rlFill = el('div');
  rlBar.appendChild(rlFill);
  top.append(hpLabel, hpBar, rlLabel, rlBar);

  const enemies = el('div', 'hud-enemies');
  const parts = el('div', 'hud-parts');
  const help = el('div', 'hud-help', 'W/S drive  A/D steer  Mouse aim  Click fire  Esc pause');
  wrap.append(top, enemies, parts, help);

  let pauseOverlay: HTMLElement | null = null;
  let rows: { row: HTMLElement; fill: HTMLElement }[] = [];

  root.appendChild(wrap);

  return {
    update(v) {
      hpFill.style.width = `${Math.round(Math.max(0, Math.min(1, v.hpFraction)) * 100)}%`;
      hpLabel.textContent = `Armor ${Math.round(v.hpFraction * 100)}%`;
      const ready = v.reloadRemaining <= 0;
      const frac = ready || v.reloadTotal <= 0 ? 1 : 1 - v.reloadRemaining / v.reloadTotal;
      rlFill.style.width = `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%`;
      rlLabel.textContent = ready ? 'Reload: READY' : `Reload: ${v.reloadRemaining.toFixed(1)} s`;
      enemies.textContent = `Enemies: ${v.enemiesAlive}/${v.enemiesTotal}`;
      if (rows.length !== v.parts.length) {
        parts.replaceChildren();
        rows = v.parts.map(() => {
          const row = el('div', 'hud-part');
          const n = el('span', 'n');
          const b = el('span', 'b');
          const fill = el('div');
          b.appendChild(fill);
          row.append(n, b);
          parts.appendChild(row);
          return { row, fill };
        });
      }
      v.parts.forEach((p, i) => {
        const { row, fill } = rows[i];
        row.classList.toggle('dead', p.destroyed);
        (row.firstChild as HTMLElement).textContent = p.name;
        fill.style.width = `${Math.round(Math.max(0, Math.min(1, p.hpFraction)) * 100)}%`;
      });
    },
    setPaused(paused) {
      if (paused && !pauseOverlay) {
        const o = el('div', 'hud-overlay');
        o.dataset.testid = 'pause-menu';
        const card = el('div', 'hud-card');
        card.appendChild(el('h2', undefined, 'Paused'));
        card.append(
          button('Resume', opts.onResume, 'resume'),
          button('Quit to builder', opts.onQuit, 'quit'),
        );
        o.appendChild(card);
        wrap.appendChild(o);
        pauseOverlay = o;
      } else if (!paused && pauseOverlay) {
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
  won: boolean;
  newlyUnlocked: PartDef[];
  hasNext: boolean;
  onRetry(): void;
  onNext(): void;
  onBuilder(): void;
}

/** Result overlay (victory / defeat). Returns a handle to remove it. */
export function showResult(root: HTMLElement, o: ResultOpts): { dispose(): void } {
  const wrap = el('div', 'hud-overlay');
  wrap.dataset.testid = 'result';
  const style = el('style');
  style.textContent = CSS;
  const card = el('div', 'hud-card');
  card.appendChild(el('h2', o.won ? 'win' : 'lose', o.won ? 'Victory!' : 'Defeat'));
  if (o.won && o.newlyUnlocked.length) {
    card.appendChild(el('div', undefined, 'New parts unlocked:'));
    const ul = el('ul');
    ul.dataset.testid = 'unlocked';
    for (const p of o.newlyUnlocked) ul.appendChild(el('li', undefined, p.name));
    card.appendChild(ul);
  }
  card.appendChild(button('Retry', o.onRetry, 'retry'));
  if (o.won && o.hasNext) card.appendChild(button('Next level', o.onNext, 'next'));
  card.appendChild(button('Back to builder', o.onBuilder, 'builder'));
  wrap.append(style, card);
  root.appendChild(wrap);
  return {
    dispose() {
      wrap.remove();
    },
  };
}
