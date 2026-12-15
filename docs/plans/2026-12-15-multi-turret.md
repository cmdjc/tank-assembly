# Multiple turrets (plan, 2026-12-15)

Spec: `docs/specs/2026-12-15-multi-turret-design.md` · Research: `docs/research/2026-12-15-multi-turret.md`
Branch: `feat/multi-turret`. Status: complete

- [x] Task 1: Data model migration (behaviour-preserving)
- [x] Task 2: Geometry, design stats and validation for several turrets
- [x] Task 3: Mounting, parts, nets and concealment per turret
- [x] Task 4: Sim and combat (yaw per turret, fire all, hits through the chain)
- [x] Task 5: Damage and crew per turret gun
- [x] Task 6: Rendering (meshes, camo)
- [x] Task 7: Fight UI, HUD, sights and views
- [x] Task 8: Builder model and UI (turret list, add/remove/reparent)
- [x] Task 9: README, e2e, balance pass

Dependencies: 1 → 2 → 3. After 3: tasks 4, 6 and 8 are independent (4 → 5, 4 → 7). 9 is last.
Every task keeps `npm run typecheck`, `npm test` and `npm run build` green.

## Task 1: Data model migration
Files: `src/tank/types.ts`, new `src/tank/turrets.ts`, `src/tank/storage.ts`, `src/tank/presets.ts`,
`src/devTank.ts`, `src/tank/levels.ts`, and every caller of `d.turret` (mechanical).
- `Design.turrets: Turret[]` (replaces `turret`), `Turret.id`, `Turret.parent`; `GunSlot` and
  `Mount.body`/`Internal.mount` carry turret ids; `Design.version: 3`; `turrets.ts` helpers.
- Storage reads v2 (migrates to `t1`) and v3; presets/levels converted.
- Everywhere else: behaviour is unchanged and uses the first turret (`turretsOf(d)[0]`).
Tests: storage migration and round trip, helpers, every existing test passes (updated fixtures).

Note (merged 498108c): stopgap helpers in `src/tank/turrets.ts` (`isTurretBody`, `isTurretSlot`, `gunKey`, `firstTurretId`, `slotGun`) treat every turret as "the first turret"; later tasks must replace them. `parentChain` returns root first. Record keys `damage.guns.turret` / `canFire.turret` stay until Task 5. Storage key is still `tank-assembly:v2:design:N`.

## Task 2: Geometry, design stats and validation
Files: `geometry.ts`, `design.ts`, tests. Origin of each turret in the hull frame via the parent chain;
ring-fit on parent, no overlap between siblings, no cycle, cap 4; mass/cost/armor/turn rate per turret
(`turretTurnRate` per turret); Check messages naming the turret.

Note (Task 2 merged): `turretFrameChain`/`turretOriginOf` live in `turrets.ts`; `turretSolidById` in `geometry.ts`; `turretTurnRate(d,id)` and `Stats.turretTurnRates` exist (a carrying turret is slower). Camo nets still count as load on the first turret only; Task 3 must fix that. `deckY`, `turretPivot` and the internals/parts/foliage checks still use the first turret.

## Task 3: Mounting, parts, nets, concealment
Files: `mounting.ts`, `concealment.ts`, `camo.ts`, `spotting.ts`, `partHit.ts`, `obstruction.ts`.
Parts, internals and foliage mount to any turret by id; refitting follows each turret; nets and the
size/height figures count every turret (the highest roof).

Note (Task 3 merged): `Looker.turretYaws` (optional, each turret's yaw relative to its parent) is how spotting places parts; Task 4 must fill it from the sim. A turret net's mass counts once while it loads every turret. `defaultParts` adds one sight per turret (`sight-turret` for the first, `sight-<id>` for others). `deckY`/`turretPivot` still use the first turret.

## Task 4: Sim and combat
Files: `sim/world.ts`, `sim/combat.ts`. `turretYaw` becomes per turret; chain frames compose; the
aim loop turns each turret toward the cursor; fire-all; shells test every turret solid; mass centre
includes all turrets.

Note (Task 4 merged): `SimTank.turretYaws` (id -> yaw relative to parent), `turretWorldYaw(id)`, `turretRigs`, `fireTurrets()`, `HitEvent.turret?: string`, `slotConfig(design, slot)`, `toTurretChain/fromTurretChain(t, id, p)`, `centreOfMass` exported. `GunState.slot` is the turret id. All turret guns still share `damage.guns.turret` via `gunKey` (Task 5 replaces it). `damage.ts` `enterTank`/`applyShell` still use the first turret's pivot (Task 5). `ui/fight.ts` still poses one turret from `turretYaw` and fires via the old path (Task 7 must use `fireTurrets()` and `turretYaws`). Turrets have no yaw limits (360 degrees).

## Task 5: Damage and crew
Files: `damage.ts`, tests. `guns` HP per slot; `hit.solid` names the turret; a turret hit continues into
its parent turret or hull through the ring; alive while any gun or the drive works.

Note (Task 5 done): `DamageState.guns` is a record by slot (turret ids + 'casemate'); `gunHp(s, slot)`, `canFire(d, s, slot)`; `status().canFire` is by slot plus aggregate `turret` (any turret gun). `guns.turret` stays as a non-enumerable alias of the first turret's gun until Task 7 stops using it. `Hit.solid`/`Entry.solid` is 'hull' or a turret id; `turretYaws` (own yaws) replaces `turretYaw`. Turret racks feed their turret and the turrets it carries; hull racks feed all.

## Task 6: Rendering
Files: `render/tankMesh.ts`, `camoMesh.ts`. One group per turret, nested under its parent's group, yaw per turret.

Note (Task 6 merged): `TankVisual` has `turrets`, `turretGuns`, `turretNets` maps keyed by turret id, plus `setTurretYaw(v, id, yaw)` (relative to parent) and `setTurretPitch(v, id, pitch)`; `v.turret`/`v.turretGun` still mean the first turret. Task 7 (fight.ts) and Task 8 (viewEdit.ts) must switch to the maps. Smoke launchers stay on the first turret.

## Task 7: Fight UI, HUD, sights
Files: `ui/fight.ts`, `hudModel.ts`, `views.ts`, `lastChance.ts`. Fire every gun; one landing ring per gun;
crew views and sights use the gun the part belongs to; movement-limit message names the turret.

## Task 8: Builder
Files: `ui/builderModel.ts`, `ui/builder.ts`, `viewEdit.ts`, `internalsView.ts`, `shapeEditor.ts`, `partDrag.ts`.
Turret list with select/Add/Remove, mounted-on choice; removing a turret re-homes or removes its children,
internals and parts (with a message); all existing turret edits act on the selected turret.

## Task 9: Finish
README (replace the "no multiple turrets" limit, controls, builder), e2e spec for a two-turret tank,
full suite, build.

Note (Task 9 done): e2e `e2e/multi-turret.spec.ts` builds two side-by-side turrets and a stacked pair through the builder and starts practice level 1 (Quick battle always uses the Scout preset, so the builder route is the one that uses the built design); it checks that one held left click puts both turret guns on reload and spends two rounds. Removed `slotGun` and the `guns.turret` alias; kept `gunKey` (AI fire orders), `isTurretBody`, `isTurretSlot`, `firstTurretId`, `turretSolidOf` (still used by real code).
