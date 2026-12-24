import './style.css'
import { openWelcome, welcomeLoadFailed } from './ui/welcome.ts'

/**
 * The page's entry point: the welcome page shows at once, to be read while
 * the game (main.ts, the dungeon, graphics and sounds) loads behind it.
 * main.ts decides what follows; a restart or an import resumes the saved
 * game, and ?mock and ?noentrance (automated checks) skip the welcome, as there.
 */
const params = new URLSearchParams(location.search)
if (!sessionStorage.getItem('dm-web:resume') && !params.has('mock') && !params.has('noentrance')) openWelcome()
import('./main.ts').catch((error: unknown) => {
  welcomeLoadFailed()
  throw error
})
