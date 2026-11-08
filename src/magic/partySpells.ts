import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import type { Party } from '../dungeon/party.ts'
import type { Champion } from '../party/champion.ts'

/**
 * The party's protective spells (G0407_s_Party): Ya Ir's shield adds to
 * every champion's defense (F0313), the fire and spell shields lessen fire
 * and magic attacks (F0321). Each casting adds its defense until its own
 * event takes it back.
 */

/** C74 / C77 / C78 events wear off: their defense goes; C71: one invisibility less. */
export function registerPartySpellEvents(engine: TickEngine, party: Party): void {
  engine.timeline.on(EventType.Invisibility, () => party.invisibilityCount--)
  engine.timeline.on(EventType.ThievesEye, () => party.thievesEyeCount--)
  engine.timeline.on(EventType.Footprints, () => party.footprintsCount--)
  engine.timeline.on(EventType.PartyShield, ({ payload }) => (party.shieldDefense -= payload.defense))
  engine.timeline.on(EventType.SpellShield, ({ payload }) => (party.spellShieldDefense -= payload.defense))
  engine.timeline.on(EventType.FireShield, ({ payload }) => (party.fireShieldDefense -= payload.defense))
}

/**
 * F0412 C3_SPELL_TYPE_OTHER_INVISIBILITY: the party is invisible for the
 * spell power x 8 ticks: creatures without SEE_INVISIBLE can't see it
 * (F0200) and aim worse (F0230); the champion icons and the open
 * inventory's portrait show it.
 */
export function castInvisibility(engine: TickEngine, party: Party, spellPower: number): void {
  party.invisibilityCount++
  engine.schedule(spellPower << 3, EventType.Invisibility, {})
}

/**
 * F0412 C2_SPELL_TYPE_OTHER_THIEVES_EYE: for (half the spell power)
 * squared ticks the party sees through the wall or door ahead, and through
 * the frame of a door it stands in (DUNVIEW.C).
 */
export function castThievesEye(engine: TickEngine, party: Party, spellPower: number): void {
  party.thievesEyeCount++
  spellPower >>= 1
  engine.schedule(spellPower * spellPower, EventType.ThievesEye, {})
}

/**
 * F0412 C6_SPELL_TYPE_OTHER_FOOTPRINTS: for spell power squared ticks the
 * squares the party steps on show footprints (from the next scent on; with
 * a power rune below Um, the footprint range starts empty).
 */
export function castFootprints(engine: TickEngine, party: Party, powerOrdinal: number, spellPower: number): void {
  party.footprintsCount++
  party.firstScentIndex = party.scents.length
  party.lastScentIndex = powerOrdinal < 3 ? party.firstScentIndex : 0
  engine.schedule(spellPower * spellPower, EventType.Footprints, {})
}

/** F0412 C4_SPELL_TYPE_OTHER_PARTY_SHIELD: the spell power as defense (a quarter of it above 50), for power squared ticks. */
export function castPartyShield(engine: TickEngine, party: Party, spellPower: number): void {
  let defense = spellPower
  if (party.shieldDefense > 50) defense >>= 2
  party.shieldDefense += defense
  engine.schedule(spellPower * spellPower, EventType.PartyShield, { defense })
}

/**
 * Port of F0403_MENUS_IsPartySpellOrFireShieldSuccessful: a spell or fire
 * shield of ticks / 32 defense (a quarter of it above 50) for `ticks`.
 * With `useMana` it costs the champion 4 mana; with less, it lasts half as
 * long and fails (but still shields); with none, nothing happens.
 */
export function castSpellOrFireShield(engine: TickEngine, party: Party, champion: Champion, spellShield: boolean, ticks: number, useMana: boolean): boolean {
  let successful = true
  if (useMana) {
    if (champion.currentMana === 0) return false
    if (champion.currentMana < 4) {
      ticks >>= 1
      champion.currentMana = 0
      successful = false
    } else {
      champion.currentMana -= 4
    }
  }
  let defense = ticks >> 5
  if (spellShield) {
    if (party.spellShieldDefense > 50) defense >>= 2
    party.spellShieldDefense += defense
    engine.schedule(ticks, EventType.SpellShield, { defense })
  } else {
    if (party.fireShieldDefense > 50) defense >>= 2
    party.fireShieldDefense += defense
    engine.schedule(ticks, EventType.FireShield, { defense })
  }
  return successful
}
