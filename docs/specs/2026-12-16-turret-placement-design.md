# Turret sideways placing and heading (design, 2026-12-16)

Builds on `2026-12-15-multi-turret-design.md`. Branch `feat/turret-placement`, from `feat/multi-turret`.

## Goal
A turret can sit off the centreline and start facing any direction. Today every turret is on x = 0, at
`ringZ` along its parent, and faces forward.

## Decisions (agreed with the user)
- **Sideways placing**: `Turret.ringX` (metres, default 0, `LIMITS.turretX`). A turret's ring centre is
  `(ringX, roofY, ringZ)` in its parent's frame (hull frame, or the parent turret's frame at its mount heading
  with yaw 0). The ring must still fit the parent's surface at that point; rings on the same parent may not
  overlap. No automatic mirror twin.
- **Heading**: `Turret.mountYaw` (radians, default 0, `LIMITS.mountYaw` = -pi..pi; shown in degrees). It is
  the heading the turret faces at yaw 0 (the start of a fight). The turret still traverses a full circle toward
  the cursor; sim `turretYaw` stays the traverse angle relative to the heading, so the world bearing is the
  parent chain's `mountYaw + turretYaw` summed. No traverse arc limit.
- **Everything follows**: the turret frame is rotated by `mountYaw`, so its gun, shape, armor, parts, sights,
  internals, foliage and nets turn with it. A child turret's offset (`ringX`, `ringZ`) is expressed in the
  parent's rotated frame and inherits the parent's heading and offset.
- **Builder**: sliders for X, Z and heading on the selected turret's Turret tab, plus dragging the ring on the
  plan view of the deck (or parent roof). Changing a turret refits parts and children as already happens
  for `ringZ`.
- **Storage**: `ringX` and `mountYaw` are optional in saves and read as 0, so existing v3 designs load
  unchanged; new saves always write them. No version bump.
- **Compat**: presets, enemies and levels keep x = 0 and heading 0. The AI is unchanged.

## Out of scope
Traverse arc limits, mirrored twins, per-turret elevation ranges, new enemy presets.

## Testing
- Geometry: origin with x offset, with rotated parents (chain), ring fit and overlap with x, heading
  wrapping/validation.
- Storage: old saves read as 0, round trip, range rejection.
- Sim: a rear-facing turret's gun starts pointing back; aim toward the cursor turns it from its heading;
  stacked heading composes; shells hit rotated and offset turret solids; centre of mass includes ringX.
- Spotting/damage: frames include heading.
- Builder model: set X/Z/heading, clamp, refit parts, drag on plan.
- Playwright: build an off-centre, rear-facing turret, fight, left click fires it backwards.
