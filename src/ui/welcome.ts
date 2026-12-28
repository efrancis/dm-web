/**
 * dm-web's own welcome page (not in 3.6), shown before the intro: what this
 * port is, how to play for newcomers, and what differs from the Amiga game.
 * Its button is also the user gesture browsers want before playing sound,
 * so the FTL logo's swoosh is heard.
 */
import { audioContext } from '../audio/context.ts'

const HTML = `
<div class="welcome-page">
  <header>
    <h1>Dungeon Master</h1>
    <p class="welcome-subtitle">A TypeScript port of the Amiga version 3.6</p>
  </header>

  <p>
    This is <strong>Dungeon Master</strong> (FTL Games, 1987) running in your browser. It is a
    port to TypeScript of its last release, <strong>version 3.6 for the Amiga</strong>. The code follows the
    original game's routines as reconstructed by the ReDMCSB project, and the graphics, sounds and dungeon are
    3.6's own. 3.6 came in English, French and German; <strong>only the English version is implemented</strong>.
  </p>

  <h2>How to play</h2>
  <p>
    Your spirit is sent into Lord Chaos's dungeon to bring back the Firestaff. You start in the
    <strong>Hall of Champions</strong>: walk up to a mirror and click it to see the champion inside, then choose
    <em>Resurrect</em> (as they are) or <em>Reincarnate</em> (a new name, no skills, better statistics). Up to four
    champions make the party; then go down the stairs.
  </p>
  <p>Everything is done with the mouse. The screen has these parts:</p>
  <dl>
    <dt>Status boxes (top)</dt>
    <dd>
      One per champion: name, hands, and bars for health, stamina and mana. Click a name to make that
      champion the <strong>leader</strong>, the one whose hand picks up, drops and throws. Click the bars, right-click
      the box or press F1&ndash;F4 to open the champion's inventory; right-click anywhere else for the leader's.
    </dd>
    <dt>Formation (top right)</dt>
    <dd>Where each champion stands. Click an icon, then another spot, to move them. Only the two in front can hit with hand weapons.</dd>
    <dt>Dungeon view (middle)</dt>
    <dd>
      Click an object on the floor to take it into the leader's hand (it becomes the pointer); click the floor to
      put it down, or the middle of the view to throw it. Click buttons, levers, switches and door buttons to work
      them; click a keyhole with the key in hand; click a fountain and the whole party drinks.
    </dd>
    <dt>Spells (right, top)</dt>
    <dd>
      Pick the caster's tab, then click runes: a power rune, then up to three more. The long button casts the
      spell, the arrow takes back the last rune. Spells use mana.
    </dd>
    <dt>Actions (right, middle)</dt>
    <dd>
      Click a champion's hand icon, then an action such as <em>Swing</em>, <em>Thrust</em> or <em>Shoot</em>. The
      damage dealt shows for a moment; the icon stays shaded until the champion is ready again.
    </dd>
    <dt>Movement arrows (bottom right)</dt>
    <dd>Turn, step forward and back, and step sideways.</dd>
    <dt>Messages (bottom left)</dt>
    <dd>What the champions notice, learn or say.</dd>
  </dl>
  <p>In a champion's inventory:</p>
  <ul>
    <li>Click a slot to take what is in it, or to put the object in hand there.</li>
    <li>Drop food, water or a potion on the <strong>mouth</strong> to eat or drink; press it to see the food and water levels.</li>
    <li>Press the <strong>eye</strong>: with an object in hand it describes the object, without one it shows the champion's skills and statistics.</li>
    <li>The icons at the top right <strong>save</strong> the game, <strong>sleep</strong> (click or press Return to wake up) and <strong>close</strong> the inventory.</li>
  </ul>
  <p>
    Keys: move with the numeric keypad (7 / 9 turn, 8 forward, 5 or 2 back, 4 / 6 sideways), the arrow keys
    (Shift + &larr; / &rarr; steps sideways) or Q W E / A S D. Esc closes the inventory, wakes the party, or else freezes the game. Keep the champions fed and watered, sleep
    to get health, stamina and mana back, and carry spare torches: they burn down.
  </p>

  <h2>What differs from the Amiga version</h2>
  <ul>
    <li>Games are saved in the browser: one slot, plus a backup of the previous save. In the save menu,
      <em>Format floppy</em> is replaced by <em>Export/Import</em>, to download a save as a file or load one.</li>
    <li>Ctrl-S / Cmd-S saves at once, without the menu.</li>
    <li>Dragging a champion's status box onto another swaps the two champions.</li>
    <li>Clicking a fountain fills every champion's water, not only the leader's.</li>
    <li>Esc closes an open inventory (in the Hall of Champions, it cancels), and wakes a sleeping party; it freezes the game only from the dungeon view.</li>
    <li>On the Amiga, &larr; / &rarr; step sideways; here they turn, and Shift + &larr; / &rarr; steps sideways.
      Q W E / A S D also move (the numeric keypad, &uarr; / &darr;, Del and Help work as on the Amiga).</li>
    <li>Texts show the exclamation mark, which is blank in 3.6's font.</li>
    <li>QUIT, on the entrance or after the party dies, comes back to this page.</li>
    <li>No language choice and no copy protection.</li>
    <li>There are no disks to load: short pauses stand in for the loading between the logo, the title and the game.
      This page and its button exist because browsers only play sound after a click.</li>
    <li>Graphics and sounds are read from PNG and WAV files exported from the original data, so that replacement art can be used later.</li>
    <li>The screen scales to the window. F6 switches whole-number scaling, F7 square or 4:3 monitor pixels. F8&ndash;F10 are
      development tools (F9 lights or darkens the level).</li>
    <li>Not done yet: the message area's scrolling animation.</li>
  </ul>

  <h2>Source code and bugs</h2>
  <p>
    The source code is on GitHub: <a href="https://github.com/efrancis/dm-web" target="_blank" rel="noopener">github.com/efrancis/dm-web</a>.
    Found something that doesn't work, or works differently from the Amiga game?
    <a href="https://github.com/efrancis/dm-web/issues" target="_blank" rel="noopener">Report it there</a>.
  </p>

  <div class="welcome-start">
    <button type="button">Start</button>
  </div>
</div>
`

