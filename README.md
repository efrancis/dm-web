# dm-web

**Dungeon Master** (FTL Games, 1987) in the browser: a port to TypeScript of its last release, version 3.6
for the Amiga. The code follows the original routines as reconstructed by Christophe Fontanel's
ReDMCSB project, and the dungeon, graphics and sounds are 3.6's own.
Only the English version is implemented.

**Play it at [dm.ricky.lu](https://dm.ricky.lu)**, nothing to install. The welcome page that opens the game
explains how to play and what differs from the Amiga version.

Bugs, and differences from the Amiga game, can be reported in the [issues](https://github.com/efrancis/dm-web/issues).

## Running it

Node.js 23.6 or later (the tools run TypeScript directly).

```
npm install
npm run dev       # development server, then open the address it prints
npm run build     # typecheck and build the site into dist/
npm run preview   # serve dist/
```

`dist/` is a static site: it can be put on any web host.

For testing, `?noentrance` in the URL starts the game directly, `?party` with a test party, and
`?mock` on hand-made test levels; F8 shows a debug overlay.

## Game data

`public/a36m/` holds the data the game loads, exported from the Amiga 3.6 disk: the dungeon, the intro files,
and every graphic and sound as PNG and WAV files (so that they can be replaced). `npm run export-a36m`
regenerates it from the original files; see `tools/export-a36m.ts` for where it expects them.

Dungeon Master, its data and its artwork belong to their copyright holders. They are included here for a
non-commercial fan project and have long been publicly available; this repository must not be used for profit.

## Credits

- FTL Games / Software Heaven, for Dungeon Master.
- Christophe Fontanel, for ReDMCSB, the reverse-engineered source code of every version of Dungeon Master and
  Chaos Strikes Back, on which this port is based.
