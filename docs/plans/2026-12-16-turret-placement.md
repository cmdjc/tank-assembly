# Turret sideways placing and heading (plan, 2026-12-16)

Spec: `docs/specs/2026-12-16-turret-placement-design.md`. Branch: `feat/turret-placement`. Status: complete.

- [x] Task 1: Data model, storage and geometry (ringX, mountYaw, frame chain, validation)
- [x] Task 2: Sim, combat, damage and spotting use the heading and offset
- [x] Task 3: Rendering and fight views (meshes, sights, reticles follow the heading)
- [x] Task 4: Builder model and UI (sliders, plan-view drag, refit)
- [x] Task 5: README, e2e, finish

Dependencies: 1 first. Then 2 and 4 are independent. 3 needs 2. 5 is last.
Every task keeps `npm run typecheck`, `npm test` and `npm run build` green.

## Task 1: Data model, storage, geometry
Files: `src/tank/types.ts`, `turrets.ts`, `geometry.ts`, `design.ts`, `storage.ts`, `presets.ts`, tests.
- `Turret.ringX`, `Turret.mountYaw` (required in the type, default 0 in presets and the builder's new turret);
  `LIMITS.turretX`, `LIMITS.mountYaw`.
- `turretFrameChain` returns each frame's origin AND heading (cumulative `mountYaw`, yaw 0); the child's
  offset `(ringX, ringZ)` is rotated by the parent's cumulative heading; `turretOriginOf` stays correct.
- Ring fit uses the point `(ringX, ringZ)` on the parent; sibling overlap uses 2D distance; Check messages
  mention a ring that does not fit at its x.
- Storage: optional on read (0), written always, range checked.
Tests: frame chain with x and heading, nested chain, fit and overlap, storage defaults and rejection.

Note (Task 1 merged): `TurretFrame.heading` is the cumulative `mountYaw`; `turretHeadingOf(d, id)` returns it. Rotation about +y matches
`fromTurretFrame`: (x, z) -> (x cos h + z sin h, -x sin h + z cos h). `topAt/topOfSolids/ringFits` take an optional x.
`turretPivot` returns `[ringX, y, ringZ]` for the first turret. `tankMesh.ts` (turret group position) and the sim ignore `ringX` and heading until Tasks 2-3.

## Task 2: Sim, combat, damage, spotting
Files: `sim/world.ts`, `sim/combat.ts`, `tank/damage.ts`, `tank/spotting.ts`, tests.
Frames (`toTurretFrame`/`fromTurretFrame`) include `mountYaw`; gun aim computes the wanted traverse
relative to the heading; muzzle and landing ring use the world bearing; ray tests use rotated and offset
solids; mass centre includes `ringX`; spotting `Looker` uses the heading; damage frames match.

Note (Task 2 merged): `SimTank.turretYaws[id]` is the traverse from the turret's own heading (0 at the start; never includes `mountYaw`).
A turret frame rotates relative to its parent by `mountYaw + turretYaws[id]`. `GunState.yaw` is the TOTAL hull-relative bearing (sum of
mountYaw + traverse over the chain). `SimTank.turretWorldYaw(id)` returns the same total. `TurretRig.offset` is now the raw
`(ringX, roofY, ringZ)` in the parent's frame (`fight.ts:124` reads `turretRigs`). `Looker.turretYaws`/`Hit.turretYaws` are traverse only.
`fight.ts:~1086` passes `tank.turretYaws` to `setTurretYaw`: visual rotation must be `mountYaw + turretYaws[id]`.

Note (Task 4 merged): `placeTurret({x,z,yaw}, id)` in `builderModel.ts`, `planToRingOffset`, `headingDegrees/FromDegrees`; sliders
`slider-turret-x` and `slider-turret-heading`; ring drag and heading arrows in `shapeEditor.ts` on the Hull/Superstructure tabs (no DOM test:
Task 5's e2e should cover the sliders and the drag).

## Task 3: Rendering and fight views
Files: `render/tankMesh.ts`, `render/camoMesh.ts`, `ui/fight.ts`, `ui/views.ts`, `ui/hudModel.ts`.
Turret groups are positioned at x, rotated by `mountYaw` plus the live yaw; crew views, sights and
reticles use the world bearing.

Note (Task 3 merged): `setTurretYaw(id, traverse)` adds the static `mountYaw` (stored in `group.userData.mountYaw`); fight.ts needed no change.
Known cosmetic gap: the camo paint position for a turned turret ignores the turret's own rotation (pattern slightly offset). Not covered by unit tests,
left for Task 5's e2e: the rear-facing turret in a real fight and the builder 3D view, gunner/cupola crew views on a rear turret, landing rings and the
aim-limit message with a turned turret.

## Task 4: Builder
Files: `ui/builderModel.ts`, `ui/builder.ts`, `ui/partDrag.ts` (or the plan-drag tool), `viewEdit.ts`.
Sliders X, Z, heading (degrees); dragging the ring on the plan view; clamp and refit; Check messages.

## Task 5: Finish
README (controls/builder/design rules, remove any "turrets stay centred" text), e2e for an off-centre
rear-facing turret, full suite and build.

Note (Task 5 merged): `e2e/turret-placement.spec.ts` covers the sliders, the off-hull refusal and a rear-facing off-centre turret starting backwards. It fires the
first shot with `player.fireTurrets()` because the first pointer event traverses the turret toward the cursor. Not covered: the plan-view ring drag with real
pointer events, the builder 3D view, gunner/cupola crew views on a rear turret, landing rings with a turned turret, camo paint offset on a turned turret.
