import { describe, expect, it } from 'vitest';
import type { HitEvent } from '../../src/sim/combat';
import { hitMessage } from '../../src/ui/hitMessage';

const ev = (p: Partial<HitEvent>): HitEvent => ({
  shooter: 'a',
  target: 'b',
  result: 'penetrated',
  damaged: [],
  killed: false,
  point: [0, 0, 0],
  ...p,
});

describe('hitMessage', () => {
  it('lists damaged parts after a penetration', () => {
    expect(hitMessage(ev({ damaged: ['Engine', 'Fuel tank'] }))).toBe('Penetrated: engine, fuel tank');
  });
  it('says so when a penetration hits nothing important', () => {
    expect(hitMessage(ev({}))).toBe('Penetrated: no internal damage');
  });
  it('names bounces, ricochets, tracks and barrels', () => {
    expect(hitMessage(ev({ result: 'bounced' }))).toBe('Bounced');
    expect(hitMessage(ev({ result: 'ricochet' }))).toBe('Ricochet');
    expect(hitMessage(ev({ result: 'track', damaged: ['Left track'] }))).toBe('Track hit');
    expect(hitMessage(ev({ result: 'gun', damaged: ['Hull gun'] }))).toBe('Gun barrel hit');
  });
  it('names a cheek plate', () => {
    expect(hitMessage(ev({ result: 'bounced', plate: 'cheek' }))).toBe('Bounced off the cheek');
    expect(hitMessage(ev({ result: 'ricochet', plate: 'cheek' }))).toBe('Ricochet off the cheek');
    expect(hitMessage(ev({ plate: 'cheek', damaged: ['Engine'] }))).toBe('Penetrated the cheek: engine');
    expect(hitMessage(ev({ plate: 'cheek' }))).toBe('Penetrated the cheek: no internal damage');
    expect(hitMessage(ev({ result: 'bounced', plate: 'front' }))).toBe('Bounced');
  });
  it('names the viewport, cupola or sight', () => {
    expect(hitMessage(ev({ result: 'bounced', part: 'Cupola' }))).toBe('Bounced off the cupola');
    expect(hitMessage(ev({ result: 'ricochet', part: 'Turret sight' }))).toBe('Ricochet off the turret sight');
    expect(hitMessage(ev({ part: 'Viewport', damaged: ['Viewport', 'Engine'] }))).toBe('Penetrated: viewport, engine');
    // The part struck says more than the plate it sits in.
    expect(hitMessage(ev({ result: 'bounced', part: 'Viewport', plate: 'cheek' }))).toBe('Bounced off the viewport');
  });
  it('reports an ammunition explosion', () => {
    expect(hitMessage(ev({ damaged: ['Ammo rack'], killed: true }))).toBe('Ammo exploded! Tank destroyed');
  });
  it('reports other kills', () => {
    expect(hitMessage(ev({ result: 'track', damaged: ['Right track'], killed: true }))).toBe('Track hit. Tank destroyed');
    expect(hitMessage(ev({ damaged: ['Engine'], killed: true }))).toBe('Penetrated: engine. Tank destroyed');
  });
});
