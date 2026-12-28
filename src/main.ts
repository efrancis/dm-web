import { SCREEN_HEIGHT, SCREEN_WIDTH } from './core/constants.ts'
import { startLoop } from './core/loop.ts'
import { TickEngine } from './core/tickEngine.ts'
import { CREATURE_NAMES, CreatureType } from './creatures/creatureInfo.ts'
import { BEHAVIOR_NAMES, Creatures } from './creatures/groups.ts'
import { Command, executeCommand, isStepDisabled } from './dungeon/commands.ts'
import { doorStatus } from './dungeon/doors.ts'
import { DatThingType, datThingList, decodeText, loadDungeon } from './dungeon/DungeonLoader.ts'
import { fluxcagesHidden, fuseAction, fusing } from './dungeon/fuse.ts'
import { Element, MOCK_DUNGEON, MOCK_FLOOR_ITEMS, MOCK_PARTY_START, SquareMask, getLocationAfterLevelChange, getSensors, getSquareAttributes, getSquareType, registerDoorEvents, stepDoors, type DoorContext } from './dungeon/mockMap.ts'
import { Mover } from './dungeon/move.ts'
import { DIRECTION_NAMES, Direction, NO_CHAMPION, relativeSquare } from './dungeon/party.ts'
import { ExplosionType, Projectiles } from './dungeon/projectiles.ts'
import { SensorType, Sensors } from './dungeon/sensors.ts'
import { TORCH_BURN_INTERVAL_MASK, decreaseTorchesLightPower, dungeonViewPaletteIndex, registerLightEvents } from './magic/light.ts'
import { SYMBOL_STEP_NAMES, runeSequenceName } from './magic/runes.ts'
import { getSpellFromSymbols } from './magic/spells.ts'
import { itemName, leaderHandObjectName, setCompassParty } from './items/items.ts'
import { closeChest } from './items/chest.ts'
import { clickOnSlot } from './items/leaderHand.ts'
import { CreatureAttribute, creatureInfo, hasAttribute } from './creatures/creatureInfo.ts'
import { Skill, Slot, getSkillLevel } from './party/champion.ts'
import { type MeleeTargets, registerChampionActionEvents } from './party/championActions.ts'
import { registerPotionEvents } from './party/eating.ts'
import { registerPoisonEvents } from './party/poison.ts'
import { registerPartySpellEvents } from './magic/partySpells.ts'
import { toggleInventory } from './party/partyActions.ts'
import { swapChampions } from './party/reorder.ts'
import type { ExperienceContext } from './party/experience.ts'
import { AttackType, type DeathContext, registerHideDamageEvents, setShieldingParty, applyPendingDamage, damageAllChampions, isTimeEffectsTick, applyTimeEffects, isPartyDead, turnChampionsTowardAttackers } from './party/championTime.ts'
import { createMockParty } from './party/mockParty.ts'
import { PanelCommand, RENAME_CHARACTERS, RenameKey, type ReviveContext, addCandidateChampionToParty, clickInResurrectReincarnatePanel, registerViAltarRebirthEvent } from './party/revive.ts'
import { initSound, playPendingSounds, setSoundOutput } from './audio/sound.ts'
import { WebAudioOutput } from './audio/webAudio.ts'
import { ObjectPool } from './items/objectPool.ts'
import { LayoutOverlay } from './render/layoutOverlay.ts'
import { A36MData } from './data/a36m.ts'
import { VIEWPORT_HEIGHT, VIEWPORT_WIDTH, ViewportA36M } from './render/a36m/viewport.ts'
import { Display } from './render/Display.ts'
import { amigaRgb } from './render/surface.ts'
import { INTERFACE_PALETTE, TEXTS } from './data/tables.ts'
import { drawMinimap } from './render/minimap.ts'
import { ActionArea } from './ui/actionArea.ts'
import { MouseButton, PointerInput } from './ui/input.ts'
import { initRest, isPartyResting, wakeUp } from './party/rest.ts'
import { InventoryView } from './ui/inventory.ts'
import { MessageArea } from './ui/messageArea.ts'
import { MovementArrows } from './ui/movementArrows.ts'
import { SoftwarePointer } from './ui/pointer.ts'
import { SpellArea } from './ui/spellArea.ts'
import { StatusPanel } from './ui/statusPanel.ts'
import { ViewportClicks } from './ui/viewportClicks.ts'
import { Endgame } from './ui/endgame.ts'
import { type SaveContext, checkSavedGame, loadGame } from './save/saveGame.ts'
import { readSavedGame } from './save/storage.ts'
import { Dialog } from './ui/dialog.ts'
import { SaveMenu } from './ui/saveMenu.ts'
import { Entrance } from './ui/entrance.ts'
import { Intro } from './ui/intro.ts'
import { welcomeStarted } from './ui/welcome.ts'
import { audioContext } from './audio/context.ts'
import { importSavedGame } from './save/files.ts'

