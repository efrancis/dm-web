import { TEXTS } from '../data/tables.ts'
import { type SaveContext, type SavedGame, checkSavedGame, saveGame } from '../save/saveGame.ts'
import { writeSavedGame } from '../save/storage.ts'
import type { Dialog } from './dialog.ts'

/**
 * Port of F0433_STARTEND_ProcessCommand140_SaveGame_CPSCDF, the disk icon
 * in the inventory, for a browser. Its dialog offers SAVE, QUIT, FORMAT
 * FLOPPY and CANCEL; here SAVE writes to the browser's save slot (and
 * keeps playing, as 3.6's Save does), QUIT ends the game without saving
 * (asking first if it hasn't been saved lately), and in place of FORMAT
 * FLOPPY, which also opens a menu of its own and comes back, EXPORT/IMPORT
 * writes the game to a file or loads one.
 */

/** DEFS.H texts. */
const Text = {
  NotTheSameGame: 85,
  GameDamaged: 86,
  UnableToSave: 81,
  Saving: 87,
  NotSavedOkToQuit: 93,
  Save: 102,
  Quit: 103,
  Ok: 105,
  Cancel: 106,
} as const
/** F0433 asks before quitting if neither loading nor saving happened in the last 100 ticks. */
const UNSAVED_TICKS = 100
const EXPORT_IMPORT = 'EXPORT/IMPORT'
const EXPORT = 'EXPORT'
const IMPORT = 'IMPORT'
/** The extension of exported saved games. */
const FILE_EXTENSION = '.dm'

export interface SaveMenuContext extends SaveContext {
  readonly dialog: Dialog
  /** End the game (back to the entrance). */
  readonly quit: () => void
  /** Start the saved game now in the slot (it was just imported). */
  readonly resumeSavedGame: () => void
}

export class SaveMenu {
  /** G0319_ul_LoadGameTime and G2018_ul_LastSaveTime. */
  loadGameTime = 0
  lastSaveTime = 0
  /** G0524_B_RestartGameAllowed: the game was saved or loaded, so the endgame may offer to restart it. */
  restartGameAllowed = false
  private readonly ctx: SaveMenuContext

  constructor(ctx: SaveMenuContext) {
    this.ctx = ctx
  }

  get isOpen(): boolean {
    return this.ctx.dialog.isOpen
  }

  private get unsaved(): boolean {
    const time = this.ctx.engine.gameTime
    return time > this.loadGameTime + UNSAVED_TICKS && time > this.lastSaveTime + UNSAVED_TICKS
  }

  /** C140_COMMAND_SAVE_GAME: only with champions and nobody on trial. */
  async open(): Promise<void> {
    const { dialog, party } = this.ctx
    if (!party.champions.length || party.candidateIndex !== -1 || dialog.isOpen) return
    let message: string | null = null
    for (;;) {
      const choice = await dialog.ask({ message1: message, choices: [TEXTS[Text.Save], TEXTS[Text.Quit], EXPORT_IMPORT, TEXTS[Text.Cancel]] })
      message = null
      if (choice === 4) break
      if (choice === 3) {
        if (await this.exportImportMenu()) return
        continue
      }
      if (choice === 2) {
        if (!(await this.okToLeave())) continue
        dialog.close()
        this.restartGameAllowed = false
        this.ctx.quit()
        return
      }
      dialog.show({ message2: TEXTS[Text.Saving], choices: [] })
      try {
        await writeSavedGame(saveGame(this.ctx))
      } catch (error) {
        console.error(error)
        await dialog.ask({ message1: TEXTS[Text.UnableToSave], choices: [TEXTS[Text.Ok]] })
        continue
      }
      this.saved()
      break
    }
    dialog.close()
  }

  /** The game was just saved (G2018_ul_LastSaveTime, G0524_B_RestartGameAllowed). */
  private saved(): void {
    this.lastSaveTime = this.ctx.engine.gameTime
    this.restartGameAllowed = true
  }

  /** F0433's quit check (C93): true when it's fine to leave this game. */
  private async okToLeave(): Promise<boolean> {
    if (!this.unsaved) return true
    return (await this.ctx.dialog.ask({ message2: TEXTS[Text.NotSavedOkToQuit], choices: [TEXTS[Text.Quit], TEXTS[Text.Cancel]] })) === 1
  }

  /** EXPORT / IMPORT, back to the save menu afterwards. Returns true if a game was imported (the page restarts). */
  private async exportImportMenu(): Promise<boolean> {
    const { dialog } = this.ctx
    for (;;) {
      const choice = await dialog.ask({ choices: [TEXTS[Text.Cancel], EXPORT, IMPORT] })
      if (choice === 1) return false
      if (choice === 2) {
        downloadSavedGame(saveGame(this.ctx))
        this.saved()
        return false
      }
      const file = await pickFile()
      if (!file) continue
      let save: unknown = null
      try {
        save = JSON.parse(await file.text())
      } catch {
        save = null
      }
      const problem = checkSavedGame(save)
      if (problem) {
        await dialog.ask({ message1: TEXTS[problem === 'other game' ? Text.NotTheSameGame : Text.GameDamaged], choices: [TEXTS[Text.Ok]] })
        continue
      }
      if (!(await this.okToLeave())) continue
      try {
        await writeSavedGame(save as SavedGame)
      } catch (error) {
        console.error(error)
        await dialog.ask({ message1: TEXTS[Text.UnableToSave], choices: [TEXTS[Text.Ok]] })
        continue
      }
      this.ctx.resumeSavedGame()
      return true
    }
  }
}

/** Write a saved game to a file in the browser's downloads. */
function downloadSavedGame(save: SavedGame): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(save)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `dungeon-master-${save.savedAt.slice(0, 19).replace(/[T:]/g, '-')}${FILE_EXTENSION}`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** The browser's file picker; null if the player cancels. */
function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const picker = document.createElement('input')
    picker.type = 'file'
    picker.accept = `${FILE_EXTENSION},application/json`
    picker.addEventListener('change', () => resolve(picker.files?.[0] ?? null))
    picker.addEventListener('cancel', () => resolve(null))
    picker.click()
  })
}
