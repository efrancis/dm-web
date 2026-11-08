/**
 * DM's timeline (TIMELINE.C): a queue of events, each due on a game tick.
 * The tick engine (core/tickEngine.ts) calls process() once per tick, as
 * F0002_MAIN_GameLoop_CPSDF calls F0261_TIMELINE_Process_CPSEF.
 */
import type { Group } from '../creatures/groups.ts'
import type { Explosion, Projectile } from '../dungeon/projectiles.ts'
import type { Effect } from '../dungeon/sensors.ts'

/** Event types, numbered as DEFS.H C01_EVENT_DOOR_ANIMATION ... (only those used so far). */
export const EventType = {
  /** C02_EVENT_DOOR_DESTRUCTION: a bashed door breaks (F0232 with ticks, F0243). */
  DoorDestruction: 2,
  /** C05_EVENT_CORRIDOR: a sensor's effect on a corridor square (group generators and texts, which don't exist yet). */
  Corridor: 5,
  /** C06_EVENT_WALL: a sensor's effect on a wall square (countdowns, and/or gates). */
  Wall: 6,
  /** C07_EVENT_FAKEWALL: open or close a fake wall. */
  FakeWall: 7,
  /** C08_EVENT_TELEPORTER: open or close a teleporter. */
  Teleporter: 8,
  /** C09_EVENT_PIT: open or close a pit. */
  Pit: 9,
  /** C10_EVENT_DOOR: open or close a door, as a sensor, a door button or the Open Door spell does. */
  Door: 10,
  /** C11_EVENT_ENABLE_CHAMPION_ACTION: the end of an action cooldown. */
  EnableChampionAction: 11,
  /** C12_EVENT_HIDE_DAMAGE_RECEIVED: the damage shown on a status box goes (F0254). */
  HideDamageReceived: 12,
  /** C13_EVENT_VI_ALTAR_REBIRTH: a champion's bones in a Vi altar bring them back to life, in 3 steps. */
  ViAltarRebirth: 13,
  /** C20_EVENT_PLAY_SOUND: a sound requested to play some ticks later (F0064 with a mode above 1). */
  PlaySound: 20,
  /** C24_EVENT_REMOVE_FLUXCAGE. */
  RemoveFluxcage: 24,
  /** C25_EVENT_EXPLOSION. */
  Explosion: 25,
  /** C29-C31: a creature group reacts to danger on its square, a projectile hit, or the party bumping into it. */
  GroupReactionDangerOnSquare: 29,
  GroupReactionHitByProjectile: 30,
  GroupReactionPartyIsAdjacent: 31,
  /** C32: update the look (animation) of a whole group; C33-C36 of creature 0-3. */
  UpdateAspectGroup: 32,
  UpdateAspectCreature0: 33,
  UpdateAspectCreature1: 34,
  UpdateAspectCreature2: 35,
  UpdateAspectCreature3: 36,
  /** C37: a group's behaviour (wander, approach, flee); C38-C41 of creature 0-3 while attacking. */
  UpdateBehaviorGroup: 37,
  UpdateBehaviorCreature0: 38,
  UpdateBehaviorCreature1: 39,
  UpdateBehaviorCreature2: 40,
  UpdateBehaviorCreature3: 41,
  /** C48_EVENT_MOVE_PROJECTILE_IGNORE_IMPACTS: a projectile's first move. */
  MoveProjectileIgnoreImpacts: 48,
  /** C49_EVENT_MOVE_PROJECTILE. */
  MoveProjectile: 49,
  /** C60_EVENT_MOVE_GROUP_SILENT / C61_EVENT_MOVE_GROUP_AUDIBLE: a group waiting to arrive on a square tries again (F0265, F0252). */
  MoveGroup: 60,
  /** C71_EVENT_INVISIBILITY: one casting of invisibility wears off. */
  Invisibility: 71,
  /** C73_EVENT_THIEVES_EYE: one Thieves Eye (spell or Window action) wears off. */
  ThievesEye: 73,
  /** C79_EVENT_FOOTPRINTS: one Magic Footprints wears off. */
  Footprints: 79,
  /** C74_EVENT_PARTY_SHIELD / C77_EVENT_SPELLSHIELD / C78_EVENT_FIRESHIELD: a party shield wearing off. */
  PartyShield: 74,
  SpellShield: 77,
  FireShield: 78,
  /** C72_EVENT_CHAMPION_SHIELD: a Ya potion's shield wearing off. */
  ChampionShield: 72,
  /** C65_EVENT_ENABLE_GROUP_GENERATOR: a group generator that waits after generating works again. */
  EnableGroupGenerator: 65,
  /** C70_EVENT_LIGHT: one step of a light spell wearing off. */
  Light: 70,
  /** C75_EVENT_POISON_CHAMPION: the next dose of a champion's poison (F0322). */
  PoisonChampion: 75,
} as const
export type EventType = (typeof EventType)[keyof typeof EventType]

