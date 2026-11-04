import './style.css'
import { SCREEN_HEIGHT, SCREEN_WIDTH } from './core/constants.ts'
import { startLoop } from './core/loop.ts'
import { TICK_MS, TickEngine } from './core/tickEngine.ts'
import { CREATURE_NAMES, CreatureType } from './creatures/creatureInfo.ts'
import { BEHAVIOR_NAMES, Creatures } from './creatures/groups.ts'
import { Command, executeCommand, isStepDisabled } from './dungeon/commands.ts'
import { doorStatus } from './dungeon/doors.ts'
import { loadGraphics } from './data/graphics.ts'
import { loadDungeon } from './dungeon/DungeonLoader.ts'
import { Element, MOCK_DUNGEON, MOCK_FLOOR_ITEMS, MOCK_PARTY_START, SquareMask, getLocationAfterLevelChange, getSensors, getSquareAttributes, getSquareType, registerDoorEvents, stepDoors } from './dungeon/mockMap.ts'
import { Mover } from './dungeon/move.ts'
import { DIRECTION_NAMES, Direction, NO_CHAMPION, relativeSquare } from './dungeon/party.ts'
import { Projectiles } from './dungeon/projectiles.ts'
import { SensorType, Sensors } from './dungeon/sensors.ts'
import { dungeonViewPaletteIndex, registerLightEvents } from './magic/light.ts'
import { SYMBOL_STEP_NAMES, runeSequenceName } from './magic/runes.ts'
import { getSpellFromSymbols } from './magic/spells.ts'
import { itemName } from './items/items.ts'
import { clickOnSlot } from './items/leaderHand.ts'
import { drawText } from './render/text.ts'
import { CreatureAttribute, creatureInfo, hasAttribute } from './creatures/creatureInfo.ts'
import { Skill, Slot, getSkillLevel } from './party/champion.ts'
import { registerChampionActionEvents } from './party/championActions.ts'
import type { ExperienceContext } from './party/experience.ts'
import { TIME_EFFECTS_INTERVAL_TICKS, applyPendingDamage, applyTimeEffects, isPartyDead, turnChampionsTowardAttackers } from './party/championTime.ts'
import { MOCK_TORCH_LIGHT_POWERS, createMockParty } from './party/mockParty.ts'
import { drawZoneOutlines } from './render/debug.ts'
import { LayoutOverlay } from './render/layoutOverlay.ts'
import { A36MData } from './data/a36m.ts'
import { ViewportA36M } from './render/a36m/viewport.ts'
import { mapPalette } from './render/dungeonPalette.ts'
import { Display } from './render/Display.ts'
import { drawMinimap } from './render/minimap.ts'
import { Renderer } from './render/Renderer.ts'
import { ActionArea } from './ui/actionArea.ts'
import { PointerInput } from './ui/input.ts'
import { InventoryView } from './ui/inventory.ts'
import { validateLayout, zoneAt } from './ui/layout.ts'
import { MessageArea } from './ui/messageArea.ts'
import { MovementArrows } from './ui/movementArrows.ts'
import { SoftwarePointer } from './ui/pointer.ts'
import { FONT_RUNE_GLYPHS, VECTOR_RUNE_GLYPHS } from './ui/runeGlyphs.ts'
import { SpellArea } from './ui/spellArea.ts'
import { StatusPanel } from './ui/statusPanel.ts'
import { ViewportClicks } from './ui/viewportClicks.ts'

validateLayout()

const display = new Display(document.querySelector<HTMLCanvasElement>('#screen')!)
const hud = document.querySelector<HTMLDivElement>('#debug-hud')!
const renderer = new Renderer()
/**
 * The original DUNGEON.DAT, of which the first two maps are loaded: level
 * 0 (the entrance and the Hall of Champions) and level 1. With ?mock in the
 * URL, mockMap.ts's hand-made test levels are played instead (with test
 * creatures and objects); the champions come from the file's mirrors either way.
 */