const display = new Display(document.querySelector<HTMLCanvasElement>('#screen')!)
const hud = document.querySelector<HTMLDivElement>('#debug-hud')!
/**
 * The Amiga 3.6 DUNGEON.DAT, all of its maps. With ?mock in the URL,
 * mockMap.ts's hand-made test levels are played instead (with test
 * creatures and objects); the champions come from the file's mirrors either way.
 */
// The dungeon and the graphics are Amiga 3.6 (public/a36m/, tools/export-a36m.ts).
const [loaded, a36m, introFiles] = await Promise.all([
  loadDungeon(`${import.meta.env.BASE_URL}a36m/Dungeon.DAT`),
  A36MData.load(`${import.meta.env.BASE_URL}a36m/`),
  Intro.loadFiles(`${import.meta.env.BASE_URL}a36m/`),
])
const viewport = new ViewportA36M(a36m)
/** G0348_Bitmap_Screen and G0296_puc_Bitmap_Viewport (shared with the dungeon view renderer). */
const screen = a36m.surface(SCREEN_WIDTH, SCREEN_HEIGHT)
const viewportBitmap = a36m.surface(VIEWPORT_WIDTH, VIEWPORT_HEIGHT, viewport.pixels)
/** C007_ZONE_VIEWPORT, C017_ZONE_LEADER_HAND_OBJECT_NAME. */
const ZONE_VIEWPORT = 7
const ZONE_LEADER_HAND_OBJECT_NAME = 17
const viewportZone = screen.zone(ZONE_VIEWPORT)!
/** The screen's two palettes: G3088 for the top and bottom, the dungeon view's (or G3088) for the rows in between. */
const interfacePalette = amigaRgb(INTERFACE_PALETTE)
const MIDDLE_ROWS = { first: viewportZone.y, last: viewportZone.y + viewportZone.height }
/** C014_OBJECT_NAME_MAXIMUM_LENGTH: F0768 pads the name with spaces. */
const OBJECT_NAME_LENGTH = 14
const COLOR_BLACK = 0
/** C013_ZONE_SPELL_AREA, C011_ZONE_ACTION_AREA. */
const ZONE_SPELL_AREA = 13
const ZONE_ACTION_AREA = 11
/** C009_ZONE_MOVEMENT_ARROWS; C20_GAME_FROZEN. */
const ZONE_MOVEMENT_ARROWS = 9
const TEXT_GAME_FROZEN = 20
const COLOR_CYAN = 4
/** C006_ZONE_VIEWPORT_CENTERED_TEXT, C19_WAKE_UP. */
const ZONE_VIEWPORT_CENTERED_TEXT = 6
const TEXT_WAKE_UP = 19
for (const note of loaded.notes) console.info(`DUNGEON.DAT: ${note}`)
const params = new URLSearchParams(location.search)
const useMockDungeon = params.has('mock')
const dungeon = useMockDungeon ? MOCK_DUNGEON : loaded.dungeon
// The party starts as in the game, with nobody yet (recruit from the Hall of Champions' mirrors);
// ?party starts with the test party instead, for debugging.
const party = createMockParty(loaded.mirrors, useMockDungeon ? MOCK_PARTY_START : loaded.partyStart, !params.has('party'))
const objects = useMockDungeon ? ObjectPool.unlimited() : ObjectPool.fromDungeonDat(loaded.dat)
// The party has already been recruited: F0282 disables each champion's mirror sensor, which empties the mirror.
if (!useMockDungeon) {
  for (const champion of party.champions) {
    const mirror = loaded.mirrors.find((m) => m.portraitIndex === champion.portraitIndex)
    if (!mirror) continue
    for (const sensor of getSensors(dungeon.maps[mirror.mapIndex], mirror.x, mirror.y)) {
      if (sensor.type === SensorType.ChampionPortrait && sensor.data === mirror.portraitIndex) sensor.type = SensorType.Disabled
    }
  }
}
/** G0269_ps_CurrentMap, for everything that happens where the party is. */
const partyMap = () => dungeon.maps[party.mapIndex]

/**
 * The game clock. Each tick (F0002_MAIN_GameLoop_CPSDF): events (creatures act,
 * projectiles fly...), then pending damage, then the time advances and the
 * upkeep runs: doors move a state, champions turn toward whatever hit them
 * (F0390), the movement cooldown counts down, and every 64 ticks the
 * champions eat, drink, rest and regenerate (F0331). The game stops when
 * the party dies, and the endgame begins (F0444).
 */
