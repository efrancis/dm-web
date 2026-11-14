import type { TickEngine } from '../core/tickEngine.ts'
import type { TimelineSnapshot } from '../core/timeline.ts'
import type { Creatures, Group } from '../creatures/groups.ts'
import type { Door } from '../dungeon/doors.ts'
import type { Dungeon } from '../dungeon/mockMap.ts'
import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import type { Explosion, Projectile, Projectiles } from '../dungeon/projectiles.ts'
import type { Sensor } from '../dungeon/sensors.ts'
import { type FloorItem, iconIndex } from '../items/items.ts'
import type { ObjectPool, ObjectPoolSnapshot } from '../items/objectPool.ts'
import { closeChest, forgetOpenChest } from '../items/chest.ts'
import { applyObjectModifiers } from '../party/champion.ts'
import { resetRest } from '../party/rest.ts'
import { type EncodedGraph, decodeGraph, encodeGraph } from './graph.ts'

/**
 * Saved games (LOADSAVE.C F0433 / F0435), in dm-web's own format. As in
 * 3.6 a save holds everything that can change in the whole dungeon, not
 * only where the party has been: the party and champions with everything
 * they carry, the clock and every pending timeline event, every map's
 * square states (doors, pits, teleporters, fake walls), sensors, floor texts shown or hidden, objects
 * and creature groups, the projectiles and explosions in flight, and the
 * object records in use. What never changes (walls, ornaments, texts,
 * teleporter targets...) comes from DUNGEON.DAT again when loading.
 *
 * A save is loaded into a freshly started game, as F0435 loads one before
 * F0462 starts it.
 */

/** Bump when the saved state changes shape; older saves are refused. */
export const SAVE_FORMAT_VERSION = 6
/** Version 5 saves have the same shape, but their champions' statistics lack the modifiers of what they wear (F0299): loading adds them. */
const SAVE_FORMAT_VERSION_WITHOUT_OBJECT_MODIFIERS = 5
const FORMAT = 'dm-web saved game'
/** The only dungeon saves are for: Amiga 3.6's DUNGEON.DAT. */
const DUNGEON = 'A36M'

export interface SavedGame {
  readonly format: typeof FORMAT
  readonly version: number
  readonly dungeon: typeof DUNGEON
  /** When it was saved (ISO 8601), and some details to show about it. */
  readonly savedAt: string
  /** G0525_l_GameID: chosen at random for each new game; restarting only accepts a save of the same game. */
  readonly gameId: number
  readonly gameTime: number
  readonly champions: readonly string[]
  readonly state: EncodedGraph
}

/** The game's live state, which saving reads and loading overwrites. */
export interface SaveContext {
  readonly dungeon: Dungeon
  readonly party: Party
  readonly engine: TickEngine
  readonly creatures: Creatures
  readonly projectiles: Projectiles
  readonly objects: ObjectPool
}

interface SavedMap {
  readonly attributes: number[][]
  /** `destroyed` is absent in saves from before doors could break: the dungeon file's state is right then. */
  readonly doors: [string, Pick<Door, 'closed' | 'target' | 'waitTicks'> & { destroyed?: boolean }][]
  readonly sensors: Map<string, Sensor[]>
  readonly floorItems: ({ x: number; y: number } & FloorItem)[]
  /** Whether each floor text is visible, by square, in the map's order. */
  readonly floorTextsVisible: [string, boolean[]][]
  /** The same for wall texts (absent in saves from before they could change: the dungeon file's state is right then). */
  readonly inscriptionsVisible?: [string, boolean[]][]
}

interface SavedState {
  readonly gameTime: number
  readonly timeline: TimelineSnapshot
  readonly party: Party
  readonly groups: Group[]
  readonly projectiles: Projectile[]
  readonly explosions: Explosion[]
  readonly objects: ObjectPoolSnapshot
  readonly maps: SavedMap[]
}

