# Sponson reach (plan, 2026-12-16)

Follows `docs/plans/2026-12-15-mark-v.md` (merged in PR #12). Branch: `feat/sponson-reach`. Status: Task 1 done.

- [x] Task 1: Sponsons stick out farther and swing 180 degrees

## Task 1: Sponsons stick out farther and swing 180 degrees
Requested by the user: "make sponsons stick out and have 180 degrees of movement". Decisions (mine, flag if wrong):
- **180 degrees of movement** = 180 degrees in total: `GUN.SPONSON_ARC = 90 * RAD` (it is ± around the side axis), so a sponson gun can point from straight ahead, through straight out sideways, to straight astern. Rest yaw stays ±π/2; traverse rate stays `GUN.CASEMATE_RATE`.
- **Stick out** = a larger bulge: `LIMITS.sponsonBulge` becomes `[0.3, 1.6]`, the builder's default bulge for a new sponson rises from 0.6 to 1.0, and the Mark V preset's sponsons go from bulge 0.7 to 1.1, so the sponson boxes and barrels clearly project past the wrap track (the track must stay clear).
Files: `src/sim/combat.ts`, `src/tank/types.ts`, `src/ui/builderModel.ts`, `src/ui/builder.ts` (the help text), `src/ui/hudModel.ts` (aim-limit text), `src/tank/presets.ts`, `README.md`, the Mark V spec/plan wording, and the tests that assert 25 degrees or bulge 0.7/0.6.
Tests (first): a target dead ahead and dead astern of a sponson is reachable (yaw reaches 0 and π, not clamped short); a target at the rear no longer leaves the gun at an arc edge before π; yaw never leaves rest ± 90 degrees; bulge limits accept 1.6 and clamp above it; a Mark V with bulge 1.1 still passes `validate` on the wrap track and round-trips through storage; the default added sponson is valid; the headless balance tests still pass (report the Mark V win counts; re-tune only the PRESET if a band breaks, never the bands).

Note (done): `SPONSON_ARC = 90 * RAD`, `sponsonBulge = [0.3, 1.6]`, builder default bulge 1.0 (falls back through 0.8/0.6/0.45/0.3 if no spot validates; 1.0 fits Lee and Scout), Mark V bulge 1.1. Mark V balance, seeds 1..4 (wins), unchanged: vs Scout 2 (1100), vs Assault Gun 0 (0000). Aim code needed no change: rest + clamp(angleDiff) stays within [0, pi] left and [-pi, 0] right, so nothing flips at astern.
