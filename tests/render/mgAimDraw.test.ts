import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDesignMesh, setMgAim, setSponsonAim, setTurretPitch, setTurretYaw } from '../../src/render/tankMesh';
import { alignGuns, muzzleOf } from '../../src/sim/combat';
import { createWorld } from '../../src/sim/world';
import { leePreset, markVFemalePreset } from '../../src/tank/presets';
import { isSponsonSlot, isTurretSlot } from '../../src/tank/turrets';
import { mgAimOf } from '../../src/ui/mgFire';
import type { Design, Gun, V3 } from '../../src/tank/types';

const mg = (caliber: number): Gun => ({ kind: 'mg', caliber, length: 60, mantlet: 10 });

/** Casemate, sponson, bow, cupola and coax MGs on one Lee. */
function everyMount(): Design {
  const d = leePreset();
  d.casemate = { gun: mg(7.7), y: d.casemate!.y };
  d.sponsons = (['left', 'right'] as const).map((side) => ({ side, z: 0, y: 0.9, bulge: 0.5, gun: mg(7.7), armor: 12 }));
  d.bowGun = { gun: mg(7.7), y: 0.9 };
  d.turrets[0].coax = mg(7.7);
  const c = d.parts.find((p) => p.kind === 'cupola')!;
  if (c.kind === 'cupola') c.mg = mg(7.7);
  return d;
}
function heavyTurret(): Design {
  const d = leePreset();
  d.turrets[0].gun = mg(12.7);
  return d;
}

const AIMS: Record<string, V3> = {
  left: [20, 3, 2],
  right: [-20, 3, 2],
  behind: [4, 3, -20],
  'high left': [8, 12, 6],
  'high ahead': [1, 14, 12],
};

describe('drawn barrels point where the sim shoots', () => {
  it.each([
    ['every MG mount', everyMount()],
    ['heavy MG turret', heavyTurret()],
    ['Mark V (female)', markVFemalePreset()],
  ])('%s', async (_, design) => {
    const w = await createWorld();
    const t = w.spawnTank(design, [0, 0.6, 0], 'player');
    for (let i = 0; i < 120; i++) w.step(1 / 60);
    const vis = buildDesignMesh(design);
    const off: string[] = [];
    for (const [name, aim] of Object.entries(AIMS)) {
      t.aimAt(t.toWorld(aim));
      alignGuns(t, null);
      const p = t.pose();
      vis.root.position.set(...p.pos);
      vis.root.quaternion.set(...p.quat);
      for (const [id, yaw] of Object.entries(t.turretYaws)) setTurretYaw(vis, id, yaw);
      for (const g of t.guns) {
        if (isTurretSlot(g.slot)) setTurretPitch(vis, g.slot, g.pitch);
        if (isSponsonSlot(g.slot)) setSponsonAim(vis, g.slot, g.yaw, g.pitch);
        if (g.slot === 'casemate' && vis.casemateGun) {
          vis.casemateGun.rotation.y = g.yaw;
          vis.casemateGun.rotation.x = -g.pitch;
        }
        if (vis.mgGuns.has(g.slot)) {
          const a = mgAimOf(t, g);
          setMgAim(vis, g.slot, a.yaw, a.pitch);
        }
      }
      vis.root.updateMatrixWorld(true);
      for (const g of t.guns) {
        const mesh = vis.mgGuns.get(g.slot) ?? vis.sponsonGuns.get(g.slot) ?? vis.turretGuns.get(g.slot) ?? vis.casemateGun!;
        const drawn = mesh.getWorldDirection(new THREE.Vector3());
        const deg = THREE.MathUtils.radToDeg(drawn.angleTo(new THREE.Vector3(...muzzleOf(t, g.slot)!.dir)));
        if (deg > 1) off.push(`${name} ${g.slot} ${deg.toFixed(1)}`);
      }
    }
    expect(off).toEqual([]);
  });
});
