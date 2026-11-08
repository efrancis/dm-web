import type { ChampionMirror } from '../dungeon/DungeonLoader.ts'
import { type Direction, NO_CHAMPION, type Party } from '../dungeon/party.ts'
import { WeaponType, itemWeight, weapon } from '../items/items.ts'
import { Slot, championFromMirrorText, equip } from './champion.ts'

/**
 * GOTHMOG's test torch: 5 charges (light power 5, light amount 40) give
 * palette 3 of 6, dim enough that light spells visibly brighten the
 * dungeon. It burns down one charge every 512 ticks (F0338).
 */
const MOCK_TORCH_CHARGE_COUNT = 5

/** Where the party starts: a map, a square and a direction. */
export interface PartyStart {
  readonly mapIndex: number
  readonly x: number
  readonly y: number
  readonly direction: Direction
}

/**
 * Test party: IAIDO, ZED and GOTHMOG (a pure wizard, fire skill level 4,
 * 18 mana: enough to cast a LO Fireball), from their Hall of Champions
 * mirrors, then mock damage so every bar and colour state is visible, and
 * test weapons and a torch. With `empty`, the party starts as in the game:
 * nobody yet, to be recruited from the mirrors.
 */
export function createMockParty(mirrors: readonly ChampionMirror[], start: PartyStart, empty = false): Party {
  const { direction } = start
  if (empty) return { ...emptyParty(start), leaderIndex: NO_CHAMPION, magicCasterIndex: NO_CHAMPION }
  const mirror = (name: string) => {
    const found = mirrors.find((m) => m.name === name)
    if (!found) throw new Error(`No champion mirror for ${name}`)
    return found
  }
  // F0280 seats champions from the front-left view cell clockwise.
  const recruit = (name: string, viewCell: number, food: number, water: number) =>
    championFromMirrorText(mirror(name).text, { portraitIndex: mirror(name).portraitIndex, cell: (viewCell + direction) & 3, direction, food, water })
  const iaido = recruit('IAIDO', 0, 1600, 1700)
  const zed = recruit('ZED', 1, -300, 900)
  const gothmog = recruit('GOTHMOG', 2, 1550, 1600)

  iaido.currentHealth = 31 // of 48
  iaido.currentStamina = 520 // of 650 (52 of 65 shown)
  zed.currentStamina = 210 // of 600
  zed.currentMana = 4 // of 10
  zed.wounds = 1 << 0 // Wounded ready hand: red slot box.

  // Test weapons (objects can't be picked up yet): IAIDO a Samurai Sword
  // (Slash / Parry / Melee), ZED an Axe (Swing / Chop / Melee). GOTHMOG
  // fights bare-handed (Punch / Kick / War Cry), with a torch in the ready hand.
  equip(iaido, Slot.ActionHand, weapon(WeaponType.SamuraiSword), itemWeight)
  equip(zed, Slot.ActionHand, weapon(WeaponType.Axe), itemWeight)
  equip(gothmog, Slot.ReadyHand, { ...weapon(WeaponType.Torch), chargeCount: MOCK_TORCH_CHARGE_COUNT }, itemWeight)

  // F0280: the first champion to join becomes leader and magic caster.
  return { ...emptyParty(start), champions: [iaido, zed, gothmog], leaderIndex: 0, magicCasterIndex: 0 }
}

function emptyParty(start: PartyStart): Omit<Party, 'leaderIndex' | 'magicCasterIndex'> {
  const { direction } = start
  return {
    mapIndex: start.mapIndex,
    x: start.x,
    y: start.y,
    direction,
    champions: [],
    leaderHandObject: null,
    inventoryIndex: NO_CHAMPION,
    candidateIndex: NO_CHAMPION,
    magicalLightAmount: 0,
    shieldDefense: 0,
    spellShieldDefense: 0,
    fireShieldDefense: 0,
    invisibilityCount: 0,
    thievesEyeCount: 0,
    freezeLifeTicks: 0,
    gameWon: false,
    scents: [],
    scentStrengths: [],
    firstScentIndex: 0,
    lastScentIndex: 0,
    footprintsCount: 0,
    disabledMovementTicks: 0,
    projectileDisabledMovementTicks: 0,
    lastProjectileDisabledMovementDirection: direction,
    lastMovementTime: 0,
    lastCreatureAttackTime: -1000,
  }
}
