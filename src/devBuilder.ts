import { mountBuilder } from './ui/builder';

export function startDevBuilder(app: HTMLElement): void {
  const handle = mountBuilder(app, {
    progress: { levelsCompleted: 3 },
    onFight: (d) => console.log(JSON.stringify(d)),
  });
  (window as unknown as { __builder?: unknown }).__builder = handle;
}
