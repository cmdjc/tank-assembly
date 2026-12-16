# Mark V style tank (design, 2026-12-15) — DRAFT, awaiting approval

## Goal
Let the player build a British Mark V style tank: rhomboid hull, tracks that wrap the hull outline, side sponson guns,
a raised cab, an unditching beam; and ship a Mark V preset.

## Decisions (agreed with the user)
- Scope: both wrap-around tracks and sponsons, plus a preset.
- Sponsons: a fixed arc around the side axis; they fire with the hull gun (right click/Space). Left and right are separate
  guns with their own HP, reload and ammo draw.
- Extras: unditching beam and raised commander's cab. Not requested: male/female variants (one male preset only), speed tuning beyond the preset.
- Branch: separate feature, built after `feat/multi-turret` (branch `feat/mark-v-tank` is stacked on it).

## Proposed design (open to change)
- `Running.style` gains `'wrap'`: the track follows the hull profile offset outward by the track thickness; the top run is
  drawn on the hull's upper edge. Wheel count/radius are ignored in this style (small rollers drawn for looks). Ground
  contacts are spaced along the flat belly.
- `Design.sponsons: Sponson[]` (max 2, mirrored pair): `{ id, z, y, bulge, gun, armor }`. Slot id `sponson-left|right`.
  Arc ±90° around the side direction (180° in total, straight ahead to straight astern), rate like the casemate. Mass, cost, per-gun HP via the multi-turret gun model.
- `Design.beam: boolean`: costs credits and mass; while carried, a stuck lasts half as long. It is lost when the roof takes a hit that knocks off gear.
- Preset `Mark V`: rhomboid profile, wrap tracks, two 57 mm sponsons, upper cab with a cupola, thin armor (8–14 mm class), 150 hp-class engine.

## Out of scope
Female variant, AI use of sponsons beyond the shared gun loop, a new level, tail wheels.

## Testing
Unit: wrap loop geometry, sponson placement/validation/cost, arc limits, fire loop, damage, storage migration, beam effect.
Sim: both sponsons fire at a target on each side. Playwright: build the preset, fight, fire.
