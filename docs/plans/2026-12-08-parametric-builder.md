# Parametric Tank Builder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:test-driven-development for every task. Execution follows the dev-workflow skill (one Sonnet subagent per task in its own worktree).

**Goal:** Replace the grid builder with a shape-and-slider tank builder with plate armor, internals, turret and casemate guns, and budgeted levels.

**Architecture:** Pure design model in `src/tank/` (geometry, derived stats, validation, damage) feeds a new Rapier sim (`src/sim2/`), mesh builder and builder UI (`src/ui2/`). The old game keeps working until Task 10 swaps the app over and deletes it, moving `sim2`→`sim` and `ui2`→`ui`.

**Tech Stack:** TypeScript strict, Vite, Three.js, Rapier, Vitest, Playwright. No new dependencies.

**Spec:** `docs/specs/2026-12-08-parametric-builder-design.md`

## Status: complete

## Task checklist

Stage 1: shape and drive
- [x] Task 1: Design model and convex geometry
- [x] Task 2: Derived stats, validation, fit, presets
- [x] Task 3: Tank meshes
- [x] Task 4: Sim: body and driving
- [x] Task 5: Builder: hull shaping, running gear, test drive
- [x] Task 5b: Superstructure and 3D edge dragging

Stage 2: internals and guns
- [x] Task 6: Builder: internals, turret, guns, save slots
- [x] Task 7: Aiming, elevation and shells

Stage 3: combat game
- [x] Task 8: Penetration and internal damage
- [x] Task 9: AI, levels, budgets, balance
- [x] Task 10: App flow swap, fight HUD, delete old game
- [x] Task 11: End-to-end tests and README

Order: 1 → 2 → (3, 4) → 5 → 5b → (6, 7, 8) → 9 → 10 → 11.

## Global Constraints

- Units: metres, kg, mm for armor/caliber/bore/stroke. Axes: +z forward, +y up, heading `atan2(x, z)`. Design origin: centreline x=0, hull points' own y/z.
- `src/tank/` imports neither `three` nor Rapier.
- Existing tests, `npm run typecheck` and `npm run build` stay green after every task.
- The solid a shell hits is the same convex polytope the mesh draws.
- Non-goals: curved armor, multiple turrets or casemates, shell types, crew, old-save conversion.

## Review Focus

- Dragging a hull point inside the shape, onto another point, or to NaN: rejected, previous shape kept (Task 1, 5).
- Shrinking the hull after placing internals or turret: design turns invalid with a named reason, nothing crashes or moves silently (Task 2, 6).
- Corrupt, partial or out-of-range saved JSON: slot loads as empty (Task 6).
- Casemate-only tank aiming behind or far to the side: gun stops at its arc, does not fire "through" the hull (Task 7).
- Out of fuel / out of ammo mid-fight: tank stops / cannot fire, HUD says why, fight can still end (Tasks 8, 10).

---

### Task 1: Design model and convex geometry

**Files:** Create `src/tank/types.ts`, `src/tank/geometry.ts`; Test `tests/tank/geometry.test.ts`.

