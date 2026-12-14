import { describe, expect, it } from 'vitest';
import { enemyShown, lastSeen, LAST_SEEN_SECONDS } from '../../src/ui/sighting';

const contact = (visible: boolean, at = 10) => ({ uid: 'tank-2', visible, lastPos: [1, 2, 3] as [number, number, number], lastSeen: at });

describe('enemyShown', () => {
  it('draws a living enemy only while the player sees it', () => {
    expect(enemyShown(false, null)).toBe(false);
    expect(enemyShown(false, contact(false))).toBe(false);
    expect(enemyShown(false, contact(true))).toBe(true);
  });

  it('keeps a wreck in view', () => {
    expect(enemyShown(true, null)).toBe(true);
    expect(enemyShown(true, contact(false))).toBe(true);
  });
});

describe('lastSeen', () => {
  it('lasts six seconds', () => expect(LAST_SEEN_SECONDS).toBe(6));

  it('marks where a lost enemy was, fading as it ages', () => {
    expect(lastSeen(false, contact(false), 10)).toEqual({ pos: [1, 2, 3], fade: 1 });
    expect(lastSeen(false, contact(false), 13)!.fade).toBeCloseTo(0.5);
    expect(lastSeen(false, contact(false), 15.9)!.fade).toBeGreaterThan(0);
    expect(lastSeen(false, contact(false), 16)).toBeNull();
  });

  it('is not shown for an enemy in view, never seen, or destroyed', () => {
    expect(lastSeen(false, contact(true), 10)).toBeNull();
    expect(lastSeen(false, null, 10)).toBeNull();
    expect(lastSeen(true, contact(false), 10)).toBeNull();
  });
});
