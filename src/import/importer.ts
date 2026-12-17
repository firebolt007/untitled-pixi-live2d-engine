import { PNGTuberImporter } from '../pngtuber/importer.js'
import { imageAnimationConfig, imageFrameSize } from '../image/config.js'
import { extractArchive } from './archive.js'
import { inputFiles, normalizePath, PackageFiles, relativePath } from './assets.js'
import type {
  CubismSettings,
  ImportOptions,
  LayerMetadata,
  ModelFile,
  ModelPackage,
  PNGSettings
} from './types.js'

export class ModelImporter {
  private python: PNGTuberImporter
  private runtimeBase: URL
  constructor(options: { runtimeBase?: string | URL } = {}) {
    const relativeBase = '../'
    this.runtimeBase = new URL(options.runtimeBase ?? relativeBase, import.meta.url)
    this.python = new PNGTuberImporter(this.runtimeBase)
  }
  private controller = new AbortController()

  async importModel(file: File, options: ImportOptions = {}): Promise<ModelPackage> {
    this.checkActive()
    if (/\.(pngremix|save)$/i.test(file.name)) {
      const result = await this.python.convert(file, options)
      const model = await this.prepare('model.json', result.files, options)
      model.warnings = result.warnings
      return model
    }
    if (/\.(zip|rar)$/i.test(file.name)) {
      options.onProgress?.('extracting-archive')
      const files = await extractArchive(file, this.controller.signal, this.runtimeBase)
      const candidates = files.filter((asset) =>
        /(?:\.model3?\.json|(?:^|\/)model\.json|\.pngremix|\.save)$/i.test(asset.webkitRelativePath)
      )
      const entry = options.entry
        ? candidates.find((asset) => asset.webkitRelativePath === options.entry)
        : candidates.length === 1
          ? candidates[0]
          : undefined
      if (!entry)
        throw new Error(
          candidates.length > 1
            ? `Choose an archive entry: ${candidates.map((asset) => asset.webkitRelativePath).join(', ')}`
            : 'No supported model entry found in this archive'
        )
      if (/\.(pngremix|save)$/i.test(entry.name))
        return this.importModel(entry, { ...options, assets: files })
      return this.prepare(
        entry.webkitRelativePath,
        files.map((asset) => ({ path: asset.webkitRelativePath, blob: asset })),
        options
      )
    }
    if (/\.(png|jpe?g|webp|gif)$/i.test(file.name))
      return this.prepare(file.name, [{ path: file.name, blob: file }], options)
    if (/\.json$/i.test(file.name)) {
      const input = inputFiles(file, options.assets)
      return this.prepare(input.entry, input.files, options)
    }

    throw new Error('Choose a model ZIP/RAR, entry JSON, .pngRemix, .save or image')
  }

  private async prepare(
    entry: string,
    input: ModelFile[],
    options: ImportOptions
  ): Promise<ModelPackage> {
    this.checkActive()
    options.onProgress?.('preparing-model')
    entry = normalizePath(entry)
    const assets = new PackageFiles(input)
    if (/\.(png|jpe?g|webp|gif)$/i.test(entry)) {
      const image = await createImageBitmap(assets.get(entry))
      try {
        imageFrameSize(image.width, image.height, options.imageAnimation)
      } finally {
        image.close()
      }
      return {
        kind: 'image',
        entry,
        files: assets.select([entry]),
        emotions: [],
        warnings: [],
        imageAnimation: imageAnimationConfig(options.imageAnimation)
      }
    }
    const settings = await assets.json<PNGSettings & CubismSettings>(entry)
    if (settings.model_type === 'pngtuber') {
      const metadataPath = relativePath(settings.pngtuber.layered_metadata, entry)
      const metadata = await assets.json<LayerMetadata>(metadataPath)
      if (
        !metadata.layers?.length ||
        !(metadata.canvas?.width > 0) ||
        !(metadata.canvas.height > 0)
      )
        throw new Error('Invalid PNGTuber layer metadata')
      const paths = [
        entry,
        metadataPath,
        ...metadata.layers.map((layer) => relativePath(layer.image, metadataPath))
      ]
      return {
        kind: 'pngtuber',
        entry,
        files: assets.select(paths),
        warnings: metadata.warnings ?? [],
        emotions: (metadata.state_catalog ?? [])
          .filter((state) => state.state_index > 0)
          .map((state) => ({
            id: `state:${state.state_index}`,
            label: state.name || `State ${state.state_index + 1}`
          }))
      }
    }
    const modern = settings.FileReferences
    if (!modern && !settings.model) throw new Error('JSON is not a supported model manifest')
    const paths = new Set([entry])
    const add = (name?: string): void => {
      if (name) paths.add(relativePath(name, entry))
    }
    if (modern) {
      // Preserve source expression filenames; never infer emotion meanings.
      if (!modern.Expressions?.length) {
        const directory = entry.slice(0, entry.lastIndexOf('/') + 1)
        const names = [...assets.files.keys()].filter(
          (path) => path.startsWith(directory) && path.endsWith('.exp3.json')
        )
        modern.Expressions = names.map((path) => ({
          Name: path.slice(directory.length).replace(/\.exp3\.json$/, ''),
          File: path.slice(directory.length)
        }))
      }
      ;[modern.Moc, modern.Physics, modern.Pose, modern.DisplayInfo, modern.UserData].forEach(add)
      modern.Textures.forEach(add)
      modern.Expressions?.forEach((expression) => add(expression.File))
      for (const group of Object.values(modern.Motions ?? {}))
        for (const motion of group) {
          add(motion.File)
          delete motion.Sound
        }
    } else {
      ;[settings.model, settings.physics, settings.pose].forEach(add)
      settings.textures?.forEach(add)
      settings.expressions?.forEach((expression) => add(expression.file))
      for (const group of Object.values(settings.motions ?? {}))
        for (const motion of group) {
          add(motion.file)
          delete motion.sound
        }
    }
    if (options.maxTextureSize) {
      options.onProgress?.('resizing-textures')
      for (const name of modern?.Textures ?? settings.textures ?? []) {
        const path = relativePath(name, entry)
        const bitmap = await createImageBitmap(assets.get(path))
        try {
          const scale = Math.min(1, options.maxTextureSize / Math.max(bitmap.width, bitmap.height))
          if (scale < 1) {
            const canvas = new OffscreenCanvas(
              Math.round(bitmap.width * scale),
              Math.round(bitmap.height * scale)
            )
            canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
            assets.files.set(path, await canvas.convertToBlob({ type: 'image/png' }))
          }
        } finally {
          bitmap.close()
        }
        this.checkActive()
      }
    }
    assets.setJSON(entry, settings)
    return {
      kind: 'live2d',
      entry,
      files: assets.select(paths),
      warnings: [],
      emotions: modern
        ? (modern.Expressions ?? []).map((expression) => ({
            id: expression.Name,
            label: expression.Name
          }))
        : (settings.expressions ?? []).map((expression) => ({
            id: expression.name,
            label: expression.name
          }))
    }
  }
  private checkActive(): void {
    if (this.controller.signal.aborted) throw new Error('Importer has been disposed')
  }
  dispose(): void {
    this.controller.abort()
    this.python.dispose()
  }
}