/** The creature group event types, C29 .. C41. */
export type GroupEventType = Extract<EventType, 29 | 30 | 31 | 32 | 33 | 34 | 35 | 36 | 37 | 38 | 39 | 40 | 41>
export const isGroupEventType = (type: number): type is GroupEventType => type >= 29 && type <= 41

/**
 * Group events are addressed by map and square (EVENT.B.Location): the group there
 * is the one that acts. `ticks` is EVENT.C.Ticks, the delay F0208 carries
 * between interleaved aspect and behaviour updates.
 */
export interface GroupEventPayload {
  /** The map (EVENT.Map_Time): groups away from the party keep wandering, more slowly. */
  readonly mapIndex: number
  readonly x: number
  readonly y: number
  readonly ticks: number
}

/** The square event types F0272 sends sensor effects as (G0059_auc_Graphic562_SquareTypeToEventType). */
export type SquareEventType = Extract<EventType, 5 | 6 | 7 | 8 | 9 | 10>

/** EVENT.B.Location + EVENT.C.A of a square event, with the map EVENT.Map_Time names. */
export interface SquareEventPayload {
  readonly mapIndex: number
  readonly x: number
  readonly y: number
  /** For wall targets, which side's sensors receive the effect. */
  readonly cell: number
  readonly effect: Effect
}

/** The payload each event type carries (EVENT.B / EVENT.C in DM). */
export interface EventPayloads extends Record<GroupEventType, GroupEventPayload>, Record<SquareEventType, SquareEventPayload> {
  [EventType.EnableChampionAction]: {
    readonly championIndex: number
    /** EVENT.B.SlotOrdinal - 1: a slot to refill from the quiver once the action is enabled (after Throw). */
    refillSlot?: number
  }
  /** EVENT.A.A.Priority. */
  [EventType.HideDamageReceived]: { readonly championIndex: number }
  [EventType.ViAltarRebirth]: {
    readonly mapIndex: number
    /** The altar's square and the cell of it the bones lie in. */
    readonly x: number
    readonly y: number
    readonly cell: number
    /** EVENT.A.A.Priority: the champion whose bones they are. */
    readonly championIndex: number
    /** EVENT.C.A.Effect: 2, 1, then 0. */
    readonly step: number
  }
  [EventType.PlaySound]: { readonly sound: number; readonly mapIndex: number; readonly x: number; readonly y: number }
  [EventType.Explosion]: { readonly explosion: Explosion }
  [EventType.RemoveFluxcage]: { readonly explosion: Explosion }
  [EventType.MoveProjectileIgnoreImpacts]: { readonly projectile: Projectile }
  [EventType.MoveProjectile]: { readonly projectile: Projectile }
  [EventType.MoveGroup]: {
    readonly group: Group
    readonly mapIndex: number
    readonly x: number
    readonly y: number
    /** C61: it came through an audible teleporter, and buzzes when it arrives. */
    readonly audible: boolean
  }
  [EventType.Light]: { readonly lightPower: number }
  [EventType.Invisibility]: Record<string, never>
  [EventType.ThievesEye]: Record<string, never>
  [EventType.Footprints]: Record<string, never>
  /** EVENT.B.Defense. */
  [EventType.PartyShield]: { readonly defense: number }
  [EventType.SpellShield]: { readonly defense: number }
  [EventType.FireShield]: { readonly defense: number }
  [EventType.DoorDestruction]: { readonly mapIndex: number; readonly x: number; readonly y: number }
  /** EVENT.B.Location, on the map EVENT.Map_Time names. */
  [EventType.EnableGroupGenerator]: { readonly mapIndex: number; readonly x: number; readonly y: number }
  /** EVENT.A.A.Priority and EVENT.B.Defense. */
  [EventType.ChampionShield]: { readonly championIndex: number; readonly defense: number }
  /** EVENT.A.A.Priority and EVENT.B.Attack. */
  [EventType.PoisonChampion]: { readonly championIndex: number; readonly attack: number }
}