const LOADING_HTML = `
<div class="welcome-loading" role="status">
  <p>Loading the game&hellip;</p>
  <div class="welcome-loading-bar"></div>
</div>
`
const FAILED_HTML = `<p class="welcome-failed" role="alert">The game could not be loaded. Reload the page to try again.</p>`

/** The welcome page, from openWelcome() until the game starts. */
let page: HTMLDivElement | null = null
/** Start was clicked (or Return pressed). */
let started = false
/** main.ts has loaded and waits in welcomeStarted(). */
let onStart: (() => void) | null = null

/**
 * Show the welcome page (boot.ts, before the game loads). Its button starts
 * the game; clicked before the game has loaded, it shows a loading box
 * until welcomeStarted() is called.
 */
export function openWelcome(): void {
  page = document.createElement('div')
  page.id = 'welcome'
  page.innerHTML = HTML
  document.body.append(page)
  const button = page.querySelector('button')!
  button.focus({ preventScroll: true })
  const start = () => {
    window.removeEventListener('keydown', onKey, true)
    started = true
    // From within the click: browsers let audio start only from a user gesture.
    void audioContext().resume().catch(() => {})
    if (onStart) onStart()
    else if (page) {
      page.innerHTML = LOADING_HTML
      page.classList.add('loading')
    }
  }
  // The game's own key handlers don't see the keys meanwhile; Return (or Space on the button) starts.
  const onKey = (e: KeyboardEvent) => {
    e.stopImmediatePropagation()
    // Return on a focused link opens it.
    if (document.activeElement instanceof HTMLAnchorElement) return
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || (e.code === 'Space' && document.activeElement === button)) {
      e.preventDefault()
      if (!e.repeat) start()
    }
  }
  window.addEventListener('keydown', onKey, true)
  button.addEventListener('click', start)
}

/** Called by main.ts once the game has loaded: resolves (and removes the page) when Start has been clicked; at once if it already was. */
export function welcomeStarted(): Promise<void> {
  return new Promise((resolve) => {
    onStart = () => {
      page?.remove()
      page = null
      resolve()
    }
    if (started || !page) onStart()
  })
}

/** The game failed to load: say so where the button or the loading box was. */
export function welcomeLoadFailed(): void {
  if (!page) return
  const place = page.querySelector('.welcome-start, .welcome-loading')
  if (place) place.outerHTML = FAILED_HTML
}
