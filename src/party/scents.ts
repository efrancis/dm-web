import type { Party } from '../dungeon/party.ts'

/**
 * The party's scent (G0407_s_Party.Scents / ScentStrengths, CHAMPION.C
 * F0315-F0317): the last 24 squares it stepped on, oldest first, each with
 * a strength that grows while the party stays there and fades with time
 * (F0331). Creatures follow fresh scents (F0201); Magic Footprints shows
 * the squares stepped on since it was cast (F0172).
 */

/** SCENT.Location: a square of a map. */
export interface Scent {
  readonly mapIndex: number
  readonly x: number
  readonly y: number
}

/** G0407_s_Party.Scents has room for 24. */
const MAXIMUM_SCENT_COUNT = 24
/** MASK0x8000_MERGE_CYCLES: F0317 keeps the stronger of the scent's strength and the new one, instead of adding them (up to 80). */
const MAXIMUM_SCENT_STRENGTH = 80
/** F0267: the strength of a newly made scent. */
const NEW_SCENT_STRENGTH = 24

const isScentAt = (scent: Scent, mapIndex: number, x: number, y: number) => scent.mapIndex === mapIndex && scent.x === x && scent.y === y

/** Port of F0315_CHAMPION_GetScentOrdinal: the newest scent on a square, as an ordinal (index + 1); 0 if none. */
export function getScentOrdinal(party: Pick<Party, 'scents'>, mapIndex: number, x: number, y: number): number {
  for (let index = party.scents.length - 1; index >= 0; index--) if (isScentAt(party.scents[index], mapIndex, x, y)) return index + 1
  return 0
}

/** Port of F0316_CHAMPION_DeleteScent: the scents after it move down, and so do the footprint bounds above it. */
function deleteScent(party: Party, index: number): void {
  party.scents.splice(index, 1)
  party.scentStrengths.splice(index, 1)
  if (index < party.firstScentIndex) party.firstScentIndex--
  if (index < party.lastScentIndex) party.lastScentIndex--
}

/**
 * Port of F0317_CHAMPION_AddScentStrength: the scents of a square get
 * `cycles` more strength (at most 80), or with `merge` at least `cycles`.
 * As in 3.6 the scents are walked first to last while their strengths are
 * written last to first (the strength set is the one at the mirrored index).
 */
function addScentStrength(party: Party, mapIndex: number, x: number, y: number, cycles: number, merge: boolean): void {
  let index = party.scents.length
  let scentIndex = 0
  let cycleCountDefined = false
  while (index--) {
    if (isScentAt(party.scents[scentIndex++], mapIndex, x, y)) {
      if (!cycleCountDefined) {
        cycleCountDefined = true
        cycles = merge ? Math.max(party.scentStrengths[index], cycles) : Math.min(MAXIMUM_SCENT_STRENGTH, party.scentStrengths[index] + cycles)
      }
      party.scentStrengths[index] = cycles
    }
  }
}

/**
 * F0267's scent part for the party arriving on a square from `source` (a
 * step or a fall; none for stairs): the oldest scents go to keep 24, the
 * square left gets the time stood there as strength, and the new square a
 * scent of strength 24. While Magic Footprints lasts the footprints reach
 * the new scent. Call before updating Party.lastMovementTime.
 */
export function addPartyScent(party: Party, source: Scent | null, destination: Scent, gameTime: number): void {
  while (party.scents.length >= MAXIMUM_SCENT_COUNT) deleteScent(party, 0)
  if (party.scents.length && source) addScentStrength(party, destination.mapIndex, source.x, source.y, gameTime - party.lastMovementTime, false)
  party.scents.push({ mapIndex: destination.mapIndex, x: destination.x, y: destination.y })
  party.scentStrengths.push(0)
  if (party.footprintsCount) party.lastScentIndex = party.scents.length
  addScentStrength(party, destination.mapIndex, destination.x, destination.y, NEW_SCENT_STRENGTH, true)
}

/**
 * F0331's scent part: every scent but the newest, and but those where the
 * party stands, loses 1 strength; the oldest goes once it has none.
 */
export function fadeScents(party: Party): void {
  let index = 0
  while (index < party.scents.length - 1) {
    if (!isScentAt(party.scents[index], party.mapIndex, party.x, party.y)) {
      party.scentStrengths[index] = Math.max(0, party.scentStrengths[index] - 1)
      if (!party.scentStrengths[index] && !index) {
        deleteScent(party, 0)
        continue
      }
    }
    index++
  }
}

/** What F0172 needs of the party to show footprints. */
export type FootprintsView = Pick<Party, 'scents' | 'firstScentIndex' | 'lastScentIndex'>

/** F0172: whether the footprints of Magic Footprints show on a square (one of the scents laid since it was cast). */
export function hasFootprints(party: FootprintsView, mapIndex: number, x: number, y: number): boolean {
  const ordinal = getScentOrdinal(party, mapIndex, x, y)
  return ordinal > 0 && ordinal - 1 >= party.firstScentIndex && ordinal - 1 < party.lastScentIndex
}