const LOADED_MAP_COUNT = 2
// Every bitmap comes from the PNGs tools/dump-sprites.ts writes to public/assets/.
const [loaded] = await Promise.all([loadDungeon(`${import.meta.env.BASE_URL}dungeon.dat`, LOADED_MAP_COUNT), loadGraphics(`${import.meta.env.BASE_URL}assets/`)])
for (const note of loaded.notes) console.info(`DUNGEON.DAT: ${note}`)
const useMockDungeon = new URLSearchParams(location.search).has('mock')
const dungeon = useMockDungeon ? MOCK_DUNGEON : loaded.dungeon
const party = createMockParty(loaded.mirrors, useMockDungeon ? MOCK_PARTY_START : loaded.partyStart)
// The party has already been recruited: F282 disables each champion's mirror sensor, which empties the mirror.
if (!useMockDungeon) {
  for (const champion of party.champions) {
    const mirror = loaded.mirrors.find((m) => m.portraitIndex === champion.portraitIndex)
    if (!mirror) continue
    for (const sensor of getSensors(dungeon.maps[mirror.mapIndex], mirror.x, mirror.y)) {
      if (sensor.type === SensorType.ChampionPortrait && sensor.data === mirror.portraitIndex) sensor.type = SensorType.Disabled
    }
  }
}
/** G269_ps_CurrentMap, for everything that happens where the party is. */
const partyMap = () => dungeon.maps[party.mapIndex]

/**
 * The game clock. Each tick (F002_MAIN_GameLoop): events (creatures act,
 * projectiles fly...), then pending damage, then the time advances and the
 * upkeep runs: doors move a state, champions turn toward whatever hit them
 * (F390), the movement cooldown counts down, and every 64 ticks the
 * champions eat, drink, rest and regenerate (F331). The game stops when
 * the party dies.
 */
const engine = new TickEngine({
  afterEvents: () => {
    stepDoors(dungeon, party)
    applyPendingDamage(party)
  },
  afterTimeAdvance: (gameTime) => {
    turnChampionsTowardAttackers(party, actionArea.actingChampion)
    if (!(gameTime & (TIME_EFFECTS_INTERVAL_TICKS - 1))) applyTimeEffects(party, gameTime)
    if (party.disabledMovementTicks) party.disabledMovementTicks--
    if (party.projectileDisabledMovementTicks) party.projectileDisabledMovementTicks--
  },
})
const projectiles = new Projectiles(dungeon, engine, party)
const messages = new MessageArea(engine)
registerDoorEvents(engine, dungeon)
registerLightEvents(engine, party)
registerChampionActionEvents(engine, party)

/** F096: each map's dungeon view colours, with its creatures' replacement colours. */
const mapPalettes = dungeon.maps.map((map) => mapPalette(map.creatureTypes))
const paletteIndex = () => dungeonViewPaletteIndex(partyMap().difficulty, MOCK_TORCH_LIGHT_POWERS, party.magicalLightAmount)
const experience: ExperienceContext = {
  party,
  gameTime: () => engine.gameTime,
  mapDifficulty: () => partyMap().difficulty,
  messages,
}
const creatures = new Creatures(engine, dungeon, party, projectiles, paletteIndex, experience)
const sensors = new Sensors({ dungeon, party, engine, experience, groupOn: creatures.groupOn })
const mover = new Mover({ dungeon, party, engine, sensors, creatures, projectiles })
creatures.mover = mover
projectiles.mover = mover
if (useMockDungeon) {
  // Test creatures: two Mummies down the west corridor, a Trolin and a
  // Screamer in the hall, a Skeleton in the south-east room; a Mummy downstairs.
  creatures.spawn(CreatureType.Mummy, 2, 1, 4, Direction.North, partyMap().difficulty)
  creatures.spawn(CreatureType.Trolin, 1, 6, 3, Direction.West, partyMap().difficulty)
  creatures.spawn(CreatureType.Screamer, 1, 5, 4, Direction.North, partyMap().difficulty)
  creatures.spawn(CreatureType.Skeleton, 1, 7, 7, Direction.West, partyMap().difficulty)
  creatures.spawn(CreatureType.Mummy, 1, 6, 4, Direction.West, dungeon.maps[1].difficulty, 1)
  // Test objects, as they lie in the dungeon at the start (no sensors involved).
  for (const [mapIndex, x, y, cell, item] of MOCK_FLOOR_ITEMS) dungeon.maps[mapIndex].floorItems.add(x, y, cell, item)
} else {
  // The dungeon's creatures (objects are already on the maps).
  for (const group of loaded.groups) creatures.place(group)
}

