# Tank Assembly

A browser game in the spirit of Aviassembly: you shape a tank yourself, then fight AI tanks with it. There are no fixed parts to snap together. You drag the hull outline, size the engine, fuel tanks and ammo racks with sliders, choose the armor thickness of every plate and the length of the gun, and the result decides weight, speed, range, what a shell can get through and what it hurts when it does. Three levels give you a money budget each. The maps are a kilometre across and fights open at 300 to 500 m.

**[▶ Play in your browser](https://cmdjc.github.io/tank-assembly/)**

Stack: TypeScript, Vite, Three.js (low-poly visuals generated from code), Rapier (WASM physics), Vitest, Playwright.

## Run

```
npm install
npm run dev        # dev server (http://localhost:5173)
npm test           # unit tests (Vitest), including headless balance fights
npm run typecheck
npm run build      # typecheck + production build into dist/
npm run e2e        # Playwright end-to-end tests (starts its own server on port 5199)
```

`npm run e2e` needs a Playwright Chromium (`npx playwright install chromium`). WebGL runs on software GL (SwiftShader), set in `playwright.config.ts`. The suite takes under a minute.

Dev page: `/?dev=tank` opens the builder with a Test drive button (W/S drive, A/D steer, Esc back to the builder) on open ground with a few obstacles, without the menu, levels or enemies.

## Controls

Fight:

| Input | Action |
| --- | --- |
| W / S | Throttle forward / back |
| A / D | Steer left / right |
| Mouse | Aim every gun at the 3D point under the cursor (an enemy hull, the ground, a stone or a wall). Ground and cover between the camera and your own tank are ignored |
| Left click | Fire the turret gun (the hull gun if the tank has no turret) |
| Right click or Space | Fire the hull gun |
| Z (hold) | Zoom 6x toward the point under the cursor |
| Mouse wheel | Zoom in and out, 1x to 8x. While zoomed, the cursor at the edge of the screen pans the view |
| Esc | Pause menu (Resume, Quit to builder) |

A ring per gun shows where its shell would land. A red chevron marks each enemy that is still alive, since at this range a tank is only a few pixels. Guns turn and elevate at limited speed (elevation -8 to +20 degrees), the turret turns a full circle, and the hull gun only swings 10 degrees to each side, so you have to turn the tank to aim it further.

Builder:

- Mouse on the 3D preview: drag empty space to orbit, wheel to zoom.
- Hover to highlight, then drag:
  - a hull, superstructure or turret edge. A cross edge angles the plate along z (Shift: raise or lower it); a side edge or its end sets the width. While dragging you see the plate's angle from vertical and its effective thickness.
  - a cheek diamond at a front corner (on the Hull, Superstructure and Turret tabs): inward to widen the cheek, back to deepen it.
  - a gun barrel: along its axis, to change barrel length (live penetration, mass and cost).
  - a front or rear end wheel of the track: in the side plane, to stretch the track.
  - in x-ray (Internals tab): an engine, fuel tank or ammo rack. Shift raises or lowers it.
- Side and top views at the bottom edit the active shape: drag a point, double-click an edge to add a point (4 to 8 points), right-click a point to remove it. In the top view, the green diamonds cut the cheeks: the one ahead of the nose sets the width, the one beside the hull sets the depth.
- Internals tab: add parts, pick one, set its sliders and position, "Turn 90°" lays it along or across the tank; Delete removes the selected part.
- Ctrl+Z / Ctrl+Y (or the Undo and Redo buttons): one drag or slider gesture is one step.
- Five save slots (pick a number, then Save or Load) keep designs in localStorage. Preset buttons: Scout, Assault gun (which has hull cheeks), Lee.

## How building works

- Hull, the optional superstructure and the turret are each a convex solid built from 4 to 8 side-profile points (length, height) with a half width per point, mirrored left and right. Every face is a flat plate. A drag that would make a point a non-corner (not part of the convex outline) is refused and the last good shape stays.
- The superstructure is an optional second block on top of the lower hull (it reuses the hull's armor thicknesses). It lets a raised cabin sit behind a flatter nose, and it must reach down to the lower hull.
- The hull, superstructure and turret can each have cheeks: a vertical plate cut across each front corner, mirrored, set by how far back it goes and how far in from the side (at most to the centreline, so the nose comes to a point, and to the rear). The cut is real everywhere: shells meet the plate at its angle, and internals, the turret ring and the weight follow it. The first size you set on a plain corner gives the other the same (45 degrees). Depth or width at zero means no cheek.
- Faces are classed front, side, rear, top or bottom from their direction (and cheek for the cut corners), and each class has its own thickness slider (10 to 200 mm; bottom uses the top value, an unset cheek the front value; the superstructure uses the hull's values). The hull and the turret have their own sets. Armor mass, and so cost and speed, follows plate area times thickness.
- Running gear: 3 to 8 road wheels per side, wheel radius, style (large, bogie, interleaved: they trade mass, speed cap and grip), drive sprocket front or rear, track width (grip against weight), and the track end wheels you can drag. Wheels that do not fit the hull length are rejected.
- Internals are cylinders that must lie fully inside the solid: exactly one engine (cylinders, bore and stroke set power, size, mass, fuel burn), at least one fuel tank (length, radius; litres set range) and at least one ammo rack (rounds). Ammo racks may also sit in the turret. Parts may not overlap, and shrinking the hull around a part turns the design invalid with a message naming it.
- Guns: caliber, barrel length (in calibers) and mantlet thickness set penetration, reload, shell speed, mass and cost. The turret gun sits in a turret placed on the deck (the ring must fit the deck). The hull gun (casemate) is fixed in the front plate. At least one gun is required; the turret turns more slowly as it gets heavier. Mass and cost of every part follow the formulas in `src/tank/parts.ts` and `src/tank/design.ts`.
- The Performance list shows cost against the budget, weight, power, power to weight, top speed, range, effective front, side and rear armor, each gun's penetration and reload, turret turn rate and rounds. Problems appear under Check, and Fight stays disabled while the design is invalid or over budget.

## How damage works

- A shell leaves at 300 + 4 x barrel length m/s (longer guns are faster) and flies nearly flat: it drops under 1 m in 500 m, and gun elevation makes up for that when you or the AI aim at a point. Nobody leads a moving target for you. It hits the first thing it crosses, using the same solids that are drawn. It never hits its own tank or a friend. Ground, hills, stones and walls stop it; it passes through trees and knocks them over.
- Track runs and gun barrels intercept shells before the armor behind them, and a gun mantlet replaces the front or cheek plate within 0.35 m of the gun axis if it is thicker.
- Effective thickness is plate thickness divided by the cosine of the impact angle from the plate's normal. If the gun's penetration beats that, the shell gets in. If not, it bounces. Beyond 70 degrees it ricochets without effect. Sloping a plate, or cutting a cheek, therefore raises its effective thickness, and bigger caliber and longer barrels raise penetration.
- A shell that gets in continues along its line through the interior. Every internal it crosses, nearest first, takes damage (1.2 times the gun's damage) and costs the shell 30 mm of remaining penetration, until it has none left.
- Engine hit points are 100, fuel tank 100, ammo rack 80, track 150, gun 100.
- A destroyed engine stops the tank. A hit on a fuel tank makes it leak (5 L/s) and may set it on fire (35 percent), which burns internals within 1 m for 10 seconds. At zero fuel the tank stops. An ammo rack hit while it holds rounds may explode (40 percent) and destroys the tank. A destroyed fuel tank or rack loses its contents. Shot-off tracks stop that side, a destroyed gun cannot fire, and no ammo means no firing.
- A tank is destroyed by an ammo explosion, or when it can neither move nor fire. The HUD says what happened to each shot ("Bounced", "Ricochet", "Penetrated: engine"), shows each component's state, ammo and fuel, so you can see what to redesign.
- Tanks collide with the ground, stones and walls, and push each other apart with a soft spring instead of rigid contact (rigid hull-on-hull contact launched them in the air).

## Budgets and levels

Every design has a cost from armor mass, engine power, guns, running gear, fuel and ammunition. A design must be valid and cost no more than the level's budget to enter it. The level screen disables a level and says why (locked, invalid, or over budget with both numbers). The builder shows the cost against the next unbeaten level's budget. Beating a level unlocks the next, and progress is saved in localStorage.

| Level | Terrain | Budget | Enemies |
| --- | --- | --- | --- |
| 1 Open Field | flat | 5000 | 1 light turreted tank |
| 2 Rolling Hills | hills | 8000 | a scout and a light tank |
| 3 Fortified Ridge | cover walls | 12000 | a medium tank with two guns, an assault gun and a scout |

Enemies are ordinary designs built from the same parameters. The starting Scout (cost 2786) is meant to win level 1 and to struggle on level 3. Headless fights in `tests/tank/balance.test.ts` check that each level can be won with a recommended design inside its budget.

## The battlefield

- Each map is 1000 x 1000 m with rock clusters, tree lines and groves, laid out the same way each time; grass and pebbles grow round the camera. Level 2 has long ridges (up to 15 m) and a wide valley between the two sides, gentle enough to drive over; levels 1 and 3 are flat, and level 3 adds sandbag walls.
- Big stones block tanks and shells, so they are cover. Grass and pebbles are decoration.
- Trees block nothing. A tank that drives into one, or a shell that passes through it, knocks it down.
- Enemies open fire from up to 550 m, try to fight at about 300 m and aim worse the farther you are.
- An enemy with no line of fire (a hill, stone or wall is in the way) holds its fire and closes in. If it is trying to move but has got nowhere for two seconds, it backs off and turns.

## Project layout

```
src/tank/       pure model, no Three or Rapier: types, convex geometry, parts and derived stats,
                validation, presets, running-gear layout, damage, AI decisions, levels, height grid,
                stone and tree layout, storage
src/sim/        Rapier world, tank bodies and driving, guns and shells, enemy controller
src/render/     Three.js tank meshes (tankMesh.ts) and the battlefield (scenery.ts)
src/ui/         builder (model, shape editors, 3D editing, internals views), fight screen, HUD
src/app.ts      screen flow (menu, builder, levels, fight, result); `window.__game` test hook
src/devTank.ts  the /?dev=tank page
tests/          Vitest unit tests and headless balance fights
e2e/            Playwright tests
docs/           design specs and implementation plans
```

## Known limitations

- No curved armor, shell types, crew, multiple turrets or more than one hull gun, and designs saved by the old grid builder are not read.
- The AI does not path-find; it drives toward you, so walls and stones are kept off the straight lines from your start to the enemies.
- The arena ends 480 m from the middle for tanks (a tank that leaves it is put back).
- Tank-on-tank contact is a soft push on the ground footprint: tanks cannot stack, climb or interlock, and a heavy tank can slowly shove a light one.
- Barrels can clip through custom hull shapes, and the editor does not check this.
- Only desktop keyboard and mouse are supported. Rendering is checked on software GL only.