**Produces:**
```ts
// types.ts
export type V3 = [number, number, number];
export interface ShapePoint { z: number; y: number; w: number } // w = half width; mirrored to x = ±w
export type Shape = ShapePoint[]; // 4..8 points
export interface Armor { front: number; side: number; rear: number; top: number } // mm, 10..200
export type FaceClass = 'front' | 'side' | 'rear' | 'top' | 'bottom';
export interface Running { wheelCount: number; wheelRadius: number; wheelStyle: 'large'|'bogie'|'interleaved'; sprocket: 'front'|'rear'; trackWidth: number }
export interface Gun { caliber: number; length: number /* calibers */; mantlet: number }
interface InternalBase { id: string; pos: V3 /* centre */; axis: 'x'|'z'; mount: 'hull'|'turret' }
export type Internal =
  | (InternalBase & { kind: 'engine'; cylinders: number; bore: number; stroke: number })
  | (InternalBase & { kind: 'fuel'; length: number; radius: number })
  | (InternalBase & { kind: 'ammo'; rounds: number });
export interface Turret { shape: Shape /* local: origin at ring centre, y=0 base */; ringZ: number; ringRadius: number; armor: Armor; gun: Gun; gunY: number }
export interface Casemate { gun: Gun; y: number }
export interface Design { version: 2; name: string; hull: { shape: Shape; armor: Armor }; running: Running; turret: Turret | null; casemate: Casemate | null; internals: Internal[] }
export const LIMITS: Record<string, [number, number]> // wheelCount [3,8], wheelRadius [0.2,0.55], trackWidth [0.25,0.8], caliber [20,152], gunLength [20,70], armor/mantlet [10,200], cylinders [2,12], bore [60,170], stroke [60,200], fuelLength [0.3,2.5], fuelRadius [0.1,0.6], rounds [1,60], ringRadius [0.35,1.2], hullZ [-4,4], hullY [0,2], hullW [0.5,2], turretZ [-2,2], turretY [0,1.4], turretW [0.3,1.6]
// geometry.ts
export interface Face { verts: V3[] /* CCW seen from outside */; normal: V3; cls: FaceClass; area: number }
export interface Solid { faces: Face[]; volume: number }
export function buildSolid(shape: Shape): Solid | null // convex hull of (±w,y,z); null if non-finite, fewer than 4 or more than 8 points, any point not a hull vertex, duplicate points, or volume < 0.05
export function classify(n: V3): FaceClass // top if n.y>0.9; bottom if n.y<-0.9; else front if n.z>0 && n.z>=|n.x|; rear if n.z<0 && -n.z>=|n.x|; else side
export function contains(s: Solid, p: V3, eps?: number): boolean
export function raySolid(s: Solid, a: V3, b: V3): { t: number; face: Face; point: V3 } | null // first entry of segment a→b, t in [0,1]
export function topAt(s: Solid, z: number): { y: number; halfWidth: number } | null // deck height at x=0 and half width of that deck at z
export function bounds(s: Solid): { min: V3; max: V3 }
```
Algorithm for the hull (≤16 vertices): for every vertex triple, take its plane; keep it if all vertices are on one side; merge coplanar triples; order each face's vertices by angle around the face centroid. A point is a hull vertex if it appears as a corner on some face (not merely on an edge or inside a face is fine only if it is a corner).

_Merged (0a1ee78). `raySolid` returns null for segments starting inside; faces can be split into several per class, so iterate all faces._

**Tests (box = 4 points z=±2, y=0|1, w=1):**
- box → 6 faces, volume 8, one each of front/rear/top/bottom, two side.
- sloped nose (add point z=3,y=0.4,w=0.8) builds; its upper nose face is `front`.
- a point inside the box → null; duplicate point → null; NaN → null; 3 points → null.
- `contains` true at centre, false outside; `raySolid` from (0,0.5,10) to (0,0.5,-10) hits `front` at z=2; miss → null.
- `topAt(box,0)` = {y:1, halfWidth:1}; outside z → null.

### Task 2: Derived stats, validation, fit, presets

**Files:** Create `src/tank/parts.ts` (component formulas), `src/tank/design.ts`, `src/tank/presets.ts`; Test `tests/tank/design.test.ts`.

**Consumes:** Task 1.

**Produces:**
```ts
// parts.ts — starting formulas, builder may tune
export function engineSpec(e): { litres; power /*kW*/; mass; length; radius; burn /*L/s full throttle*/ }
  // litres = cylinders*π/4*bore²*stroke/1e6; power=18*litres; mass=100+25*litres; length=0.3+cylinders/2*bore*1.4e-3; radius=0.12+stroke*1.5e-3; burn=power*0.002
export function fuelSpec(f): { litres /*πr²l*1000*/; mass /*30+0.8*litres*/ }
export function ammoSpec(a, caliber): { length /*caliber*6e-3+0.05*/; radius /*caliber*0.65e-3*sqrt(rounds)*1.15*/; mass /*rounds*(caliber/75)**3*12*/ }
export function gunSpec(g): { penetration /*caliber*(0.6+length/50)*/; damage /*caliber*/; reload /*1+2*(caliber/75)**2*/; shellSpeed /*40+length*/; mass /*0.0035*caliber²*length*/; barrel /*caliber*length/1000 m*/ }
// design.ts
export function maxCaliber(d: Design): number
export function internalBox(i: Internal, d: Design): { min: V3; max: V3 } // AABB of the cylinder; turret-mounted pos is turret local
export function deckY(d: Design): number | null            // topAt(hull, ringZ).y
export function turretPivot(d: Design): V3 | null          // [0, deckY, ringZ]
export interface Stats { mass; cost; power; powerToWeight; topSpeed; grip; fuel /*L*/; range /*m*/; ammo /*rounds*/; armor: { front; side; rear } /* hull min effective mm */; guns: { slot: 'turret'|'casemate'; penetration; reload; damage }[]; turretTurnRate }
export function computeStats(d: Design): Stats             // never NaN/Infinity, even for invalid designs
export function validate(d: Design): string[]              // [] = valid
export function cloneDesign(d: Design): Design
// presets.ts
export function scoutPreset(): Design    // turret only, cost <= 5000
export function casematePreset(): Design // casemate only, cost <= 5000
export function leePreset(): Design      // both, cost <= 8000
```
Rules: armor mass = Σ face.area × thickness/1000 × 7850 over hull and turret (bottom uses top). Running mass = wheelCount*2*r²*600*(large 1, bogie 0.7, interleaved 1.6) + trackWidth*hullLength*2*250. topSpeed = min(80*sqrt(power/mass), style cap large 14 / bogie 9 / interleaved 11). grip = min(1, 0.6+0.5*trackWidth + (interleaved ? 0.1 : 0)). turretTurnRate = clamp(4000/turretMass, 0.3, 1.8). cost = round(0.1*armorKg + 5*power + 2*Σgun.mass + 0.2*runningKg + fuelL + Σrounds*caliber*0.05). range = fuel/burn*topSpeed.

