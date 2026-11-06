import type { SavedGame } from './saveGame.ts'

/**
 * Where saved games are kept: IndexedDB, in place of the game disk's
 * DMGAME.DAT. As F0433 renames the previous save to DMGAME.BAK before
 * writing a new one, the previous save is kept as a backup.
 */

const DATABASE = 'dm-web'
const STORE = 'savedGames'
const GAME = 'game'
const BACKUP = 'backup'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode)
        const request = work(transaction.objectStore(STORE))
        transaction.oncomplete = () => {
          db.close()
          resolve(request ? request.result : undefined)
        }
        transaction.onerror = () => {
          db.close()
          reject(transaction.error)
        }
      }),
  )
}

/** The saved game, if any. */
export const readSavedGame = () => run<SavedGame>('readonly', (store) => store.get(GAME))

/** Save a game; the one it replaces becomes the backup. */
export function writeSavedGame(save: SavedGame): Promise<void> {
  return run('readwrite', (store) => {
    const previous = store.get(GAME)
    previous.onsuccess = () => {
      if (previous.result) store.put(previous.result, BACKUP)
      store.put(save, GAME)
    }
  }).then(() => undefined)
}
