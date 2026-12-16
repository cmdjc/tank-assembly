# Gun types (design, 2026-12-16)

Branch `feat/gun-types`, from `feat/turret-placement` (guns are per turret there). Builds on the multi-turret and
turret-placement specs. Shell types (AP/HE/HEAT...) stay out: see `2026-12-14-ammunition-and-crew-design.md`.

## Goal
A gun has a class. The same caliber and barrel length turn into different penetration, damage, reload, shell
speed, mass, cost and rack size depending on the class. Mixed armament is possible.

## Decisions (agreed with the user)
- **Classes**: `cannon` (today's gun and the default), `highVelocity`, `howitzer`, `autocannon`.
- **Where**: `Gun.type: GunType` on every gun (each turret's and the hull gun's). Chosen per gun in the builder.
- **Reach**: stats only. All stat differences flow through `gunSpec` (`src/tank/parts.ts`), so the sim, damage, AI, HUD
  and builder numbers follow without new combat mechanics. No bursts, splash or new shell kinds.
- **Compat**: `type` is optional in saves and reads as `cannon`; saves always write it. No version bump (stays 3).
  Presets, enemies and levels keep `cannon`, so existing designs and fights are unchanged.

## Numbers (starting values, tune freely; multipliers on the cannon formulas in `gunSpec`)
| type | penetration | damage | reload | shell speed | mass | cost (per gun kg) | round size | caliber | length |
|---|---|---|---|---|---|---|---|---|---|
| cannon | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 20-152 | 20-70 |
| highVelocity | 1.25 | 0.9 | 1.15 | 1.25 | 1.2 | 1.3 | 1 | 20-120 | 35-70 |
| howitzer | 0.55 | 1.5 | 1.4 | 0.65 | 0.9 | 1 | 1.15 | 100-305 | 20-35 |
| autocannon | 0.7 | 0.35 | 0.25 | 1.1 | 1 | 1.2 | 0.7 | 20-60 | 30-70 |
`barrel` (length in metres) is unchanged. `Round size` scales the ammo rack's size and mass (the rack follows the largest
`caliber * roundSize` carried); `maxCaliber` itself keeps meaning the biggest caliber. Per-type caliber and length ranges
replace the global `LIMITS.caliber`/`gunLength` for validation and the sliders; the global limits stay as the outer bounds, with `LIMITS.caliber` raised to [20, 305] so a howitzer can be colossal (user request: the howitzer has the biggest calibers; 305 mm is the starting top end, tune freely). Weight, rack size, cost, ring size (`ringRadius` max 1.2) and the hull's budget are what limit such a gun; no extra cap is added.
Changing a gun's type clamps its caliber and length into the new type's ranges (the builder says so).

## Builder and look
- A row of four type buttons above each gun's sliders (turret gun for the selected turret, and the hull gun), test ids
  `<slot>-type-<type>`. The stats line names the type. Sliders use the type's ranges.
- Visuals: the barrel gets a simple type-specific muzzle (cannon: none; highVelocity: muzzle brake; howitzer: thick short
  barrel with a bore evacuator ring; autocannon: slim barrel with a perforated sleeve). Kept cheap: a few extra meshes.
- README documents the types and their table.

## Out of scope
Shell types, bursts, splash/area damage, per-type AI tactics, new enemy presets, trajectory arcs.

## Testing
Unit: `gunSpec` per type (ratios vs cannon), cost and mass in `computeStats`, rack size from round size, ranges and
validation, storage (default, round trip, rejection of unknown type or out-of-range caliber for a type), builder model
(set type clamps caliber/length, refits, message), sim (a howitzer shell is slower and hits harder; autocannon reloads
faster), renderer (muzzle meshes exist per type). e2e: choose a type in the builder, fight, the gun uses its reload.
