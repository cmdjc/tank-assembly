// What the player's screen may show of an enemy, from what the player's crew has seen. Pure.
import type { Contact } from '../sim/world';
import type { V3 } from '../tank/types';

/** How long a lost enemy stays marked where it was last seen (s). */
export const LAST_SEEN_SECONDS = 6;

/** Whether the enemy's tank is drawn: a living one only while the player sees it, a wreck always. */
export function enemyShown(dead: boolean, contact: Readonly<Contact> | null): boolean {
  return dead || (contact?.visible ?? false);
}

/** The marker left by an enemy the player lost: where, and how much of it is left (1 to 0). */
export function lastSeen(dead: boolean, contact: Readonly<Contact> | null, time: number): { pos: V3; fade: number } | null {
  if (dead || !contact || contact.visible) return null;
  const fade = 1 - Math.max(0, time - contact.lastSeen) / LAST_SEEN_SECONDS;
  return fade > 1e-9 ? { pos: contact.lastPos, fade } : null;
}
