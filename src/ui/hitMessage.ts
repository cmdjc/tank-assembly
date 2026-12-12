import type { HitEvent } from '../sim/combat';

/** One line for the hit feed. */
export function hitMessage(e: HitEvent): string {
  if (e.killed && e.result === 'penetrated' && e.damaged.includes('Ammo rack')) return 'Ammo exploded! Tank destroyed';
  let text: string;
  switch (e.result) {
    case 'penetrated':
      text = e.damaged.length ? `Penetrated: ${e.damaged.map((n) => n.toLowerCase()).join(', ')}` : 'Penetrated: no internal damage';
      break;
    case 'bounced':
      text = 'Bounced';
      break;
    case 'ricochet':
      text = 'Ricochet';
      break;
    case 'track':
      text = 'Track hit';
      break;
    case 'gun':
      text = 'Gun barrel hit';
      break;
  }
  return e.killed ? `${text}. Tank destroyed` : text;
}
