# ArtApp

A pencil and watercolour sketchbook for iPad and Windows, as an installable web app. No build step: the files here are the app.

- `js/engine.js` layers, live stroke, undo (WebGPU) · `js/shaders.js` GPU programs · `js/brushes.js` pencils, watercolour brushes and strokes
- `js/wet.js`, `js/wetshaders.js` live watercolour: water, moving paint and settled paint at half resolution, shown at full resolution
- `js/textures.js` paper and brush grain · `js/input.js` Pencil, fingers, mouse, view · `js/store.js` saving on the device · `js/main.js`, `js/ui.js` interface

Brush texture and paper texture are separate settings throughout.

Before a release, run `node tools/stamp.mjs` so installed copies pick up the change.
Tests: `node test/run.cjs draw|layers|input|keep|ui|wet|wetlayers|wetkeep` (needs Playwright; set `PLAYWRIGHT` to its path).
