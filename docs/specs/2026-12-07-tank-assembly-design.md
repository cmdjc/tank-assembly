# Tank Assembly: Design

Status: awaiting approval. Date: 2026-12-07.

## Intent

A browser game in the spirit of *Aviassembly*: the player assembles a vehicle from parts, and the design they build determines how it behaves. Here the vehicle is a tank and the test is combat against AI tanks. The fun is the loop of build, fight, see what failed, rebuild.

## Goals

- Free-form part placement builder (snap grid) where the design affects mass, balance, speed, handling, firepower and durability.
- Drive-and-fight gameplay: WASD to drive, mouse to aim the turret, left click to fire.
- Per-part damage: parts have HP; destroyed parts detach or stop working (lost track = pulls to that side or immobile, lost gun = cannot fire, lost turret ring = no aiming).
- Level progression: each level has a goal (destroy all enemies) and unlocks parts.
- Designs saved in browser localStorage.

## Non-goals (MVP)

- Multiplayer, accounts, servers.
- Realistic shell penetration or sloped armor.
- Fully jointed, physically collapsing structures.
- Currency/economy, gamepad support, imported 3D models.

## Anti-goals

- A build that looks different from another but plays identically. Part choice and placement must visibly change handling and survivability.
- Unstable physics (jitter, explosions, tanks launched into space).

## Constraints

- Stack (my call, you approved the Rapier choice): TypeScript, Vite, Three.js, Rapier (WASM) physics. Vitest for unit tests, Playwright for end-to-end checks.
- Low-poly, flat-color visuals generated from code; no external assets.
- Runs in a desktop browser, keyboard and mouse.

## Approaches considered

- **A. Compound rigid body with simulated tracks (chosen).** All parts are colliders on one Rapier body, mass and center of gravity derived from parts. Tracks are raycast/contact wheels with tank-style differential steering. Turret is a separate body on a revolute joint. Destroyed parts remove colliders and update mass.
- B. Fully jointed parts. Spectacular but unstable and slow to tune. Rejected for MVP.
- C. Voxel/grid hull with simple drive. Easiest but less tank-like. Rejected.

## Design

### Parts (MVP, 8 to 10)
Hulls (light, heavy), tracks (light, heavy), turret ring, guns (light cannon, heavy cannon), armor plate, engine (small, large), ammo rack. Each part defines: size on the grid, mass, HP, cost to unlock, and attach rules. Exact stats are left to the plan and tuned by playtest.

### Builder
- 3D grid with snap placement, a part palette, rotate, delete, undo/redo.
- Live stats panel: total mass, center of gravity, power-to-weight, estimated speed, firepower, total HP.
- Validity check before a fight: needs a hull, at least one track per side, an engine, and a turret with a gun. Parts must be connected.
- Save/load designs (localStorage), several slots.

### Simulation
- One compound Rapier body for the hull and attached parts; mass properties recomputed when parts change.
- Track model: per-side drive force and friction, differential steering. Engine power versus mass limits speed and climb.
- Turret on a joint, rotating toward the mouse aim point at a speed limited by turret parts.
- Shells are fast projectiles (raycast per step to avoid tunneling) with damage to the part hit.

### Damage
- Each part has HP. At zero the part is destroyed: its collider is removed and it spawns as debris. Effects depend on the part type (above). Tank is destroyed when the hull or all engines are destroyed.

### Enemies and levels
- AI tanks built from the same part system. Simple behavior: move toward the player, stop at range, aim, fire, with reaction delay and some inaccuracy.
- 3 levels with increasing enemy count and stronger designs on a flat arena, a hilly arena and an arena with cover. Win by destroying all enemies. Winning a level unlocks parts.

### Controls
W/S throttle, A/D steer, mouse aims turret, left click fires, Esc pauses.

### Testing
- Vitest: stats calculation, build validation, damage rules, save/load, AI decisions.
- Playwright: load the game, build a valid tank, start a level, drive and fire, confirm a level can be won.

## Left to the builder

Exact part stats, camera behavior, UI layout, particle/effect polish, AI tuning, level maps. These are tuned by playing, and I'll flag any call that changes the player experience.

## Open risks

- Track and compound-body driving feel will need tuning. The plan puts a driving prototype first, before the builder UI.
