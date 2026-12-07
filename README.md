# Tank Assembly

A browser game in the spirit of Aviassembly: build a tank from parts on a grid, then drive it and fight AI tanks across three levels. What you build decides how it plays: mass, power, tracks, armor and where you put them change speed, handling and survivability. Parts have their own hit points and stop working when destroyed.

## Play

- **Play locally:** run `npm install && npm run dev`, then open <http://localhost:5173/>
- **Source:** <https://github.com/cmdjc/tank-assembly>

There is no hosted version yet; the game runs from the dev server.

Stack: TypeScript, Vite, Three.js (low-poly visuals generated from code), Rapier (WASM physics), Vitest, Playwright.

## Run

```
npm install
npm run dev        # dev server (http://localhost:5173)
npm test           # unit tests (Vitest), including headless balance tests
npm run typecheck
npm run build      # typecheck + production build into dist/
npm run e2e        # Playwright end-to-end tests (starts its own server on port 5199)
```

`npm run e2e` needs a Playwright Chromium (`npx playwright install chromium`). WebGL runs on software GL (SwiftShader), set in `playwright.config.ts`, so the suite takes about a minute.

Dev pages: `/?dev=builder` (builder with every part unlocked) and `/?dev=drive` (free driving sandbox).

## Controls

| Key | Action |
| --- | --- |
| W / S | Throttle forward / back |
| A / D | Steer left / right |
| Mouse | Aim the turret |
| Left click | Fire |
| Esc | Pause |

Builder: click a part in the palette, then click the grid to place it. Right click or Delete removes a part, R rotates, drag orbits, wheel zooms, Ctrl+Z / Ctrl+Y undo and redo. Five save slots store designs in localStorage.

## How building works

- The grid cell is 0.5 m. Parts snap to cells and may not overlap.
- A valid tank has exactly one hull, at least one track on each side of the hull, an engine, a turret ring on top of the hull and a gun on the ring. Every part must touch the rest by a face.
- The stats panel shows mass, center of gravity, power-to-weight, top speed, DPS and total HP. The Fight button stays disabled until the design is valid.
- Shells fly level along the gun, hit the first part in their way and never hit their own tank. A tank dies when its hull or all of its engines are destroyed; a lost track, gun or turret ring takes away driving, firing or aiming. Armor plates placed in front of the muzzle soak shots aimed at the gun without blocking your own.

## Levels and unlocks

Beating level N unlocks the parts marked `unlockedAfter: N`. Progress is saved in localStorage.

| Level | Terrain | Enemies | Unlocks |
| --- | --- | --- | --- |
| 1 Open Field | flat | 1 scout | Heavy Track, Heavy Gun |
| 2 Rolling Hills | ramps | 2 light tanks | Heavy Hull |
| 3 Fortified Ridge | cover walls | heavy tank and 2 scouts | Large Engine |

Level 3 is meant to be too hard for the starter tank: take the parts from levels 1 and 2 (see `RECOMMENDED_DESIGNS` in `tests/balance.test.ts`).

## Project layout

```
src/parts/      part definitions and catalog
src/logic/      pure logic: design validation and stats, damage, AI decisions, levels, storage, builder model
src/sim/        Rapier world, tank bodies, combat, enemy controller
src/render/     Three.js part and tank meshes
src/ui/         builder, fight screen, HUD
src/app.ts      screen flow (menu, builder, level select, fight, result); `window.__game` test hook
tests/          Vitest unit and headless balance tests
e2e/            Playwright tests
docs/           design spec and implementation plan
```

## Known limitations

- Turret and gun hit boxes do not rotate with the turret.
- The AI does not path-find; it drives straight at you, so level cover is placed off its straight lines.
- The ground is a flat physics plane; the only terrain is boxes and ramps.
- Shells fly level, so anything mounted below turret height (for example an engine placed low at the back) is effectively unhittable from the front.
- The ground plane ends at 100 m and there is no sky or fog beyond it.
