# Optional avatar format adapters

`untitled-pixi-live2d-engine/avatar` provides a format registry above the existing
model classes. It includes Live2D, layered PNGTuber and image adapters. The normal
Live2D root export stays unchanged. Importing the registry does not load Cubism
Core or the Pixi renderers; renderer modules load when an instance is created.

```ts
import { createAvatarRegistry } from 'untitled-pixi-live2d-engine/avatar'
import { ModelImporter } from 'untitled-pixi-live2d-engine/import'

const formats = createAvatarRegistry()
const importer = new ModelImporter({ runtimeBase: '/avatar-runtime/' })
const data = await formats.importModel(file, {}, () => importer.importModel(file))
const choices = await formats.choices(data) // { expressions, motions }
const avatar = await formats.create(data, {
  ticker: app.ticker,
  loadLive2D: async () => {
    // The host must load the externally distributed Cubism Core scripts first.
    const sdk = await import('untitled-pixi-live2d-engine')
    extensions.add(sdk.Live2DPlugin)
    return sdk
  }
})
app.stage.addChild(avatar.view)
avatar.view.position.set(100, 100)
await avatar.setExpression?.(choices.expressions[0]?.id ?? null)
await avatar.setMotion?.(choices.motions[0]?.id ?? null)
// When replacing/removing this avatar:
avatar.destroy()
importer.dispose()
```

Here `app` is an initialized Pixi Application and `extensions` comes from
`pixi.js`. Supply one application ticker for all instances. The registry does not
own a canvas, render loop, model catalog or persistence. Its `accept` property
provides the upload input's accepted extensions, including shared ZIP/RAR support.

## Add a format

Implement `AvatarAdapter` and call `formats.register(adapter)` before importing
or creating that format:

- `format`: stable identifier matching `ModelPackage.kind`.
- `extensions`: lowercase extensions including the leading dot.
- `choices(package)`: separate `{ expressions, motions }` arrays of `{ id, label }`.
- `create(package, context)`: returns `AvatarInstance` with `view`, `width`,
  `height`, `destroy()` and the optional operations that the format supports.
- Optional `importModel(file, options)`: converts a dedicated file extension to
  structured-cloneable package data. Existing JSON/ZIP/RAR/conversion behavior
  remains in `ModelImporter`. New archive manifest formats need importer support
  as well as an adapter. Use a distinct extension for an unambiguous custom importer.

`AvatarInstance` can expose `setExpression`, `setMotion`, `setSpeaking`, `focus`,
`clearFocus`, `supportsMouseTracking` and `setReducedMotion`. `presentation` is an
optional host layout hint: `portrait`, `framed` or `full`. Destroy owned textures,
geometry and ticker subscriptions in `destroy`; do not destroy the caller's ticker.

The `loadLive2D` hook is the Cubism-specific runtime boundary. Image and PNGTuber
adapters do not use it. It returns the existing engine module after Core scripts
and plugin registration are ready; it does not change the root Live2D API.

## Choices and compatibility

- Live2D expressions come from the manifest. Motions use its declared motion groups
  and indexes, with IDs such as `motion:TapBody:0`. Motion and expression controls
  are independent; source clips may still affect the same facial parameters.
- PNGTuber expressions are imported source states. No additional motion selector
  is advertised; its existing physics, blink and speaking behaviors continue.
- `ImageAvatarModel` exposes breath, inflate, elastic, shock wave, explosion and
  shatter in that order, followed by No deformation. The `shockwave` ID is labeled
  **shock wave**. Reactions play once and return to breathing. Inflate holds its
  outward bulge with a small wobble and bob; it never pinches inward.
  `setMotion(null)` restores the imported preset. A single picture has no expression
  options. Sprite-sheet frame playback is configured through `imageAnimation` and
  remains independent of mesh presets. GIF input currently supplies a still texture.

The image class is also available directly from the optional `/image` export.
It accepts an existing texture or `ImageAvatarModel.from(package, { ticker })`.
It borrows constructor textures, owns resources created by `from`, and supports
manual `update(deltaMS)` when no ticker is supplied. Hosts that initialize Pixi
before creating models should import `pixi.js/mesh` and `pixi.js/graphics` before
`Application.init()` to register the rendering pipes.

Packages retain `kind`, `entry`, `files`, `emotions` and `warnings`, plus optional
`motions` and image configuration. The registry stamps new imports `version: 1`.
Older unversioned packages remain valid, and motion discovery reads old Live2D
manifest data without requiring re-import. Package data contains no GPU objects,
interpreters or temporary object URLs; hosts can store it in IndexedDB.
