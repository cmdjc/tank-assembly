// The trade-offs of a viewport, cupola or sight in plain words, for the builder.
import { partSpec, type View } from '../tank/optics';
import type { Part } from '../tank/types';

const ABOUT: { [K in Part['kind']]: Record<Extract<Part, { kind: K }>['type'], string> } = {
  driver: {
    slit: 'A narrow cut in thick plate. Cheap and tough, but the driver sees little.',
    visor: 'A hinged flap with a slit. Open it for a wide view and very thin protection.',
    periscope: 'Mirrors give a wide view without a hole in the armor, but the head is thin.',
    block: 'A thick glass block: a good compromise between view and protection.',
  },
  cupola: {
    hatch: 'Just a lid. The commander must open it and put his head out to see.',
    slit: 'A small drum with vision slits all round.',
    periscope: 'A ring of periscopes: sees well all round while staying closed.',
    ring: 'An open ring with the commander standing in it. Best view for its price, almost no protection.',
    armored: 'A heavy domed cupola. Hard to knock out, and very far sighted when opened, but heavy and dear.',
  },
  sight: {
    telescopic: 'A telescope beside the gun. More magnification reaches further through a narrower view.',
    iron: 'Posts to aim along. Almost free and wide, but short sighted.',
    periscope: 'A periscope head: fair range from behind cover of the roof.',
    rangefinder: 'A wide optic that sees furthest and measures distance. Big, fragile, narrow view.',
    armored: 'Heavy shutters over the glass: very hard to break. Open them to see more.',
  },
};

const degrees = (r: number): number => Math.round((r * 180) / Math.PI);

function seen(v: View): string {
  if (!(v.range > 0)) return 'sees nothing';
  const arc = degrees(v.azimuth) >= 360 ? '360° around' : `${degrees(v.azimuth)}° wide`;
  const zoom = v.magnification > 1 ? `, ${Math.round(v.magnification * 10) / 10}x magnification` : '';
  return `${arc}, ${degrees(v.elevation)}° high, to ${Math.round(v.range)} m${zoom}`;
}

/** What the type is, what it sees closed (and open), then its mass and cost. */
export function describePart(p: Part): string[] {
  const spec = partSpec(p);
  const about = (ABOUT[p.kind] as Record<string, string>)[p.type];
  const closed = spec.open ? 'Closed' : p.kind === 'cupola' ? 'Cannot be closed' : 'Does not open';
  return [
    about,
    `${closed}: ${seen(spec.view)}. ${spec.armor} mm of armor.`,
    ...(spec.open ? [`Open (H): ${seen(spec.open)}. ${spec.open.armor} mm of armor.`] : []),
    `${Math.round(spec.mass)} kg · cost ${Math.round(spec.cost)}`,
  ];
}
