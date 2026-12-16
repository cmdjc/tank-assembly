# Machine guns Implementation Plan

> **For agentic workers:** Execute with the dev-workflow (Sonnet implementer per task, own worktree, Opus review), which follows superpowers:subagent-driven-development. Steps use checkbox syntax.

**Goal:** Add player-only machine guns that cannot penetrate armor but strip a tank's soft spots (open hatches, slits, optics, camouflage, tracks), mountable on a sponson, the hull bow, a cupola, coaxially with a turret gun, or as a heavy-MG turret, fired with a held key, plus a Mark V female preset.

**Architecture:** A `Gun` gets `kind?: 'mg'`. Any gun with that kind, in any slot, fires on the MG key from its own MG ammo pool and shoots cheap bullets (not Rapier bodies); cannons are unchanged. New slots: `'bow'`, `'cupola:<partId>'`, `'coax:<turretId>'`. Bullet hits go through a pure rules module (`mgDamage.ts`) that only damages soft spots.

**Tech Stack:** TypeScript, Vite, Three.js, Rapier, Vitest, Playwright.

**Spec:** `docs/specs/2026-12-16-machine-guns-design.md` · Research: `docs/research/2026-12-16-machine-guns.md`
Branch: `feat/machine-guns`. Status: not started.

- [x] Task 1: MG data model: gun kind, spec, ammo box, storage, stats
- [x] Task 2: MG mounts in the data: bow, cupola, coax, heavy-MG turret, sponson/casemate MG
- [x] Task 3: MG sim: bullets, held fire, MG ammo, arcs
- [x] Task 4: MG hit rules and damage: soft spots only
- [x] Task 5: MG rendering
- [x] Task 6: Builder: MG mounts, ammo box, class choice
- [x] Task 7: Fight UI: F key, HUD, rings, ammo, sound
- [ ] Task 8: Mark V female preset, balance, README, e2e

Dependencies: 1 → 2 → 3 → 4. After 2: tasks 5 and 6 are independent of 3/4 and of each other (6 also needs the `mgbox` from 1). 7 needs 3 (and 4 for hit feedback). 8 is last.
Every task keeps `npm run typecheck`, `npm test` and `npm run build` green.

## Method: strict TDD for every task

Each implementer invokes `superpowers:test-driven-development` and works red -> green -> refactor, with no production code before a failing test:
1. **Red:** write the task's tests first, run them, see them fail for the right reason, paste the output.
2. **Green:** the least code that passes; run the new tests and the full suite.
3. **Refactor** with tests green; run `npm run typecheck && npm test`.
4. Commit only when green. UI and mesh logic goes into testable functions first; only the thin DOM/Three.js layer is hand-checked, and by the e2e in Task 8.
Timing assertions must be robust under the parallel full suite (a generous bound, or count work instead of time). Never loosen an existing balance band.

## Global Constraints

