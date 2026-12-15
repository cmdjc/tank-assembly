import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { gunGroupFor, turretDrawn } from '../../src/ui/turretPick';

const visual = () => ({
  turrets: new Map([['t1', new THREE.Group()], ['t2', new THREE.Group()]]),
  turretGuns: new Map([['t1', new THREE.Group()], ['t2', new THREE.Group()]]),
  casemateGun: new THREE.Group() as THREE.Group | null,
});

describe('turretPick', () => {
  it('resolves the turret gun group of the selected turret', () => {
    const v = visual();
    expect(gunGroupFor(v, 'turret', 't2')).toBe(v.turretGuns.get('t2'));
    expect(gunGroupFor(v, 'turret', 't1')).toBe(v.turretGuns.get('t1'));
    expect(gunGroupFor(v, 'casemate', 't2')).toBe(v.casemateGun);
  });

  it('gives null, not an error, for an unknown id, no id or no visual', () => {
    const v = visual();
    expect(gunGroupFor(v, 'turret', 'nope')).toBeNull();
    expect(gunGroupFor(v, 'turret', null)).toBeNull();
    expect(gunGroupFor(null, 'turret', 't1')).toBeNull();
    expect(turretDrawn(v, 'nope')).toBe(false);
    expect(turretDrawn(null, 't1')).toBe(false);
    expect(turretDrawn(v, 't2')).toBe(true);
  });
});
