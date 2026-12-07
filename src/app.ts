import { mountBuilder } from './ui/builder';
import { startFight, type FightHandle } from './ui/fight';
import { showResult } from './ui/hud';
import { errMsg, showError } from './ui/fatal';
import { makeStarterDesign } from './logic/design';
import { LEVELS, completeLevel, isLevelAvailable, newlyUnlocked } from './logic/levels';
import { loadProgress, saveProgress, type Progress } from './logic/storage';
import type { TankDesign } from './parts/types';

export type Screen = 'menu' | 'builder' | 'levels' | 'fight' | 'result';

/**
 * Test hook installed as `window.__game` by startApp:
 *  - screen(): current screen name ('menu' | 'builder' | 'levels' | 'fight' | 'result')
 *  - progress(): current Progress copy
 *  - design(): the tank design that will be used for the next fight (copy)
 *  - startLevel(id): jump straight into a fight with the current design; false if the level is locked
 *  - fight: the current FightHandle or null. Once `fight.ready` resolves it exposes `world`, `player`,
 *    `enemies` (SimTanks), `state()` -> { won: boolean|null, playerHpFraction, enemiesAlive } and `paused()`.
 */
export interface GameHook {
  screen(): Screen;
  progress(): Progress;
  design(): TankDesign;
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
`;

function mk<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

export function startApp(root: HTMLElement, store?: Storage): { dispose(): void } {
  let progress: Progress = loadProgress(store);
  let design: TankDesign = makeStarterDesign();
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
        progress,
        store,
        initial: design,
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
    for (const l of LEVELS) {
      const done = progress.levelsCompleted >= l.id;
      const b = mk('button', `${l.id}. ${l.name}${done ? '  ✓' : ''}`);
      b.dataset.testid = `level-${l.id}`;
      b.disabled = !isLevelAvailable(progress, l.id);
      b.addEventListener('click', () => beginFight(l.id));
      s.appendChild(b);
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
    if (!level || !isLevelAvailable(progress, id)) return;
    leave();
    screen = 'fight';
    const w = wrapper();
    let resultHandle: { dispose(): void } | null = null;
    disposeScreen = () => w.remove();
    guarded(() => {
      fight = startFight(w, {
        design,
        level,
        onEnd: ({ won }) => {
          screen = 'result';
          const before = progress;
          if (won) {
            progress = completeLevel(progress, id);
            saveProgress(progress, store);
          }
          const unlocked = won ? newlyUnlocked(before, progress) : [];
          resultHandle = showResult(w, {
            won,
            newlyUnlocked: unlocked,
            hasNext: id < LEVELS.length && isLevelAvailable(progress, id + 1),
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
    design: () => JSON.parse(JSON.stringify(design)) as TankDesign,
    startLevel(id) {
      if (disposed || !isLevelAvailable(progress, id)) return false;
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