`validate` errors (one human sentence each, naming the part): hull or turret shape not buildable; value outside LIMITS; wheels do not fit (`wheelCount*2*wheelRadius > hullLength*1.1`, interleaved uses 0.7×); not exactly one hull-mounted engine; no fuel tank; no gun; no ammo; internal's AABB corners not all inside its solid; turret-mounted internal without turret, or non-ammo in turret; internals overlap (AABB, same mount); internals under the ring need no check; turret ring does not fit the deck (no `topAt` at ringZ±ringRadius, halfWidth < ringRadius, or deck height differs by >0.15 across ringZ±ringRadius); casemate y not on the front of the hull.

**Tests:** each preset `validate` → [] and within its cost cap; thicker front armor raises mass and cost and `armor.front`; sloping the front plate raises `armor.front` at equal thickness; bigger bore raises power, burn and engine size; one test per validation error built by mutating a preset (including hull shrunk around internals); `computeStats` on a design with an unbuildable shape returns finite numbers.

_Merged (089e703). Turret-mounted internal boxes are turret-local. Task 6 storage must reject duplicate internal ids and unknown wheelStyle/sprocket._

### Task 3: Tank meshes

**Files:** Create `src/render/tankMesh.ts`; Test `tests/tankMesh.test.ts`.
**Consumes:** Tasks 1, 2.
**Produces:**
```ts
export function buildDesignMesh(d: Design, opts?: { xray?: boolean }): TankVisual
export interface TankVisual { root: THREE.Group; turret: THREE.Group | null /* origin at pivot, rotate .y */; turretGun: THREE.Group | null /* pitch .x (negative = up) */; casemateGun: THREE.Group | null; wheels: THREE.Mesh[]; internals: Map<string, THREE.Mesh> }
```
Hull and turret meshes come from `buildSolid` faces, flat shaded, one colour per FaceClass shade. Wheels per `Running` (count, radius, style, sprocket larger and toothed-looking) with track bands both sides. Internals are cylinders, only added when `xray`, with hull/turret materials transparent. Reuse `disposeObject` from `render/partMeshes.ts` (move it here; Task 10 deletes the old file).
**Tests:** hull mesh vertices all satisfy `contains(solid, v, 1e-4)`; wheels.length = 2*wheelCount (+4 sprocket/idler allowed, state which); turret null for casemate preset; internals map has every id when xray and is empty otherwise; barrel length equals gunSpec.barrel.

_Merged (923dbce). `wheels` = 2n road wheels then sprocket and idler per side. Gun group origin is on the front plate at gunY / casemate.y (Task 7 muzzle must match). Track centres x = ±(hull max half width + 0.03 + trackWidth/2), axles at hull min y (Task 8 track boxes must match). Task 6 should fade running gear in x-ray; barrels can clip custom shapes (unchecked)._

### Task 4: Sim: body and driving

