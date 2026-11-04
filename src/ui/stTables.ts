/**
 * The Atari ST tables the interface still uses: the ST palette, and the
 * spell area, action area and pointer boxes and colours. They go once the
 * interface is drawn the Amiga 3.6 way, from the layout zones and 3.6
 * palettes. (Extracted from the ST GRAPHICS.DAT #558-#562 by the former
 * tools/extract-graphics.ts.)
 */
/**
 * 16-colour interface palette from graphic #562, as 12-bit ST RGB ($0RGB,
 * 3 bits per channel). Entries match DEFS.H C00_COLOR_BLACK .. C15_COLOR_WHITE.
 */
export const ST_PALETTE: readonly number[] = [0x000, 0x333, 0x444, 0x310, 0x066, 0x420, 0x040, 0x060, 0x700, 0x750, 0x643, 0x770, 0x222, 0x555, 0x007, 0x777]
/** G454_as_Graphic561_MouseInput_SpellArea, graphic #561: command and screen box (left button only). */
export const SPELL_AREA_MOUSE_INPUT: readonly { command: number; box: { x1: number; x2: number; y1: number; y2: number } }[] = [
  { command: 101, box: { x1: 235, x2: 247, y1: 51, y2: 61 } },
  { command: 102, box: { x1: 249, x2: 261, y1: 51, y2: 61 } },
  { command: 103, box: { x1: 263, x2: 275, y1: 51, y2: 61 } },
  { command: 104, box: { x1: 277, x2: 289, y1: 51, y2: 61 } },
  { command: 105, box: { x1: 291, x2: 303, y1: 51, y2: 61 } },
  { command: 106, box: { x1: 305, x2: 317, y1: 51, y2: 61 } },
  { command: 108, box: { x1: 234, x2: 303, y1: 63, y2: 73 } },
  { command: 107, box: { x1: 305, x2: 318, y1: 63, y2: 73 } },
]
/** G453_as_Graphic561_MouseInput_ActionAreaIcons, graphic #561: one action icon per champion. */
export const ACTION_AREA_ICONS_MOUSE_INPUT: readonly { command: number; box: { x1: number; x2: number; y1: number; y2: number } }[] = [
  { command: 116, box: { x1: 233, x2: 252, y1: 86, y2: 120 } },
  { command: 117, box: { x1: 255, x2: 274, y1: 86, y2: 120 } },
  { command: 118, box: { x1: 277, x2: 296, y1: 86, y2: 120 } },
  { command: 119, box: { x1: 299, x2: 318, y1: 86, y2: 120 } },
]
/** G452_as_Graphic561_MouseInput_ActionAreaNames, graphic #561: pass, then actions 0-2 of the menu. */
export const ACTION_AREA_NAMES_MOUSE_INPUT: readonly { command: number; box: { x1: number; x2: number; y1: number; y2: number } }[] = [
  { command: 112, box: { x1: 285, x2: 318, y1: 77, y2: 83 } },
  { command: 113, box: { x1: 234, x2: 318, y1: 86, y2: 96 } },
  { command: 114, box: { x1: 234, x2: 318, y1: 98, y2: 108 } },
  { command: 115, box: { x1: 234, x2: 318, y1: 110, y2: 120 } },
]
/** G503 and G502: where F385 shows small (<= 15) and medium (16-40) damage; big damage uses G499. */
export const ACTION_DAMAGE_BOXES: readonly { x1: number; x2: number; y1: number; y2: number }[] = [
  { x1: 251, x2: 292, y1: 81, y2: 117 },
  { x1: 242, x2: 305, y1: 81, y2: 117 },
]
/**
 * G498_auc_Graphic560_PaletteChanges_ActionAreaObjectIcon (stored as colour * 10):
 * every colour becomes black except the darkest grey background, which turns cyan.
 */
export const ACTION_AREA_ICON_PALETTE: readonly number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0]
/** G501, G500, G499: where the action menu (graphic #10) is blitted for 1, 2 and 3 actions. */
export const ACTION_MENU_BOXES: readonly { x1: number; x2: number; y1: number; y2: number }[] = [
  { x1: 224, x2: 319, y1: 77, y2: 97 },
  { x1: 224, x2: 319, y1: 77, y2: 109 },
  { x1: 224, x2: 319, y1: 77, y2: 121 },
]
/** G045 / G044: the held-object pointer is drawn over a black shadow, as a cyan silhouette over the dungeon view. */
export const POINTER_SHADOW_PALETTE: readonly number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 12, 0, 0, 0]