export interface TimelineEvent<T extends EventType = EventType> {
  /** The game tick (G0313_ul_GameTime value) the event runs on. */
  readonly tickToExecute: number
  readonly eventType: T
  /**
   * EVENT.A.A.Priority. Simultaneous events run highest type first, then
   * highest priority, then lowest event slot first (F0234).
   */
  readonly priority: number
  readonly payload: EventPayloads[T]
}

type Handler<T extends EventType> = (event: TimelineEvent<T>) => void

/** Each pending event's index in G0370_ps_Events: F0234's last tie-break compares event addresses. */
const slots = new WeakMap<TimelineEvent, number>()

/** F0234_TIMELINE_IsEventABeforeEventB. */
function isBefore(a: TimelineEvent, b: TimelineEvent): boolean {
  if (a.tickToExecute !== b.tickToExecute) return a.tickToExecute < b.tickToExecute
  // EVENT.A.Type_Priority: a big-endian word, type in the high byte.
  const aKey = (a.eventType << 8) | a.priority
  const bKey = (b.eventType << 8) | b.priority
  if (aKey !== bKey) return aKey > bKey
  return slots.get(a)! < slots.get(b)!
}

export interface TimelineSnapshot {
  /** Earliest first. */
  readonly events: readonly { readonly event: TimelineEvent; readonly slot: number }[]
  readonly freeSlots: readonly number[]
  readonly nextUnusedSlot: number
}

export class Timeline {
  private events: TimelineEvent[] = []
  /**
   * F0651 / F0237 / F0238: free event slots are a list, most recently
   * freed first; slots never used yet follow in ascending order.
   */
  private readonly freeSlots: number[] = []
  private nextUnusedSlot = 0
  private readonly handlers = new Map<EventType, Handler<EventType>>()

  /** Register what runs when events of `type` expire (F0261's switch). */
  on<T extends EventType>(type: T, handler: Handler<T>): void {
    if (this.handlers.has(type)) throw new Error(`Event type ${type} already has a handler`)
    this.handlers.set(type, handler as unknown as Handler<EventType>)
  }

  /** F0238_TIMELINE_AddEvent_GetEventIndex_CPSE. Returns the event, to delete it later. */
  add<T extends EventType>(event: TimelineEvent<T>): TimelineEvent<T> {
    slots.set(event, this.freeSlots.length ? this.freeSlots.pop()! : this.nextUnusedSlot++)
    let i = this.events.length
    while (i > 0 && isBefore(event, this.events[i - 1])) i--
    this.events.splice(i, 0, event)
    return event
  }

  /** F0237_TIMELINE_DeleteEvent. */
  delete(event: TimelineEvent): void {
    const i = this.events.indexOf(event)
    if (i === -1) return
    this.events.splice(i, 1)
    this.freeSlots.push(slots.get(event)!)
  }

  /** Delete every event matching `predicate` (F0181 and friends scan the event table in slot order). */
  deleteWhere(predicate: (event: TimelineEvent) => boolean): void {
    const doomed = this.events.filter(predicate).sort((a, b) => slots.get(a)! - slots.get(b)!)
    for (const event of doomed) this.delete(event)
  }

  /** For saving: the pending events with their slots, and the slot bookkeeping (G0370, G0372, G0373). */
  snapshot(): TimelineSnapshot {
    return {
      events: this.events.map((event) => ({ event, slot: slots.get(event)! })),
      freeSlots: [...this.freeSlots],
      nextUnusedSlot: this.nextUnusedSlot,
    }
  }

  /** For loading: replace every pending event (handlers stay). */
  restore(snapshot: TimelineSnapshot): void {
    for (const { event, slot } of snapshot.events) slots.set(event, slot)
    this.events = snapshot.events.map(({ event }) => event)
    this.freeSlots.length = 0
    this.freeSlots.push(...snapshot.freeSlots)
    this.nextUnusedSlot = snapshot.nextUnusedSlot
  }

  /** The pending events, earliest first. */
  pending(): readonly TimelineEvent[] {
    return this.events
  }

  get eventCount(): number {
    return this.events.length
  }

  /**
   * F0261_TIMELINE_Process_CPSEF: run every event due at or before `gameTime`,
   * earliest first. Events added meanwhile run too if they are already due.
   */
  process(gameTime: number): void {
    while (this.events.length && this.events[0].tickToExecute <= gameTime) {
      // F0261 deletes the event (freeing its slot) before processing it.
      const event = this.events[0]
      this.delete(event)
      const handler = this.handlers.get(event.eventType)
      if (!handler) throw new Error(`No handler for event type ${event.eventType}`)
      handler(event)
    }
  }
}
