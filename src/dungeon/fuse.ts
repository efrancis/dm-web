import { Sound, SoundMode, requestPlaySound } from '../audio/sound.ts'
import { random } from '../core/random.ts'
import { type TickEngine, VERTICAL_BLANK_HZ } from '../core/tickEngine.ts'
import { CreatureType } from '../creatures/creatureInfo.ts'
import type { Creatures, Group } from '../creatures/groups.ts'
import { type Dungeon, isLordChaosAllowed } from './mockMap.ts'
import type { Mover } from './move.ts'
import { NO_CHAMPION, type Party } from './party.ts'
import { CENTERED_CELL, ExplosionType, type Projectiles } from './projectiles.ts'

/**
 * The Fuse action and the end of Lord Chaos (PROJEXPL.C F0225, ENDGAME.C
 * F0445 / F0446): with the Firestaff, fusing Lord Chaos once Fluxcages
 * leave him nowhere to go wins the game.
 */

export interface FuseContext {
  readonly party: Party
  readonly dungeon: Dungeon
  readonly engine: TickEngine
  readonly creatures: Creatures
  readonly projectiles: Projectiles
  readonly mover: Mover
  /** F0043 + F0047: clear the message area, print a message in white. */
  readonly clearMessages: () => void
  readonly printMessage: (text: string) => void
  /** The texts on square (0, 0) of a map, as F0168 decodes messages even if invisible (each starts with '\n'). */
  readonly textsAtOrigin: (mapIndex: number) => readonly string[]
  /** F0444_STARTEND_Endgame with the game won. */
  readonly endgame: () => void
}

/** F0022_MAIN_Delay counts vertical blanks. */
const VERTICAL_BLANK_MS = 1000 / VERTICAL_BLANK_HZ
/** F0446: each fusion text stays 780 vertical blanks, and the end waits 600. */
const TEXT_DELAY_VERTICAL_BLANKS = 780
const END_DELAY_VERTICAL_BLANKS = 600

/** G0077_B_DoNotDrawFluxcagesDuringEndgame. */
export let fluxcagesHidden = false

/**
 * Port of F0225_GROUP_FuseAction on the square ahead of the party: a Harm
 * Non-Material explosion of 255 there. If Lord Chaos stands there, he
 * escapes to a random side without a Fluxcage where he may stand (F0223),
 * and wanders from there; if every free side is barred, he is fused
 * (F0446).
 */
export function fuseAction(ctx: FuseContext, x: number, y: number): void {
  const { party, dungeon, projectiles, creatures, mover } = ctx
  const map = dungeon.maps[party.mapIndex]
  // CHANGE5_02: not off the map.
  if (x < 0 || x >= map.width || y < 0 || y >= map.height) return
  projectiles.createExplosion(ExplosionType.HarmNonMaterial, 255, party.mapIndex, x, y, CENTERED_CELL)
  const lordChaos = creatures.lordChaosAt(x, y)
  if (!lordChaos) return
  const cage = (cx: number, cy: number) => projectiles.isFluxcageOnSquare(party.mapIndex, cx, cy)
  const fluxcages = [cage(x - 1, y), cage(x + 1, y), cage(x, y - 1), cage(x, y + 1)]
  let count = fluxcages.filter(Boolean).length
  while (count++ < 4) {
    let destX = x
    let destY = y
    let index = random(4)
    for (let counter = 4; counter; counter--, index = (index + 1) & 3) {
      if (fluxcages[index]) continue
      fluxcages[index] = true
      if (index === 0) destX--
      else if (index === 1) destX++
      else if (index === 2) destY--
      else destY++
      break
    }
    if (isLordChaosAllowed(map, destX, destY)) {
      if (!mover.moveGroup(lordChaos, { x, y }, destX, destY)) creatures.startWandering(destX, destY, party.mapIndex)
      return
    }
  }
  void fuseSequence(ctx, lordChaos, x, y)
}

/** Whether the fuse sequence is playing: the game takes no input meanwhile. */
export let fusing = false

/** F0445_STARTEND_FuseSequenceUpdate: a game tick (timeline, view, sounds) passes. */
function nextTick(engine: TickEngine): Promise<void> {
  const start = engine.gameTime
  return new Promise((resolve) => {
    const check = () => (engine.gameTime > start ? resolve() : requestAnimationFrame(check))
    check()
  })
}

