# Research: machine guns / anti-infantry guns (2026-12-16)

The user asked for "anti infantry guns". The game has no infantry (nothing in `src` or the README mentions
soldiers; every opponent is an AI tank), so the agreed meaning is: machine guns that cannot hurt armor but hurt a
tank's soft spots.

## What exists today that an MG can act on
- **Part hit points** (`src/tank/damage.ts`: `DamageState.parts`, `PART_HP`, `hitPart`): viewports, cupola and sights each
  have hp; at 0 the part is destroyed and the crew is blind through it. Shells only reach them when they pass the
  armor or strike an opening (`src/tank/partHit.ts`: slits and visors are flush openings, cupolas and periscopes stand
  proud of the plate).
- **Open hatches** (`DamageState.open`, `H` key): "wider view, thinner plate": exposed optics and the crew.
- **Camouflage knock-off** (`src/sim/combat.ts`: `knocked`, `strikeNet`, `strikeBeam`; foliage spheres): hits take foliage,
  nets and the beam off.
- **Tracks** (`DamageState.tracks`), guns (`DamageState.guns` by slot), mud on the glass (`ui/glass.ts`, V wipes).
- **Gun model**: `Gun { caliber, length, mantlet }` with `LIMITS.caliber = [20, 152]`; `gunSpec` gives penetration,
  damage, reload, shell speed, mass. Slots: turret ids, `'casemate'` (hull gun, +-10 degrees), `'sponson-left|right'`
  (+-90 degrees after PR #13). Hull-gun input (`fireHull`) fires the casemate and sponsons; left click fires turrets.
- **Shell flight and hits**: `resolveHit` in `combat.ts` (penetration, ricochet, parts, foliage, nets, beam).
- **Ammo**: one shared pool `DamageState.ammo` fed by racks (`Internal kind 'ammo'`, `ammoSpec`).
- **Controls**: mouse aims every gun at the 3D point under the cursor; left click turret guns; right click / Space hull
  gun; many keys taken (1-4, H, G, V, Z, M, Esc, R).

## What the new feature needs
1. A **machine-gun class** below the cannon range (`LIMITS.caliber` min is 20 mm; MGs are about 7.7 to 14.5 mm): rapid fire,
   its own bullet and ammo (belts), tiny damage, effectively no penetration of armor.
2. **Mounts**: sponson (female Mark V), bow (beside the hull gun), cupola/roof pintle, coaxial with a turret gun, and a
   **heavy MG turret** (a turret whose weapon is an MG, replacing the cannon).
3. **Effects on a tank**: bullets bounce off armor but damage exposed soft spots (see the spec).
4. **A control**: its own key, held for automatic fire.

## Risks
- Bullets at 10+ rounds per second need cheap simulation: do not spawn a physics body per bullet (use the existing shell
  path with a cheap flag, or a hitscan with travel time).
- Many mounts multiply the gun-slot model again (casemate, sponsons, turret ids). Reuse slots: an MG is a `Gun` with a
  `kind: 'mg'`, so existing slots can carry either class, and new slots are only needed for bow, cupola and coax.
- Balance: an MG that blinds a tank in seconds would dominate; the AI also needs to survive being shot at.
- HUD, sights and builder UI already list guns per slot; MG rows are another set.