const engine = new TickEngine({
  afterEvents: () => {
    stepDoors(dungeon, doorContext)
    playPendingSounds()
    applyPendingDamage(death)
  },
  stopped: () => isPartyDead(party),
  afterTimeAdvance: (gameTime) => {
    if (!(gameTime & TORCH_BURN_INTERVAL_MASK)) decreaseTorchesLightPower(party)
    // F0390: no champion can be acting while the party rests.
    if (isPartyResting()) actionArea.clearActingChampion()
    turnChampionsTowardAttackers(party, actionArea.actingChampion)
    if (isTimeEffectsTick(gameTime)) applyTimeEffects(party, gameTime)
    if (party.disabledMovementTicks) party.disabledMovementTicks--
    if (party.projectileDisabledMovementTicks) party.projectileDisabledMovementTicks--
    // F0002: Freeze Life wears off a tick at a time.
    if (party.freezeLifeTicks) party.freezeLifeTicks--
  },
})
initRest(engine)
const projectiles = new Projectiles(dungeon, engine, party)
const messages = new MessageArea(engine, screen, a36m)
registerDoorEvents(engine, dungeon)
registerLightEvents(engine, party)
initSound(party, engine)
// Browsers keep audio suspended until a user gesture.
const soundOutput = new WebAudioOutput(a36m.sounds, audioContext())
setSoundOutput(soundOutput)
for (const type of ['keydown', 'pointerdown'] as const) window.addEventListener(type, () => soundOutput.resume())
registerChampionActionEvents(engine, party)
registerPotionEvents(engine, party)
registerPoisonEvents(engine, party)
registerPartySpellEvents(engine, party)
registerHideDamageEvents(engine, party)
setShieldingParty(party)
setCompassParty(party)

const paletteIndex = () => dungeonViewPaletteIndex(partyMap().difficulty, party)
const experience: ExperienceContext = {
  party,
  gameTime: () => engine.gameTime,
  mapDifficulty: () => partyMap().difficulty,
  messages,
}
const creatures = new Creatures(engine, dungeon, party, projectiles, paletteIndex, experience, objects)
/**
 * F0241: what closing doors hit. Champions take 5 (a Self attack, F0324);
 * BUG0_78's missing parentheses make every door wound the head only.
 */
