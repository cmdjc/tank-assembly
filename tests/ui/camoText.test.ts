import { describe, expect, it } from 'vitest';
import { defaultPaint, FOLIAGE_SPEC, NET_SPECS, SMOKE_SPECS } from '../../src/tank/camo';
import { describeFoliage, describeNets, describeSmoke, PAINT_PRESETS, PATTERN_NAMES } from '../../src/ui/camoText';
import { scoutPreset } from '../../src/tank/presets';

describe('camouflage in plain words', () => {
  it('offers ready colour sets, green being the unpainted look', () => {
    expect(PAINT_PRESETS.map((p) => p.id)).toEqual(['green', 'desert', 'autumn', 'grey']);
    for (const p of PAINT_PRESETS) expect(p.colors.length).toBe(3);
    expect(PAINT_PRESETS[0].colors[0]).toBe(defaultPaint().colors[0]);
    expect(Object.keys(PATTERN_NAMES)).toEqual(['solid', 'stripes', 'blotches', 'splinter', 'adaptive']);
  });

  it('says what foliage costs and weighs, one bunch and all fitted', () => {
    expect(describeFoliage([])).toContain(`${FOLIAGE_SPEC.mass} kg`);
    expect(describeFoliage([])).toContain(`cost ${FOLIAGE_SPEC.cost}`);
    const d = scoutPreset();
    const mount = { body: 'hull' as const, pos: [0, 1, 0] as [number, number, number], normal: [0, 1, 0] as [number, number, number] };
    d.foliage = [1, 2].map((i) => ({ id: `b${i}`, kind: 'foliage' as const, scale: 1, mount }));
    expect(describeFoliage(d.foliage)).toContain(`2 bunches: ${2 * FOLIAGE_SPEC.mass} kg · cost ${2 * FOLIAGE_SPEC.cost}`);
  });

  it('gives the price of the chosen nets and launchers', () => {
    expect(describeNets('none')).toContain('No nets');
    const both = describeNets('both');
    expect(both).toContain(`${NET_SPECS.hull.mass + NET_SPECS.turret.mass} kg`);
    expect(both).toContain(`cost ${NET_SPECS.hull.cost + NET_SPECS.turret.cost}`);
    expect(describeSmoke('none')).toContain('No launchers');
    const heavy = describeSmoke('heavy');
    expect(heavy).toContain('3 salvos');
    expect(heavy).toContain(`${SMOKE_SPECS.heavy.mass} kg`);
    expect(heavy).toContain(`cost ${SMOKE_SPECS.heavy.cost}`);
  });
});
