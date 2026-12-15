import { expect, it } from 'vitest';
import { titleFrame } from '../../src/ui/titleScene';

it('keeps the flag moving while the other effects take turns', () => {
  let quiet = 0;
  for (let i = 0; i < 840; i++) {
    const t = i / 10;
    const frame = titleFrame(t);
    const next = titleFrame(t + 0.1);
    expect(next.wind).toBeGreaterThan(frame.wind);
    expect(next.wind - frame.wind).toBeLessThan(0.05);
    const changes =
      Number(frame.light !== next.light) +
      Number(frame.dusk !== next.dusk) +
      Number(['smoke', 'sparks', 'mud'].includes(frame.effect));
    expect(changes).toBeLessThanOrEqual(1);
    if (frame.rest > 0) {
      expect(changes).toBe(0);
      quiet++;
    }
  }
  expect(quiet).toBeGreaterThan(840 * 0.6);
});

it('holds dim, off and on between isolated headlight flickers', () => {
  for (const [start, end, level] of [
    [10, 58, 0.19],
    [60, 76, 0],
    [78, 92, 0.62],
  ]) {
    for (let t = start; t <= end; t++) expect(titleFrame(t).light).toBe(level);
  }
});
