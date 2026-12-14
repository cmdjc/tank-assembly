# Viewports, cupolas, gun sights and spotting

## Decisions (from the user)
- Parts give views you look through, and enemies only appear when a crew position can see them.
- **Driver viewports:** vision slit, opening visor, periscope, vision block.
- **Commander cupolas:** flat hatch, slit cupola, periscope cupola, open ring, armoured closing cupola.
- **Gunner sights:** telescopic, open iron, periscope, rangefinder, armoured closing sight (extremely
  strong, can be opened to see more).
- Parts are dragged onto the armor, with sliders for size and type.
- They are hittable and breakable.
- **Maps are much larger,** so tanks are seen and fought at a distance, like real tank battles.
- The chase camera stays, showing only spotted enemies. A lost enemy leaves a faded last-seen marker.

## Defaults (not discussed; change on request)
- Maps are 1000 x 1000 m (now 200 x 200 m). Fights open with tanks 300 to 500 m apart.
- Shells become several times faster so they stay nearly flat at that range.
- Sight ranges and magnification are scaled to these distances.
- One driver viewport on the hull (required), at most one cupola, at most one sight per gun. A gun
  without a sight still fires but its crew spots nothing through it.
- Presets, enemy tanks and existing saves get sensible parts added automatically.
- Each position has a view arc and range. Ground, stones and walls block sight; trees do not.
  The driver looks forward, the cupola all round, the sight along its gun.
- A tank always notices another within 8 m, and a tank that fires is revealed for 3 s.
- Enemies follow the same rules: they drive to where they last saw you and look around.
- **H** opens or closes hatches, visors and armoured optics. Open: wider view, much weaker.
- **1** chase, **2** driver, **3** commander, **4** gunner. A rangefinder sight shows distance and the
  impact point. Magnification is a slider on the telescopic sight.
- A destroyed part loses its view; driving and firing still work.
- The last-seen marker lasts 6 s.

## Hits on parts
- A slit or visor is flush: within its outline the plate is only as thick as the part.
- Every other part stands on its plate and is met at the angle of the surface struck. A cupola or vision
  block takes up its size from optics.ts; periscopes and sights, which are drawn level, are hit where they
  are drawn (partShape.ts). Hatches and armoured optics use their open thickness while open.
- A shell that bounces off a part does no damage. One that gets through does the same damage to it as to
  a barrel (hp 100), and is spent on this tank.
- A cupola sits over a hole: a shell going on down through its base gets inside without meeting the roof.
  Otherwise the shell flies on with the penetration left, to the plate the part stands on or past it.
- A destroyed part stays where it is, still as thick.

## Out of scope
Individual crew members and injuries, night and weather, radios, camouflage.
