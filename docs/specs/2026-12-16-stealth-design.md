# Stealth: noise, sneaking, suppressors, ambush and new concealment gear

Date: 2026-12-16. Research: `docs/research/2026-12-16-stealth.md`. Branch `feat/stealth`.

## Goal

Sight is the only sense in the game today. Add hearing (engine and shot noise), a sneak mode, suppressors, an ambush bonus and a set of concealment gear in the spirit of nets and foliage, with both sides under the same rules. Stealth makes fights easier and never required. A tank with no new gear and no sneak behaves exactly as today.

## Confirmed decisions (user)

- Mechanics: sneak/quiet mode, engine noise and hearing, flash and sound suppressors, hull-down and ambush bonus.
- Payoff: ambush kills (moderate: x1.5 damage on the first shot from an unseen, concealed tank). No new stealth-objective levels.
- Enemies hear, and some enemy designs carry gear (like the smoke tanks today).
- Blanket: a camouflage blanket the tank throws over itself (see Blanket). Behaviour: deploy, then hide while still. Strong: range down to one third. A builder option; the player and some level 3 enemies use it.
- Gear: mud/dust coating, track skirts and mud flaps, engine muffler / quiet engine, decoy, smoke upgrades, adaptive camo pattern, sound dampening for guns. No thermal cloak.

## Data (all optional on `Design`, defaulting to none; `Design.version` stays 3)

| Field | Values | Mass / cost | Effect |
| --- | --- | --- | --- |
| `mud?: boolean` | on | 40 kg / 15 | Counts as a ground-coloured coat: effective paint score = `1 - (1 - paint)(1 - 0.3)`. Washed off (id `'mud'` in `DamageState.knocked`) by the first shell hit on the tank. |
| `skirts?: boolean` | on | 300 kg / 60 | Track noise x0.6, top speed x0.97. Knocked off (`'skirts'`) when a track is hit by a shell. |
| `muffler: 'none' \| 'muffler' \| 'quiet'` (optional, default none) | | muffler 30 kg / 80, quiet 90 kg / 260 | Engine noise x0.6 / x0.35; power x0.97 / x0.88 (applied in `computeStats`, so top speed follows). |
| `flashHider?: boolean` | on | 15 kg / 50 | This tank's shot reveal 3 s -> 1.5 s and flash range 1000 m -> 400 m. |
| `silencer?: boolean` | on | 40 kg / 120 | Shot noise range x0.3; shell speed x0.92 (`gunSpec` result unchanged, the sim applies the factor). |
| `decoy: 'none' \| 'light' \| 'heavy'` (optional) | 1 / 2 uses | light 25 kg / 70, heavy 45 kg / 130 | Key `X` drops a decoy (below). |
| `smoke` gains `'dense'` and `'engine'` | | dense 70 kg / 320, engine 40 kg / 200 | dense: 3 salvos, cloud life 25 s. engine: 4 salvos, cloud 6 m behind the hull, radius 7, life 10 s, cooldown 5 s. |
| `Paint.pattern` gains `'adaptive'` | | 0 kg / 400 | Paint match ramps 0 -> 1 over 4 s of standing still (colour follows the ground), and decays at twice that rate when moving; treated like a pattern in `paint` score. |

Foliage, nets, beam and the existing smoke types are unchanged. Storage: a missing field loads as none; an unknown enum value rejects the save.

## Noise and hearing (pure module `src/tank/noise.ts`; sim in `world.ts`)