const DOOR_ATTACK = 5
const WOUND_HEAD = 1 << Slot.Head
const doorContext: DoorContext = {
  party,
  groupAt: (x, y, mapIndex) => creatures.groupAt(x, y, mapIndex),
  doorHit: (group) => creatures.doorHit(group),
  damageParty: () => damageAllChampions(party, DOOR_ATTACK, WOUND_HEAD, AttackType.Self),
}
const sensors = new Sensors({
  dungeon,
  party,
  engine,
  experience,
  objects,
  groupOn: creatures.groupOn,
  printMessage: (color, text) => messages.printMessage(color, text),
  launchProjectile: (thing, mapIndex, x, y, cell, direction, kineticEnergy, attack, stepEnergy) =>
    projectiles.create(typeof thing === 'number' ? (thing as ExplosionType) : thing, mapIndex, x, y, cell, direction, kineticEnergy, attack, stepEnergy, true),
  generateGroup: (type, healthMultiplier, count, direction, mapIndex, x, y) => creatures.generateGroup(type as CreatureType, healthMultiplier, count, direction, mapIndex, x, y),
  addCandidateChampion: (portrait) => addCandidateChampionToParty(revive, portrait),
})
const mover = new Mover({ dungeon, party, engine, sensors, creatures, projectiles })
creatures.mover = mover
projectiles.mover = mover
registerViAltarRebirthEvent({ party, dungeon, engine, projectiles, objects })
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
// F0666_endgame quits the game; here the page reloads, back to the welcome page.
const endgame = new Endgame(a36m, party, input, () => location.reload(), {
  // G0524_B_RestartGameAllowed is cleared once the game is won.
  allowed: () => saveMenu.restartGameAllowed && !party.gameWon,
  restart: () => restartGame(),
})
/** !G0301_B_GameTimeTicking: the game is frozen (C147_COMMAND_FREEZE_GAME) until a click or Esc (C148). */
let gameFrozen = false
/** C147_COMMAND_FREEZE_GAME: time stops, the menus are disabled (F0456, which closes an open chest). */
function freezeGame(): void {
  gameFrozen = true
  closeChest()
  engine.discardQueuedCommands()
}
/** C148_COMMAND_UNFREEZE_GAME: the inputs as before (F0357 discards any typed ahead). */
function unfreezeGame(): void {
  gameFrozen = false
  engine.discardQueuedCommands()
}
// G0451_as_Graphic561_PrimaryMouseInput_FrozenGame: any click unfreezes.
input.addExclusiveMode(() => gameFrozen)
// G0450_as_Graphic561_PrimaryMouseInput_PartyResting: the only input while resting (C146_COMMAND_WAKE_UP).
input.addExclusiveMode(isPartyResting)
// F0446 takes no input while Lord Chaos is fused.
input.addExclusiveMode(() => fusing)
const ZONE_SCREEN = 2
for (const [zone, buttons] of [[ZONE_VIEWPORT, MouseButton.Left], [ZONE_SCREEN, MouseButton.Right]] as const) {
  const z = screen.zone(zone)!
  input.addRegion({ box: { x1: z.x, x2: z.x + z.width - 1, y1: z.y, y2: z.y + z.height - 1 }, buttons, enabled: () => isPartyResting() && !gameFrozen, onPress: wakeUp }, true)
}
{
  const z = screen.zone(ZONE_SCREEN)!
  const box = { x1: z.x, x2: z.x + z.width - 1, y1: z.y, y2: z.y + z.height - 1 }
  for (const buttons of [MouseButton.Left, MouseButton.Right]) input.addRegion({ box, buttons, enabled: () => gameFrozen, onPress: unfreezeGame }, true)
}
// G0447_as_Graphic561_PrimaryMouseInput_Interface's last entry: a left click on the 2 x 2 pixels at the bottom left corner freezes the game.
input.addRegion({ box: { x1: 0, x2: 1, y1: 198, y2: 199 }, buttons: MouseButton.Left, enabled: () => gameStarted && !gameFrozen && !isPartyResting() && !isPartyDead(party), onPress: freezeGame })
const pointer = new SoftwarePointer(a36m)
// Registration order = DM's input priority: primary (status boxes) first,
// then the secondary lists (movement arrows, or the inventory when open).
// A hand in a status box: takes its object, puts the held one there, or swaps them (F0302).
const statusPanel = new StatusPanel(input, screen, a36m, party, (championIndex, slot) => clickOnSlot(party, championIndex, slot))
const spellArea = new SpellArea(input, screen, a36m, { party, engine, projectiles, messages, experience, dungeon, objects, mover })
/** What champions' actions act on (F0407). */
const actionTargets: MeleeTargets = {
  meleeAttack: (championIndex, hitProbability, damageFactor, skillIndex) => creatures.meleeAttack(championIndex, hitProbability, damageFactor, skillIndex),
  frightenGroup: (championIndex, action, x, y) => creatures.frightenGroup(championIndex, action, x, y),
  groupOn: (x, y) => creatures.groupAt(x, y) !== undefined,
  moveParty: (x, y, useRope) => mover.moveParty(x, y, useRope),
  releaseThing: (thingType) => objects.releaseThing(thingType),
  fluxcage: (x, y) => creatures.fluxcageAction(x, y),
  fuse: (x, y) =>
    fuseAction(
      {
        party,
        dungeon,
        engine,
        creatures,
        projectiles,
        mover,
        clearMessages: () => messages.clearAllRows(),
        printMessage: (text) => messages.printMessage(COLOR_WHITE, text),
        // F0446 decodes the texts of square (0, 0) as messages, even invisible ones.
        textsAtOrigin: (mapIndex) =>
          useMockDungeon
            ? []
            : datThingList(loaded.dat, loaded.dat.maps[mapIndex], 0, 0)
                .filter((t) => t.type === DatThingType.Text)
                .map((t) => `\n${decodeText(loaded.dat, t.index, ' ')}`),
        endgame: () => endgame.start(),
      },
      x,
      y,
    ),
}
const actionArea = new ActionArea(input, screen, a36m, engine, dungeon, party, actionTargets, projectiles, experience)
statusPanel.actingChampion = () => actionArea.actingChampion
// Dragging a status box onto another swaps the two champions (not in 3.6).
statusPanel.swapChampions = (a, b) => swapChampions({ party, dungeon, engine, projectiles, championsSwapped: () => actionArea.championsSwapped() }, a, b)
/** F0319: a dead champion's objects and bones fall onto the party's square. */
const death: DeathContext = { party, engine, dungeon, mover, objects, actingChampion: () => actionArea.actingChampion, clearActingChampion: () => actionArea.clearActingChampion() }
const movementEnabled = () => party.inventoryIndex === NO_CHAMPION
const movementArrows = new MovementArrows(input, screen, a36m, runCommand, movementEnabled)
/** The Hall of Champions' mirrors (REVIVE.C). */
const revive: ReviveContext = { party, dungeon, engine, mirrors: loaded.mirrors, messages, clearActingChampion: () => actionArea.clearActingChampion() }
const inventory = new InventoryView(input, screen, viewportBitmap, a36m, party, revive)
const viewportClicks = new ViewportClicks(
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
    layout: a36m.layout,
    objectGrabBoxes: viewport.objectGrabBoxes,
    frontOrnamentBox: () => viewport.frontOrnamentBox,
    frontOrnament: () => viewport.frontOrnament,
    creatureInCell: (x, y, cell) => {
      const group = creatures.groupAt(x, y)
      return !!group && !hasAttribute(creatureInfo(group.type), CreatureAttribute.Levitation) && creatures.creatureOrdinalInCell(group, cell) > 0
    },
  },
  movementEnabled,
)
// G0448's last entry, C083_COMMAND_TOGGLE_INVENTORY_LEADER: the right button anywhere else opens the leader's inventory.
{
  const z = screen.zone(ZONE_SCREEN)!
  const box = { x1: z.x, x2: z.x + z.width - 1, y1: z.y, y2: z.y + z.height - 1 }
  input.addRegion({ box, buttons: MouseButton.Right, enabled: () => gameStarted && movementEnabled() && party.leaderIndex !== NO_CHAMPION, onPress: () => toggleInventory(party, party.leaderIndex) })
}

let showDebug = false
/** F10: Amiga 3.6 layout zones (null until public/a36m/ loads, or if it was never exported). */
let layoutOverlay: LayoutOverlay | null = null
void LayoutOverlay.load().then((overlay) => (layoutOverlay = overlay))

