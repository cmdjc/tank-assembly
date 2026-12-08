# Parametric Tank Builder: Design

Status: draft. Date: 2026-12-08. Replaces the grid builder of `2026-12-07-tank-assembly-design.md`; that document's driving, combat controls, screen flow and testing stack still apply unless changed here.

## Intent

An Aviassembly-like game with tanks: instead of snapping fixed blocks together, the player shapes the tank and sizes its parts with sliders. The shape and sizes decide weight, speed, range, armor and what gets hit. The designs are tested in combat levels.

## Goals

- Shape the hull by dragging points in a side profile and widths in a top view.
- Choose running gear: road wheel count, size and style, drive sprocket front or rear, track width.
- Size engine, fuel tanks and ammo racks (cylinders) with sliders and drag them anywhere they fit inside the hull.
- Shape a turret the same way as the hull; size guns with sliders.
- A tank may carry a turret gun, a casemate (hull-mounted) gun, or both.
- Penetration depends on armor thickness and impact angle; shells that get in damage internals.
- Each level gives a money budget.

## Non-goals

Multiplayer, smooth/cast curved armor, multiple turrets, more than one casemate gun, shell types (AP/HE), crew, imported models, converting old saved designs, gamepad.

## Anti-goals

- Two visibly different designs that play the same.
- A visible shape that differs from what shells actually hit.
- Invalid or self-intersecting shapes that break physics or the mesh.
- One obviously best design (a box with maximum everything).

## Constraints

TypeScript strict, Vite, Three.js, Rapier, Vitest, Playwright; no new runtime dependencies. Visuals generated from code. Desktop keyboard and mouse. Logic modules (`src/logic/`, `src/parts/`) import neither Three nor Rapier.

## Approaches

- **Flat armor plates (chosen by the user).** Drawn shapes become faceted solids. The same plates drive mesh, mass, cost and penetration. No rounded cast shapes.
- Smooth curved hulls: nicer, but impact angles and fitting internals are much harder.
- Voxel hull: easy fitting and damage, but slopes become staircases.

## Design

Numbers below are starting values; tuning is left to the builder.

### Shapes
- Hull: 4 to 8 side-profile points (length, height), forming a convex outline. Half-width is set at each distinct length station and mirrored. The solid is the faceted loft of these; it must stay convex (the editor refuses a drag that would break this).
- Turret: same editor with smaller limits; placed by sliding it along the hull's top deck; its ring diameter must fit the deck.
- Every face is a plate classed front, side, rear, top or bottom from its normal. Hull and turret each have a thickness slider per class (bottom follows top).

- Superstructure (added 2026-12-08 after the user's reference video): an optional second shapeable block on top of the lower hull, so a raised superstructure can sit behind a lower, flatter nose. Same editor and same convexity rule; it uses the hull's armor thicknesses (my call).
- Direct 3D editing (same video): edges of hull, superstructure and turret can be grabbed on the 3D model and dragged to angle plates, with the edge highlighted. The plate's angle and effective thickness are shown while dragging (my addition). The side and top views remain.

- Barrel dragging (user's second video): grab a gun barrel on the 3D model and drag along it to lengthen or shorten it; the muzzle carries a muzzle brake. Caliber stays a slider (my call).

### Running gear
Road wheels: count 3 to 8, radius slider, style large / small bogie / interleaved (differ in mass, cost, ground pressure, speed). Sprocket front or rear (sets which end of the track a hit can disable first). Track width slider (grip versus mass). Wheels that cannot fit the hull length are rejected.

Track ends (user's third video): grab the front or rear end wheel on the 3D model (highlighted orange) and drag it forward/back and up/down; the track follows. Road wheels stay put. A longer track adds mass and cost and is a bigger target (my call).

### Internals
All are cylinders lying along the tank's length or across it (rotate toggle), dragged in an x-ray view, never overlapping each other or poking out of the hull.
- Engine (exactly one): cylinder count 2 to 12, bore, stroke. Displacement sets power, size, mass, cost, fuel burn.
- Fuel tanks (1 or more): length, radius. Capacity sets range; fuel burns with throttle; empty means immobile.
- Ammo racks (1 or more per gun, shared pool): round count; cylinder size follows count and the largest caliber. May sit in the hull or turret. Out of ammo means no firing.

### Guns
- Sliders: caliber, barrel length, mantlet thickness. Caliber and length set penetration, damage, reload, shell speed, mass and cost.
- Turret gun: full traverse, turn rate falls with turret mass.
- Casemate gun: set in the hull's front, limited traverse (about 10 degrees each side); the hull must turn to aim further.
- At least one gun is required.
- All guns elevate and depress within limits (about -8 to +20 degrees). The mouse picks a 3D point, so the player can aim at weak spots; a marker shows where each gun actually points. Shells fly nearly flat (negligible drop). Enemies aim at a height on the target too. This replaces the old level fire.

### Controls
As before, plus: mouse aims all guns (casemate within its arc); left click fires the turret gun, right click or Space the casemate gun. With only one gun, left click fires it.

### Damage
- A shell finds the first plate it crosses. Effective thickness = thickness / cos(angle from normal). Penetration above that gets in; very shallow angles ricochet; otherwise it bounces with no damage.
- A penetrating shell continues in a line through the interior and damages each internal it crosses, losing energy.
- Engine destroyed: immobile. Fuel tank hit: leaks, and may catch fire (damage over time to nearby internals). Ammo hit with rounds left: may explode, destroying the tank.
- Tracks and gun barrels can be disabled by hits. A tank is destroyed by an ammo explosion, or when it can neither move nor shoot.
- The HUD says what happened (bounced, ricochet, penetrated: engine, etc.), so the player learns what to redesign.
- Rotating turrets must have hit shapes that rotate with them.

### Budget, levels, storage
- Every design has a cost from armor mass, engine, guns, running gear, tanks. A design over the level's budget cannot start that level.
- Three levels with rising budgets. Enemies are built from the same parameters. Beating a level unlocks the next. Part unlocks are dropped in favor of budgets (my call).
- Builder shows mass, cost, power-to-weight, top speed, range, armor (effective front/side/rear), penetration and reload, with the reason a design is invalid.
- Five save slots, new storage key and version; corrupt or old data is ignored. Two or three preset tanks to start from (turreted, casemate, both).

### Stages (each ends playable)
1. Hull and running gear shaping, driveable.
2. Internals, turret, guns including casemate.
3. Penetration and internal damage, budget, enemies and levels.

### Testing
Vitest for geometry (convexity, fit, overlap), derived stats, penetration and damage, storage, AI, and a headless balance check that each level is winnable within budget with a preset or recommended design. Playwright: shape a hull, change sliders, start a level, drive, fire, win.

## Left to the builder

Formulas and numbers, UI layout, camera, effects, AI tuning, level maps.