- `engineNoise(design, speed, sneak) = base * (0.25 + 0.75 * min(1, |speed| / topSpeed)) * muffler * (1 - 0.4 * skirts) * (sneak ? 0.3 : 1)` where `base = 0.4 + 0.6 * min(1, power / 200 kW)`, `muffler` 1 / 0.6 / 0.35, and a dead engine is 0.
- `hearRange(noise) = HEAR_RANGE * noise` with `HEAR_RANGE = 300` m. A standing Scout is heard at about 50 m, flat out at about 210 m.
- Shot noise: cannon 700 m, MG 250 m, times 0.3 with a silencer. A shot is heard once, at fire time.
- An observer hears a target (opposite team, observer alive, not already `visible`) within hear range, with no line of sight needed. Hearing sets the observer's `Contact`: `visible` stays false, `lastPos` = true position plus a deterministic random offset of `max(10, 0.15 * distance)` m, `lastSeen = now`, `heard = true`. A heard contact is refreshed at most every 2 s and never overrides a visible contact. This is the only effect of hearing; there is no damage and no aim assist.
- Sneak: key `C` toggles (player). Sneak caps speed at 50 % of top speed, multiplies engine noise by 0.3, and counts as `still` for 60 % of what standing still gives (`keep` is raised). Firing cancels sneak for 3 s. Enemy AI does not sneak.

## Concealment and ambush

- New hull-down score (0..1, `WEIGHT.hullDown = 0.3`, subject to `keep`): terrain height 3 m toward the observer is compared to the tank's hull height; score = fraction of the hull height below that ground, clamped, 0 on flat ground.
- Ambush: when a tank fires a shell and, at that moment, no living enemy has a visible contact on it, the tank is not revealed, and `concealment(shooter).amount >= 0.2`, the shell's `damage` (not penetration) is x1.5 (`AMBUSH_BONUS`). After any shot the tank is revealed for its reveal time and ambush re-arms only after 6 s unseen. A plain tank never gets it.
- MG bullets do not carry the ambush bonus.

## Blanket

`Design.blanket?: boolean` (80 kg / 90). Key `B` (player) starts throwing it: the tank must be still (speed below `STILL_SPEED` 0.3 m/s) and takes 3 s (`deploying`, no driving allowed meanwhile; driving input cancels it). When `on`, concealment is stronger than the current floor: `left` is multiplied by 0.6 and the factor floor drops from 0.5 to `BLANKET_FLOOR = 0.34` (one third range), the tank counts as fully still, and its own optics suffer an extra 0.5 obstruction loss and its turret traverse is halved. The blanket comes off (state `off`, can be thrown again, 3 s) when the tank drives (speed above 0.3 or throttle/steer input), fires any gun, or switches to a view that needs hatches opened is not a trigger. A shell hit on the tank destroys it for the rest of the fight (`'blanket'` in `DamageState.knocked`). Hearing is unaffected; firing noise still applies. Enemy AI: a tank with a blanket that has seen nothing for 8 s stands still and throws it (sentry), and takes it off (drives or fires) when a target is visible or within 150 m. A blanket does not stack with the ambush rule differently: being `on` gives `amount` 1 so ambush applies to the first shot, as for any concealed tank.

## Decoys

`X` (player; enemies do not use decoys) drops a decoy 12 m ahead: a static dummy mesh and a flare lasting 20 s (cooldown 10 s). Every enemy that has a clear line to it within 400 m gets a non-visible `Contact` on the owner at the decoy position (`lure = true`), refreshed each look, so the AI investigates the decoy instead of the player. A decoy is not a target, takes no damage and is removed after 20 s.

## Enemies

The AI hears like the player. Level designs for levels 2 and 3 may carry gear (a muffler and mud, one decoy-free tank with a flash hider) chosen so every budget check and the balance fights still pass; the AI does not sneak or drop decoys.

## UI

Controls: `C` sneak (hold or toggle: toggle), `X` decoy; the controls line and the pause list say so only for tanks that have the relevant gear (sneak always). HUD: a "Noise" row (Quiet / Normal / Loud) and the sneak state; a faded dashed `?` marks a heard (not seen) contact; a short "Ambush x1.5" message on an ambush hit. Builder: Camouflage tab gets mud, adaptive paint, decoys and the new smoke types; Running gear gets skirts; the Internals tab gets the muffler choice beside the engine; Hull gun tab gets flash hider and silencer. Meshes: skirts, muffler pipe, flash hider and silencer on barrels, decoy dummy and flare, dense and engine smoke, mud tint.

## Out of scope

Thermal cloak, stealth-objective levels, enemy sneaking or decoys, infantry, any change to damage, armor or the AI's firing rules.
