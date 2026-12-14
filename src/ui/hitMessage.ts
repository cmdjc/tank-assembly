import type { HitEvent } from '../sim/combat';

/** One line for the hit feed. */
export function hitMessage(e: HitEvent): string {
  if (e.killed && e.result === 'penetrated' && e.damaged.includes('Ammo rack')) return 'Ammo exploded! Tank destroyed';
  // Cheeks are named, so the player can tell a shot at the angled corner from one at the front plate.
  const cheek = e.plate === 'cheek';
  let text: string;
  switch (e.result) {
    case 'penetrated':
      text = `Penetrated${cheek ? ' the cheek' : ''}: ${e.damaged.map((n) => n.toLowerCase()).join(', ') || 'no internal damage'}`;
      break;
    case 'bounced':
      text = cheek ? 'Bounced off the cheek' : 'Bounced';
      break;
    case 'ricochet':
      text = cheek ? 'Ricochet off the cheek' : 'Ricochet';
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