// Development builds expose the game state for automated browser checks.
/** What saving reads and loading overwrites (src/save). */
const saveContext: SaveContext = { dungeon, party, engine, creatures, projectiles, objects }
/** The 3.6 dialog box, which also stops the game while it is open. */
const dialog = new Dialog(a36m, input, screen)
/** Set before restarting the page to start the saved game in the slot (F0435 then F0462). */
const RESUME_KEY = 'dm-web:resume'
const resumeSavedGame = () => {
  sessionStorage.setItem(RESUME_KEY, '1')
  location.reload()
}
const saveMenu = new SaveMenu({ ...saveContext, dialog, quit: () => location.reload(), resumeSavedGame })
inventory.saveGame = () => void saveMenu.open()
inventory.releaseThing = (thingType) => objects.releaseThing(thingType)
projectiles.releaseThing = (thingType) => objects.releaseThing(thingType)
/** DEFS.H texts for loading (F0435, F0462). */
const LoadText = { GameLoaded: 78, CantFindSavedGame: 80, NotTheSameGame: 85, GameDamaged: 86, Loading: 88, Ok: 105, Cancel: 106 } as const
const IMPORT = 'IMPORT'
/** Whether the game has begun (F0462_START_StartGame_CPSEF); until then the entrance or a dialog has the screen. */
let gameStarted = false
/** While F0462's GAME LOADED dialog waits, the interface isn't drawn yet. */
let showingGameLoaded = false

/**
 * Port of F0435_STARTEND_LoadGame for the browser's save slot (the save
 * disk is always in the drive). Without a saved game the player may
 * import one from a file instead. Returns whether a game was loaded.
 */
async function loadSavedGame(): Promise<boolean> {
  let save = await readSavedGame().catch(() => undefined)
  while (!save) {
    const choice = await dialog.ask({ message1: TEXTS[LoadText.CantFindSavedGame], choices: [IMPORT, TEXTS[LoadText.Cancel]] }, 'screen')
    if (choice === 2) return false
    save = (await importSavedGame(dialog, 'screen')) ?? undefined
  }
  if (checkSavedGame(save)) {
    await dialog.ask({ message1: TEXTS[LoadText.GameDamaged], choices: [TEXTS[LoadText.Ok]] }, 'screen')
    return false
  }
  dialog.show({ message2: TEXTS[LoadText.Loading], choices: [] }, 'screen')
  loadGame(saveContext, save)
  saveMenu.gameId = save.gameId
  saveMenu.loadGameTime = saveMenu.lastSaveTime = engine.gameTime
  saveMenu.restartGameAllowed = true
  return true
}

/** Port of F0462_START_StartGame_CPSEF: after loading, GAME LOADED, READY TO PLAY. waits for OK on a black screen. */
async function startGame(loaded: boolean): Promise<void> {
  if (loaded) {
    showingGameLoaded = true
    await dialog.ask({ message2: TEXTS[LoadText.GameLoaded], choices: [TEXTS[LoadText.Ok]] })
    showingGameLoaded = false
  }
  dialog.close()
  gameStarted = true
}

/**
 * RESTART THIS GAME (C215, then F0435 with G0523_B_RestartGameRequested):
 * only the saved game of this very game will do. Returns false (after
 * saying why) if it can't be loaded.
 */
async function restartGame(): Promise<boolean> {
  const save = await readSavedGame().catch(() => undefined)
  const problem = !save ? LoadText.CantFindSavedGame : checkSavedGame(save) ? LoadText.GameDamaged : save.gameId !== saveMenu.gameId ? LoadText.NotTheSameGame : null
  if (problem === null) {
    resumeSavedGame()
    return true
  }
  await dialog.ask({ message1: TEXTS[problem], choices: [TEXTS[LoadText.Ok]] }, 'screen')
  dialog.close()
  return false
}

/** RESUME on the entrance: back to the entrance if nothing was loaded. */
async function resume(): Promise<void> {
  if (await loadSavedGame()) await startGame(true)
  else {
    dialog.close()
    entrance.show()
  }
}

const entrance = new Entrance(a36m, viewport, input, (choice) => void (choice === 'enter' ? startGame(false) : resume()), () => location.reload())
// Its key listener goes before the game's, which it holds back while it plays.
const intro = introFiles && new Intro(a36m, introFiles, input, (samples, period, volume) => soundOutput.startSamples(0, samples, period, volume))
// The page starts with dm-web's welcome page (boot.ts), then as the game does, with the FTL logo and the title,
// then the entrance; or straight in the saved game after a restart or an import; ?mock and ?noentrance
// (automated checks) skip them all. The welcome's button lets the swoosh be heard: sound waits for it.
if (sessionStorage.getItem(RESUME_KEY)) {
  sessionStorage.removeItem(RESUME_KEY)
  void resume()
} else if (useMockDungeon || params.has('noentrance')) {
  void startGame(false)
} else {
  void welcomeStarted()
    .then(() => soundOutput.resume())
    .then(() => (intro ? intro.play(() => entrance.show()) : entrance.show()))
}
if (import.meta.env.DEV) Object.assign(window, { __dm: { party, engine, creatures, viewport, dungeon, loaded, mover, sensors, projectiles, soundOutput, saveContext, actionTargets, endgame } })

