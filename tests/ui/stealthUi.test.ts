import { describe, expect, it } from 'vitest';
import type { HitEvent } from '../../src/sim/combat';
import { HEARD_STALE, type Contact } from '../../src/sim/world';
import { noiseLabel } from '../../src/tank/noise';
import { ambushMessage, controlsHelp, decoyStatus, heardMarkers, noiseRow } from '../../src/ui/hudModel';

const contact = (uid: string, over: Partial<Contact> = {}): Contact => ({ uid, visible: false, lastPos: [1, 0, 2], lastSeen: 100, ...over });
const hit = (over: Partial<HitEvent> = {}): HitEvent => ({ shooter: 'me', target: 'e1', result: 'penetrated', damaged: [], killed: false, point: [0, 0, 0], ...over });

describe('noiseRow', () => {
  it('reads each label, and notes sneaking', () => {
    expect(noiseRow('Quiet', false)).toBe('Noise: Quiet');
    expect(noiseRow('Normal', false)).toBe('Noise: Normal');
    expect(noiseRow('Loud', false)).toBe('Noise: Loud');
    expect(noiseRow('Quiet', true)).toBe('Noise: Quiet (sneaking)');
    expect(noiseRow(noiseLabel(1), false)).toBe('Noise: Loud');
  });
});

describe('decoyStatus', () => {
  it('says nothing without a decoy, then ready, cooling down and used up', () => {
    expect(decoyStatus('none', 0, 0)).toBe('');
    expect(decoyStatus('light', 1, 0)).toBe('Decoy: 1 left (X)');
    expect(decoyStatus('heavy', 2, 0)).toBe('Decoy: 2 left (X)');
    expect(decoyStatus('heavy', 1, 4.2)).toBe('Decoy: 1 left, ready in 5 s');
    expect(decoyStatus('light', 0, 0)).toBe('Decoy: used up');
  });
});

describe('controls help', () => {
  it('always mentions C, and X only with a decoy', () => {
    expect(controlsHelp(false)).toMatch(/\bC sneak\b/);
    expect(controlsHelp(false)).not.toMatch(/\bX\b/);
    expect(controlsHelp(false, true)).toMatch(/\bX decoy\b/);
    expect(controlsHelp(true, true)).toMatch(/F \(hold\) machine guns/);
  });
  it('a cannon-only plain tank line is the old line plus the C sneak entry', () => {
    expect(controlsHelp(false)).toBe(
      'W/S drive  A/D steer  Mouse aim  Left click turret gun  Right click / Space hull gun  1-4 views  H hatches  G smoke  C sneak  V wipe  Z / wheel zoom  Esc pause',
    );
  });
});

describe('heardMarkers', () => {
  it('lists heard and lured contacts that are not visible, and nothing for the rest', () => {
    const list = heardMarkers([contact('a', { heard: true }), contact('b', { lure: true, lastPos: [5, 0, 5] }), contact('c')], new Set(), 101);
    expect(list.map((m) => m.uid)).toEqual(['a', 'b']);
    expect(list[1].pos).toEqual([5, 0, 5]);
    expect(heardMarkers([], new Set(), 0)).toEqual([]);
  });
  it('ignores stale and visible contacts', () => {
    const cs = [contact('old', { heard: true, lastSeen: 100 }), contact('vis', { heard: true }), contact('flag', { heard: true, visible: true }), contact('new', { heard: true, lastSeen: 110 })];
    const list = heardMarkers(cs, new Set(['vis']), 100 + HEARD_STALE);
    expect(list.map((m) => m.uid)).toEqual(['new']);
  });
});

describe('ambushMessage', () => {
  it("is shown only for the player's own ambush hit", () => {
    expect(ambushMessage(hit({ ambush: true }), 'me')).toBe('Ambush! x1.5');
    expect(ambushMessage(hit(), 'me')).toBe('');
    expect(ambushMessage(hit({ ambush: true, shooter: 'e1', target: 'me' }), 'me')).toBe('');
  });
});