const delay = (verticalBlanks: number) => new Promise<void>((resolve) => setTimeout(resolve, verticalBlanks * VERTICAL_BLANK_MS))

/**
 * Port of F0446_STARTEND_FuseSequence: the game is won. Full light and
 * shields; Lord Chaos (10000 health, alone in the middle of his square,
 * facing the party) loses the Fluxcages around him and the party; waves of
 * fireballs, then of Harm Non-Material, turn him into Lord Order; he
 * flickers between the two, faster and faster, and becomes the Grey Lord.
 * Every other creature of the map vanishes, the texts on square (0, 0)
 * tell what happened (in the order of their first letters, which aren't
 * printed), and the endgame follows (no restart).
 */
async function fuseSequence(ctx: FuseContext, lordChaos: Group, x: number, y: number): Promise<void> {
  const { party, engine, creatures, projectiles } = ctx
  fusing = true
  party.gameWon = true
  party.inventoryIndex = NO_CHAMPION
  party.magicalLightAmount = 200
  party.fireShieldDefense = party.spellShieldDefense = party.shieldDefense = 100
  await nextTick(engine)
  lordChaos.creatures[0].health = 10000
  lordChaos.centered = true
  for (const creature of lordChaos.creatures) creature.direction = ((party.direction + 2) & 3) as typeof creature.direction
  // CHANGE2_20: the Fluxcages go from both the party's square and his.
  for (const [cx, cy] of [[party.x, party.y], [x, y]]) {
    for (const explosion of projectiles.explosions.filter((e) => e.type === ExplosionType.Fluxcage && e.mapIndex === party.mapIndex && e.x === cx && e.y === cy)) {
      projectiles.removeExplosion(explosion)
    }
  }
  await nextTick(engine)
  const explode = (type: ExplosionType, attack: number) => projectiles.createExplosion(type, attack, party.mapIndex, x, y, CENTERED_CELL)
  for (let attack = 55; attack <= 255; attack += 40) {
    explode(ExplosionType.Fireball, attack)
    await nextTick(engine)
  }
  requestPlaySound(Sound.Buzz, party.mapIndex, x, y, SoundMode.PlayIfPrioritized)
  lordChaos.type = CreatureType.LordOrder
  await nextTick(engine)
  for (let attack = 55; attack <= 255; attack += 40) {
    explode(ExplosionType.HarmNonMaterial, attack)
    await nextTick(engine)
  }
  for (let cycleCount = 3; cycleCount; cycleCount--) {
    for (let switchCount = 4; switchCount; switchCount--) {
      requestPlaySound(Sound.Buzz, party.mapIndex, x, y, SoundMode.PlayIfPrioritized)
      lordChaos.type = switchCount & 1 ? CreatureType.LordOrder : CreatureType.LordChaos
      for (let update = cycleCount; update--; ) await nextTick(engine)
    }
  }
  explode(ExplosionType.Fireball, 255)
  explode(ExplosionType.HarmNonMaterial, 255)
  await nextTick(engine)
  lordChaos.type = CreatureType.GreyLord
  await nextTick(engine)
  fluxcagesHidden = true
  await nextTick(engine)
  for (const group of creatures.allGroups.filter((g) => g.mapIndex === party.mapIndex && g.x >= 0 && g !== lordChaos)) creatures.deleteGroup(group, null)
  await nextTick(engine)
  const texts = ctx.textsAtOrigin(party.mapIndex)
  let letter = 'A'
  for (let remaining = texts.length; remaining--; ) {
    const text = texts.find((t) => t[1] === letter)
    if (!text) continue
    ctx.clearMessages()
    // The ordering letter becomes the line feed.
    ctx.printMessage(`\n${text.slice(2)}`)
    await nextTick(engine)
    await delay(TEXT_DELAY_VERTICAL_BLANKS)
    letter = String.fromCharCode(letter.charCodeAt(0) + 1)
  }
  for (let attack = 55; attack <= 255; attack += 40) {
    explode(ExplosionType.HarmNonMaterial, attack)
    await nextTick(engine)
  }
  await delay(END_DELAY_VERTICAL_BLANKS)
  ctx.endgame()
}
