# Multiple turrets (design, 2026-12-15)

## Goal
A tank may carry up to 4 turrets, including turrets stacked on other turrets. Each turret has its own
shape, armor, gun, ring and traverse. The player aims all turrets at the cursor and fires them together.

## Decisions (agreed with the user)
- **Cap**: 4 turrets (`LIMITS.maxTurrets = 4`).
- **Mounting**: `Turret` gets `id: string` and `parent: string | null` (`null` = hull deck, else another
  turret's id). `ringZ` stays the position along the parent (hull z, or parent-turret z). A child sits on the
  parent's roof at that z and turns with it. Cycles and unknown parents are invalid. The ring must fit on
  the parent's surface. Rings on the same parent may not overlap.
- **Gun slots**: `GunSlot = 'casemate' | string` where a turret gun's slot is its turret id (`turretSlot(id)`).
  Helper API in `src/tank/turrets.ts`: `turretsOf`, `turretById`, `parentChain`, `turretOriginOf` (hull frame),
  `turretFrameChain`.
- **Control**: the cursor aims every turret. Each turns at its own rate, limited by its own (heavier = slower)
  traverse. Left click fires every loaded turret gun that can fire. Per-gun reload and per-gun landing ring.
  A stacked turret's yaw is relative to its parent, so its world bearing is the parent yaw plus its own.
- **Damage**: each turret gun has its own HP; the tank is alive while it can drive or any gun can fire.
  A turret-mounted internal (ammo, fuel) belongs to its turret (`Internal.mount: 'hull' | turretId`).
- **Parts/camo**: a part's `Mount.body` becomes `'hull' | 'upper' | turretId`. Sights are tied to a gun slot
  (turret id). Nets: `'turret'` covers all turrets. Foliage rides on whatever body it is mounted to.
- **Storage**: `Design.version` stays readable: old `turret: {...}` loads as `turrets: [{id:'t1', parent:null,...}]`;
  old internal/part mounts of `'turret'` become `'t1'`. New saves write `version: 3`.
- **Enemies/levels/rivalry**: unchanged behaviour. Enemy designs have 0 or 1 turret; the AI reads the first
  turret's slot.
- **Builder UI**: the Turret tab gets a turret list (select, Add, Remove) and a "mounted on" choice (hull or
  one of the other turrets); every existing turret edit acts on the selected turret. Add is disabled at 4.

## Out of scope
Multi-turret AI behaviour, selectable single-turret fire, independent elevation ranges, per-turret knock-off,
a new enemy preset.

## Testing
Unit tests for geometry/design (chain origin, ring fit, overlap, cycle, stats, cap), storage migration and
round-trip, sim (independent yaw, each turret's gun fires, stacked yaw compounds, hits on a child turret and
its parent), damage (per-gun HP, alive with one gun left), builder model (add, remove, reparent, remove
turret with children), plus a Playwright check: build a two-turret tank, fight, fire, both guns shoot.