const input = new PointerInput(display)
const pointer = new SoftwarePointer()
// Registration order = DM's input priority: primary (status boxes) first,
// then the secondary lists (movement arrows, or the inventory when open).
// A hand in a status box: takes its object, puts the held one there, or swaps them (F302).
const statusPanel = new StatusPanel(input, party, (championIndex, slot) => clickOnSlot(party, championIndex, slot))
const spellArea = new SpellArea(input, { party, engine, projectiles, messages, experience })
const actionArea = new ActionArea(input, engine, dungeon, party, creatures, projectiles, experience)
const movementEnabled = () => party.inventoryIndex === NO_CHAMPION
const movementArrows = new MovementArrows(input, runCommand, movementEnabled)
const inventory = new InventoryView(input, party)
new ViewportClicks(
  input,
  dungeon,
  party,
  {
    party,
    engine,
    projectiles,
    experience,
    mover,
    sensors,
    objectGrabBoxes: renderer.objectGrabBoxes,
    frontOrnamentBox: () => (viewportA36M ? viewportA36M.frontOrnamentBox : renderer.frontOrnamentBox),
    creatureInCell: (x, y, cell) => {
      const group = creatures.groupAt(x, y)
      return !!group && !hasAttribute(creatureInfo(group.type), CreatureAttribute.Levitation) && creatures.creatureOrdinalInCell(group, cell) > 0
    },
  },
  movementEnabled,
)

let showDebug = false
/** F10: Amiga 3.6 layout zones (null until public/a36m/ loads, or if it was never exported). */
let layoutOverlay: LayoutOverlay | null = null
void LayoutOverlay.load().then((overlay) => (layoutOverlay = overlay))
/** ?a36m: draw the dungeon view with the Amiga 3.6 renderer (work in progress: floor, ceiling and walls only). */
const useA36M = new URLSearchParams(location.search).has('a36m')
let viewportA36M: ViewportA36M | null = null
// It fills the same pile boxes the click handler reads from the ST renderer.
if (useA36M) void A36MData.load().then((data) => (viewportA36M = data && new ViewportA36M(data, renderer.objectGrabBoxes)))

// Development builds expose the game state for automated browser checks.
if (import.meta.env.DEV) Object.assign(window, { __dm: { party, engine, creatures, renderer, dungeon, loaded, mover, sensors, projectiles } })

/**
 * Single entry point for movement commands, shared by keyboard and mouse.
 * While an inventory is open DM swaps out the movement input lists, so
 * movement is ignored. Commands go through the engine's queue: a step waits
 * there while the party recovers from its last one, or briefly after a
 * throw or spell if it heads the way the projectile flies (F380), and a turn or a
 * step ends the current tick early; walking into a wall discards the queue.
 */
function runCommand(command: Command): void {
  if (!movementEnabled()) return
  engine.enqueue({
    isBlocked: () => isStepDisabled(party, command),
    run: () => {
      movementArrows.flash(command, performance.now())
      if (executeCommand(partyMap(), party, command, mover, creatures) === 'blocked') {
        engine.discardQueuedCommands()
        return false
      }
      return true
    },
  })
}

// Movement, DM keypad layout:  7 turn left  8 forward  9 turn right
//                              4 strafe L   5 back     6 strafe R
// Arrows also work: Up/Down move, Left/Right turn, Shift+Left/Right strafe.
// QWEASD (by key position): Q/E turn, W/S move, A/D strafe.
// Mouse: click the arrow panel at the bottom right.
const KEY_COMMANDS: Record<string, Command> = {
  Numpad7: Command.TurnLeft,
  Numpad8: Command.MoveForward,
  Numpad9: Command.TurnRight,
  Numpad4: Command.MoveLeft,
  Numpad5: Command.MoveBackward,
  Numpad6: Command.MoveRight,
  ArrowUp: Command.MoveForward,
  ArrowDown: Command.MoveBackward,
  KeyQ: Command.TurnLeft,
  KeyW: Command.MoveForward,
  KeyE: Command.TurnRight,
  KeyA: Command.MoveLeft,
  KeyS: Command.MoveBackward,
  KeyD: Command.MoveRight,
}

function commandFor(e: KeyboardEvent): Command | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined
  if (e.code === 'ArrowLeft') return e.shiftKey ? Command.MoveLeft : Command.TurnLeft
  if (e.code === 'ArrowRight') return e.shiftKey ? Command.MoveRight : Command.TurnRight
  return KEY_COMMANDS[e.code]
}

window.addEventListener('keydown', (e) => {
  const command = commandFor(e)
  if (command !== undefined) {
    e.preventDefault()
    runCommand(command)
  }
})

