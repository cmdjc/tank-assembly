import { describe, expect, it } from 'vitest';
import { STEALTH_GEAR } from '../../src/tank/camo';
import { computeStats } from '../../src/tank/design';
import { scoutPreset } from '../../src/tank/presets';
import { describeBlanket } from '../../src/ui/camoText';
import { BuilderModel } from '../../src/ui/builderModel';
import { blanketStatus, controlsHelp } from '../../src/ui/hudModel';

describe('blanket in the builder model', () => {
  it('is one undo step, a no-op returns false, and off deletes the field', () => {
    const m = new BuilderModel(scoutPreset());
    const before = JSON.stringify(m.design);
    expect(m.setBlanket(false)).toBe(false);
    expect(m.setBlanket(true)).toBe(true);
    expect(m.design.blanket).toBe(true);
    expect(m.setBlanket(true)).toBe(false);
    m.undo();
    expect(JSON.stringify(m.design)).toBe(before);
    m.redo();
    expect(m.setBlanket(false)).toBe(true);
    expect('blanket' in m.design).toBe(false);
    expect(JSON.stringify(m.design)).toBe(before);
  });

  it('adds its mass and cost', () => {
    const a = computeStats(scoutPreset());
    const b = computeStats({ ...scoutPreset(), blanket: true });
    expect(b.mass - a.mass).toBeCloseTo(STEALTH_GEAR.blanket.mass, 5);
    expect(b.cost - a.cost).toBe(STEALTH_GEAR.blanket.cost);
  });

  it('is described with its numbers', () => {
    const t = describeBlanket();
    expect(t).toContain('80 kg');
    expect(t).toContain('90');
    expect(t).toMatch(/Press B/);
  });
});

describe('blanketStatus', () => {
  it('reads each state, and nothing when not fitted', () => {
    expect(blanketStatus('off', false)).toBe('');
    expect(blanketStatus('lost', false)).toBe('');
    expect(blanketStatus('off', true)).toBe('Blanket: ready (B)');
    expect(blanketStatus('deploying', true)).toBe('Blanket: throwing (stand still)');
    expect(blanketStatus('on', true)).toBe('Blanket: hidden');
    expect(blanketStatus('lost', true)).toBe('Blanket: destroyed');
  });
});

describe('controls help', () => {
  it('mentions B only when fitted, and the old strings are unchanged', () => {
    expect(controlsHelp(false, false, true)).toMatch(/\bB blanket\b/);
    expect(controlsHelp(false)).not.toMatch(/\bB blanket\b/);
    expect(controlsHelp(true, true, false)).toBe(controlsHelp(true, true));
    expect(controlsHelp(false)).toBe(
      'W/S drive  A/D steer  Mouse aim  Left click turret gun  Right click / Space hull gun  1-4 views  H hatches  G smoke  C sneak  V wipe  Z / wheel zoom  Esc pause',
    );
  });
});
