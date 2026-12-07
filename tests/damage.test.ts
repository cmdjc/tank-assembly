import { describe, it, expect } from 'vitest';
import { makeStarterDesign } from '../src/logic/design';
import { applyDamage, capabilities, createTankState } from '../src/logic/damage';

const kill = (s: ReturnType<typeof createTankState>, d: ReturnType<typeof makeStarterDesign>, uid: string) =>
  applyDamage(s, d, uid, 1e9);

function fresh() {
  const d = makeStarterDesign();
  return { d, s: createTankState(d) };
}

describe('createTankState', () => {
  it('takes hp from the catalog and starts with nothing destroyed', () => {
    const { s } = fresh();
    expect(s.hp.hull).toBe(300);
    expect(s.hp.gun).toBe(100);
    expect(s.destroyed.size).toBe(0);
  });
  it('skips unknown defIds', () => {
    const d = makeStarterDesign();
    d.parts.push({ uid: 'x', defId: 'nope', pos: [0, 0, 0], rot: 0 });
    expect('x' in createTankState(d).hp).toBe(false);
  });
});

describe('applyDamage', () => {
  it('reduces hp without destroying', () => {
    const { d, s } = fresh();
    expect(applyDamage(s, d, 'gun', 30)).toEqual({ destroyedNow: false });
    expect(s.hp.gun).toBe(70);
  });
  it('clamps overkill at 0 and marks destroyed', () => {
    const { d, s } = fresh();
    expect(applyDamage(s, d, 'gun', 9999).destroyedNow).toBe(true);
    expect(s.hp.gun).toBe(0);
    expect(s.destroyed.has('gun')).toBe(true);
  });
  it('destroyedNow only on the transition', () => {
    const { d, s } = fresh();
    expect(kill(s, d, 'gun').destroyedNow).toBe(true);
    expect(kill(s, d, 'gun').destroyedNow).toBe(false);
    expect(s.hp.gun).toBe(0);
  });
  it('unknown uid is a no-op', () => {
    const { d, s } = fresh();
    const before = JSON.stringify(s.hp);
    expect(applyDamage(s, d, 'ghost', 50).destroyedNow).toBe(false);
    expect(JSON.stringify(s.hp)).toBe(before);
    expect(s.destroyed.size).toBe(0);
  });
  it('NaN and negative damage are ignored', () => {
    const { d, s } = fresh();
    expect(applyDamage(s, d, 'gun', NaN).destroyedNow).toBe(false);
    expect(applyDamage(s, d, 'gun', -50).destroyedNow).toBe(false);
    expect(s.hp.gun).toBe(100);
  });
});

describe('capabilities', () => {
  it('intact starter tank can do everything', () => {
    const { d, s } = fresh();
    expect(capabilities(s, d)).toEqual({
      alive: true, leftTrack: true, rightTrack: true,
      canDrive: true, canAim: true, canFire: true, powerFraction: 1,
    });
  });
  it('left track destroyed keeps right track', () => {
    const { d, s } = fresh();
    kill(s, d, 'track-l');
    const c = capabilities(s, d);
    expect(c.leftTrack).toBe(false);
    expect(c.rightTrack).toBe(true);
    expect(c.canDrive).toBe(true);
  });
  it('both tracks destroyed means cannot drive', () => {
    const { d, s } = fresh();
    kill(s, d, 'track-l');
    kill(s, d, 'track-r');
    const c = capabilities(s, d);
    expect(c.canDrive).toBe(false);
    expect(c.alive).toBe(true);
  });
  it('gun destroyed: cannot fire but can aim', () => {
    const { d, s } = fresh();
    kill(s, d, 'gun');
    const c = capabilities(s, d);
    expect(c.canFire).toBe(false);
    expect(c.canAim).toBe(true);
  });
  it('ring destroyed: cannot aim or fire', () => {
    const { d, s } = fresh();
    kill(s, d, 'ring');
    const c = capabilities(s, d);
    expect(c.canAim).toBe(false);
    expect(c.canFire).toBe(false);
  });
  it('only engine destroyed: not alive, cannot drive, no power', () => {
    const { d, s } = fresh();
    kill(s, d, 'engine');
    const c = capabilities(s, d);
    expect(c.alive).toBe(false);
    expect(c.canDrive).toBe(false);
    expect(c.canAim).toBe(false);
    expect(c.canFire).toBe(false);
    expect(c.powerFraction).toBe(0);
  });
  it('hull destroyed: not alive', () => {
    const { d, s } = fresh();
    kill(s, d, 'hull');
    expect(capabilities(s, d).alive).toBe(false);
  });
  it('armor destruction changes nothing', () => {
    const { d, s } = fresh();
    kill(s, d, 'armor');
    expect(capabilities(s, d).alive).toBe(true);
  });
  it('two engines: killing one gives powerFraction 0.5 and stays alive', () => {
    const d = makeStarterDesign();
    d.parts.push({ uid: 'engine2', defId: 'engine-small', pos: [1, 3, 0], rot: 0 });
    const s = createTankState(d);
    kill(s, d, 'engine');
    const c = capabilities(s, d);
    expect(c.powerFraction).toBe(0.5);
    expect(c.alive).toBe(true);
    expect(c.canDrive).toBe(true);
  });
  it('design without a hull is not alive', () => {
    const d = makeStarterDesign();
    d.parts = d.parts.filter((p) => p.uid !== 'hull');
    const c = capabilities(createTankState(d), d);
    expect(c.alive).toBe(false);
    expect(c.canDrive).toBe(false);
  });
});
