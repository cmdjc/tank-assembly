# Machine guns (design, 2026-12-16)

## Goal
Anti-infantry style machine guns for the tank builder: cheap, rapid-fire guns that cannot hurt armor but strip a tank's
soft spots (optics, crew-exposed parts, camouflage, tracks).

## Decisions (agreed with the user)
- **No infantry** are added. MGs act on tank soft spots only.
- **Mounts**: sponson MG (female Mark V: a sponson may carry an MG instead of a cannon), hull/bow MG, cupola/roof MG,
  coaxial with a turret gun, and a **heavy MG** that can take the place of a turret's cannon.
- **Control**: an own key, held for automatic fire. Main guns keep left click and right click / Space.

- **Confirmed later**: no infantry at all; MGs are player-only (enemy tanks keep their cannon); MGs are strong against open
  hatches and slits (a few seconds of fire destroys one; closed armored optics are immune); add a Mark V female preset.

## Design
- **One rule**: a gun with `kind: 'mg'`, in ANY slot, fires on the MG key (`F`, held), draws from the MG ammo pool and shoots bullets;
  cannons keep left click / right click / Space and the shell path.
- `Gun` gains an optional `kind?: 'cannon' | 'mg'` (absent = cannon, so old saves load). For `'mg'` the caliber range is
  `LIMITS.mgCaliber = [7, 15]` mm and `length` and `mantlet` are fixed by the class. `mgSpec(gun)` in `parts.ts`:
  `rate` (rounds/s, ~10 for 7.7 mm to ~6 for 14.5 mm), `damage` (per bullet, tiny), `penetration` (mm, 0.5 x caliber, at most 7.5 mm: below the thinnest plate
  `LIMITS.armor` allows (10 mm), so an MG bullet can never penetrate any plate), `bulletSpeed`, `mass`, `spread` (degrees), `belt` (rounds per belt) and `reload`.
- **Slots**: existing slots carry either class. New slots: `'bow'` (hull front, beside the casemate, +-25 degrees),
  `'cupola:<partId>'` (a pintle gun on a cupola, 360 degrees, slow), coax is part of a turret: `Turret.coax?: Gun` fires
  at the same aim as the main gun. A **heavy MG turret** is just a turret whose `gun.kind === 'mg'` (up to 14.5 mm).
- **Ammo**: MG rounds are their own pool `DamageState.mgAmmo`, filled by a new internal kind `'mgbox'`
  (`rounds` 200 to 2000). No box, no MG fire (the builder warns).
- **Fire control**: key `F` (held) fires every MG that can fire; each fires at its own rate. The mouse aim and landing
  rings are as for main guns (a smaller ring per MG). `fire()` for MGs goes through a cheap bullet path (no per-bullet
  physics body).
- **Hits** (bullets, `resolveMgHit`): armor is never penetrated beyond `penetration`; most hits ricochet with a spark and
  do nothing. A bullet that reaches a soft spot does its job:
  - **Parts** (viewports, cupola, sights): flush openings (slit, visor) and open hatches take full bullet damage;
    periscopes and sights take reduced damage; closed armored optics take none.
  - **Camouflage**: foliage and nets are knocked off (a bullet knocks off one bunch with some probability); the beam is not.
  - **Tracks**: a bullet on a track does a tiny chip (accumulates; MG alone will not immobilize a tank quickly).
  - **Mud/obstruction**: none.
  - Cannon shells are unaffected.
- **Enemy tanks** may carry MGs in levels/rivalry only if the AI is extended; out of scope (AI tanks do not fire MGs).
- **Preset**: a "Mark V female" button next to "Mark V" (MG sponsons, no cannon, a bow MG).
- **Storage**: `Gun.kind`, `Turret.coax`, new slots, `mgbox` internals read with defaults; `Design.version` stays 3.

## Out of scope
Infantry, enemy MG fire, MG ballistics beyond a simple bullet path, tracer visuals beyond a basic effect, new levels.

## Testing
Unit: `mgSpec` figures and limits, storage migration and round trip, bullet vs armor (bounce), vs open hatch/slit (damage),
vs closed optics (none), camo knock-off, track chip, ammo accounting, key-held fire rate, slots (bow, cupola, coax),
heavy-MG turret stats, builder model (add/remove each mount), HUD rows. Playwright: build a tank with a sponson MG and a
bow MG, hold F, both fire and ammo drops; MG bullets blind an enemy viewport (via a test hook).