// Debug keys: F1 = debug overlay (minimap, zone outlines, HUD), F2 = wireframe walls,
// F3 = original wall bitmaps / flat-shaded polygons, F4 = striped flat floor/ceiling,
// F5 = smooth / DM-stepped doors, F6 = integer scaling, F7 = square / 4:3 CRT pixels,
// F8 = vector / font rune glyphs, F9 = dark / always-lit level,
// F10 = Amiga 3.6 layout overlay (off / UI boxes / walls / viewport points).
window.addEventListener('keydown', (e) => {
  switch (e.code) {
    case 'F1':
      showDebug = !showDebug
      break
    case 'F2':
      renderer.options.wireframe = !renderer.options.wireframe
      break
    case 'F3':
      renderer.options.wallBitmaps = !renderer.options.wallBitmaps
      break
    case 'F4':
      renderer.options.stripedFloor = !renderer.options.stripedFloor
      break
    case 'F5':
      renderer.options.doorMotion = renderer.options.doorMotion === 'smooth' ? 'dm' : 'smooth'
      break
    case 'F6':
      display.options.integerScale = !display.options.integerScale
      display.resize()
      break
    case 'F7':
      display.options.pixelAspect = display.options.pixelAspect === 1 ? 1.2 : 1
      display.resize()
      break
    case 'F8':
      spellArea.glyphs = spellArea.glyphs === VECTOR_RUNE_GLYPHS ? FONT_RUNE_GLYPHS : VECTOR_RUNE_GLYPHS
      break
    case 'F9':
      partyMap().difficulty = partyMap().difficulty ? 0 : 1
      break
    case 'F10':
      layoutOverlay?.cycle()
      break
    default:
      return
  }
  // Keep the browser's own F-key actions (help, find, reload...) from firing.
  e.preventDefault()
})

// The render loop runs every display frame; the game clock only ticks when
// DM's would. When the whole party is dead the clock stops (G303_B_PartyDead).
startLoop((dtMs) => {
  const now = performance.now()
  if (!isPartyDead(party)) engine.frame(dtMs)
  const ctx = display.ctx
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT)

  if (inventory.isOpen) inventory.draw(ctx)
  else {
    const map = partyMap()
    const onMap = <T extends { mapIndex: number }>(things: readonly T[]) => things.filter((t) => t.mapIndex === map.index)
    // F112: an open pit in the square of the level above.
    const ceilingPitAt = (x: number, y: number) => {
      const above = getLocationAfterLevelChange(dungeon, map.index, -1, x, y)
      if (!above) return false
      const aboveMap = dungeon.maps[above.mapIndex]
      return getSquareType(aboveMap, above.x, above.y) === Element.Pit && (getSquareAttributes(aboveMap, above.x, above.y) & SquareMask.PitOpen) !== 0
    }
    if (viewportA36M) {
      viewportA36M.draw(ctx, map, party, {
        paletteIndex: paletteIndex(),
        gameTime: engine.gameTime,
        ceilingPitAt,
        floorItemsAt: (x, y) => map.floorItems.at(x, y),
        groupAt: (x, y) => creatures.groupAt(x, y),
        creatureOrdinalInCell: (group, cell) => creatures.creatureOrdinalInCell(group, cell),
        projectiles: onMap(projectiles.projectiles),
        explosions: onMap(projectiles.explosions),
      })
    } else renderer.draw(ctx, map, party, {
      projectiles: onMap(projectiles.projectiles),
      explosions: onMap(projectiles.explosions),
      paletteIndex: paletteIndex(),
      tickProgress: engine.tickProgress,
      groupAt: (x, y) => creatures.groupAt(x, y),
      floorItemsAt: (x, y) => map.floorItems.at(x, y),
      palette: mapPalettes[map.index],
      ceilingPitAt,
      gameTime: engine.gameTime,
    })
    if (showDebug) drawMinimap(ctx, map, party, onMap(projectiles.projectiles), onMap(projectiles.explosions), creatures.groups)
  }
  statusPanel.draw(ctx)
  spellArea.draw(ctx, now)
  actionArea.draw(ctx, now)
  movementArrows.draw(ctx, now)
  messages.draw(ctx)
  // F034_OBJECT_DrawLeaderHandObjectName (hidden while the eye examines it).
  if (party.leaderHandObject && !inventory.examiningHeldObject) {
    drawText(ctx, 233, 37, 4, 0, itemName(party.leaderHandObject).padEnd(14))
  }

  if (showDebug) drawZoneOutlines(ctx)
  layoutOverlay?.draw(ctx)
  pointer.draw(ctx, input.position, party)

  display.present()
  updateHud()
})