export function saveGame(ctx: SaveContext, gameId: number): SavedGame {
  const { dungeon, party, engine } = ctx
  // An open chest's objects are in its slots: F0334 puts them back into it first (the panel opens it again).
  closeChest()
  const state: SavedState = {
    gameTime: engine.gameTime,
    timeline: engine.timeline.snapshot(),
    party,
    groups: ctx.creatures.allGroups,
    projectiles: ctx.projectiles.projectiles,
    explosions: ctx.projectiles.explosions,
    objects: ctx.objects.snapshot(),
    maps: dungeon.maps.map((map) => ({
      attributes: map.attributes,
      doors: [...map.doors].map(([key, door]) => [key, { closed: door.closed, target: door.target, waitTicks: door.waitTicks ?? 0, destroyed: door.destroyed }]),
      sensors: map.sensors as Map<string, Sensor[]>,
      floorItems: [...map.floorItems.all()],
      floorTextsVisible: [...map.floorTexts].map(([key, texts]) => [key, texts.map((t) => t.visible)]),
      inscriptionsVisible: [...map.inscriptions].map(([key, inscriptions]) => [key, inscriptions.map((i) => i.visible)]),
    })),
  }
  return {
    format: FORMAT,
    version: SAVE_FORMAT_VERSION,
    dungeon: DUNGEON,
    savedAt: new Date().toISOString(),
    gameId,
    gameTime: engine.gameTime,
    champions: party.champions.map((c) => c.name),
    state: encodeGraph(state),
  }
}

/**
 * Why a saved game can't be loaded, or null if it can: 'damaged' (not a
 * dm-web saved game, or broken), or 'other game' (another dungeon, or a
 * dm-web version whose saves have another shape).
 */
export function checkSavedGame(file: unknown): 'damaged' | 'other game' | null {
  const save = file as Partial<SavedGame> | null
  if (!save || typeof save !== 'object' || save.format !== FORMAT) return 'damaged'
  if (save.dungeon !== DUNGEON || save.version !== SAVE_FORMAT_VERSION && save.version !== SAVE_FORMAT_VERSION_WITHOUT_OBJECT_MODIFIERS) return 'other game'
  if (!save.state || !Array.isArray(save.state.table)) return 'damaged'
  return null
}

/**
 * Load a saved game into a game that was just started (nothing has
 * happened in it yet). Call checkSavedGame first.
 */
export function loadGame(ctx: SaveContext, save: SavedGame): void {
  const state = decodeGraph(save.state) as SavedState
  const { dungeon, party, engine } = ctx
  if (state.maps.length !== dungeon.maps.length) throw new Error('The saved game has a different number of maps')
  engine.discardQueuedCommands()
  engine.gameTime = state.gameTime
  engine.timeline.restore(state.timeline)
  Object.assign(party, state.party)
  // Saves from before the party's spells have none going.
  party.shieldDefense ??= 0
  party.spellShieldDefense ??= 0
  party.fireShieldDefense ??= 0
  party.invisibilityCount ??= 0
  party.thievesEyeCount ??= 0
  party.freezeLifeTicks ??= 0
  party.gameWon ??= false
  for (const champion of party.champions) {
    champion.damageShown ??= 0
    champion.hideDamageReceivedEvent ??= null
    if (save.version === SAVE_FORMAT_VERSION_WITHOUT_OBJECT_MODIFIERS) {
      champion.slots.forEach((item, slot) => item && applyObjectModifiers(champion, slot, iconIndex(item), 1, item))
    }
  }
  party.scents ??= []
  party.scentStrengths ??= []
  party.firstScentIndex ??= 0
  party.lastScentIndex ??= 0
  party.footprintsCount ??= 0
  // F0462 starts with the dungeon view: no inventory open, nobody on trial.
  party.inventoryIndex = NO_CHAMPION
  party.candidateIndex = NO_CHAMPION
  resetRest()
  forgetOpenChest()
  state.maps.forEach((saved, index) => {
    const map = dungeon.maps[index]
    saved.attributes.forEach((column, x) => (map.attributes[x] = column))
    for (const [key, { closed, target, waitTicks, destroyed }] of saved.doors) {
      const door = map.doors.get(key)
      if (!door) throw new Error(`Map ${index} has no door at ${key}`)
      if (destroyed !== undefined) door.destroyed = destroyed
      door.closed = closed
      door.target = target
      door.waitTicks = waitTicks ?? 0
    }
    const sensors = map.sensors as Map<string, Sensor[]>
    sensors.clear()
    for (const [key, list] of saved.sensors) sensors.set(key, list)
    map.floorItems.clear()
    for (const { x, y, cell, item } of saved.floorItems) map.floorItems.add(x, y, cell, item)
    for (const [key, visible] of saved.floorTextsVisible) map.floorTexts.get(key)?.forEach((text, i) => (text.visible = visible[i]))
    for (const [key, visible] of saved.inscriptionsVisible ?? []) map.inscriptions.get(key)?.forEach((inscription, i) => (inscription.visible = visible[i]))
  })
  ctx.creatures.restore(state.groups)
  ctx.projectiles.projectiles.splice(0, Infinity, ...state.projectiles)
  ctx.projectiles.explosions.splice(0, Infinity, ...state.explosions)
  ctx.objects.restore(state.objects)
}
