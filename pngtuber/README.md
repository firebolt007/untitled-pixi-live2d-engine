# Optional PNGTuber support

This fork adds native Pixi layered PNGTuber display objects and local model
import. Neither imports Python when you only use the normal Live2D export.

## Public entries

```ts
import { ModelImporter } from 'untitled-pixi-live2d-engine/import'
import { PNGTuberModel } from 'untitled-pixi-live2d-engine/pngtuber'

const importer = new ModelImporter({ runtimeBase: new URL('./avatar-runtime/', document.baseURI) })
const prepared = await importer.importModel(file)
const avatar = await PNGTuberModel.from(prepared, { ticker: app.ticker })
app.stage.addChild(avatar)
avatar.setState(prepared.emotions[0]?.id ?? null)
avatar.setSpeaking(true)
// Later:
importer.dispose()
avatar.destroy()
```

`app` is an initialized Pixi Application; `file` is a browser File. Only pass a
`kind: 'pngtuber'` package to PNGTuberModel. ModelImporter also prepares Live2D
and static-image packages for host applications. See `src/import/types.ts` for
its complete options and result types. Packages contain relative paths, Blobs,
expression choices and warnings; they are structured-cloneable and own no GPU
objects or temporary URLs. The host decides whether/how to persist them.
`toBrowserFiles(package)` adapts Live2D packages to the existing engine FileLoader.

Build using the repository's existing SDK setup, declaration and build commands.
The build also emits `dist/pngtuber/` and `dist/import/`. The host must publish
`dist/pngtuber/python/` at `<runtimeBase>/pngtuber/python/`, and
`dist/import/archive/` at `<runtimeBase>/import/archive/`, including licenses.
Set runtimeBase explicitly when a bundler changes module locations. The default
is the parent of the importer module directory in the unbundled distribution.

ZIP/RAR decoding uses self-hosted libarchive.js 2.0.2. Raw `.pngRemix` and `.save`
conversion lazily loads Pyodide 0.29.3/Pillow from jsDelivr in a worker. Prepared
packages load without Python. Both workers are owned by the importer and stopped
by dispose; conversion outputs remain usable afterward.

## Offline converter

```sh
python3 -m venv .venv-pngtuber
.venv-pngtuber/bin/pip install -r pngtuber/requirements.txt
.venv-pngtuber/bin/python pngtuber/convert.py /path/to/hero.pngRemix /path/to/empty-output
```

`.save` is also supported. Preserve external companion images beside the source.
The output contains model.json, layered metadata and deduplicated PNG layers.
The same converter modules run under Pyodide; there is no Python web server.

## Rendering and limits

Each PNGTuberModel is a Pixi Container holding sprites with individual texture
frames and transforms. It shares the host ticker and WebGL scene with Live2D
objects; it does not draw an intermediate Canvas2D. Each instance owns its state,
physics and blink timing. Call update(deltaMS) yourself if not supplying a ticker.

Rigid layer transforms, sprite sheets, blink and speaking-layer hooks are kept.
Mesh deformation, full Godot timeline/clipping parity, source hotkeys and
per-layer visibility controls are unsupported. `focus(x, y)` accepts Pixi world
coordinates, matching Live2DModel; `clearFocus()` returns the pointer target to
neutral. The host routes its pointer events and can read `supportsMouseTracking`
for the current state. Dragging to reposition is not implemented. State IDs come from the converted state catalog, not a
guessed universal list of emotions. The inherited `layered_canvas` metadata
marker names the package schema, not this renderer.

Motion math and Python format parsers are adapted from N.E.K.O under Apache-2.0.
Read [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) and retain licenses when
redistributing. No third-party character artwork is included.

Remix adapter v3 preserves the complete native transform hierarchy, including
image-less folders, and keeps original texture pixels. WiggleApp appendages use
their endpoint-based rigid rest geometry; segmented bending, curvature, gravity,
anchors and tiling are not reproduced. Advanced-lipsync sheets are cropped to one
of their fourteen mouth frames; this is not phoneme detection. Re-import models
converted before v3 to recover data omitted by the earlier converter.

## Converter tests

The converter needs Pillow. From the repository root:

```sh
python3 -m venv .venv-pngtuber
.venv-pngtuber/bin/pip install -r pngtuber/requirements.txt
.venv-pngtuber/bin/python -m unittest discover -s pngtuber/tests -v
```

Fixtures in `pngtuber/tests/fixtures/` are original CC0 artwork. Recreate them with
`pngtuber/scripts/create_fixture.py` and `pngtuber/scripts/create_archive_fixtures.py`.