/**
 * Single entry point for movement commands, shared by keyboard and mouse.
 * While an inventory is open DM swaps out the movement input lists, so
 * movement is ignored. Commands go through the engine's queue: a step waits
 * there while the party recovers from its last one, or briefly after a
 * throw or spell if it heads the way the projectile flies (F0380), and a turn or a
 * step ends the current tick early; walking into a wall discards the queue.
 */
function runCommand(command: Command): void {
  if (!movementEnabled() || isPartyResting()) return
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

// Movement, as in 3.6 (G0459, with INPUT.C turning the numeric pad into those keys):
//   numpad 7 / Del turn left    8 forward       9 / Help turn right
//   numpad 4 strafe left        5 / 2 back      6 strafe right
// Not in 3.6: Left/Right arrows turn (3.6 strafes), Shift+Left/Right strafe;
// QWEASD (by key position): Q/E turn, W/S move, A/D strafe.
// Mouse: click the arrow panel at the bottom right.
const KEY_COMMANDS: Record<string, Command> = {
  Numpad7: Command.TurnLeft,
  Numpad8: Command.MoveForward,
  Numpad9: Command.TurnRight,
  Numpad4: Command.MoveLeft,
  Numpad5: Command.MoveBackward,
  Numpad2: Command.MoveBackward,
  Numpad6: Command.MoveRight,
  Delete: Command.TurnLeft,
  Help: Command.TurnRight,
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

/** G0458_as_Graphic561_PrimaryKeyboardInput_Interface: F1-F4 toggle the champions' inventories (C007-C010). */
const INVENTORY_KEYS = ['F1', 'F2', 'F3', 'F4']

/** G2046_as_PrimaryKeyboardInput_PanelChampionRename: letters, , . ; : and space type; Backspace erases; Return moves on to the title. */
function renameKeyFor(e: KeyboardEvent): number | undefined {
  if (e.code === 'Backspace') return RenameKey.Backspace
  if (e.code === 'Enter') return RenameKey.Title
  const character = e.code.startsWith('Key') ? e.code.slice(3) : { Comma: ',', Period: '.', Semicolon: e.shiftKey ? ':' : ';', Space: ' ' }[e.code]
  const index = character === undefined ? -1 : RENAME_CHARACTERS.indexOf(character)
  return index < 0 ? undefined : RenameKey.FirstCharacter + index
}

// Ctrl-S / Cmd-S (not in 3.6): quick save to the slot, no dialog, whenever the save menu could open
// and the game is running (not while resting, renaming, in a dialog, at the entrance or after death).
// The browser's own "save page" never opens, and the key goes no further (it would type an S while renaming).
const QUICK_SAVE_MESSAGE = 'GAME SAVED.'
const COLOR_WHITE = 15
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyS' || !(e.ctrlKey || e.metaKey)) return
  e.preventDefault()
  e.stopImmediatePropagation()
  if (e.repeat || !gameStarted || endgame.active || fusing || gameFrozen || entrance.isShown || inventory.isRenaming || isPartyResting() || isPartyDead(party)) return
  void saveMenu.quickSave().then((saved) => {
    if (!saved) return
    messages.printLineFeed()
    messages.printMessage(COLOR_WHITE, QUICK_SAVE_MESSAGE)
  })
})

window.addEventListener('keydown', (e) => {
  if (endgame.active || fusing) return
  if (entrance.isShown) {
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault()
      if (!e.repeat) entrance.pressReturn()
    }
    return
  }
  if (dialog.isOpen) {
    // F0424: with a single choice, Return picks it; nothing else is read.
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault()
      if (!e.repeat) dialog.pressReturn()
    }
    return
  }
  if (inventory.isRenaming) {
    // F0281 reads only its own keys.
    const key = renameKeyFor(e)
    if (key === undefined) return
    e.preventDefault()
    if (!e.repeat) inventory.pressRenameKey(key)
    return
  }
  if (gameFrozen) {
    // G0461_as_Graphic561_PrimaryKeyboardInput_FrozenGame: only Esc, which unfreezes.
    if (e.code === 'Escape') {
      e.preventDefault()
      if (!e.repeat) unfreezeGame()
    }
    return
  }
  // C147_COMMAND_FREEZE_GAME: Esc, in 3.6 while playing or resting. Here (not in 3.6) Esc wakes a
  // resting party and closes an open inventory (a candidate's as the panel's Cancel does);
  // it freezes only from the dungeon view.
  if (e.code === 'Escape') {
    e.preventDefault()
    if (e.repeat || !gameStarted || isPartyDead(party)) return
    if (isPartyResting()) wakeUp()
    else if (party.candidateIndex !== NO_CHAMPION) clickInResurrectReincarnatePanel(revive, PanelCommand.Cancel)
    else if (party.inventoryIndex !== NO_CHAMPION) toggleInventory(party, party.inventoryIndex)
    else freezeGame()
    return
  }
  if (isPartyResting()) {
    // G0460_as_Graphic561_PrimaryKeyboardInput_PartyResting: Return wakes the party.
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault()
      if (!e.repeat) wakeUp()
    }
    return
  }
  const command = commandFor(e)
  const inventoryKey = INVENTORY_KEYS.indexOf(e.code)
  if (command === undefined && inventoryKey === -1) return
  e.preventDefault()
  // The 3.6 keyboard handler ignores the keyboard's auto-repeat.
  if (e.repeat) return
  if (command !== undefined) runCommand(command)
  // C007-C010 are ignored while a candidate is on trial.
  else if (inventoryKey < party.champions.length && party.candidateIndex === NO_CHAMPION) toggleInventory(party, inventoryKey)
})

