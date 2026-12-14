# Camouflage implementation plan

Status: done
Spec: `docs/specs/2026-12-14-camouflage-design.md`

- [x] Task 1: Data: paint, foliage, nets, smoke launchers
- [x] Task 2: Builder tab and rendering
- [x] Task 3: Concealment in spotting, bushes on the maps
  - The 6 spawn-sight tests skipped here were re-enabled in Task 5.
- [x] Task 4: Knocked-off foliage, blocked optics, smoke in fights and AI
- [x] Task 5: Balance, e2e, README

Order: 1; then 2 and 3 in parallel; then 4; then 5.

## Task 1: Data
New `src/tank/camo.ts`; `types.ts`, `design.ts`, `storage.ts`, `presets.ts`, `levels.ts`, `mounting.ts`.
Paint (pattern, colours, scale), foliage mounts, nets, smoke launchers; cost, mass, validation, defaults.
Tests: stats; validation; old saves load unchanged.

## Task 2: Builder and rendering
`src/ui/builder*.ts`, `viewEdit.ts`, `src/render/tankMesh.ts`, new paint and foliage modules.
A "Camouflage" tab; paint on the whole tank; drag foliage; nets and launchers shown.
Tests: builder model; meshes; browser test paints a tank.

## Task 3: Concealment
`src/tank/spotting.ts`, `scenery.ts`, `src/sim/world.ts`, `src/render/scenery.ts`.
Spotting distance scales with paint match to the ground, stillness, size, foliage, nets and vegetation
in the line of sight. Bushes added to maps and drawn.
Tests: each factor and their combination (floor about half); firing cancels; bushes placed and drawn.

## Task 4: Drawbacks and smoke
`src/sim/combat.ts`, `damage.ts`, `partHit.ts`, `world.ts`, `ai.ts`, `enemyController.ts`, `fight.ts`, `hud.ts`.
Hits remove foliage and nets; covering narrows a view; smoke clouds block sight; G fires smoke; AI uses it.
Tests: each rule; smoke blocks sight but not shells.

## Task 5: Finish
Headless balance and retune, e2e, README.
