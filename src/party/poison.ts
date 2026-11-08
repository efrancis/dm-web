import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import { NO_CHAMPION, type Party, isCandidate } from '../dungeon/party.ts'
import { AttackType, addPendingDamage } from './championTime.ts'

/**
 * Poison (CHAMPION.C F0322 / F0323, TIMELINE.C C75_EVENT_POISON_CHAMPION).
 * A poisoned champion loses health every 36 ticks while the poison's
 * attack runs down by 1 each time; Antivenin and death cure it.
 */

/** F0322: the next dose of poison comes 36 ticks later. */
const POISON_INTERVAL = 36

/**
 * Port of F0322_CHAMPION_Poison: the champion takes a 64th of the attack
 * (at least 1, a Normal attack), then, unless the attack has run out, a
 * C75 event poisons them again 36 ticks later with 1 less. The candidate
 * on trial in a mirror can't be poisoned.
 */
export function poisonChampion(engine: TickEngine, party: Party, championIndex: number, attack: number): void {
  if (championIndex === NO_CHAMPION || isCandidate(party, championIndex)) return
  const champion = party.champions[championIndex]
  addPendingDamage(champion, Math.max(1, attack >> 6), 0, AttackType.Normal)
  if (--attack) {
    champion.poisonEventCount++
    engine.timeline.add({
      tickToExecute: engine.gameTime + POISON_INTERVAL,
      eventType: EventType.PoisonChampion,
      priority: championIndex,
      payload: { championIndex, attack },
    })
  }
}

/** Port of F0323_CHAMPION_Unpoison: every pending C75 event of the champion goes. */
export function unpoisonChampion(engine: TickEngine, party: Party, championIndex: number): void {
  if (championIndex === NO_CHAMPION) return
  engine.timeline.deleteWhere((event) => event.eventType === EventType.PoisonChampion && event.priority === championIndex)
  party.champions[championIndex].poisonEventCount = 0
}

/** F0261's C75 case: one dose of poison. */
export function registerPoisonEvents(engine: TickEngine, party: Party): void {
  engine.timeline.on(EventType.PoisonChampion, ({ payload }) => {
    party.champions[payload.championIndex].poisonEventCount--
    poisonChampion(engine, party, payload.championIndex, payload.attack)
  })
}