// Debug keys: F8 = debug overlay (minimap, HUD), F6 = integer scaling, F7 = square / 4:3 CRT pixels,
// F9 = dark / always-lit level,
// F10 = Amiga 3.6 layout overlay (off / UI boxes / walls / viewport points).
window.addEventListener('keydown', (e) => {
  switch (e.code) {
    case 'F8':
      showDebug = !showDebug
      break
    case 'F6':
      display.options.integerScale = !display.options.integerScale
      display.resize()
      break
    case 'F7':
      display.options.pixelAspect = display.options.pixelAspect === 1 ? 1.2 : 1
      display.resize()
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
// DM's would. When the whole party is dead the clock stops (G0303_B_PartyDead)
// and the endgame takes over.
startLoop((dtMs) => {
  const now = performance.now()
  const ctx = display.ctx
  if (intro?.isShown) {
    intro.frame(dtMs)
    intro.draw(ctx)
    display.present()
    return
  }
  if (entrance.isShown) {
    entrance.frame(dtMs)
    entrance.draw(ctx)
    pointer.draw(ctx, input.position, party)
    display.present()
    return
  }
  if ((!gameStarted && !showingGameLoaded) || endgame.restarting) {
    // F0435's dialogs, centered on a black screen (dialog set 1).
    screen.pixels.fill(COLOR_BLACK)
    if (dialog.isOpen) screen.blit(dialog.bitmap, { ...dialog.origin(screen), width: dialog.bitmap.width, height: dialog.bitmap.height })
    screen.present(ctx, interfacePalette)
    pointer.draw(ctx, input.position, party)
    display.present()
    return
  }
  // F0281's rename loop and the dialogs (F0424) hold the game.
  if (gameStarted && !gameFrozen && !isPartyDead(party) && !inventory.isRenaming && !dialog.isOpen) engine.frame(dtMs)
  if (isPartyDead(party)) endgame.start()
  endgame.frame(dtMs)
  if (endgame.ownsScreen) {
    endgame.draw(ctx)
    if (endgame.showsPointer) pointer.draw(ctx, input.position, party)
    display.present()
    return
  }
  const map = partyMap()
  const onMap = <T extends { mapIndex: number }>(things: readonly T[]) => things.filter((t) => t.mapIndex === map.index)
  screen.pixels.fill(0)

  // The viewport bitmap holds the inventory or the dungeon view (F0097 picks the middle rows' palette accordingly).
  if (dialog.isOpen && dialog.isInViewport) viewportBitmap.blit(dialog.bitmap, { x: 0, y: 0, width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT })
  else if (gameFrozen) {
    // C147: the viewport black, GAME FROZEN in the middle.
    viewportBitmap.pixels.fill(COLOR_BLACK)
    viewportBitmap.printZone(ZONE_VIEWPORT_CENTERED_TEXT, COLOR_CYAN, COLOR_BLACK, TEXTS[TEXT_GAME_FROZEN])
  } else if (inventory.isOpen) inventory.draw()
  else if (isPartyResting()) {
    // F0379_COMMAND_DrawRestScreen.
    viewportBitmap.pixels.fill(COLOR_BLACK)
    viewportBitmap.printZone(ZONE_VIEWPORT_CENTERED_TEXT, COLOR_CYAN, COLOR_BLACK, TEXTS[TEXT_WAKE_UP])
  } else {
    // F0112: an open pit in the square of the level above.
    const ceilingPitAt = (x: number, y: number) => {
      const above = getLocationAfterLevelChange(dungeon, map.index, -1, x, y)
      if (!above) return false
      const aboveMap = dungeon.maps[above.mapIndex]
      return getSquareType(aboveMap, above.x, above.y) === Element.Pit && (getSquareAttributes(aboveMap, above.x, above.y) & SquareMask.PitOpen) !== 0
    }
    viewport.draw(map, party, {
      paletteIndex: paletteIndex(),
      gameTime: engine.gameTime,
      ceilingPitAt,
      floorItemsAt: (x, y) => map.floorItems.at(x, y),
      groupAt: (x, y) => creatures.groupAt(x, y),
      creatureOrdinalInCell: (group, cell) => creatures.creatureOrdinalInCell(group, cell),
      projectiles: onMap(projectiles.projectiles),
      // G0077_B_DoNotDrawFluxcagesDuringEndgame.
      explosions: onMap(projectiles.explosions).filter((e) => !fluxcagesHidden || e.type !== ExplosionType.Fluxcage),
    })
  }
  screen.blit(viewportBitmap, viewportZone)
  statusPanel.draw()
  spellArea.draw(now)
  actionArea.draw(now)
  // F0456_START_DrawDisabledMenus while a candidate is on trial (until F0282 ends) or the party rests.
  // F0433 draws them disabled while saving.
  if (party.candidateIndex !== NO_CHAMPION || inventory.isRenaming || isPartyResting() || dialog.isOpen || gameFrozen) {
    screen.shade(screen.zone(ZONE_SPELL_AREA), COLOR_BLACK)
    screen.shade(screen.zone(ZONE_ACTION_AREA), COLOR_BLACK)
  }
  movementArrows.draw(now)
  // F0456 also disables the movement arrows (unless the inventory hides them).
  if (gameFrozen && !inventory.isOpen) screen.shade(screen.zone(ZONE_MOVEMENT_ARROWS), COLOR_BLACK)
  messages.draw()
  statusPanel.drawDraggedBox()
  // F0034_OBJECT_DrawLeaderHandObjectName (hidden while the eye examines it).
  if (party.leaderHandObject && !inventory.examiningHeldObject) {
    screen.printZone(ZONE_LEADER_HAND_OBJECT_NAME, COLOR_CYAN, COLOR_BLACK, leaderHandObjectName(party.leaderHandObject, party.champions.map((c) => c.name)).padEnd(OBJECT_NAME_LENGTH))
  }

  if (showingGameLoaded) {
    // F0462 draws the interface only after GAME LOADED's OK.
    screen.pixels.fill(COLOR_BLACK)
    screen.blit(viewportBitmap, viewportZone)
  }
  // During the endgame's fade to black (F0436) both palettes fade.
  const topAndBottomPalette = endgame.gamePalette(interfacePalette)
  screen.present(ctx, topAndBottomPalette, 0, MIDDLE_ROWS.first)
  screen.present(ctx, endgame.gamePalette(inventory.isOpen || dialog.isOpen ? interfacePalette : viewport.palette(paletteIndex())), MIDDLE_ROWS.first, MIDDLE_ROWS.last)
  screen.present(ctx, topAndBottomPalette, MIDDLE_ROWS.last)
  if (showDebug && !inventory.isOpen) drawMinimap(ctx, map, party, onMap(projectiles.projectiles), onMap(projectiles.explosions), creatures.groups)
  layoutOverlay?.draw(ctx)
  // F0355 closes an open chest with the inventory.
  if (!inventory.isOpen) closeChest()
  // F0444 hides the mouse pointer (M522), and so does a hand pressing a wall that isn't there (F0664).
  if (!endgame.active && !viewportClicks.isPressingImaginaryWall) {
    statusPanel.updateCarriedChampion(input.position)
    pointer.draw(ctx, input.position, party, statusPanel.carriedChampionIcon)
  }

  display.present()
  updateHud()
})

function updateHud(): void {
  hud.hidden = !showDebug
  if (!showDebug) return
  const pos = input.position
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
    `a36m    ${layoutOverlay ? `${layoutOverlay.mode}  [F10]` : 'not exported (npm run export-a36m)'}`,
    ...(layoutOverlay && pos ? layoutOverlay.zonesAt(pos.x, pos.y).slice(0, 4).map((z) => `  zone ${z}`) : []),
    `dungeon ${useMockDungeon ? 'mock test levels (?mock)' : `DUNGEON.DAT, ${dungeon.maps.length} of ${loaded.dat.maps.length} maps, ${loaded.mirrors.length} mirrors`}`,
    `party   level ${partyMap().level} (map ${party.mapIndex})  ${party.x},${party.y} ${DIRECTION_NAMES[party.direction]}`,
    `leader  ${party.champions[party.leaderIndex]?.name ?? '-'}`,
    `invent  ${party.champions[party.inventoryIndex]?.name ?? 'closed'}   hand ${party.leaderHandObject ? itemName(party.leaderHandObject) : '-'}`,
    `caster  ${caster ? `${caster.name} ${caster.currentMana}/${caster.maximumMana} mana, next: ${SYMBOL_STEP_NAMES[caster.symbolStep]}` : '-'}`,
    `runes   ${caster?.symbols.length ? `${runeSequenceName(caster.symbols)} = ${spell ? spell.name : 'meaningless'}` : '-'}`,
    `clock   tick ${engine.gameTime} (${engine.tickMs.toFixed(0)} ms idle${isPartyResting() ? ', resting' : ''})  ${engine.timeline.eventCount} events  queue ${engine.queuedCommandCount}  step cooldown ${party.disabledMovementTicks}  projectile lock ${party.projectileDisabledMovementTicks}`,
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
    `doors   ${[...partyMap().doors].map(([k, d]) => `${k}:${doorStatus(d)} ${d.closed.toFixed(2)}`).join('  ')}`,
    `move    QWEASD / arrows / numpad 4-9 / click pad`,
    `[F8] toggle debug`,
  ].join('\n')
}
