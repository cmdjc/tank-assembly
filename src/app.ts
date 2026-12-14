import { mountBuilder } from './ui/builder';
import { startFight, type FightHandle } from './ui/fight';
import { showResult } from './ui/hud';
import { errMsg, showError } from './ui/fatal';
import { canEnter, completeLevel, LEVELS } from './tank/levels';
import { computeStats, cloneDesign } from './tank/design';
import { scoutPreset } from './tank/presets';
import { loadProgress, saveProgress, type Progress } from './tank/storage';
import type { Design } from './tank/types';

export type Screen = 'menu' | 'builder' | 'levels' | 'fight' | 'result';

/**
 * Test hook installed as `window.__game` by startApp:
 *  - screen(): current screen name ('menu' | 'builder' | 'levels' | 'fight' | 'result')
 *  - progress(): current Progress copy
 *  - design(): the tank design that will be used for the next fight (copy)
 *  - startLevel(id): jump straight into a fight with the current design; false if `canEnter` refuses
 *  - fight: the current FightHandle or null. Once `fight.ready` resolves it exposes `world`, `player`,
 *    `enemies` (SimTanks), `state()` -> { won, playerAlive, playerHpFraction, enemiesAlive }, `paused()`, `simTime()`,
 *    `view()` -> { name, status } (the current crew view) and `sighting()` -> per enemy { shown, marker }.
 */
export interface GameHook {
  screen(): Screen;
  progress(): Progress;
  design(): Design;
  startLevel(id: number): boolean;
  readonly fight: FightHandle | null;
}

const MENU_CSS = `
.app-screen { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:14px; background:radial-gradient(circle at 50% 40%, #2c3a2a, #14181c); color:#eee; font-family:sans-serif; }
.app-screen h1 { font-size:56px; margin:0 0 20px; letter-spacing:2px; text-shadow:0 3px 0 #000; }
.app-screen h2 { margin:0 0 10px; font-size:30px; }
.app-screen button { min-width:240px; padding:12px 20px; font:18px sans-serif; background:#3a6ea5; color:#fff; border:0; border-radius:5px; cursor:pointer; }
.app-screen button:hover:not(:disabled) { background:#4a82c0; }
.app-screen button:disabled { background:#444; color:#888; cursor:not-allowed; }
.app-screen .sub { color:#9aa; font-size:14px; }
.app-screen .level { display:flex; flex-direction:column; align-items:center; gap:4px; }
.app-screen .level button { min-width:420px; }
.app-screen .reason { color:#e9a0a0; font-size:13px; max-width:420px; text-align:center; }
`;

function mk<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

export function startApp(root: HTMLElement, store?: Storage): { dispose(): void } {
  let progress: Progress = loadProgress(store);
  let design: Design = scoutPreset();
  let screen: Screen = 'menu';
  let disposeScreen: () => void = () => {};
  let fight: FightHandle | null = null;
  let disposed = false;

  const style = mk('style', MENU_CSS);
  root.appendChild(style);

  function leave(): void {
    disposeScreen();
    disposeScreen = () => {};
    fight = null;
  }

  function wrapper(): HTMLDivElement {
    const d = mk('div');
    d.style.cssText = 'position:absolute;inset:0';
    root.appendChild(d);
    return d;
  }

  function guarded(fn: () => void): void {
    try {
      fn();
    } catch (e) {
      showError(root, errMsg(e));
    }
  }

  /** The level whose budget the builder shows: the next unbeaten one (the last, once all are beaten). */
  const nextLevel = () => LEVELS[Math.min(progress.levelsCompleted, LEVELS.length - 1)];

  function showMenu(): void {
    leave();
    screen = 'menu';
    const w = wrapper();
    const s = mk('div', undefined, 'app-screen');
    s.append(mk('h1', 'Tank Assembly'), mk('div', 'Build a tank. Win the fight.', 'sub'));
    const b = mk('button', 'Start');
    b.dataset.testid = 'start';
    b.addEventListener('click', showBuilder);
    s.appendChild(b);
    w.appendChild(s);
    disposeScreen = () => w.remove();
  }

  function showBuilder(): void {
    leave();
    screen = 'builder';
    const w = wrapper();
    disposeScreen = () => w.remove();
    guarded(() => {
      const h = mountBuilder(w, {
        store,
        initial: design,
        budget: nextLevel().budget,
        onFight: (d) => {
          design = d;
          showLevels();
        },
      });
      disposeScreen = () => {
        h.dispose();
        w.remove();
      };
    });
  }

  function showLevels(): void {
    leave();
    screen = 'levels';
    const w = wrapper();
    const s = mk('div', undefined, 'app-screen');
    s.appendChild(mk('h2', 'Select level'));
    s.appendChild(mk('div', `${design.name}: cost ${computeStats(design).cost}`, 'sub'));
    for (const l of LEVELS) {
      const done = progress.levelsCompleted >= l.id;
      const reason = canEnter(l, design, progress);
      const box = mk('div', undefined, 'level');
      const b = mk('button', `${l.id}. ${l.name}  (budget ${l.budget})${done ? '  ✓' : ''}`);
      b.dataset.testid = `level-${l.id}`;
      b.disabled = reason !== null;
      b.addEventListener('click', () => beginFight(l.id));
      box.appendChild(b);
      if (reason) {
        const r = mk('div', reason, 'reason');
        r.dataset.testid = `level-${l.id}-reason`;
        box.appendChild(r);
      }
      s.appendChild(box);
    }
    const back = mk('button', 'Back to builder');
    back.dataset.testid = 'back-builder';
    back.addEventListener('click', showBuilder);
    s.appendChild(back);
    w.appendChild(s);
    disposeScreen = () => w.remove();
  }

  function beginFight(id: number): void {
    const level = LEVELS.find((l) => l.id === id);
    if (!level || canEnter(level, design, progress) !== null) return;
    leave();
    screen = 'fight';
    const w = wrapper();
    let resultHandle: { dispose(): void } | null = null;
    disposeScreen = () => w.remove();
    guarded(() => {
      fight = startFight(w, {
        design: cloneDesign(design),
        level,
        onEnd: ({ won }) => {
          screen = 'result';
          if (won) {
            progress = completeLevel(progress, id);
            saveProgress(progress, store);
          }
          const next = LEVELS.find((l) => l.id === id + 1);
          resultHandle = showResult(w, {
            won,
            hasNext: !!next,
            nextBlocked: next ? canEnter(next, design, progress) : null,
            onRetry: () => beginFight(id),
            onNext: () => beginFight(id + 1),
            onBuilder: showBuilder,
          });
        },
        onExit: showBuilder,
      });
      const f = fight;
      disposeScreen = () => {
        resultHandle?.dispose();
        f?.dispose();
        w.remove();
      };
    });
  }

  const hook: GameHook = {
    screen: () => screen,
    progress: () => ({ ...progress }),
    design: () => cloneDesign(design),
    startLevel(id) {
      const level = LEVELS.find((l) => l.id === id);
      if (disposed || !level || canEnter(level, design, progress) !== null) return false;
      beginFight(id);
      return true;
    },
    get fight() {
      return fight;
    },
  };
  (window as unknown as { __game?: GameHook }).__game = hook;

  showMenu();

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      leave();
      style.remove();
      if ((window as unknown as { __game?: GameHook }).__game === hook) {
        delete (window as unknown as { __game?: GameHook }).__game;
      }
    },
  };
}