function updateHud(): void {
  hud.hidden = !showDebug
  if (!showDebug) return
  const pos = input.position
  const zone = pos && zoneAt(pos.x, pos.y)
  const { integerScale, pixelAspect } = display.options
  const caster = party.champions[party.magicCasterIndex]
  const spell = caster && getSpellFromSymbols(caster.symbols)
  const ahead = relativeSquare(party.direction, 1, 0, party.x, party.y)
  const nearbyItems = [...partyMap().floorItems.all()].filter((f) => (f.x === party.x && f.y === party.y) || (f.x === ahead.x && f.y === ahead.y))
  hud.textContent = [
    `screen  ${SCREEN_WIDTH}x${SCREEN_HEIGHT}`,
    `css     ${display.element.style.width} x ${display.element.style.height}`,
    `scale   ${integerScale ? 'integer' : 'fit'}  [F6]`,
    `aspect  ${pixelAspect === 1 ? 'square px' : '4:3 CRT'}  [F7]`,
    `mouse   ${pos ? `${pos.x},${pos.y}` : '-'}`,
    `zone    ${zone ? zone.id : '-'}`,
    `a36m    ${layoutOverlay ? `${layoutOverlay.mode}  [F10]` : 'not exported (npm run export-a36m)'}`,
    ...(layoutOverlay && pos ? layoutOverlay.zonesAt(pos.x, pos.y).slice(0, 4).map((z) => `  zone ${z}`) : []),
    `dungeon ${useMockDungeon ? 'mock test levels (?mock)' : `DUNGEON.DAT, ${dungeon.maps.length} of ${loaded.dat.maps.length} maps, ${loaded.mirrors.length} mirrors`}`,
    `party   level ${partyMap().level} (map ${party.mapIndex})  ${party.x},${party.y} ${DIRECTION_NAMES[party.direction]}`,
    `leader  ${party.champions[party.leaderIndex]?.name ?? '-'}`,
    `invent  ${party.champions[party.inventoryIndex]?.name ?? 'closed'}   hand ${party.leaderHandObject ? itemName(party.leaderHandObject) : '-'}`,
    `caster  ${caster ? `${caster.name} ${caster.currentMana}/${caster.maximumMana} mana, next: ${SYMBOL_STEP_NAMES[caster.symbolStep]}` : '-'}`,
    `runes   ${caster?.symbols.length ? `${runeSequenceName(caster.symbols)} = ${spell ? spell.name : 'meaningless'}` : '-'}`,
    `glyphs  ${spellArea.glyphs.name}  [F8]`,
    `clock   tick ${engine.gameTime} (${TICK_MS.toFixed(0)} ms idle)  ${engine.timeline.eventCount} events  queue ${engine.queuedCommandCount}  step cooldown ${party.disabledMovementTicks}  projectile lock ${party.projectileDisabledMovementTicks}`,
    ...party.champions.map(
      (c) =>
        `  ${c.name.padEnd(7)} ${(c.slots[Slot.ActionHand] ? itemName(c.slots[Slot.ActionHand]!) : 'bare hands').padEnd(13)} lvl F${getSkillLevel(c, Skill.Fighter)} N${getSkillLevel(c, Skill.Ninja)} P${getSkillLevel(c, Skill.Priest)} W${getSkillLevel(c, Skill.Wizard)} hp ${c.currentHealth}/${c.maximumHealth} st ${Math.trunc(c.currentStamina / 10)}/${Math.trunc(c.maximumStamina / 10)} mp ${c.currentMana}/${c.maximumMana} food ${c.food} water ${c.water}${c.actionDisabled ? `  action off until ${c.enableActionEvent?.tickToExecute}` : ''}`,
    ),
    `floor   ${nearbyItems.map((f) => `${itemName(f.item)}@${f.x},${f.y}`).join(', ') || '-'}  (here and ahead)`,
    `light   ${partyMap().difficulty ? 'dark level' : 'always lit'}  [F9]  magic ${party.magicalLightAmount}  palette ${paletteIndex()}`,
    `spells  ${projectiles.projectiles.length} projectiles, ${projectiles.explosions.length} explosions`,
    ...creatures.groups.map(
      (g) =>
        `  ${CREATURE_NAMES[g.type].padEnd(8)} at ${g.x},${g.y} ${BEHAVIOR_NAMES[g.behavior].padEnd(8)} hp ${g.creatures.map((c) => c.health).join('/')}${g.centered ? ' centred' : ` cells ${g.creatures.map((c) => c.cell).join('/')}`} facing ${g.creatures.map((c) => 'NESW'[c.direction]).join('')}`,
    ),
    `walls   ${renderer.options.wireframe ? 'wireframe' : renderer.options.wallBitmaps ? 'original bitmaps' : 'flat-shaded'}  [F3] [F2]`,
    `floor   ${renderer.options.stripedFloor ? 'striped' : 'plain'}  [F4]`,
    `doors   ${renderer.options.doorMotion}  [F5]  ${[...partyMap().doors].map(([k, d]) => `${k}:${doorStatus(d)} ${d.closed.toFixed(2)}`).join('  ')}`,
    `move    QWEASD / arrows / numpad 4-9 / click pad`,
    `[F1] toggle debug`,
  ].join('\n')
}
