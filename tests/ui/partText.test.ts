import { describe, expect, it } from 'vitest';
import { CUPOLA_SPECS, DRIVER_SPECS, SIGHT_SPECS } from '../../src/tank/optics';
import type { Part } from '../../src/tank/types';
import { describePart } from '../../src/ui/partText';

const base = { id: 'x', scale: 1, mount: { body: 'hull' as const, pos: [0, 0, 0] as [number, number, number], normal: [0, 1, 0] as [number, number, number] } };
const cupola = (type: keyof typeof CUPOLA_SPECS): Part => ({ ...base, kind: 'cupola', type });

describe('describePart', () => {
  it('says what every type is, its view, armor, mass and cost', () => {
    const parts: Part[] = [
      ...Object.keys(DRIVER_SPECS).map((type) => ({ ...base, kind: 'driver', type }) as Part),
      ...Object.keys(CUPOLA_SPECS).map((type) => cupola(type as keyof typeof CUPOLA_SPECS)),
      ...Object.keys(SIGHT_SPECS).map((type) => ({ ...base, kind: 'sight', type, gun: 'turret', magnification: 4 }) as Part),
    ];
    const abouts = new Set<string>();
    for (const p of parts) {
      const [about, ...rest] = describePart(p);
      abouts.add(`${p.kind}:${about}`);
      const text = rest.join(' ');
      expect(text).toMatch(/\d+ mm/);
      expect(text).toMatch(/\d+ kg/);
      expect(text).toMatch(/cost \d+/);
    }
    expect(abouts.size).toBe(parts.length);
  });

  it('gives both states of a part that opens, and says when one cannot', () => {
    const slit = describePart(cupola('slit')).join(' ');
    expect(slit).toContain('Closed: 360° around');
    expect(slit).toContain('450 m');
    expect(slit).toContain('Open (H): 360° around');
    expect(slit).toContain('650 m');
    expect(describePart(cupola('hatch')).join(' ')).toContain('Closed: sees nothing');
    expect(describePart(cupola('ring')).join(' ')).toContain('Cannot be closed');
    expect(describePart({ ...base, kind: 'driver', type: 'slit' }).join(' ')).toContain('Does not open');
  });

  it('shows the magnification of a magnifying sight', () => {
    expect(describePart({ ...base, kind: 'sight', type: 'telescopic', gun: 'turret', magnification: 6 }).join(' ')).toContain('6x');
  });
});
