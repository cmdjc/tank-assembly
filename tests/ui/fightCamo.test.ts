import { describe, expect, it } from 'vitest';
import type { HitEvent } from '../../src/sim/combat';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, Foliage } from '../../src/tank/types';
import { describeObstructions } from '../../src/ui/camoText';
import { hitMessage } from '../../src/ui/hitMessage';
import { smokeStatus } from '../../src/ui/hudModel';
import { narrowed, station } from '../../src/ui/views';

const ev = (p: Partial<HitEvent>): HitEvent => ({ shooter: 'a', target: 'b', result: 'bounced', damaged: [], killed: false, point: [0, 0, 0], ...p });

describe('knocked-off camouflage in the hit feed', () => {
  it('says what came off', () => {
    expect(hitMessage(ev({ knocked: ['f1'] }))).toBe('Bounced. Foliage knocked off');
    expect(hitMessage(ev({ knocked: ['net-hull'] }))).toBe('Bounced. Net torn off');
    expect(hitMessage(ev({ result: 'clipped', knocked: ['f1'] }))).toBe('Foliage knocked off');
    expect(hitMessage(ev({ result: 'penetrated', knocked: ['f1', 'net-turret'], killed: true }))).toBe(
      'Penetrated: no internal damage. Foliage knocked off, net torn off. Tank destroyed',
    );
  });
});

const over = (d: Design, kind: 'driver' | 'sight'): Foliage => ({ id: 'f1', kind: 'foliage', scale: 1, mount: { ...d.parts.find((p) => p.kind === kind)!.mount } });
const ok = (d: Design): Record<string, number> => Object.fromEntries(d.parts.map((p) => [p.id, 100]));

describe('obstructed crew views', () => {
  it('reports the loss of an obstructed station and names it', () => {
    const d = scoutPreset();
    const clear = station(d, ok(d), false, { name: 'driver', sight: 0 });
    expect(clear.loss).toBe(0);
    const s = station(d, ok(d), false, { name: 'driver', sight: 0 }, { foliage: [over(d, 'driver')], nets: 'none' });
    expect(s.status).toBe('ok');
    expect(s.loss).toBeGreaterThan(0.2);
    expect(s.title).toContain(`${Math.round(s.loss * 100)}% obstructed`);
    // The camera stays as it was: only the window closes in.
    expect(s.view).toEqual(clear.view);
  });

  it('narrows the window', () => {
    const w = { shape: 'rect' as const, halfW: 0.8, halfH: 0.5 };
    expect(narrowed(w, 0)).toEqual(w);
    expect(narrowed(w, 0.25)).toEqual({ shape: 'rect', halfW: 0.6000000000000001, halfH: 0.375 });
    expect(narrowed({ shape: 'full', halfW: 1, halfH: 1 }, 0.5).shape).toBe('full');
  });
});

describe('builder warning', () => {
  it('lists the obstructed parts and what obstructs them', () => {
    const d = leePreset();
    expect(describeObstructions(d)).toBe('');
    d.foliage = [over(d, 'driver')];
    expect(describeObstructions(d)).toMatch(/^Obstructed: viewport \d+% \(foliage\)\. /);
    d.foliage = [];
    d.nets = 'hull';
    expect(describeObstructions(d)).toContain('viewport 10% (net)');
    expect(describeObstructions(d)).not.toContain('cupola');
  });
});

describe('smoke on the HUD', () => {
  it('counts the salvos and the wait', () => {
    expect(smokeStatus('none', 0, 0)).toBe('');
    expect(smokeStatus('light', 2, 0)).toBe('Smoke: 2 salvos (G)');
    expect(smokeStatus('heavy', 1, 0)).toBe('Smoke: 1 salvo (G)');
    expect(smokeStatus('heavy', 2, 3.2)).toBe('Smoke: 2 salvos, ready in 4 s');
    expect(smokeStatus('light', 0, 3)).toBe('Smoke: used up');
  });
});
