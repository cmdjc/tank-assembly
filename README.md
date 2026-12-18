# Tank Assembly

A browser game in the spirit of Aviassembly: you shape a tank yourself, then fight AI tanks with it. There are no fixed parts to snap together. You drag the hull outline, size the engine, fuel tanks and ammo racks with sliders, choose the armor thickness of every plate and the length of the gun, and you bolt viewports, a cupola and gun sights onto the armor. The result decides weight, speed, range, what a shell can get through, what it hurts when it does, and what your crew can see: an enemy only shows up when somebody in your tank spots it. Paint, foliage, nets, bushes, smoke, mud and a blanket make a tank harder to spot, and a muffler, skirts and a sneaking driver make it harder to hear, yours and theirs. Start a rivalry with Fox, an AI opponent who changes its tank after a loss. You can also race against your best time or play three practice fights.

**[▶ Play in your browser](https://cmdjc.github.io/tank-assembly/)**

Stack: TypeScript, Vite, Three.js (low-poly visuals generated from code), Rapier (WASM physics), Vitest, Playwright.

## Run

```
npm install
npm run dev        # dev server (http://localhost:5173)
npm test           # unit tests (Vitest), including headless balance fights
npm run typecheck
npm run build      # typecheck + production build into dist/
npm run e2e        # Playwright end-to-end tests (starts its own server on port 5199)
```

`npm run e2e` needs a Playwright Chromium (`npx playwright install chromium`). WebGL runs on software GL (SwiftShader), set in `playwright.config.ts`. The suite takes one to two minutes.

Dev page: `/?dev=tank` opens the builder with a Test drive button (W/S drive, A/D steer, Esc back to the builder) on open ground with a few obstacles, without the menu, levels or enemies.

## Rivalry

Select New rivalry, enter a profile name, and choose Wilderness, Village, Desert, or Dense urban. Each profile keeps its map and starts on the local date. Select Continue to return to the last profile. Select Profiles to switch or start another rivalry.

Each side starts with 4,000 credits. Select Modify tank to open the workshop, then Save changes to return. After each duel, the loser gets 450 more credits and can change the tank and kit. The winner keeps the same design and kit. The budget limits the total cost of the design. You can reuse credits when you remove a part.

If a side can no longer fire but can still drive, it gets one automatic second chance after three seconds. This restores one gun if needed and grants eight rounds if empty. If that side loses the ability to fire again, a four-second countdown starts before it surrenders. If neither side can fire, the fight ends in a draw after the last shots land. A draw advances the day without a loss bonus. You can change your design after a draw.

To concede early, select the white flag and confirm Surrender. You can also surrender from the pause menu.

A duel lasts up to 150 seconds of game time. If both tanks survive, the healthier tank wins. If health is equal, the tank that advanced farther wins. The game saves the result and advances one day. If you quit from the pause menu, you can replay the same day. Profiles, practice progress, and rally records stay in this browser. The five manual design slots are shared across profiles.

Each crew earns up to three levels of detail when it sees the other tank. Closer sightings and better optics give more detail. Your report describes the last duel. Fox can change its design after that sighting.

| Kit | Effect |
| --- | --- |
| Lucky dice | Prevents misfires. |
| Marsh skis | Prevents skids on ice and delays in mud. |
| Fireflies | Adds one level of detail to a sighting. |

Rain leaves mud the next day. If temperatures drop below freezing, wet ground turns to ice. Ice thaws into mud. Mud slows tanks and can trap them briefly. Fallen trees, cleared bushes, broken rocks and building ruins stay on the map for three more duels. On Christmas and Easter, a visitor gives each side 250 extra credits after the duel.

## Ridge rally

Select Quick battle and choose Open Field, Wilderness, Village, Desert, or Dense urban. You drive the Scout. Retry keeps the same terrain.

Select Ridge rally to race the striped Scout. To race a custom design, open Workshop and select Rally. Drive through 11 gold rings in order. The blue ring shows the next turn. The timer starts when you drive or steer. Press R to restart. After you finish, the game compares each ring time on your next run with your fastest run.

## Controls

Fight:

| Input | Action |
| --- | --- |
| W / S | Throttle forward / back |
| A / D | Steer left / right |
| Mouse | Aim every gun at the 3D point under the cursor (an enemy hull, the ground, a stone or a wall). Ground and cover between the camera and your own tank are ignored |
| Left click | Fire every turret gun that is ready (the hull gun if the tank has no turret). Each gun reloads on its own |
| Right click or Space | Fire the hull gun and every sponson gun that is ready |
| F (hold) | Fire every machine gun that has rounds, each at its own rate. Letting go stops the fire at once |
| 1 | Chase view, from behind and above the tank |
| 2 | Driver's viewport |
| 3 | Commander's cupola |
| 4 | Gunner's sight. Press 4 again to cycle through the sights, one per gun (each turret's and the hull gun's) |
| H | Open or close hatches, visors and armoured optics |
| C | Sneak (toggle): half speed and a much quieter engine. Firing cancels it for 3 seconds |
| X | Drop a decoy 12 m ahead (only with a decoy fitted) |
| B | Throw the blanket over the tank, or take it off (only with a blanket fitted) |
| G or Smoke | Use smoke. Each player gets one use per fight, two with the light upgrade, or three with the heavy upgrade. |
| White flag | Surrender and count the fight as a loss |
| Z (hold) | Zoom 6x toward the point under the cursor (16x through a telescopic sight, 2x in other crew views) |
| Mouse wheel | Zoom in and out, 1x to 8x (2x in a crew view). A telescopic sight goes from its own magnification up to 24x, toward the point under the cursor, and shows the figure in the picture. While zoomed in the chase view, the cursor at the edge of the screen pans the view |
| V | Wipe mud from the glass |
| M | Toggle sound |
| Esc | Pause or resume. Select Main menu to leave the match. |

The crosshair follows the cursor. A message appears when the selected gun reaches a movement limit. One landing ring per gun shows where its shell would land (in the gunner's view the reticle does that; a rangefinder keeps the ring too). A red chevron marks each living enemy your crew can see, since at this range a tank is only a few pixels. In views 1–3, aim follows the cursor immediately. View 4 keeps the simulated turn speed. All views keep the same movement limits. Elevation ranges from -8 to +20 degrees. Each turret turns a full circle toward the cursor, but starts the fight facing its heading (set in the builder, 0 is forward). The hull gun swings 10 degrees to each side. In a crew view you look through the part itself: the picture pans when the cursor nears the edge of the opening, and a gun sight follows its gun.

Builder:

- Mouse on the 3D preview: drag empty space to orbit, wheel to zoom.
- Hover to highlight, then drag:
  - a hull, superstructure or turret edge. A cross edge angles the plate along z (Shift: raise or lower it); a side edge or its end sets the width. While dragging you see the plate's angle from vertical and its effective thickness.
  - a cheek diamond at a front corner (on the Hull, Superstructure and Turret tabs): inward to widen the cheek, back to deepen it.
  - a gun barrel: along its axis, to change barrel length (live penetration, mass and cost).
  - a front or rear end wheel of the track: in the side plane, to stretch the track.
  - a viewport, cupola or sight: over the armor. It stays on a plate it can be fitted to, and follows the plate when you reshape the tank.
  - in x-ray (Internals tab): an engine, fuel tank or ammo rack. Shift raises or lowers it.
- Side and top views at the bottom edit the active shape: drag a point, double-click an edge to add a point (4 to 8 points), right-click a point to remove it. In the top view, the green diamonds cut the cheeks: the one ahead of the nose sets the width, the one beside the hull sets the depth.
- Turret tab: a tank can carry up to 4 turrets. The list shows one button per turret (select it to edit it); **+ Add turret** puts a new one on the hull deck, or on the selected turret when the deck is full, and **Remove selected turret** deletes it with the parts and internals in it (the turrets standing on it move down to its parent, or are removed if they no longer fit; a message says which). **Mounted on** chooses the hull or another turret as the base, so turrets can be stacked; the ring must fit on the roof below and rings on one base may not overlap. **Position X** (sideways) and **Position Z** (along the hull) place the ring, and **Heading** (-180 to 180 degrees, 0 forward, 180 rear) sets the way its gun points at the start. On the Hull and Superstructure tabs' top view every ring is drawn with an arrow showing its heading, and you can drag the selected turret's ring to change X and Z together; a ring that would not fit its base or would overlap a sibling is refused with a message and stays where it was. The position and heading of a stacked turret are relative to the turret it sits on, so it moves and turns with it. Ring, shape, gun (type, caliber, barrel length) and armor controls act on the selected turret, and a turret that carries others turns more slowly.
- Optics tab: pick the driver's viewport, the cupola and a sight for each gun, set their size (and the magnification of a telescopic sight), and tick the box to see everything open.
- Camouflage tab: paint pattern, colours and pattern size; foliage bunches to drag over the armor (select one for its size, or remove it); nets for the hull, turret or both; mud and dust; the blanket; decoys; adaptive paint; smoke launchers (light, heavy, dense or engine). The Running gear tab holds track skirts, the Internals tab the muffler, and the Hull gun tab the flash hider and silencer.
- Internals tab: add parts, pick one, set its sliders and position, "Turn 90°" lays it along or across the tank; Delete removes the selected part.
- Ctrl+Z / Ctrl+Y (or the Undo and Redo buttons): one drag or slider gesture is one step.
- Five save slots (pick a number, then Save or Load) keep designs in localStorage. Saves are versioned: a design saved before multiple turrets existed loads with its single turret as the first one (`t1`). Preset buttons: Scout, Assault gun (which has hull cheeks), Lee, Mark V, Mark V (female).

## How building works

- Hull, the optional superstructure and the turret are each a convex solid built from 4 to 8 side-profile points (length, height) with a half width per point, mirrored left and right. Every face is a flat plate. A drag that would make a point a non-corner (not part of the convex outline) is refused and the last good shape stays.
- The superstructure is an optional second block on top of the lower hull (it reuses the hull's armor thicknesses). It lets a raised cabin sit behind a flatter nose, and it must reach down to the lower hull.
- The hull, superstructure and turret can each have cheeks: a vertical plate cut across each front corner, mirrored, set by how far back it goes and how far in from the side (at most to the centreline, so the nose comes to a point, and to the rear). The cut is real everywhere: shells meet the plate at its angle, and internals, the turret ring and the weight follow it. The first size you set on a plain corner gives the other the same (45 degrees). Depth or width at zero means no cheek.
- Faces are classed front, side, rear, top or bottom from their direction (and cheek for the cut corners), and each class has its own thickness slider (10 to 200 mm; bottom uses the top value, an unset cheek the front value; the superstructure uses the hull's values). The hull and the turret have their own sets. Armor mass, and so cost and speed, follows plate area times thickness.
- Running gear: 3 to 8 road wheels per side, wheel radius, style (large, bogie, interleaved: they trade mass, speed cap and grip), drive sprocket front or rear, track width (grip against weight), and the track end wheels you can drag. Wheels that do not fit the hull length are rejected.
- Internals are cylinders that must lie fully inside the solid: exactly one engine (cylinders, bore and stroke set power, size, mass, fuel burn), at least one fuel tank (length, radius; litres set range) and at least one ammo rack (rounds). Ammo racks may also sit in a turret; a rack in a turret feeds that turret and the turrets stacked on it, a hull rack feeds all. Parts may not overlap, and shrinking the hull around a part turns the design invalid with a message naming it.
- Guns: every cannon has a type (a machine gun has none: see Machine guns), chosen with four buttons above its sliders (Cannon, High-velocity, Howitzer, Autocannon), and caliber, barrel length (in calibers) and mantlet thickness set penetration, reload, shell speed, mass and cost on top of the type's multipliers (table below). Each cannon (turret, sponson-less hull gun) has its own type, so armament can be mixed. The type changes stats only: there are no bursts, splash or new shell kinds. A type keeps the gun inside its caliber and length ranges: the sliders follow them, and switching type clamps the caliber and length into the new ranges and says so. A rack is sized by the biggest caliber times the type's round size, so a big howitzer needs a bigger rack (it may stop fitting between the fuel tanks until you cut its rounds). The HUD names the type in each gun row, for example "Turret gun (Howitzer): READY". Each turret gun sits in a turret placed on the deck or on another turret; the ring's centre (X and Z) must lie on its base, and it has its own heading. A stacked turret inherits its parent's heading and offsets: its position is measured from the parent's centre and turned with it, and its heading adds to the parent's. The hull gun (casemate) is fixed in the front plate. At least one gun is required; in view 4, the turret turns more slowly as it gets heavier. Mass and cost of every part follow the formulas in `src/tank/parts.ts` and `src/tank/design.ts`.
  | Type | Penetration | Damage | Reload | Shell speed | Mass | Cost | Round size | Caliber (mm) | Barrel (calibers) |
  |---|---|---|---|---|---|---|---|---|---|
  | Cannon (default) | x1 | x1 | x1 | x1 | x1 | x1 | x1 | 20-152 | 20-70 |
  | High-velocity | x1.25 | x0.9 | x1.15 | x1.25 | x1.2 | x1.3 | x1 | 20-120 | 35-70 |
  | Howitzer | x0.55 | x1.5 | x1.4 | x0.65 | x0.9 | x1 | x1.15 | 100-305 | 20-35 |
  | Autocannon | x0.7 | x0.35 | x0.25 | x1.1 | x1 | x1.2 | x0.7 | 20-60 | 30-70 |

  The multipliers apply to the cannon formulas in `gunSpec` (`src/tank/parts.ts`); cost is the multiplier on the gun's mass in the cost formula. The high-velocity gun trades weight, cost and reload for penetration and speed. The howitzer is slow and weak against armor but hits hard, and takes the biggest calibers. The autocannon fires fast with little punch and carries small rounds. The barrel gets a type-specific muzzle (brake, bore evacuator, sleeve or flash hider).

- The Performance list shows cost against the budget, weight, power, power to weight, top speed, range, effective front, side and rear armor, each gun's penetration and reload, turret turn rate and rounds. Problems appear under Check, and Fight stays disabled while the design is invalid or over budget.

## Seeing

Enemies are only drawn while your crew can see them. Each part in working order is an eye with an arc and a range; the parts and their figures are in `src/tank/optics.ts`.

| Position | Parts |
| --- | --- |
| Driver (one, required) | Vision slit, opening visor, periscope, vision block |
| Commander (at most one) | Flat hatch, slit cupola, periscope cupola, open ring, armoured cupola |
| Gunner (at most one per gun) | Telescopic sight (magnification slider), open iron sight, periscope sight, rangefinder, armoured sight |

- The driver looks forward, the cupola all round, a sight along its gun. A gun without a sight still fires, but nothing is spotted through it.
- Ground, stones, walls and smoke block sight. Trees and bushes do not block it, they only make a tank by them harder to pick out.
- **H** opens the hatch, the visor and the armoured cupola or sight: wider and further, but the armor there becomes very thin. A flat hatch shows nothing at all while shut.
- A tank within 8 m is always noticed. A tank that fires gives itself away for 3 seconds to anyone with a working part and a clear line, whatever way they are looking.
- When you lose sight of an enemy, a faded **?** marks where it was last seen for 6 seconds. Wrecks stay visible.
- Enemies follow the same rules. They drive to where they last saw you and look around, open up when they have seen nothing for a while, and close again once their shut optics can see you.
- The guns are elevated so that shells land on the point under the cursor. In every gunner's sight the reticle marks where a shell would land from the gun as it is laid now, drop included, so it sits on the cursor once the gun has caught up and trails it while the gun is still turning.
- Only a rangefinder also shows the distance to that point of impact.

## Camouflage

Concealment shortens the range at which every part of an observer can see a tank, down to half for one that is well camouflaged and still. A plain tank (standing still, in one coat of paint, with no gear) is seen at the full range of the optics, so only deliberate camouflage counts. The builder's Camouflage tab holds the choices, and they work the same for your crew and the enemy's.

| What hides a tank | How |
| --- | --- |
| Paint | Free. Solid, stripes, blotches or splinter in up to three colours, with a pattern size. A pattern in colours close to the ground where you stand (and beyond you, as the observer sees it) does the work. One solid colour adds little, and a clashing colour costs |
| Foliage | Up to 12 bunches of branches, dragged onto the armor, each with its own size |
| Nets | Over the hull, the turret or both |
| Shape | A low, small tank is a little harder to see than a tall one |
| Bushes and trees | Standing behind bushes or a clump of trees, as seen from the observer. Bushes block no shells and no movement |
| Standing still | Moving keeps only about a third of what paint, foliage, nets and plants hide |

- Firing takes all of it away for 3 seconds.
- Foliage and nets cost money and weigh a little. A shell that hits one knocks it off for the rest of the fight.
- Foliage over a viewport, cupola or sight narrows its view and shortens it, and a net over that part of the tank does so a little. The builder says which parts are obstructed.
- **Smoke launchers** (light: 2 salvos, heavy: 3) lay a cloud about 16 m ahead of the turret, or of the hull without one, when you press **G**. It grows to about 20 m across, blocks sight for about 15 seconds, and stops no shells. A salvo takes 8 seconds to reload. Some enemies carry smoke and use it when they are hit and cannot answer yet. **Dense** smoke (3 salvos) is a bigger cloud (about 10 m radius) that lasts 25 seconds. **Engine** smoke (4 salvos, 5 seconds apart) pours from the rear of the hull, 6 m behind it, as a cloud of 7 m radius lasting 10 seconds, to hide a retreat.
- Presets and old saves are plain green with nothing fitted. Enemies wear a plain coat in the colour of the fields, and some carry the stealth gear described below.
- Standing in a dip or behind a ridge helps too: the fraction of the hull below the ground 3 m toward the observer (hull-down) adds to concealment, and is zero on flat ground.

## Stealth

Eyes are not the only way to be found. Every engine makes noise, and a gun makes a lot more. Stealth gear makes a tank quieter, harder to see, or lets it hit first.

**Hearing.** An enemy within hearing range of your tank learns roughly where it is, with no line of sight needed, and the AI drives toward the spot. The spot is wrong by 15 % of the distance (10 m at least), and refreshes at most every 2 seconds. Hearing does not damage and does not help aim. You hear enemies the same way: a **dashed, fuzzy ?** on the screen marks a tank you hear but do not see (a solid faded **?** still marks where you last saw one). A heard marker disappears after 15 seconds without a new sound, and a tank you have neither seen nor heard is never marked.

Engine noise grows with power and speed: standing still is a quarter of flat out, and hearing range is 300 m times the noise. The HUD's **Noise** row shows Quiet, Normal or Loud (and "sneaking"). Measured on the Scout (178 kW, 12 m/s):

| Source | Heard at |
| --- | --- |
| Scout standing still | 70 m |
| Scout flat out | 280 m |
| Cannon shot | 700 m |
| Machine gun burst | 250 m |
| Sneaking, engine only | x0.3 of the engine range |
| Silencer, shot only | x0.3 of the shot range |

**Sneak (C).** A toggle. Top speed halves, engine noise falls to 30 %, and the tank counts as 60 % of standing still for concealment. Firing cancels it for 3 seconds. The AI never sneaks.

**Ambush.** A shell fired from a tank that no enemy sees, that is not revealed from an earlier shot and that is well concealed (at least 0.2 concealment) does **x1.5 damage** (penetration is unchanged). The feed says "Ambush! x1.5". It needs real camouflage, standing still or sneaking: a plain tank never gets it. It re-arms after 6 seconds unseen, and machine gun bullets do not carry it.

**Gear.**

| Gear | Mass | Cost | Effect |
| --- | --- | --- | --- |
| Mud and dust (Camouflage) | 40 kg | 15 | Counts as a ground-coloured coat (30 % more hidden). The first shell that hits the tank washes it off |
| Track skirts (Running gear) | 300 kg | 60 | Track noise x0.6, top speed x0.97. A hit on a track knocks them off |
| Muffler / quiet engine (Internals) | 30 / 90 kg | 80 / 260 | Engine noise x0.6 / x0.35, engine power x0.97 / x0.88 |
| Flash hider (Hull gun) | 15 kg | 50 | Your shot gives you away for 1.5 s instead of 3 s, and only to 400 m instead of 1000 m |
| Silencer (Hull gun) | 40 kg | 120 | Shot noise x0.3, shell speed x0.92 |
| Decoy, light / heavy | 25 / 45 kg | 70 / 130 | 1 / 2 decoys (see below) |
| Dense smoke | 70 kg | 320 | 3 salvos, cloud lasts 25 s |
| Engine smoke | 40 kg | 200 | 4 salvos, cloud behind the hull |
| Adaptive paint (a paint pattern) | 0 kg | 400 | The colours follow the ground: the match grows to full over 4 s standing still and fades twice as fast moving |
| Blanket (Camouflage) | 80 kg | 90 | See below |

**Blanket (B).** Stand still and press B: after 3 seconds the tank is under a cloth in its paint colours. While it is on, the range at which enemies see the tank falls to about a third, and a tank that stands under it counts as fully still. It costs you: your own view is narrowed (extra obstruction), and your turret turns at half speed. Driving or firing takes it off (you can throw it again, 3 seconds). A shell hit destroys it for the rest of the fight. The tank is as loud as before, so a blanket hides you from eyes, not ears. The HUD shows "Blanket: ready (B)", "throwing", "hidden" or "destroyed".

**Decoys (X).** Drops a dummy tank with a flare 12 m ahead for 20 seconds (10 seconds between drops). An enemy with a clear line to it within 400 m believes the owner is there and goes to investigate. It is not a target, takes no damage, and does not hide you or block anyone's sight. Enemies do not use decoys.

**Enemies.** They hear like you, and they cannot sneak or drop decoys. Some carry gear: level 2's light tank has a flash hider, level 3's medium tank has a muffler and mud, and one of level 3's scouts is a sentry with a blanket. A sentry that has seen nothing for 8 seconds stops and throws it, and takes it off when it sees a target or one comes within 150 m. They fight for the same bands as before: the balance fights in `tests/tank/balance.test.ts` pass unchanged.

## Mark V

A heavy, slow tank in the mould of the First World War rhomboids. The builder's **Mark V** button (next to Scout, Assault gun and Lee) loads one: a tall rhomboid hull with wrap tracks, no turret, a raised cab with a cupola, a 57 mm sponson gun on each side, a light 57 mm hull gun on the front plate, thin 10 to 14 mm armor, a 133 kW engine and an unditching beam. It weighs about 12 t and tops out near 30 km/h (the Scout does 44), and a shell that penetrates 12 mm plates takes a lot with it, so it fights best from cover and with its flank to the enemy.

- **Wrap tracks:** in the Running gear tab, Tracks: Wrap. The track runs round the whole side of the hull instead of over road wheels, so the wheel count, radius and style controls are disabled. A wrap track weighs about twice a wheeled one (loop length x width x 2 sides x 250 kg/m2) and the loop follows the hull's side profile.
- **Sponsons:** in the Hull gun tab, one box on each side of the hull (at most one per side), each with its own gun, position along the hull, height, bulge, caliber, length and armor. A sponson gun sticks out past the track and swings 180 degrees, from straight ahead through straight out sideways to straight astern, so a target on the far side of the tank is out of its reach until you turn the hull. Right click or Space fires them together with the hull gun, and a gun that cannot reach the cursor yet still fires along the edge of its arc. A hit on a sponson damages that gun first.
- **Unditching beam:** in the Camouflage tab. A log on the roof that halves the time you stay stuck in mud. A hit on the hull knocks it off for the rest of the fight (a hit on a sponson does not).
- **Raised cab:** the Superstructure tab's block on the roof, rear half of the hull, with the commander's cupola on top. Parts can be mounted on it like on any other armor.
- A design with sponsons and no turret or hull gun is valid.

## Machine guns

A machine gun cannot hurt armor: a bullet of 7 to 15 mm penetrates at most 7.5 mm, and the thinnest plate you can build is 10 mm. What it can do is strip a tank of its soft spots. Hold **F** and every machine gun that has rounds fires, each at its own rate (about 12 rounds a second for a 7.7 mm gun, 9 for a 14.5 mm one, with a little spread). Left click, right click and Space do not fire them, and enemy tanks do not carry any. A machine gun only fires when it can reach your cursor, within a few degrees of its arc and elevation limits. When it can't, it spends no rounds, its ring disappears and its HUD row says "OUT OF ARC".

- **Mounts:** a gun of kind machine gun can replace the gun in a **sponson** or the **hull gun** (the class selector in the Hull gun tab), sit as a **bow gun** on the front plate beside the hull gun (plus or minus 25 degrees), swing on a pintle in a **cupola** (all the way round, pitch -10 to +60 degrees; Optics tab), sit **coaxially** beside a turret's main gun (aims exactly as it does; Turret tab) or be the whole gun of a **heavy-MG turret** (the Turret tab's class selector, 7 to 15 mm). A heavy-MG turret does not fire on left click.
- **What they hurt:** per bullet, a slit or a visor and anything on an open hatch loses a twenty-fifth of its hit points, so a slit goes blind after about 25 hits; a periscope or a sight loses a hundredth, so it takes a long burst; a bullet through foliage or a net knocks it off now and then (the unditching beam never); a track takes a small chip each time.
- **What they cannot hurt:** armor, the engine, fuel, ammunition and every other internal part, and guns. Shut hatches and armoured optics are armor.
- **Ammunition box:** an internal part (Internals tab, **mgbox**, 100 to 2000 rounds, about 0.03 kg a round). All machine guns draw on one pool made of all the boxes, shown as "MG rounds"; a destroyed box takes its share. A machine gun with no box does nothing, and the builder says so. A tank whose guns are all machine guns needs no shell rack.
- **Mark V (female):** the Mark V hull, wrap tracks, cab and beam with no cannon: a 7.7 mm machine gun in each sponson, one at the bow and a box of 1000 rounds. About 11.6 t, 8.6 m/s and a good deal cheaper than the male; it cannot hurt a tank, only blind one, so it needs a partner or a very patient crew.

## How damage works

- A shell leaves at 300 + 4 x barrel length m/s (longer guns are faster) and flies nearly flat: it drops under 1 m in 500 m, and gun elevation makes up for that when you or the AI aim at a point. Nobody leads a moving target for you. It hits the first thing it crosses, using the same solids that are drawn. It never hits its own tank or a friend. Ground, hills, stones and walls stop it; it passes through trees and knocks them over.
- Track runs and gun barrels intercept shells before the armor behind them, and a gun mantlet replaces the front or cheek plate within 0.35 m of the gun axis if it is thicker.
- Effective thickness is plate thickness divided by the cosine of the impact angle from the plate's normal. If the gun's penetration beats that, the shell gets in. If not, it bounces. Beyond 70 degrees it ricochets without effect. Sloping a plate, or cutting a cheek, therefore raises its effective thickness, and bigger caliber and longer barrels raise penetration.
- Viewports, cupolas and sights can be hit and broken (100 hit points). A vision slit or visor is flush: within its outline the plate is only as thick as the part. Every other part stands proud of the plate, is hit where it is drawn (a rangefinder on a side plate sticks a long way out), and has its own thickness, much less while open. A shell that gets through a part damages it, flies on with less penetration and may still enter the plate behind; one going down through a cupola gets into the tank by the hole under it. A destroyed part loses its view; driving and firing still work.
- A shell that gets in continues along its line through the interior. Every internal it crosses, nearest first, takes damage (1.2 times the gun's damage) and costs the shell 30 mm of remaining penetration, until it has none left.
- Engine hit points are 100, fuel tank 100, ammo rack 80, track 150, gun 100.
- A destroyed engine stops the tank. A hit on a fuel tank makes it leak (5 L/s) and may set it on fire (35 percent), which burns internals within 1 m for 10 seconds. At zero fuel the tank stops. An ammo rack hit while it holds rounds may explode (40 percent) and destroys the tank. A destroyed fuel tank or rack loses its contents. Shot-off tracks stop that side, a destroyed gun cannot fire, and no ammo means no firing.
- A tank is destroyed by an ammo explosion, or when it can neither move nor fire. The HUD says what happened to each shot ("Bounced", "Ricochet", "Penetrated: engine"), shows each component's state, ammo and fuel, so you can see what to redesign.
- Tanks collide with the ground, stones and walls, and push each other apart with a soft spring instead of rigid contact (rigid hull-on-hull contact launched them in the air).

## Practice budgets and levels

Every design has a cost from armor mass, engine power, guns, running gear, fuel, ammunition and optics. Designs saved before optics existed get a set of default parts when loaded, which adds a few hundred to their cost. A design must be valid and cost no more than the level's budget to enter it. The level screen disables a level and says why (locked, invalid, or over budget with both numbers). The builder shows the cost against the next unbeaten level's budget. Beating a level unlocks the next, and progress is saved in localStorage.

| Level | Terrain | Budget | Enemies |
| --- | --- | --- | --- |
| 1 Open Field | flat | 5000 | 1 light turreted tank |
| 2 Rolling Hills | hills | 8000 | a scout and a light tank |
| 3 Fortified Ridge | cover walls | 12000 | a medium tank with two guns, an assault gun and a scout |

Enemies are ordinary designs built from the same parameters; the light tank on level 2 and the medium tank on level 3 carry smoke, the light tank on level 2 also a flash hider, the medium tank on level 3 a muffler and mud, and one of level 3's scouts a blanket. The starting Scout (cost 3156) is meant to win level 1 and to struggle on level 3. Headless fights in `tests/tank/balance.test.ts` check that each level can be won with a recommended design inside its budget.

## Practice maps

- Each map is 1000 x 1000 m with rock clusters, tree lines and groves, laid out the same way each time; grass and pebbles grow round the camera. Level 2 has long ridges (up to 15 m) and a wide valley between the two sides, gentle enough to drive over; levels 1 and 3 are flat, and level 3 adds sandbag walls.
- Trees and bushes fall in one hit. Rocks take two to four hits, village houses take three, and city buildings take five to seven. The combat feed shows how many hits remain. You can drive over the rubble. Grass and pebbles are decoration.
- Bushes grow in clumps across every map and round each start, off the straight lines to the enemies. You drive and shoot through them.
- Trees block nothing. A tank that drives into one, or a shell that passes through it, knocks it down.
- Enemies open fire from up to 550 m, try to fight at about 300 m and aim worse the farther you are.
- An enemy with no line of fire (a hill, stone or wall is in the way) holds its fire and closes in. If it is trying to move but has got nowhere for two seconds, it backs off and turns.

## Project layout

```
src/tank/       pure model, no Three or Rapier: types, convex geometry, parts and derived stats,
                optics, mounting and spotting, camouflage, concealment, noise and smoke, validation, presets, running-gear layout, damage, AI decisions, levels, height grid,
                stone, tree and bush layout, storage
src/sim/        Rapier world, tank bodies and driving, guns and shells, enemy controller
src/render/     Three.js tank meshes (tankMesh.ts, partMesh.ts, camoMesh.ts, paint.ts), smoke and the battlefield (scenery.ts)
src/ui/         builder (model, shape editors, 3D editing, internals views), fight screen, HUD
src/rivalry.ts  profiles, scouting reports, weather and daily results
src/app.ts      screen flow (menu, rivalry, builder, levels, fight, result); `window.__game` test hook
src/devTank.ts  the /?dev=tank page
tests/          Vitest unit tests and headless balance fights
e2e/            Playwright tests
docs/           design specs and implementation plans
```

## Known limitations

- Sneak, decoys and the AI-free parts of stealth are for the player only: enemies do not sneak or drop decoys. Machine guns are for the player only, there is no infantry, and a comeback refills shells but not machine gun rounds.
- No curved armor, shell types (the gun types change stats only), individual crew members, night or radios, no more than 4 turrets or more than one hull gun, and designs saved by the old grid builder are not read.
- The AI does not path-find; it drives toward you, so walls and stones are kept off the straight lines from your start to the enemies.
- The arena ends 480 m from the middle for tanks (a tank that leaves it is put back).
- Tank-on-tank contact is a soft push on the ground footprint: tanks cannot stack, climb or interlock, and a heavy tank can slowly shove a light one.
- Barrels can clip through custom hull shapes, and the editor does not check this.
- Hearing has no walls, wind or terrain: range depends only on distance. A heard spot is a guess, and a decoy fools only an enemy that has a clear line to it.
- Only desktop keyboard and mouse are supported. Rendering is checked on software GL only.
