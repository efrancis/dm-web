import { TEXTS } from '../data/tables.ts'
import type { Dialog } from '../ui/dialog.ts'
import { type SavedGame, checkSavedGame } from './saveGame.ts'

/** Saved games as files: exported to the browser's downloads, imported with its file picker. */

/** The extension of exported saved games. */
const FILE_EXTENSION = '.dm'
/** DEFS.H C85_THATS_NOT_THE_SAME_GAME, C86_THE_GAME_IS_DAMAGED, C105_OK. */
const Text = { NotTheSameGame: 85, GameDamaged: 86, Ok: 105 } as const

/** Write a saved game to a file in the browser's downloads. */
export function downloadSavedGame(save: SavedGame): void {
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

/**
 * Let the player pick a saved game file and check it; a file that can't be
 * loaded is refused with 3.6's message (THE GAME IS DAMAGED!, THAT'S NOT
 * THE SAME GAME). Null if cancelled or refused.
 */
export async function importSavedGame(dialog: Dialog, placement: 'viewport' | 'screen' = 'viewport'): Promise<SavedGame | null> {
  const file = await pickFile()
  if (!file) return null
  let save: unknown = null
  try {
    save = JSON.parse(await file.text())
  } catch {
    save = null
  }
  const problem = checkSavedGame(save)
  if (!problem) return save as SavedGame
  await dialog.ask({ message1: TEXTS[problem === 'other game' ? Text.NotTheSameGame : Text.GameDamaged], choices: [TEXTS[Text.Ok]] }, placement)
  return null
}
