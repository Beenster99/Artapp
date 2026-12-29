# ArtApp

A pencil, watercolour, oil and vector sketchbook for iPad and Windows, as an installable web app. No build step: the files here are the app.

- `js/engine.js` layers, live stroke, undo (WebGPU) · `js/shaders.js` GPU programs · `js/brushes.js` pencils, inks, watercolour brushes and strokes
- `js/wet.js`, `js/wetshaders.js` live watercolour: water, moving paint and settled paint at half resolution, shown at full resolution
- `js/oil.js` live oils: the brush carries a patch of paint that picks up, mixes and lays down colour; layers painted on keep how thick their paint is (`layer.high`, saved as `<layer id>~h`), and its light is part of the layer's colours, taken off before oil works there again and put back after. Anything else that moves or replaces pixels calls `settle()`, which keeps the look but forgets the thickness
- `js/vector.js` vector geometry: strokes, areas, shapes and text as plain objects that are never changed in place. `js/veclayer.js` ties them to the engine: `layer.vec` is the list, saved with the layer's entry in the document, and the layer's pixels are always drawn from it (`drawVec`, on sheets in fixed places so a part comes out the same as the whole). Anything that changes the pixels some other way must put `flat(layer)` in its undo step first, which makes the layer ordinary paint. `sketch()`, `sketchTo()`, `endSketch()` show something half made and turn it into one step.
- `js/objects.js` the shape, text, pick and trim tools. `js/fonts.js` the fonts: 26 families in `fonts/` (see `fonts/LICENSES.txt`), plus the user's own files, which stay on the device. `sw.js` keeps fonts in their own cache so an update does not fetch them again.
- `js/textures.js` paper and brush grain (made once by `js/textures-worker.js` and kept on the device under `map1/`; raise `KEPT` if a recipe changes) · `js/input.js` Pencil, fingers, mouse, view · `js/store.js` saving on the device · `js/main.js`, `js/ui.js` interface

- `js/compose.js` puts together groups, masks, clipping and blend modes in blocks (`js/modes.js` names them; plain stacks take the shorter route in `engine.js`) · `js/layers.js` layer, mask, selection, fill and transform actions
- `js/select.js` selections as bytes · `js/edit.js` select, fill and move tools
- `js/files.js`, `js/files-worker.js` PSD, TIFF, PNG, JPEG (`js/vendor/ag-psd.js`, MIT, see `js/vendor/LICENSES.txt`)
- `js/lapse.js` time-lapse: takes a small picture (1920 on the long side) of what changed after each stroke, one copy at a time, and the Time-lapse window. `js/lapse-worker.js` finds and packs the change, and makes the film in the kind, shape and size asked for (`framesFor` in `js/lapse.js`; H.264 through WebCodecs, or a GIF). `js/mp4.js` and `js/gif.js` write the files. Layers with `offFilm` are left out: `engine.filmed` puts the picture together without them. Recordings are flat pictures, so this only works from the moment a layer is hidden; the recording's `cut` and `skip` say where that was. Pieces are kept on the device under `lapse/<drawing>/`, travel in an ArtApp file, and are left out of cloud copies. Anything new that changes the picture must reach `engine.changed(tiles)` or `compose()`, and then `onchange`, or it only shows in the film at the next full copy
- `js/cloud.js`, `js/cloudui.js` saving to Google Drive, OneDrive or a folder on a PC · `js/config.js` the app's client IDs (public, not secrets) · `callback.html` where sign-in returns

- `js/adjust.js` adjustment layers (brightness and contrast, hue and saturation, colour balance) and their PSD form · `js/liquify.js` liquify: a map of how far each point has moved, so the layer is only resampled once · `js/many.js` strokes of several colours · `js/swatches.js` swatches of several colours, palettes from a picture
- `js/guides.js` rulers, shape guides, symmetry and grids: they steer pen positions and copy brush marks before the paint sees them · `js/shapes.js` paths and shape recognition · `js/vanish.js` vanishing points from a photo
- `js/fx.js` the tips of the FX brushes: four pictures on one sheet, and each mark takes one
- `js/tips.js` brush tip pictures and grain patterns · `js/smudge.js` the smudge tool: carries a patch of dry paint along the stroke, on the current layer only · `js/mine.js` your own brushes, kept on the device, and `.abr` / `.artbrushes` files (`js/vendor/ag-abr.js`, MIT) · `js/editor.js` brush editor · `js/preview.js` sample strokes. A built-in brush keeps only what differs from its original, so it can always be reset.

Drawing on the screen: while paint is going down, `engine.render()` works out only the box in `engine.part` and copies the rest from the last picture (`engine.front`). Anything that changes the look elsewhere sets `engine.dirty`, which redraws everything; `changed(tiles, true)` and `near(box)` are for changes that stay inside a place. The `part` test checks both ways give the same pixels.

Turning the iPad: `resize()` turns the view back by as much as iPadOS turned the page (`facing()`), about the middle of the glass, so the drawing keeps its place under the hand. Anything that keeps screen positions between events must let go of them in `input.swing()`. Test: `turn`.

Never losing work: a drawing is saved after half a second's pause, or every 4 seconds without one, and at once when the app goes to the background. `saveOnce()` only runs when `engine.docId` is the open drawing, so a half-loaded engine can never be written over it. GPU reads that go into a save use `engine.careful()`, because a failed read looks like empty paint. The cloud only replaces a drawing on the device through `alone()`, which needs the drawing's lock. The `safe` and `cloudrace` tests cover these.

Inks are pencil-kind brushes with `inky`: their marks take the highest value instead of adding up (`NIB`), and `RESOLVE` decides where ink covers the paper. `creep()` says how far a rough edge reaches past the marks, so anything that works out what a stroke touched must add it.

Brush texture and paper texture are separate settings throughout.

Before a release, run `node tools/stamp.mjs`. It makes installed copies pick up the change and raises the version number shown on the drawings page and in Settings by one. If someone else published first, take their `sw.js` and `js/version.js` when rebasing, then run it again. Use that number when talking about a release.
Tests: `node test/run.cjs draw|build|onepencil|lean|layers|input|keep|ui|wet|wetlayers|wetkeep|wetedge|stack|select|files|cloud|onedrive|pcfolder|dry|fx|smudge|inks|editor|brushes|adjust|liquify|many|photo|oil|oilui|oilkeep|update|vector|vectorfill|shapes|text|vectorkeep|lapse|lapsehide|lapseout|cloudrace|safe|part|turn` (needs Playwright; set `PLAYWRIGHT` to its path; for `brushes`, `ABR` can name a folder of folders holding `src.abr` files).

PC layout: `js/desk.js` has the shortcut list, right-click menu, pen check and clipboard; the keys themselves are at the end of `js/main.js`. It is chosen automatically when there is a mouse and never on an iPad. Tests: `desk` and `desktools`. Guides: `guides`, `symmetry`, `snap`, `perspective`.
