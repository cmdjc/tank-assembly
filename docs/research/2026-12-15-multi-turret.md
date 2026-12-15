# Research: where a single turret is assumed (2026-12-15)

`Design.turret: Turret | null` and `GunSlot = 'turret' | 'casemate'` are baked in. Reference counts of
`turret` by file (src only): builderModel 32, builder 27, design 25, combat 22, mounting 20, viewEdit 16,
damage 14, world 12, tankMesh 12, fight 10, storage 7, internalsView 6, shapeEditor 5, concealment 5,
types/spotting/levels/rivalry 4 each, the rest 3 or fewer.

Findings per area:
- **Geometry/design** (`geometry.turretSolidOf`, `design.turretPivot`, `computeStats`): one solid and one
  pivot (hull deck height at `ringZ`). Mass, cost, turn rate and ring-fit checks are single-turret.
- **Parts** (`Mount.body: 'hull'|'upper'|'turret'`, `Internal.mount`, `Part.gun`): "turret" means the one turret.
  Internals and parts need to name which turret.
- **Sim** (`world.ts`): one `turretYaw`, `turretSolid`, `turretOrigin`, `turretTurnRate`. Mass centre built
  from one turret.
- **Combat** (`combat.ts`): rays are tested against hull plus one turret solid in the turret frame
  (`toTurretFrame`/`fromTurretFrame`); `gunState` for slot 'turret'; fire/aim loops by slot.
- **Damage** (`damage.ts`): `guns: {turret, casemate}` HP; `hit.solid: 'hull'|'turret'`; `turretYaw` on hits.
- **Render** (`tankMesh.ts`, `camoMesh.ts`): one turret group.
- **UI** (`builder*.ts`, `viewEdit.ts`, `fight.ts`, `hudModel.ts`): Turret tab edits `design.turret`; fight
  views and sights pick the "turret gun".
- **Storage** (`storage.ts`): `turret` read from JSON; old saves must still load.
- **AI/levels/rivalry**: enemies read `turret` slot only; stay single-turret.

Recommendation: do a behaviour-preserving mechanical migration first (`turrets: Turret[]`, ids, parent
links, gun slot ids, with everything still driving turret 0), then make each subsystem truly multi-turret.
Every later task then starts from a green build and test suite.
