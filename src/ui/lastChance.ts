import type { SimTank } from '../sim/world';
import { slotConfig } from '../sim/combat';
import { HP } from '../tank/damage';
import { isMg } from '../tank/parts';
import { canFireSlot } from './hudModel';

export type Finish = 'draw' | 'surrender' | 'enemy-surrender';
/**
 * A cannon-class gun that can fire counts. A machine gun counts while it is intact and the MG pool has a
 * round, so a tank with only MGs can attack while it has MG rounds.
 */
export function canAttack(t: SimTank) {
  const st = t.status();
  return t.guns.some((g) => {
    const gun = slotConfig(t.design, g.slot);
    if (gun && isMg(gun) && !(t.damage.mgAmmo >= 1)) return false;
    return canFireSlot(st, g.slot);
  });
}

// One arcade comeback per side. Reloading does not count as being out of action.
export class LastChance {
  private playerUsed = false;
  private enemyUsed = false;
  private elapsed = 0;
  private side = '';
  message = '';
  recovered = false;
  step(player: SimTank, enemies: SimTank[], inFlight: boolean, dt: number): Finish | undefined {
    this.recovered = false;
    const ours = canAttack(player);
    const theirs = enemies.some(canAttack);
    const side = ours ? (theirs ? '' : 'enemy') : theirs ? 'player' : 'both';
    if (this.side !== side) this.elapsed = 0;
    this.side = side;
    this.message = '';
    if (!side) return;
    if (side === 'both') {
      this.message = 'Waiting for the last shot';
      return inFlight ? undefined : 'draw';
    }
    this.elapsed += dt;
    const self = side === 'player';
    const used = self ? this.playerUsed : this.enemyUsed;
    const remaining = (used ? 4 : 3) - this.elapsed;
    if (remaining > 0 || (inFlight && used && remaining > -2)) {
      const who = self ? 'You' : 'Enemy';
      this.message =
        remaining <= 0
          ? 'Waiting for the last shot'
          : who + ' · ' + (used ? 'White flag' : 'Second chance') + ' in ' + Math.ceil(remaining) + ' s';
      return;
    }
    if (used) return self ? 'surrender' : 'enemy-surrender';
    const target = self ? player : enemies.find((t) => !t.dead);
    if (!target) return;
    if (self) this.playerUsed = true;
    else this.enemyUsed = true;
    if (target.ammo < 1) target.ammo = 8;
    if (!canAttack(target) && target.guns.length) target.damage.guns[target.guns[0].slot] = HP.gun;
    this.recovered = true;
    this.message = self ? 'Second chance!' : 'Enemy used a second chance';
  }
}