**Files:** Create `src/sim2/world.ts`; Test `tests/sim2/world.test.ts`.
**Consumes:** Tasks 1, 2. Port suspension/drive/flip/speed-cap logic and TUNING from `src/sim/world.ts` (read it first; keep behaviour).
**Produces:**
```ts
export async function createWorld(): Promise<SimWorld>
class SimWorld { tanks: SimTank[]; rapier; spawnTank(d: Design, pos: V3, team: 'player'|'enemy'): SimTank; removeTank(t); addStaticBox(center, half, yaw?, pitch?); step(dt); obstacles }
class SimTank { uid; team; design: Design; setInput({throttle, steer}); pose(); setPose(pos, quat); speed(); headingYaw(); mass(); toWorld(l); toLocal(w); fuel /*L, burns with |input|*/; mobility: { engine: boolean; leftTrack: boolean; rightTrack: boolean } /* all true; Task 8 writes it */ }
```
One convex-hull collider for the hull (`ColliderDesc.convexHull`), mass set to `computeStats(d).mass`; centre of mass low (component-weighted). Suspension rays along each side at wheel positions, grip from stats. Fuel 0 → no drive.
**Tests:** presets spawned on flat ground settle upright without drifting (<0.2 m, 3 s); full throttle reaches ≥80% of topSpeed and never exceeds 1.05×; more engine → faster; steer turns the right way (steer>0 decreases heading); one track false → pulls to that side; fuel 0 → stops; all values finite after 20 s of random input; extreme-but-valid long narrow and short tall hulls stay finite.

_Merged (1a1063b, 7106326). Drive retuned (DRIVE_FRAC 3, LATERAL_ARM, TURN_RATE) because a straight port could not turn. leftTrack = +x side. `StaticBoxInfo` lives in sim2/world.ts; only the hull collides. Task 5 moves the running-gear layout into src/tank/running.ts._

### Task 5: Builder: hull shaping, running gear, test drive

**Files:** Create `src/ui2/builderModel.ts`, `src/ui2/shapeEditor.ts`, `src/ui2/builder.ts`, `src/devTank.ts`; Modify `src/main.ts` (`?dev=tank`); Test `tests/ui2/builderModel.test.ts`.
**Consumes:** Tasks 2, 3, 4.
**Produces:**
```ts
// builderModel.ts (pure)
export class BuilderModel {
  constructor(initial: Design); get design(): Design; errors(): string[]; stats(): Stats;
  movePoint(target: 'hull'|'turret', index: number, patch: Partial<ShapePoint>): boolean // clamps to LIMITS; false and unchanged if shape unbuildable
  addPoint(target, p: ShapePoint): boolean; removePoint(target, index): boolean
  update(mutate: (draft: Design) => void): void // for sliders
  load(d: Design): void; undo(): void; redo(): void; beginDrag(); endDrag() // one undo step per drag
}
// builder.ts
export function mountBuilder(root: HTMLElement, opts: { initial: Design; store?: Storage; budget?: number; onFight(d: Design): void; onTestDrive?(d: Design): void }): { dispose(); model: BuilderModel }
```
Layout: 3D preview (orbit, zoom) centre; right panel with tabs (Hull, Running gear; Task 6 adds more), stats and error list; bottom: SVG side view and top view of the active shape. Side view drags (z,y); top view drags (z,w). Double-click an edge adds a point, right-click removes. Armor sliders on Hull tab. Every control has `data-testid` (`tab-hull`, `slider-armor-front`, `pt-side-0`, `pt-top-0`, `preset-scout`, `test-drive`, `fight`). `devTank.ts` runs builder ⇄ free-drive (W/A/S/D, Esc back).
**Tests:** movePoint into the interior returns false and keeps shape; NaN rejected; clamping; drag = one undo step; add/remove respects 4..8; undo/redo round-trip.
**Verify:** run `npm run dev`, open `/?dev=tank`, screenshot with a Playwright script, drag a point, test drive.

### Task 5b: Superstructure and 3D edge dragging

