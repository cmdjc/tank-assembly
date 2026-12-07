# Tank Assembly Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox syntax. Each task is TDD (superpowers:test-driven-development): failing test, watch it fail, implement, watch it pass, commit.

**Goal:** A browser game where the player builds a tank from parts on a grid, then fights AI tanks across 3 levels, with per-part damage and part unlocks.

**Architecture:** Pure-logic modules (parts, design, stats, damage, AI decisions, save/load, progression) are framework-free and unit-tested. A Rapier compound-body simulation (one body per tank, simulated tracks, jointed turret) consumes designs. Three.js renders low-poly meshes generated from code. A small screen state machine ties menu, builder, level and result together.

**Tech Stack:** TypeScript, Vite, Three.js, `@dimforge/rapier3d-compat`, Vitest, Playwright.

**Spec:** `docs/specs/2026-12-07-tank-assembly-design.md`

## Status: complete

## Task checklist

- [x] Task 1: Project scaffold (Vite, TS, Three, Rapier, Vitest, Playwright config)
- [x] Task 2: Parts catalog, TankDesign, validation, stats
- [x] Task 3: Design persistence (localStorage slots, progression save)
- [x] Task 4: Damage model (pure)
- [x] Task 5: Part meshes and tank renderer
- [x] Task 6: Physics world, compound tank body, track driving prototype
- [x] Task 7: Turret aiming, shells, hit detection wired to damage
- [x] Task 8: Enemy AI
- [x] Task 9: Builder UI
- [x] Task 10: Levels, unlocks, screen flow (menu, builder, fight, result)
- [x] Task 11: End-to-end test and polish

