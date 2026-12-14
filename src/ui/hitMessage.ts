import type { HitEvent } from '../sim/combat';

/** What the shell took off the tank's camouflage, e.g. "foliage knocked off"; '' for nothing. */
function lost(knocked: readonly string[] = []): string {
  const net = knocked.some((id) => id.startsWith('net-'));
  const leaves = knocked.some((id) => !id.startsWith('net-'));
  return [...(leaves ? ['foliage knocked off'] : []), ...(net ? ['net torn off'] : [])].join(', ');
}

const capital = (s: string): string => s.replace(/^./, (c) => c.toUpperCase());

/** One line for the hit feed. */
export function hitMessage(e: HitEvent): string {
  if (e.killed && e.result === 'penetrated' && e.damaged.includes('Ammo rack')) return 'Ammo exploded! Tank destroyed';
  // Cheeks are named, so the player can tell a shot at the angled corner from one at the front plate.
  const cheek = e.plate === 'cheek';
  // What stopped the shell: a viewport, cupola or sight says more than the plate around it.
  const off = e.part ? ` off the ${e.part.toLowerCase()}` : cheek ? ' off the cheek' : '';
  let text: string;
  switch (e.result) {
    case 'penetrated':
      text = `Penetrated${cheek ? ' the cheek' : ''}: ${e.damaged.map((n) => n.toLowerCase()).join(', ') || 'no internal damage'}`;
      break;
    case 'bounced':
      text = `Bounced${off}`;
      break;
    case 'ricochet':
      text = `Ricochet${off}`;
      break;
    case 'track':
      text = 'Track hit';
      break;
    case 'gun':
      text = 'Gun barrel hit';
      break;
    case 'clipped':
      return capital(lost(e.knocked));
  }
  const gone = lost(e.knocked);
  if (gone) text = `${text}. ${capital(gone)}`;
  return e.killed ? `${text}. Tank destroyed` : text;
}