**Files:** Modify `src/tank/{types,geometry,design,presets}.ts`, `src/render/tankMesh.ts`, `src/sim2/world.ts`, `src/ui2/{builderModel,builder,shapeEditor}.ts`; create `src/ui2/edgeDrag.ts`; extend their tests.
**Consumes:** Tasks 1-5.
**Produces:**
```ts
// types: Design.hull gains `upper: Shape | null` (hull coordinates, hull armor)
export function hullSolids(d: Design): Solid[]                 // lower first, then upper; skips unbuildable
export function raySolids(s: Solid[], a: V3, b: V3): { t; face; point; index } | null  // first entry into the union
export function topOfSolids(s: Solid[], z: number): { y; halfWidth } | null           // highest deck at z
// builderModel: movePoint/addPoint/removePoint target becomes 'hull'|'upper'|'turret'; setUpper(on: boolean)
// edgeDrag.ts (pure part)
export function edgesOf(shape: Shape): { points: number[] /*1 or 2 indices*/; kind: 'cross'|'side' }[]
```
Fit rules use the union: internal box corners and edge midpoints inside some solid; turret ring deck and casemate front use the union. The upper block must reach down to the lower hull (validate error otherwise). Mesh draws both blocks; armor mass counts both but not the upper's bottom faces; sim collides both. All penetration/raycast consumers (Tasks 7, 8) use `raySolids`.
3D editing: hovering the preview highlights the nearest editable edge (yellow). Dragging a cross edge (spans -w..+w at one profile point) moves that point along z; Shift moves it in y. Dragging a side edge or its endpoint sideways changes w. Orbit still works when dragging empty space. One drag = one undo step; an invalid position keeps the last valid one. While dragging show the adjoining plate's angle from vertical and effective thickness (`armor / cos`).
Barrel drag: hovering a barrel (turret or hull gun) highlights it; dragging along its axis sets `gun.length` (clamped to LIMITS.gunLength, one undo step) with a live readout of length, penetration, mass and cost. Add `builderModel.setGunLength(slot: 'turret'|'casemate', calibers: number)`. The mesh gets a perforated-look muzzle brake at the barrel end, within `gunSpec.barrel`. Test: clamping, non-finite rejected, undo.
Track-end drag: `Running` gains `ends: { front: { z: number; y: number }; rear: { z: number; y: number } }`, offsets in metres from the current automatic position (0,0 = today's look), `LIMITS.endZ` [-0.4,1.2] (positive = outward), `LIMITS.endY` [-0.2,0.8]. Layout lives in `src/tank/running.ts` (shared by mesh and sim; Task 8's track hit boxes use it too). Hovering an end wheel shows an orange translucent disc; dragging moves it in the side plane (one undo step, clamped, never overlapping the nearest road wheel or dipping below the road wheels' underside). Track length feeds running-gear mass and cost. `builderModel.setTrackEnd(which: 'front'|'rear', z: number, y: number)`. Tests: clamp, overlap rejection, longer track costs more, mesh track follows.
At least one preset (Lee or a new one) uses an upper block with a flat lower nose.
**Tests:** union ray hits the lower nose below the step and the upper front above it; ring on the upper deck; internal spanning both blocks is valid, poking out at the step is not; detached upper rejected; edgesOf on a box; superstructure toggle and undo.
**Verify:** real browser: drag a front edge back and screenshot before and after.

_Done. `hullSolids`, `raySolids`, `topOfSolids` (plus `boundsOf`, `overlapping`) are in `geometry.ts`; `runningLayout` applies `Running.ends` and takes union bounds; `trackLoop`, `trackLength`, `trackExtra`, `endsFit` are in `running.ts` (track mass and cost use the length change from the automatic ends). Model: `setUpper`, `setGunLength`, `setTrackEnd`, plus `setWidths` for side-edge drags. 3D interaction is in `src/ui2/viewEdit.ts`; `edgeDrag.ts` holds the pure edge list and plate slope. Lee now has a flat lower nose, a raised block, and its hull gun at y 0.5. The muzzle brake is the last stretch of the barrel (mesh `muzzleBrake`; the `barrel` mesh is shorter). Rejected drags slide along the limit (tries 1, 1/2, 1/4 of the move)._

### Task 6: Builder: internals, turret, guns, save slots

**Files:** Create `src/tank/storage.ts`, `src/ui2/internalsView.ts`; Modify `src/ui2/builder.ts`, `src/ui2/builderModel.ts`; Tests `tests/tank/storage.test.ts`, extend builderModel test.
**Consumes:** Tasks 2, 3, 5.
**Produces:**
```ts
// storage.ts — keys `tank-assembly:v2:design:<0..4>`, `tank-assembly:v2:progress`
export function saveDesign(slot, d, store?); export function loadDesign(slot, store?): Design | null; export function loadProgress(store?): { levelsCompleted: number }; export function saveProgress(p, store?)
// builderModel additions
addInternal(kind, mount?): string | null  // first free fitting spot on a 0.1 m search grid, null if none
moveInternal(id, pos): void; rotateInternal(id): void; removeInternal(id): boolean
setTurret(on: boolean): void; setCasemate(on: boolean): void // adding supplies defaults; removing a turret removes its internals
```
Tabs Turret (toggle, shape editor with target 'turret', ring position/radius, armor, gun sliders, gun height), Hull gun (toggle, gun sliders, height), Internals (x-ray on; add/remove/rotate, per-kind sliders, drag in side and top SVG views; invalid ones drawn red). Preset buttons and 5 save/load slots.
**Tests:** round-trip; corrupt JSON, wrong version, missing fields, out-of-range or non-finite numbers → null; throwing storage does not crash; addInternal lands in a valid spot and returns null in a full hull; turret removal drops turret internals.

_Done. `storage.ts` also exports `parseDesign`, `listDesigns`, `SLOT_COUNT`; `saveDesign` returns a boolean and never throws. `design.ts` exports `internalFits` and `ringFits`. Model: `addInternal`, `moveInternal` (clamped to ±6 m, fit not enforced so misplaced parts show red), `rotateInternal`, `removeInternal`, `setTurret`, `setCasemate`. Builder tabs `turret`, `casemate` (Hull gun) and `internals` (x-ray, add/select/remove, sliders, drag in side/top SVG via `internalsView.ts` and in 3D via `viewEdit.ts`, Shift = raise/lower, Delete removes). Slots: `slot-0..4`, `save-slot`, `load-slot`. X-ray now fades wheels and tracks. Driven in a real browser; see the Task 6 report for the screenshots._

### Task 7: Aiming, elevation and shells

**Files:** Create `src/sim2/combat.ts`; Modify `src/sim2/world.ts`; Test `tests/sim2/combat.test.ts`.
**Consumes:** Tasks 1, 2, 4.
**Produces:**
```ts
export type GunSlot = 'turret'|'casemate'
export const GUN = { ELEV_MIN: -8°, ELEV_MAX: 20°, CASEMATE_ARC: 10° (each side), GRAVITY: 1.0 } // radians in code
// SimTank additions
aimAt(world: V3); fire(slot: GunSlot): boolean; turretYaw; guns: { slot; yaw /*rel. hull, includes turretYaw*/; pitch; reload; disabled: boolean }[]; muzzle(slot): { pos: V3; dir: V3 } | null; ammo: number
// SimWorld
shells: Shell[]; stepCombat(dt): HitEvent[]
export interface Shell { pos; vel; owner; team; penetration; damage; caliber }
export let resolveHit: (target: SimTank, a: V3, b: V3, shell: Shell, rng: () => number) => HitEvent | null // stub here: first of hull/turret solid crossed, event result 'penetrated'; Task 8 replaces
export interface HitEvent { shooter: string; target: string; result: 'penetrated'|'bounced'|'ricochet'|'track'|'gun'; damaged: string[]; killed: boolean; point: V3 }
```
Guns rotate/elevate at limited rate toward the aim point, computed in hull-local space (hull tilt included), clamped to limits. Barrel points where the shell goes. Turret hit solid rotates with turretYaw. Ground and yaw=0,pitch=0 boxes stop shells; friendly fire off; segment test, no tunnelling; ammo decrements, 0 → fire false.
**Tests:** shell hits a point 20 m away within 0.3 m; low and high targets change pitch and clamp at limits; casemate stops at ±10° and turret gun reaches 180°; rotated turret is hit where drawn; no self/friendly hits; reload and ammo; fire() false for a missing slot.

_Done. `stepCombat(dt)` runs guns and shells on its own 1/60 s accumulator; call it beside `step(dt)`. It returns the HitEvents and also calls `world.onHit`. `resolveHit(target, a, b, shell, rng)` takes world-space a, b and returns a world-space `point`; `target.hullSolids`, `target.turretSolid`, `turretPivotLocal()`, `turretYaw` and `toTurretFrame`/`fromTurretFrame` (combat.ts) are what Task 8 needs. `world.rng` feeds it. Extra: ELEV_RATE 0.35 rad/s, CASEMATE_RATE 0.5 rad/s, turret yaw rate is `stats.turretTurnRate`; GRAVITY is 1.0 m/s^2. Guns carry a `mount` (barrel base, turret-local for the turret gun). Ammo is one shared pool; Task 8 should make `ammo`/`disabled` read from DamageState._

### Task 8: Penetration and internal damage

**Files:** Create `src/tank/damage.ts`; Modify `src/sim2/combat.ts`, `src/sim2/world.ts`; Test `tests/tank/damage.test.ts`.
**Consumes:** Tasks 1, 2, 7 (types).
**Produces:**
```ts
export interface DamageState { internals: Record<string, number /*hp*/>; tracks: { left: number; right: number }; guns: { turret: number; casemate: number }; fuel: number; ammo: number; fire: number /*seconds left*/; fireAt: string | null; exploded: boolean }
export function createDamageState(d: Design): DamageState
export function penetrate(thickness: number, cosAngle: number, pen: number): 'penetrated'|'bounced'|'ricochet' // ricochet if angle>70°; effective=thickness/cos; penetrated if pen>effective
export function applyShell(d, s, hit: { solid: 'hull'|'turret'; face: Face; point: V3; dir: V3 /* solid-local */ }, shell: {penetration; damage; caliber}, rng): { result; damaged: string[] }
export function stepDamage(d, s, dt): void   // leaks 5 L/s per holed tank, fire: 10 hp/s to internals within 1 m
export function status(d, s): { alive; canDrive; leftTrack; rightTrack; canFire: { turret; casemate }; reasons: string[] /* 'Out of fuel', 'Engine destroyed', ... */ }
```
After penetration the segment continues through the solid; internals whose AABB it crosses (nearest first) take `shell.damage`*1.2 and each costs 30 mm of leftover penetration; stop when none left. Engine/fuel hp 100, ammo 80, track 150, gun 100. Fuel hit: leaks; 35% fire. Ammo hit with ammo>0: 40% explode → dead. Front faces within 0.35 m of a gun axis use max(mantlet, plate). Track boxes (both sides) and barrel boxes intercept shells before armor. Dead = exploded, or cannot move (engine/fuel/both tracks) and no gun can fire (disabled or out of ammo). `SimTank.status()` wraps `status`; mobility/guns/fuel/ammo read from the DamageState (single source of truth).
**Tests:** head-on 50 mm vs pen 49 bounces / 51 penetrates; same plate at 60° needs >100; 75° ricochets; rear engine hit from behind; ammo explosion with rng→0, none with rng→1 or ammo 0; fire damages neighbours then stops; fuel leak to 0 stops tank; status death cases; mantlet.

_Done. `src/tank/damage.ts` adds `createDamageState`, `penetrate`, `applyShell` (hit gains optional `mantlet`, `turretYaw`), `hitTrack`, `hitGun`, `stepDamage`, `status`, `trackBoxes`; `DamageState` gains `leaks: string[]` (holed fuel tank ids). `resolveHit` is now a real function in `sim2/combat.ts` (tracks and barrels intercept first; mantlet within 0.35 m of the gun axis). `SimTank` has `damage`, `status()`, `dead`; `fuel`, `ammo`, `mobility.*` and `GunState.disabled` are accessors over `damage` (writing false/true destroys/repairs). `stepCombat` runs `stepDamage` per tank. A turret hit continues into hull internals only if its path leaves through the turret base inside the ring. Destroyed fuel tank / ammo rack removes its litres / rounds. Fire does not detonate ammo (only shells do). Gun names: 'Turret gun', 'Hull gun'._

### Task 9: AI, levels, budgets, balance

**Files:** Create `src/tank/ai.ts`, `src/tank/levels.ts`, `src/sim2/enemyController.ts`; Tests `tests/tank/ai.test.ts`, `tests/tank/levels.test.ts`, `tests/tank/balance.test.ts`, `tests/helpers/harness2.ts`.
**Consumes:** Tasks 2, 7, 8. Port from `src/logic/ai.ts`, `src/logic/levels.ts`, `src/sim/enemyController.ts`.
**Produces:** `EnemyController(tank, () => target, { reaction?, inaccuracy?, preferredRange?, rng? }).update(dt)`; `LEVELS: LevelDef[]` (same shape as old, `design: Design`, plus `budget: number` = 5000, 8000, 12000); `completeLevel`, `isLevelAvailable`.
AI aims at the target's hull centre height plus error; a casemate-only AI turns its hull until the gun bears; with both guns fires each when on target. Enemy designs are in `levels.ts`, all valid.
**Tests:** AI cases above; every enemy design validates; headless fights with fixed seeds: scout or casemate preset wins level 1; a recommended design ≤ budget wins levels 2 and 3 (define them in the test); the scout preset does not reliably win level 3.

Tuning carried over from Task 2: preset range is 8 to 9 km (raise engine burn so range is roughly 1.5 to 2.5 km), and turret turn rate is pinned at 1.8 for light turrets (rescale so light and medium differ).

_Done. `src/tank/ai.ts` (`decideAction`, `AI`), `src/sim2/enemyController.ts` (`EnemyController`, `hullCentre`), `src/tank/levels.ts` (`LEVELS` with `budget`, enemy design builders, `completeLevel`, `isLevelAvailable`, `Progress`). Burn factor now 0.008 (presets 2.0-2.3 km); turn rate is clamp(1400/turretKg, 0.3, 1.8). Balance helpers in `tests/helpers/{harness2,recommended}.ts`; the player in the harness is the same AI. Enemy reaction/inaccuracy are tuned so tracks are not shot off in the first seconds (more aim error at low reaction made things worse)._

### Task 10: App flow swap, fight HUD, delete old game

**Files:** Modify `src/app.ts`, `src/main.ts`; create `src/ui2/fight.ts`, `src/ui2/hud.ts` (ported from `src/ui/`); delete `src/parts/`, `src/logic/`, `src/sim/`, `src/ui/` (keep `fatal.ts`), `src/render/partMeshes.ts`, `src/devBuilder.ts`, `src/devDrive.ts`, their tests; then move `sim2`→`sim`, `ui2`→`ui`; `devTank` stays as `?dev=tank`.
**Consumes:** all of 1–9.
Level select shows each budget and disables levels the design's cost exceeds, with the reason. Builder shows cost against the next unbeaten level's budget. Fight: mouse ray picks a 3D point (enemy solids, else ground), left click fires turret gun (casemate if no turret), right click or Space casemate gun; a marker per gun shows where it points; HUD shows ammo, fuel, component status and hit messages ("Bounced", "Ricochet", "Penetrated: engine"). `window.__game` hook keeps its shape (screen, progress, design, startLevel, fight{ready, world, player, enemies, state(), paused(), simTime()}).
**Tests:** unit-test a pure `hitMessage(e: HitEvent): string` and `canEnter(level, design, progress): string | null`.
**Verify:** play level 1 in a real browser; screenshot builder, fight HUD.

_Done. Old game deleted, `sim2`->`sim`, `ui2`->`ui`; old e2e removed (Task 11 rewrites it). `canEnter` is in `src/tank/levels.ts`; `hitMessage` in `src/ui/hitMessage.ts` (pure, no perspective: the HUD prefixes "You:"/"Enemy:"); `componentRows` in `src/ui/hudModel.ts`; `pickPoint` in `src/ui/fight.ts`. Hook `fight.state()` is `{won, playerAlive, playerHpFraction, enemiesAlive}` (hp fraction = mean component health, 0 when dead); `__game.design()` is the design last sent with Fight!. Builder budget = next unbeaten level's. Game aims from the mouse only after it has moved over the canvas (a test that sets `player.aimAt` must not move the mouse). Driving straight at an enemy can launch the tank off its hull (convex hulls colliding); not addressed._

### Task 11: End-to-end tests and README

**Files:** Rewrite `e2e/`, `README.md`.
Playwright: shape a hull point, move a slider, see stats change; load a preset, start level 1, drive, fire, win (aim through the hook, as the old test did); over-budget level is blocked; save/load slot survives reload. README: controls, building, damage, levels.

_Done. `e2e/game.spec.ts` has 9 tests (about 15 s): menu to builder, slider and shape-point drag with undo, adding a fuel tank, Scout wins level 1 with real W/mouse input (aim through `player.aimAt` at the enemy's ammo rack, so the fight ends reliably), over-budget block at both the builder and the level screen, save slot across reload, corrupt localStorage, WebGL failure message, pause and quit. The tank-on-tank launch is fixed in `src/sim/world.ts`: hull colliders use collision groups that skip each other (and the suspension rays skip other hulls), and `SimWorld.pushApart` applies a soft spring between ground footprints (`PUSH_OMEGA`, `PUSH_DAMPING`). Test: `tank-on-tank collisions` in `tests/sim/world.test.ts`. README rewritten for the new game._
