# ArtApp

A pencil and watercolour sketchbook for iPad and Windows, as an installable web app. No build step: the files here are the app.

- `js/engine.js` layers, live stroke, undo (WebGPU) · `js/shaders.js` GPU programs · `js/brushes.js` pencils, watercolour brushes and strokes
- `js/wet.js`, `js/wetshaders.js` live watercolour: water, moving paint and settled paint at half resolution, shown at full resolution
- `js/textures.js` paper and brush grain · `js/input.js` Pencil, fingers, mouse, view · `js/store.js` saving on the device · `js/main.js`, `js/ui.js` interface

- `js/compose.js` puts together groups, masks, clipping and blend modes in blocks (`js/modes.js` names them; plain stacks take the shorter route in `engine.js`) · `js/layers.js` layer, mask, selection, fill and transform actions
- `js/select.js` selections as bytes · `js/edit.js` select, fill and move tools
- `js/files.js`, `js/files-worker.js` PSD, TIFF, PNG, JPEG (`js/vendor/ag-psd.js`, MIT, see `js/vendor/LICENSES.txt`)
- `js/cloud.js`, `js/cloudui.js` saving to Google Drive, OneDrive or a folder on a PC · `js/config.js` the app's client IDs (public, not secrets) · `callback.html` where sign-in returns

- `js/guides.js` rulers, shape guides, symmetry and grids: they steer pen positions and copy brush marks before the paint sees them · `js/shapes.js` paths and shape recognition · `js/vanish.js` vanishing points from a photo

Brush texture and paper texture are separate settings throughout.

Before a release, run `node tools/stamp.mjs` so installed copies pick up the change.
Tests: `node test/run.cjs draw|layers|input|keep|ui|wet|wetlayers|wetkeep|wetedge|stack|select|files|cloud|onedrive|pcfolder` (needs Playwright; set `PLAYWRIGHT` to its path).

PC layout: `js/desk.js` has the shortcut list, right-click menu, pen check and clipboard; the keys themselves are at the end of `js/main.js`. It is chosen automatically when there is a mouse and never on an iPad. Tests: `desk` and `desktools`. Guides: `guides`, `symmetry`, `snap`, `perspective`.
