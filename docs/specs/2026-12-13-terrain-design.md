# Nicer terrain: grass, stones, trees, hills

## Decisions (from the user)
- Big stones block tanks and shells. Tanks and shells knock trees over. Grass and pebbles are decoration.
- Level 2 "Rolling Hills" gets real hills (a heightmap). Its three ramps go.

## Defaults (not discussed; change on request)
- Low-poly, flat-shaded, generated in code. No asset files, no new dependencies.
- Levels 1 and 3 stay flat. All three get grass, pebbles, stones and trees.
- Layout is fixed per level (seeded), so a level looks and plays the same every time.
- The builder screen is unchanged.

## Behaviour
- **Ground:** one height grid (200 x 200 m, 2 m cells) is the single source for the mesh, the physics
  trimesh, shell impacts, aim picking and prop placement. Hills: amplitude about 2.5 m, slopes under
  about 15 degrees, flat under the player start and enemy spawns and towards the arena edge.
- **Stones:** 1.2 to 2.2 m tall vertical cylinders for physics and shells, drawn as jagged rocks. Hull
  and tracks collide with them; suspension rays ignore them.
- **Trees:** never block anything. A tank whose footprint reaches the trunk, or a shell passing through
  it, fells the tree; it tips over away from the impact and stays down.
- **Lanes:** no stone sits within a few metres of the straight line from the player start to any enemy
  (the AI cannot path-find). Spawns are clear of stones and trees.
- **AI:** if ground or a stone blocks its line of fire it holds fire and keeps closing in. If it is
  driving but not moving for 2 s it backs off and turns.
- **Sky:** sky colour and distance fog; the debug grid is removed.

## Success
Unit tests for the height grid, layout rules, stone blocking, tree felling and AI; the existing suite,
typecheck, build and e2e pass; level balance re-checked with the headless AI pilot; screenshots reviewed.

## Out of scope
Water, shadows, textures, destructible stones, path-finding, weather.
