import type { TickEngine } from '../core/tickEngine.ts'
import { EventType, type TimelineEvent } from '../core/timeline.ts'
import type { Dungeon } from '../dungeon/mockMap.ts'
import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import type { Projectiles } from '../dungeon/projectiles.ts'
import { type Item, isChampionBones } from '../items/items.ts'

/**
 * Swapping two champions' status boxes, by dragging one onto the other (a
 * dm-web convenience; 3.6 can only rearrange the formation, F0070). The
 * champions change places in the party, so everything that refers to a
 * champion by index follows them: leader, spellcaster, open inventory,
 * action cooldowns, Ya potion shields, poison and Vi altar rebirths in the timeline, and the bones
 * of dead champions (JUNK.ChargeCount). The box colours stay with the
 * boxes, as they do in the game.
 */

export interface ReorderContext {
  readonly party: Party
  readonly dungeon: Dungeon
  readonly engine: TickEngine
  readonly projectiles: Projectiles
  /** The action area forgets its menu and remaps the champion whose damage it shows. */
  readonly championsSwapped: (a: number, b: number) => void
}

/** Whether two status boxes may be swapped now: two different champions, nobody on trial in a mirror. */
export function canSwapChampions(party: Party, a: number, b: number): boolean {
  return a !== b && a >= 0 && b >= 0 && a < party.champions.length && b < party.champions.length && party.candidateIndex === NO_CHAMPION
}

export function swapChampions(ctx: ReorderContext, a: number, b: number): void {
  const { party, engine } = ctx
  if (!canSwapChampions(party, a, b)) return
  const swap = (i: number) => (i === a ? b : i === b ? a : i)
  ;[party.champions[a], party.champions[b]] = [party.champions[b], party.champions[a]]
  party.leaderIndex = swap(party.leaderIndex)
  party.magicCasterIndex = swap(party.magicCasterIndex)
  party.inventoryIndex = swap(party.inventoryIndex)
  // Events addressed to a champion by index (EVENT.A.A.Priority) are scheduled again for the new index.
  for (const event of [...engine.timeline.pending()]) {
    if (event.eventType === EventType.EnableChampionAction) {
      const old = event as TimelineEvent<typeof EventType.EnableChampionAction>
      const index = swap(old.payload.championIndex)
      if (index === old.payload.championIndex) continue
      engine.timeline.delete(old)
      const moved = engine.timeline.add({ ...old, priority: index, payload: { ...old.payload, championIndex: index } })
      const champion = party.champions[index]
      if (champion.enableActionEvent === old) champion.enableActionEvent = moved
    } else if (event.eventType === EventType.HideDamageReceived) {
      const old = event as TimelineEvent<typeof EventType.HideDamageReceived>
      const index = swap(old.payload.championIndex)
      if (index === old.payload.championIndex) continue
      engine.timeline.delete(old)
      const moved = engine.timeline.add({ ...old, priority: index, payload: { championIndex: index } })
      const champion = party.champions[index]
      if (champion.hideDamageReceivedEvent === old) champion.hideDamageReceivedEvent = moved
    } else if (event.eventType === EventType.ChampionShield || event.eventType === EventType.PoisonChampion) {
      const old = event as TimelineEvent<typeof EventType.ChampionShield | typeof EventType.PoisonChampion>
      const index = swap(old.payload.championIndex)
      if (index === old.payload.championIndex) continue
      engine.timeline.delete(old)
      engine.timeline.add({ ...old, priority: index, payload: { ...old.payload, championIndex: index } })
    } else if (event.eventType === EventType.ViAltarRebirth) {
      const old = event as TimelineEvent<typeof EventType.ViAltarRebirth>
      const index = swap(old.payload.championIndex)
      if (index === old.payload.championIndex) continue
      engine.timeline.delete(old)
      engine.timeline.add({ ...old, priority: index, payload: { ...old.payload, championIndex: index } })
    }
  }
  // Bones name their champion by index, wherever they are.
  const fixBones = (item: Item | null) => {
    if (isChampionBones(item)) item.chargeCount = swap(item.chargeCount ?? 0)
  }
  for (const map of ctx.dungeon.maps) for (const { item } of map.floorItems.all()) fixBones(item)
  for (const champion of party.champions) champion.slots.forEach(fixBones)
  fixBones(party.leaderHandObject)
  for (const projectile of ctx.projectiles.projectiles) fixBones(projectile.item)
  ctx.championsSwapped(a, b)
}