- Units: metres, kg, mm; +z forward, +y up; left is +x, right is -x.
- New ranges go into `LIMITS`; the UI and the storage reader clamp to them. New `Design` fields are optional and default to none, so older saves load unchanged; `Design.version` stays 3.
- MG caliber `LIMITS.mgCaliber = [7, 15]` mm. `mgSpec(gun)`: `rate = 12 - 0.4 * (caliber - 7)` rounds/s, `damage = 0.3 * caliber`, `penetration = 0.5 * caliber` mm (at most 7.5: below the thinnest plate, `LIMITS.armor` min 10, so an MG bullet can never penetrate any plate), `bulletSpeed = 700` m/s, `spread = 0.6` degrees, `mass = 0.4 * caliber` kg.
- MG ammo: a new internal kind `'mgbox'` with `rounds` in `LIMITS.mgRounds = [100, 2000]`; mass 0.03 kg per round plus the box; a separate pool `DamageState.mgAmmo`. No box means no MG fire (the builder warns).
- Control: the key `F`, held, fires every MG that can fire at its own rate. Left click, right click and Space are unchanged.
- Soft-spot damage per bullet (in `mgDamage.ts`): flush openings (slit, visor) and parts on an open hatch: `PART_HP / 25`; periscopes and sights: `PART_HP / 100`; closed armored optics: 0. A bullet that hits foliage or a net knocks it off with probability 0.15; the beam is never knocked off. A track chip is `HP.track / 500` per bullet. Armor, internals and guns take no MG damage.
- Enemy tanks do not use MGs; AI, levels and rivalry are unchanged. No infantry.
- Slots: `'bow'` (hull front beside the casemate, +-25 degrees, pitch like the casemate), `'cupola:<partId>'` (pintle, 360 degrees at 0.8 rad/s, pitch -10 to +60 degrees), `'coax:<turretId>'` (aims exactly as that turret's main gun). A turret id must not start with `sponson-`, `cupola:`, `coax:` or equal `bow` or `casemate` (extend the existing reserved-id check).
- No new dependencies.

## Review Focus

- A design with no MG, no `mgbox` and old saves behaves exactly as before (stats, saves, balance fights unchanged).
- An MG with no ammo box, or an empty pool, does nothing and says why; it never throws.
- A heavy-MG turret (turret gun `kind: 'mg'`) must not fire on left click and must not be counted as a cannon for "needs a gun" or last-chance logic wrongly.
- Holding F with no MG fitted does nothing; releasing F stops fire at once; a destroyed gun stops firing.
- Bullets never penetrate any plate, even against a design with the thinnest armor (10 mm) and the biggest MG (15 mm).
- An MG on a destroyed or knocked-off mount (a destroyed cupola, a removed turret) neither fires nor throws.
- Hundreds of bullets in flight cost no physics bodies and finish quickly in the headless fights.

---

## Task 1: MG data model

**Files:** `src/tank/types.ts`, `src/tank/parts.ts`, `src/tank/design.ts`, `src/tank/storage.ts`; tests in `tests/tank/machineGuns.test.ts` (new), `tests/tank/storage.test.ts`.

**Interfaces:**
- Produces: `Gun.kind?: 'mg'`; `LIMITS.mgCaliber`, `LIMITS.mgRounds`; `mgSpec(g: Gun): { rate; damage; penetration; bulletSpeed; spread; mass; barrel }` (`parts.ts`); `Internal` variant `{ kind: 'mgbox'; rounds: number }` with `mgBoxSpec(i): { mass; length; radius }`; `isMg(g: Gun): boolean`; `Stats.mgRounds: number` and `Stats.guns` entries for MGs; `validate` messages for an MG caliber out of range, an MG fitted without any `mgbox` ("has no ammunition box"), and `kind: 'mg'` with a cannon-only field set to a cannon value.

- [ ] **Step 1: Write failing tests:** `mgSpec figures follow the Global Constraints (7.7 mm and 14.5 mm)`, `penetration is below the thinnest armor for every legal caliber`, `an mgbox adds mass and its rounds to the stats`, `validate flags an MG with no mgbox`, `validate flags an MG caliber outside 7..15`, `storage round-trips kind mg and mgbox and old saves load unchanged`, `a cannon with kind absent keeps every old number`.
- [ ] **Step 2: Run** `npx vitest run tests/tank/machineGuns.test.ts tests/tank/storage.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** the types, `mgSpec`, `mgBoxSpec`, `isMg`, stats, validation and storage (clamp, default, drop unknown kinds).
- [ ] **Step 4: Run** `npm run typecheck && npm test`; expect PASS; refactor.
- [ ] **Step 5: Commit** `feat: machine gun data model`.

Note (Task 1 merged): `isMg`, `mgSpec` (barrel = caliber*60/1000), `mgBoxSpec` (mass 5 + 0.03*rounds), `Stats.mgRounds`, MG guns in `Stats.guns` with `reload = 1/rate`; `maxCaliber(d)` skips MG guns (so an MG-only tank has `maxCaliber` 0); `mgbox` HP is a placeholder 80 and cannot explode; `mgbox` may sit in a turret. KNOWN GAPS for later tasks: the validate rule "needs at least one ammo rack" still fires for an MG-only tank (Task 2 must relax it when every gun is an MG); `gunSpec` is still called directly on any gun in the sim, UI and renderer, so an MG gets cannon figures there (Task 3 and later tasks must switch those call sites to `mgSpec` for MG-kind guns). The storage convention is: top-level values out of range reject the save, sponson values clamp.

## Task 2: MG mounts in the data

**Files:** `src/tank/types.ts`, `src/tank/turrets.ts`, `src/tank/geometry.ts`, `src/tank/mounting.ts`, `src/tank/design.ts`, `src/tank/storage.ts`; tests `tests/tank/mgMounts.test.ts` (new).

**Interfaces:**
- Consumes: Task 1 types, `sponsonSlot`, `turretSlot`, `Part` (cupola).
- Produces: `Design.bowGun?: { gun: Gun; y: number }` (always an MG); `Turret.coax?: Gun` (always an MG); `Part` cupola gains `mg?: Gun`; slot helpers `bowSlot = 'bow'`, `cupolaSlot(partId)`, `coaxSlot(turretId)`, `isMgSlot(slot): boolean` (bow, cupola, coax); `mgGunsOf(d): { slot: GunSlot; gun: Gun }[]` listing every MG on the tank in every slot (sponson, casemate, turret main gun, bow, cupola, coax); `isTurretSlot`, `gunKey`, `hasGun` and the reserved-id check updated so the new slots are not treated as turrets; `validate` rules: a bow gun needs the hull front, a cupola MG needs a cupola part that exists, a coax needs its turret, a turret gun with `kind: 'mg'` is allowed with caliber in `mgCaliber` (the heavy-MG turret), and "the tank needs at least one gun" counts MGs.

- [ ] **Step 1: Write failing tests:** `slot helpers name bow, cupola:<id>, coax:<id>`, `mgGunsOf lists all six kinds of mount`, `a heavy MG turret is valid with a 12.7 mm gun and not with 20 mm`, `a cupola MG on a missing cupola is invalid`, `a turret id 'coax:t1' or 'bow' is rejected`, `a tank whose only guns are MGs is valid`, `storage round-trips every mount and drops unknown ones`.
- [ ] **Step 2: Run** `npx vitest run tests/tank/mgMounts.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** the fields, helpers, geometry (a small box for the bow gun at the front of the hull), validation and storage.
- [ ] **Step 4: Run** `npm run typecheck && npm test`; PASS; refactor.
- [ ] **Step 5: Commit** `feat: machine gun mounts`.

Note (Task 2 merged): slot helpers in `turrets.ts`: `bowSlot`, `isBowSlot`, `cupolaSlot(id)`, `coaxSlot(id)`, `parseCupolaSlot`, `parseCoaxSlot`, `isMgSlot`, `isReservedTurretId`, `mgGunsOf(d)` (every MG on the tank, with its slot); `MG_GUN = { length: 60, mantlet: 10 }` and `BOW_GUN_X = 0.45` (the bow gun sits that far to the LEFT, +x, of the centre line on the hull front, beside the casemate; sim and renderer must both use it) in `parts.ts`; `Design.bowGun?: { gun, y }`, `Turret.coax?`, cupola `Part.mg?`. `gunKey` maps `coax:*` to 'turret' and bow/cupola to 'casemate' (record keys in damage/AI only; the sim must use real slots). The "needs an ammo rack" rule is skipped for an all-MG tank. A sight whose `gun` is an MG slot passes `hasGun`.

## Task 3: MG sim: bullets, held fire, MG ammo, arcs

**Files:** `src/sim/combat.ts`, `src/sim/world.ts`, `src/tank/damage.ts` (`mgAmmo` in the state only), new `src/sim/bullets.ts`; tests `tests/sim/machineGuns.test.ts`.

**Interfaces:**
- Consumes: `mgGunsOf`, `mgSpec`, `isMg`, slot helpers.
- Produces: `GunState` entries for every MG slot (rest yaw, arc, rate); `SimTank.fireMgs(held: boolean, spawn): void`, called each step with the F key state, firing every MG that has ammo and is not destroyed, at `mgSpec.rate` with `spread`; `DamageState.mgAmmo` (starts at the sum of `mgbox` rounds, drops one per bullet); `fireTurrets`/`fireHull`/`fire(slot)` skip MG-kind guns; bullets live in a plain array in `bullets.ts` (`Bullet { pos; vel; owner; spec }`, `stepBullets(dt)` with gravity, a ray test per step against the target solids, no Rapier bodies) and emit `HitEvent`s through `resolveMgHit` (Task 4; here a stub that records the hit and ricochets).

- [ ] **Step 1: Write failing tests:** `holding F for one second fires about rate bullets from each MG`, `no mgbox or empty mgAmmo fires nothing`, `a destroyed MG stops firing`, `releasing F stops fire at once`, `bow arc clamps to +-25 degrees; the cupola turns through 360 at 0.8 rad/s; a coax aims as its turret`, `a heavy-MG turret does not fire on fireTurrets but does on fireMgs`, `a cannon tank is unchanged (headless balance fights pass)`, `500 bullets in flight create no Rapier bodies and step in under a generous bound`.
- [ ] **Step 2: Run** `npx vitest run tests/sim/machineGuns.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** `bullets.ts`, the gun states, `fireMgs`, ammo accounting, and the skips in the cannon paths.
- [ ] **Step 4: Run** `npm run typecheck && npm test`; PASS; refactor.
- [ ] **Step 5: Commit** `feat: machine gun fire in the sim`.

Note (Task 3 merged): `src/sim/bullets.ts`: `Bullet`, `MgSpec`, `MgHitEvent { shooter, target, point, mg: true, solid, bounced }`, `MgStrike { point, dir, solid, part? }`, `BULLET_LIFE = 2`, `resolveMgHit(design, state, hit, spec, rng): { bounced }` (a STUB returning `{ bounced: true }`; Task 4 replaces the body and may widen the result, keeping the signature), `stepBullets(world, h)`; `SimWorld.bullets`, `SimWorld.mgHits`; `SimTank.fireMgs(held, spawn?)`, `spawnBullet`, `mgRng` (seeded `mulberry32(1)`); `DamageState.mgAmmo`; guns for `bow`, `coax:<id>`, `cupola:<id>` (HP entries in `damage.guns`); `GUN.BOW_ARC/CUPOLA_RATE/CUPOLA_ELEV_MIN/CUPOLA_ELEV_MAX`; `GunState.frame?`. The coax mount is turret-local `[0.12, gunY, front z]` but the mesh sits 0.14 m beside the main gun: Task 7 must make them agree (export one `COAX_X` constant from `parts.ts`). KNOWN GAPS: bullets only test hull, sponson and turret solids (Task 4 adds tracks, parts, camo); a destroyed `mgbox` keeps its share of `mgAmmo` (Task 4: clamp `mgAmmo` to the rounds of living boxes); `status()` in `damage.ts` only knows turret, casemate and sponson slots, so an all-MG tank is "alive" only while it can drive and `canFire` has no bow/cupola/coax keys (Task 4: count MG slots in `canFire` and `alive`, with `mgAmmo > 0`). Warning: branch `feat/gun-types` (another session, unmerged) conflicts with this branch in 9 files; whichever lands second resolves them.

## Task 4: MG hit rules and damage

**Files:** new `src/tank/mgDamage.ts`, `src/sim/bullets.ts` (replace the stub), `src/tank/damage.ts`, `src/sim/combat.ts`; tests `tests/tank/mgDamage.test.ts`.

**Interfaces:**
- Consumes: `partHit.ts` (flush openings, `underPart`), `DamageState.open`, foliage/net/`knocked` helpers, `HP.track`, `PART_HP`.
- Produces: `resolveMgHit(design, state, hit: { point; dir; solid; part? }, spec, rng): { partId?: string; partDamage: number; knocked: string[]; trackChip?: 'left' | 'right'; bounced: boolean }` (pure; `rng: () => number` injected for tests); the sim applies the result to `DamageState` and emits a `HitEvent` with `knocked` and a new `mg: true` flag.

- [ ] **Step 1: Write failing tests:** `a bullet on plain armor bounces and changes nothing`, `no legal MG can penetrate the thinnest armor`, `a bullet in an open slit does PART_HP/25`, `the same slit with a closed hatch takes none; closed armored optics take none`, `a periscope or sight takes PART_HP/100`, `25 slit hits destroy an open viewport and it stays blind`, `a bullet through foliage or a net knocks it off with probability 0.15 (injected rng at 0.1 and 0.2)`, `the beam is never knocked off`, `a track hit chips HP.track/500`, `internals and guns take nothing`.
- [ ] **Step 2: Run** `npx vitest run tests/tank/mgDamage.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** `resolveMgHit` and wire it into the bullet step; the sim calls it with `Math.random`-free seeded rng from the world (follow how existing hits get randomness).
- [ ] **Step 4: Run** `npm run typecheck && npm test`; PASS; refactor.
- [ ] **Step 5: Commit** `feat: machine gun soft-spot damage`.

Note (Task 4 merged): `src/tank/mgDamage.ts`: pure `resolveMgHit(design, state, hit, spec, rng): MgResult`, `applyMgResult(state, res)`, `softSpotDamage(part, open)`, `MG_KNOCK_CHANCE`, `SLIT_DAMAGE`, `OPTIC_DAMAGE`, `TRACK_CHIP`. A slit has no cover so it is always exposed; a visor and other covered parts take damage only while `state.open`. `MgHitEvent` gained optional `partId`, `partDamage`, `knocked`, `trackChip`; `solid` may be `track:left|right` or `foliage`. `status().canFire` has keys `bow`, `cupola:<id>`, `coax:<id>`; `alive` counts MGs with ammo; `mgAmmo` is clamped to living `mgbox` rounds. Known quirk: the bow gun aims by the hull, not by `aimAt`.

## Task 5: MG rendering

**Files:** `src/render/tankMesh.ts`, `src/render/tracers.ts`, `src/render/effects.ts`, `src/render/partMesh.ts`; tests `tests/render/machineGuns.test.ts`.

**Interfaces:**
- Consumes: Tasks 1–2 slots and fields; existing `gunGroup`, `setSponsonAim`, `setTurretYaw`.
- Produces: meshes for the bow gun, the cupola pintle gun, the coax barrel (inside the turret group), a thin MG barrel with a flash hider for sponson/casemate/turret MGs, an `mgbox` xray mesh; `TankVisual.mgGuns: Map<string, THREE.Group>` keyed by slot with `setMgAim(v, slot, yaw, pitch)`; a small tracer and muzzle flash helper `mgTracer(scene, from, to)`.

- [ ] **Step 1: Write failing tests:** `a design with a bow gun, a cupola MG and a coax has a group for each slot`, `setMgAim moves only that group`, `a heavy-MG turret draws a thin barrel`, `a design with no MG has the same structure as before`.
- [ ] **Step 2: Run** `npx vitest run tests/render/machineGuns.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** the meshes and the helpers.
- [ ] **Step 4: Run** `npm run typecheck && npm test`; PASS; refactor.
- [ ] **Step 5: Commit** `feat: machine gun meshes`.

Note (Task 5 merged): `mgGunGroup(gun, paint, at?, ball?)`, `TankVisual.mgGuns: Map<slot, Group>` (the sponson, casemate and heavy-MG turret entries are the same group objects as `sponsonGuns`/`casemateGun`/`turretGuns`), `setMgAim(v, slot, yaw, pitch)`, `mgTracer(scene, from, to)` and `mgFlash(scene, at)` in `tracers.ts` (they remove themselves after about 90 ms of real time via setTimeout, not through a per-frame update). Task 7 must call `setMgAim` every frame for EVERY MG slot, including `coax:<id>` (the coax mesh sits 0.14 m left of the main gun and must follow its aim), and call the tracer/flash helpers when a bullet spawns. No screenshot was taken yet (the builder had no MG controls until Task 6).

## Task 6: Builder: MG mounts, ammo box, class choice

**Files:** `src/ui/builderModel.ts`, `src/ui/builder.ts`, `src/ui/internalsView.ts`; tests `tests/ui/builderMgs.test.ts`.

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces: model functions `setSponsonClass(side, 'cannon' | 'mg')`, `setCasemateClass(...)`, `addBowGun()` / `removeBowGun()`, `addCupolaMg(partId)` / `removeCupolaMg(partId)`, `setCoax(turretId, on)`, `setTurretClass(turretId, 'cannon' | 'mg')` (a heavy-MG turret: switching to `'mg'` clamps the caliber into `mgCaliber` and back), `addMgBox(rounds)` / `setMgBoxRounds(id, rounds)` using the internals placement search, all undoable and clamped; testids `mg-class-sponson-<side>`, `bow-add`, `bow-remove`, `cupola-mg-add`, `coax-<turretId>`, `turret-class-<turretId>`, `mgbox-add`; a warning in the errors box when an MG has no box.

- [ ] **Step 1: Write failing tests:** `switching a sponson to mg clamps caliber into 7..15 and back`, `addBowGun works once and is undoable`, `coax needs its turret`, `turret class mg builds a heavy-MG turret that validates`, `addMgBox places a box that fits and refuses when none fits (fast)`, `every function is clamped and does nothing on unknown ids`.
- [ ] **Step 2: Run** `npx vitest run tests/ui/builderMgs.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** the model and the DOM controls (class selectors on the Hull gun / Sponson / Turret tabs, an MG section, the ammo box on the Internals tab).
- [ ] **Step 4: Run** `npm run typecheck && npm test`; PASS; refactor.
- [ ] **Step 5: Commit** `feat: machine gun builder controls`.

Note (Task 6 merged): builder model functions `setSponsonClass`, `setCasemateClass`, `setTurretClass`, `addBowGun/removeBowGun/setBowGun`, `addCupolaMg/removeCupolaMg/setCupolaMg`, `setCoax/setCoaxCaliber`, `addMgBox(rounds=500)/setMgBoxRounds`. Class selectors are `<select>` elements (use `selectOption('mg')` in e2e): `mg-class-sponson-left|right`, `mg-class-casemate`, `turret-class-<turretId>`; buttons `bow-add`, `bow-remove`, `mgbox-add`; toggles `cupola-mg-<partId>` (Optics tab), `coax-<turretId>` (Turret tab). The "no ammunition box" message names only the first MG's slot.

## Task 7: Fight UI: key, HUD, rings, ammo, sound

**Files:** `src/ui/fight.ts`, `src/ui/hudModel.ts`, `src/ui/hud.ts`, `src/ui/sound.ts`, `src/ui/lastChance.ts`; tests `tests/ui/mgUi.test.ts`.

**Interfaces:**
- Consumes: Tasks 3–5.
- Produces: `F` held state passed to `fireMgs` each step (also a key hint in the controls line); HUD gun rows and rings for every MG slot (own colour, smaller ring, MG label "Bow MG", "Cupola MG", "Coax MG (t1)", "Left sponson MG"), an "MG rounds" row; sound: a short burst sound while firing (`sound.ts` style); the pause menu and controls list mention F; last chance (`canAttack`) counts a cannon-class gun that can fire; a tank whose only guns are MGs counts as able to attack while `mgAmmo > 0` and an MG is intact (pin this choice in a test).

- [ ] **Step 1: Write failing tests:** `gunLabel names each MG slot`, `componentRows has a row per MG and an MG rounds row`, `ringColor gives MGs their own colour`, `holding F reports a fire request; releasing stops it`, `canAttack with only MGs depends on mgAmmo`, `aimLimit names the MG slot`.
- [ ] **Step 2: Run** `npx vitest run tests/ui/mgUi.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** the model functions, the key handling and the HUD/sound wiring.
- [ ] **Step 4: Run** `npm run typecheck && npm test`; PASS; refactor.
- [ ] **Step 5: Commit** `feat: machine gun fight UI`.

Note (Task 7 merged): `src/ui/mgFire.ts` (`MG_KEY = 'KeyF'`, `createFireKey`, `createTracerGate`, `createThrottle`, `mgAimOf`, `mgHitText`); `COAX_X = 0.14` in `parts.ts` shared by sim and mesh; HUD labels, "MG rounds" row (only when the design has an MG or mgbox), `controlsHelp(mgs)` (F hint only for MG tanks), `sound.burst`. The bow gun already followed `aimAt`. Gaps: tracers never confirmed on screen (90 ms, every 3rd bullet); the last-chance comeback refills shells only, not MG rounds. Hand-check screenshot (Scout, bow MG, mgbox): /tmp/claude-1000/s/185929262286/scratchpad/mg-fight.png.

## Task 8: Mark V female preset, balance, README, e2e

**Files:** `src/tank/presets.ts`, `src/ui/builder.ts` (button `preset-markv-female`), `README.md`, `e2e/machine-guns.spec.ts`, tests `tests/tank/markVFemale.test.ts`.

**Interfaces:** Produces `markVFemalePreset(): Design`: the Mark V hull, wrap tracks, raised cab, beam, **no cannon**, two MG sponsons (7.7 mm), a bow MG, an `mgbox` with 1000 rounds; it must pass `validate` and round-trip storage.

- [ ] **Step 1: Write failing tests:** `markVFemalePreset passes validate and round-trips`, `it has two MG sponsons, a bow MG and an mgbox and no cannon`, a headless fight: `a female Mark V with held F destroys an open-hatch viewport on a stationary Scout within 10 s and cannot penetrate it (Scout armor intact)`, and the existing balance bands untouched.
- [ ] **Step 2: Run** `npx vitest run tests/tank/markVFemale.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** the preset and the button; write `e2e/machine-guns.spec.ts` first (follow `e2e/mark-v.spec.ts`): load the preset, fight, hold `F` with `page.keyboard.down('f')`, assert every MG slot's ammo or `mgAmmo` dropped and the tank is alive. Run `npm run e2e` (the one known pre-existing failure in `e2e/game.spec.ts` "scout preset: level 1, drive, fire, win with real input" stays untouched).
- [ ] **Step 4: README:** an "Machine guns" section (mounts, the F key, what they hurt, what they cannot, the ammo box, the preset); tick this plan and set `Status: complete`.
- [ ] **Step 5: Run** `npm run typecheck && npm test && npm run build && npm run e2e`; commit `feat: Mark V female preset, README and e2e`.
