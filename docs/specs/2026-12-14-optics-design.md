# Viewports, cupolas, gun sights and spotting

## Decisions (from the user)
- Parts give views you look through, and enemies only appear when a crew position can see them.
- **Driver viewports:** vision slit, opening visor, periscope, vision block.
- **Commander cupolas:** flat hatch, slit cupola, periscope cupola, open ring, armoured closing cupola.
- **Gunner sights:** telescopic, open iron, periscope, rangefinder, armoured closing sight (extremely
  strong, can be opened to see more).
- Parts are dragged onto the armor, with sliders for size and type.
- They are hittable and breakable.
- The chase camera stays, showing only spotted enemies. A lost enemy leaves a faded last-seen marker.

## Defaults (not discussed; change on request)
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

## Out of scope
Individual crew members and injuries, night and weather, radios, camouflage.