Dependencies: 1 first. Then 2 and 3 in parallel (3 needs only the `TankDesign` type from Task 2's Interfaces, so run 3 after 2 merges if simpler). After 2: 4, 5 and 6 in parallel. 7 needs 4 and 6. 8 needs 7. 9 needs 2, 3, 5. 10 needs 8 and 9. 11 last.

## Global Constraints

- TypeScript strict mode. Only dependencies: `three`, `@dimforge/rapier3d-compat`, `vite`, `typescript`, `vitest`, `@playwright/test`, `@types/three`.
- Grid cell size is 0.5 m. Positions in designs are integer cell coordinates; `y` is up.
- 10 parts in the MVP catalog: hull-light, hull-heavy, track-light, track-heavy, turret-ring, gun-light, gun-heavy, armor-plate, engine-small, engine-large. (The spec also mentioned an ammo rack; it is deferred, and the spec allows 8 to 10 parts.)
- 3 levels. Winning level N unlocks parts whose `unlockedAfter <= N`.
- Controls: W/S throttle, A/D steer, mouse aims turret, left click fires, Esc pauses.
- Low-poly flat-color visuals generated from code. No external assets.
- Logic modules in `src/logic/` and `src/parts/` must not import `three` or Rapier, so they run under plain Vitest.
- Commands: `npm test` (Vitest), `npm run typecheck`, `npm run build`, `npm run e2e` (Playwright).

## Review Focus

- Overlapping parts in a design are rejected by validation (Task 2).
- Disconnected parts (not face-adjacent to the rest) are rejected (Task 2).
- Corrupt or old localStorage JSON, or an unknown part id in a saved design, never crashes; it is ignored or the bad parts are dropped (Task 3).
- A tank that flips over or leaves the arena does not produce NaN poses and is handled (respawn upright, or counted as immobilized) (Task 6).
- Shells ignore the firing tank, same-team friendly fire is off, shells never damage already destroyed parts, and a tank with a destroyed gun or turret ring cannot fire or aim (Tasks 4 and 7).
- Failure to load WASM or WebGL shows a readable message rather than a blank page (Task 1).

## File structure

```
src/
  main.ts                 entry, mounts app
  app.ts                  screen state machine (Task 10)
  parts/types.ts          PartDef, PlacedPart, TankDesign
  parts/catalog.ts        the 10 parts, getPart(id)
  logic/design.ts         validateDesign, computeStats, footprint helpers
  logic/storage.ts        save/load designs and progress
  logic/damage.ts         TankState, applyDamage, capabilities
  logic/ai.ts             decideAction (pure)
  logic/levels.ts         level definitions, unlock rules
  render/partMeshes.ts    buildPartMesh, buildTankMesh
  sim/world.ts            Rapier world, SimTank, driving
  sim/combat.ts           shells, hit detection
  sim/enemyController.ts  runs AI against SimTank
  ui/builder.ts           builder screen
  ui/hud.ts               fight HUD, menus
tests/                    Vitest unit tests mirror src paths
e2e/                      Playwright tests
```

---

### Task 1: Project scaffold

_Merged (scaffold commit f1c05f1). Vite 8, TypeScript 7, Vitest 5, three 0.187, rapier 0.21. Bundle is large (~4.9 MB) because Rapier embeds WASM as base64; acceptable for MVP. WebGL/WASM failure paths not browser-tested yet; covered in Task 11._

**Files:** Create `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.ts`, `playwright.config.ts`, `tests/smoke.test.ts`.

**Interfaces:** Produces npm scripts `dev`, `build`, `test`, `typecheck`, `e2e`; `src/main.ts` exports nothing and mounts a Three.js canvas into `#app`, showing an error message in `#app` if WebGL is unavailable or `RAPIER.init()` rejects.

- [ ] Step 1: Write `tests/smoke.test.ts` asserting `1 + 1 === 2` plus an import of `three`, so Vitest is wired. Run `npm test`; expect fail (no config yet).
- [ ] Step 2: Set up the project and install dependencies; make `npm test`, `npm run typecheck`, `npm run build` pass.
- [ ] Step 3: `src/main.ts` renders a rotating cube, and a function `showFatal(msg: string): void` renders failure text. Verify `npm run build` passes.
- [ ] Step 4: Commit.

### Task 2: Parts catalog, TankDesign, validation, stats

_Merged (47abfc5). Axes: hull long axis is z (hull-light 4x2x6, tracks 1x2x6 on x-sides); `pos` is the min-corner cell; odd `rot` swaps x/z extents. topSpeed = min(25*sqrt(kW/kg), avgGrip*12); starter tank ~6.3 m/s. `makeStarterDesign()` exported. computeStats ignores unknown parts and returns zeros only when mass is 0. Catalog unlocks: heavy track/gun after 1, hull-heavy after 2, engine-large after 3._

**Files:** Create `src/parts/types.ts`, `src/parts/catalog.ts`, `src/logic/design.ts`, `tests/design.test.ts`.

**Interfaces (Produces):**
```ts
type PartKind = 'hull'|'track'|'turretRing'|'gun'|'armor'|'engine';
interface PartDef { id: string; kind: PartKind; name: string; size: [number,number,number]; // cells x,y,z
  mass: number; hp: number; unlockedAfter: 0|1|2|3;
  power?: number; damage?: number; reload?: number; shellSpeed?: number; turnRate?: number; grip?: number }
interface PlacedPart { uid: string; defId: string; pos: [number,number,number]; rot: 0|1|2|3 } // rot = 90deg steps about y
interface TankDesign { name: string; parts: PlacedPart[] }
getPart(id: string): PartDef | undefined;  CATALOG: PartDef[]  // 10 parts
cellsOf(p: PlacedPart): [number,number,number][]  // occupied cells, rot applied
validateDesign(d: TankDesign): { valid: boolean; errors: string[] }
computeStats(d: TankDesign): { mass: number; cog: [number,number,number]; hp: number; power: number;
  powerToWeight: number; topSpeed: number; dps: number; reload: number; turnRate: number }
```
Rules: valid needs exactly one hull, at least one track on each side of the hull's center line (x < center and x > center), at least one engine, one turret ring on top of the hull, and at least one gun attached to the turret ring; no overlapping cells; every part face-adjacent (connected) to the hull through other parts; unknown `defId` is an error. `topSpeed` rises with `powerToWeight` and is capped by track `grip`.

- [ ] Step 1: Tests: valid minimal tank passes; each rule above fails with a distinct error; overlap rejected; disconnected part rejected; unknown id rejected; heavier armor lowers `powerToWeight`; `cog` shifts toward added mass; a bigger engine raises `topSpeed`.
- [ ] Step 2: Implement; all tests pass. Commit.

### Task 3: Design persistence

_Merged (a6dff41). loadDesign returns null (not throw) for an out-of-range slot; saveDesign throws RangeError. Storage errors are swallowed. Parts with non-integer pos or bad rot are dropped._

**Files:** Create `src/logic/storage.ts`, `tests/storage.test.ts`.

**Interfaces:** Consumes `TankDesign`, `getPart`. Produces:
```ts
interface Progress { levelsCompleted: number }  // 0..3
saveDesign(slot: number, d: TankDesign, store?: Storage): void   // slots 0..4
loadDesign(slot: number, store?: Storage): TankDesign | null
listDesigns(store?: Storage): (TankDesign | null)[]               // length 5
loadProgress(store?: Storage): Progress;  saveProgress(p: Progress, store?: Storage): void
```
`store` defaults to `localStorage`; tests pass an in-memory fake. Load drops parts with unknown ids and returns `null` for corrupt JSON; progress defaults to `{levelsCompleted: 0}` on bad data and is clamped to 0..3.

- [ ] Step 1: Tests: roundtrip; corrupt JSON gives null and default progress; unknown part ids dropped; slot out of range throws; progress clamp.
- [ ] Step 2: Implement; commit.

### Task 4: Damage model

_Merged (fa6c8b6). Zero damage is also a no-op. A track whose x-center equals the hull center counts as neither left nor right (validateDesign already forbids it). Exports `Capabilities` type._

**Files:** Create `src/logic/damage.ts`, `tests/damage.test.ts`.

**Interfaces:** Consumes `TankDesign`, `getPart`. Produces:
```ts
interface TankState { hp: Record<string, number>; destroyed: Set<string> }
createTankState(d: TankDesign): TankState
applyDamage(s: TankState, d: TankDesign, uid: string, amount: number): { destroyedNow: boolean }
capabilities(s: TankState, d: TankDesign): { alive: boolean; leftTrack: boolean; rightTrack: boolean;
  canDrive: boolean; canAim: boolean; canFire: boolean; powerFraction: number }
```
Rules: damage never revives or applies to a destroyed part; hull or all engines destroyed gives `alive=false`; a track side is alive if any track on that side survives; `canAim` needs turret ring alive; `canFire` needs a gun and `canAim`; `canDrive` needs an engine and at least one track alive; `powerFraction` is surviving engine power over total.

- [ ] Step 1: Tests for each rule, including damage on already destroyed part and unknown uid (no-op, no throw).
- [ ] Step 2: Implement; commit.

### Task 5: Part meshes and tank renderer

_Merged (a476c8a). Also exports `disposeObject`. Turret group pivot is the ring center (x,z) at ring base y, child of root; `buildPartMesh` throws on unknown id, `buildTankMesh` skips them._

**Files:** Create `src/render/partMeshes.ts`, `tests/partMeshes.test.ts`.

**Interfaces:** Consumes `TankDesign`, `PartDef`. Produces:
```ts
buildPartMesh(p: PlacedPart): THREE.Object3D            // flat-color low-poly, color by kind, centered on its cells
buildTankMesh(d: TankDesign): { root: THREE.Group; parts: Map<string, THREE.Object3D>; turret: THREE.Group }
```
The turret group holds the turret ring and guns so Task 7 can rotate it; all parts map by `uid`. Cell-to-world: `cell * 0.5`.

- [ ] Step 1: Tests (Vitest, no GPU): one mesh per part uid, turret group contains ring and gun meshes, positions match cell math, mesh bounding box matches part size.
- [ ] Step 2: Implement; commit.

### Task 6: Physics world, compound tank body, track driving

_Merged (4bcce8d). Browser-checked by me in headless Chromium at `/?dev=drive`: renders, W/D respond. Conventions: forward +z; steer>0 turns toward -x (cmdPlus = throttle+steer); body origin is the design origin; `pose()` is the body translation; extras `mass()`, `setPose()`, `SimWorld.rapier`, `TUNING`. step(dt) runs fixed 1/60 sub-steps (cap 0.25 s). Handling: 0-6.2 m/s in ~1.5 s, pivot turn ~2 rad/s (fast; gentle in Task 11). Ground rays can hit other tanks (known)._

**Files:** Create `src/sim/world.ts`, `tests/world.test.ts`, a dev page `src/devDrive.ts` (WASD driving on flat ground with chase camera, reachable at `?dev=drive`).

**Interfaces:** Consumes `TankDesign`, `computeStats`, `capabilities`, `buildTankMesh`. Produces:
```ts
createWorld(): Promise<SimWorld>            // awaits RAPIER.init(), flat ground, gravity -9.81
interface TankInput { throttle: number; steer: number }  // each in [-1,1]
class SimTank { uid: string; team: 'player'|'enemy'; design: TankDesign; state: TankState;
  setInput(i: TankInput): void; removePart(uid: string): void;
  pose(): { pos: [number,number,number]; quat: [number,number,number,number] }; speed(): number }
SimWorld.spawnTank(d: TankDesign, pos: [number,number,number], team): SimTank
SimWorld.step(dt: number): void
```
Model: one dynamic body with a collider per part, mass properties from the design; per-side drive forces from throttle and steer (differential), lateral friction limited by `grip`; speed limited by `topSpeed`; a dead side gives no force on that side; if flipped (up vector below 0.2 for 3 s) the tank is righted. `removePart` removes the collider and recomputes mass.

- [ ] Step 1: Tests (Rapier runs in Node WASM): spawned tank rests on ground after 2 s steps without NaN; full throttle moves it forward and speed stays at or under `topSpeed`; steer rotates it; a heavier design accelerates slower; removing one side's tracks makes it veer; `removePart` lowers mass; flipped tank is righted and no pose value is NaN.
- [ ] Step 2: Implement; build the dev driving page and drive it manually via the `run` skill, reporting how handling feels.
- [ ] Step 3: Commit.

### Task 7: Turret, shells, hits

_Merged (3db0004). `world.step(dt)` then `world.stepCombat(dt)` each frame (own 1/60 accumulator); returns HitEvent[]. Shells fly level along headingYaw+turretYaw (ignores hull pitch), gravity drop applies. Hit test is exact segment-vs-box in tank-local space; shells are points. Extras: `turretPivot()`, `Shell`, `COMBAT`. FOLLOW-UP: turret/gun hit boxes do not rotate with turretYaw (acceptable for MVP)._

**Files:** Create `src/sim/combat.ts`, `tests/combat.test.ts`; modify `src/sim/world.ts` as needed.

**Interfaces:** Consumes `SimTank`, `applyDamage`, `capabilities`. Produces:
```ts
SimTank.aimAt(point: [number,number,number]): void   // turret yaw turns toward point at gun/ring turnRate; no-op if !canAim
SimTank.fire(): boolean                               // false if !canFire or reloading
SimWorld.stepCombat(dt: number): HitEvent[]
interface HitEvent { shooter: string; target: string; partUid: string; damage: number; destroyed: boolean }
```
Shells: sphere raycast per step along velocity to avoid tunneling; ignore the shooter and same-team tanks; damage is the gun's `damage` applied to the part hit; destroyed parts have their collider removed via `removePart`; ground hit removes the shell.

- [ ] Step 1: Tests: turret turns at limited rate; firing respects reload; a shell fired at a tank hits and reduces a part's HP; fast shell does not tunnel through a thin armor plate; no friendly fire; own tank not hit; destroyed gun cannot fire; destroyed turret ring cannot aim; destroyed part is not damaged again.
- [ ] Step 2: Implement; commit.

### Task 8: Enemy AI

_Merged (c9d4f4a). EnemyController uses `turretPivot()` (not the pose origin, which is a tank corner) for self and target positions. Defaults: reaction 0.4 s, preferredRange 15 m, max fire range 40 m. Fire decision held between reaction refreshes (up to 0.4 s stale; reload still gates)._

**Files:** Create `src/logic/ai.ts`, `src/sim/enemyController.ts`, `tests/ai.test.ts`.

**Interfaces:** Produces
```ts
interface AiView { self: {pos:[number,number,number]; heading: number; turretYaw: number; canDrive: boolean; canFire: boolean; reloading: boolean};
  target: {pos:[number,number,number]} | null; preferredRange: number }
interface AiAction { throttle: number; steer: number; aimAt: [number,number,number] | null; fire: boolean }
decideAction(v: AiView, rng: () => number): AiAction     // pure
class EnemyController { constructor(tank: SimTank, target: () => SimTank | undefined, opts?: { reaction: number; inaccuracy: number }); update(dt: number): void }
```
Behavior: no target means idle; far away means approach; inside `preferredRange` stop and aim; fire only when roughly aligned; `inaccuracy` perturbs the aim point; `canDrive=false` gives zero throttle.

- [ ] Step 1: Tests with a seeded rng for each behavior above, plus controller test that an enemy facing a player in the world fires within 10 s and damages it.
- [ ] Step 2: Implement; commit.

### Task 9: Builder UI

_Merged (95c65e2). Browser-verified in headless Chromium at `/?dev=builder` (built starter by clicks, Fight enabled, undo/redo, right-click remove). Not browser-checked: locked-part styling, save slots UI, wheel zoom. `canPlace` added to BuilderModel; palette buttons toggle; loading a design silently drops still-locked parts. main.ts has `?dev=builder` dispatcher (Task 6 adds `?dev=drive`; merge by hand)._

**Files:** Create `src/ui/builder.ts`, `tests/builderModel.test.ts` (logic of the builder as a pure `BuilderModel` class in `src/logic/builderModel.ts`).

**Interfaces:** Consumes catalog, `validateDesign`, `computeStats`, storage, `buildPartMesh`. Produces:
```ts
class BuilderModel { design: TankDesign; selected: string | null; rot: 0|1|2|3;
  place(defId: string, pos: [number,number,number]): boolean   // false if overlap or locked
  remove(uid: string): void; undo(): void; redo(): void; rotate(): void
  constructor(unlockedAfter: number) }
mountBuilder(root: HTMLElement, opts: { progress: Progress; onFight(d: TankDesign): void }): { dispose(): void }
```
UI: 3D grid with click-to-place and ghost preview, orbit camera, palette (locked parts greyed), live stats panel, validation messages, 5 save slots, Fight button disabled until valid.

- [ ] Step 1: Tests on `BuilderModel`: place, overlap rejection, locked part rejection, undo/redo, remove.
- [ ] Step 2: Implement the model, then the UI. Verify manually with the `run` skill and a Playwright screenshot.
- [ ] Step 3: Commit.

### Task 10: Levels, unlocks, screen flow

_Merged (35915cb). Played L1 to a win in headless Chromium with real input. NOT verified: L2/L3 wins, L3 walls in browser, WebGL/WASM failure paths. Known: fight loop keeps simulating behind the result overlay; AI does not path-find around walls; turret hitboxes do not rotate. `window.__game` hook: screen(), progress(), design(), startLevel(id), fight{ready, world, player, enemies, state(), paused(), dispose()}. Test ids: start, level-1..3, back-builder, result, unlocked, retry, next, builder, pause-menu, resume, quit, loading, fatal._

**Files:** Create `src/logic/levels.ts`, `src/app.ts`, `src/ui/hud.ts`, `tests/levels.test.ts`.

**Interfaces:** Produces
```ts
interface LevelDef { id: 1|2|3; name: string; terrain: 'flat'|'hills'|'cover'; enemies: { design: TankDesign; pos: [number,number,number] }[] }
LEVELS: LevelDef[]            // 3 levels, rising enemy count and strength; every enemy design must pass validateDesign
completeLevel(p: Progress, id: number): Progress    // levelsCompleted = max(current, id)
availableParts(p: Progress): PartDef[]
```
Flow: Menu, Builder, Fight (HUD with HP bar, per-part status, reload), Result (win when all enemies dead, lose when player dead), win unlocks parts and saves progress.

- [ ] Step 1: Tests: all enemy designs valid; completing a level unlocks parts and never lowers progress; level 1 is winnable by the starter design (headless sim with a scripted player shooting a stationary enemy).
- [ ] Step 2: Implement; commit.

### Task 11: End-to-end and polish

_Done. Level tuning: L2 enemy inaccuracy 3 -> 4 and reaction 0.5 -> 0.6; L3 cover walls moved off the straight lines (center wall removed), L3 enemies now bulwark (inaccuracy 5, reaction 0.7) plus two scouts (inaccuracy 6, reaction 0.8). Balance tests (`tests/balance.test.ts`, `RECOMMENDED_DESIGNS`) and e2e (`e2e/game.spec.ts`, port 5199, SwiftShader args) added. Fight loop now freezes after the result; player steer is scaled by 0.6. Builder throws on WebGL failure so the app shows the `fatal` message. Finding: shells fly level, so engines mounted below turret height cannot be hit from the front._

**Files:** Create `e2e/game.spec.ts`.

- [ ] Step 1: Playwright test: load the page, build a valid tank through the UI, press Fight, drive and fire, destroy the level 1 enemy, see the win screen and unlocked parts. Use a test hook `window.__game` for deterministic state.
- [ ] Step 2: Fix issues, tune stats by playtest, update README with run instructions, run `npm test`, `npm run typecheck`, `npm run build`, `npm run e2e`. Commit.
