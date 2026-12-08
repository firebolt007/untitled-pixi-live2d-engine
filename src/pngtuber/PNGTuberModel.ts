import { Container, Matrix, Rectangle, Sprite, Texture } from 'pixi.js'
import type { Ticker } from 'pixi.js'
import { PackageFiles, relativePath } from '../import/assets.js'
import type { LayerMetadata, ModelPackage, PNGSettings } from '../import/types.js'
import LayeredMotion from './motion.js'

interface Options {
  ticker?: Ticker
  autoUpdate?: boolean
}
/** A native Pixi display object. Layer animation never redraws a hidden Canvas2D. */
export class PNGTuberModel extends Container {
  private motion!: LayeredMotion
  private metadata!: LayerMetadata
  private images: HTMLImageElement[] = []
  private baseTextures: Texture[] = []
  private layerTextures: Texture[] = []
  private sprites: Sprite[] = []
  private ticker?: Ticker
  private elapsed = 1
  private nextBlink = 2800
  private blinkUntil = 0
  private speaking = false
  readonly modelWidth: number
  readonly modelHeight: number

  private constructor(width: number, height: number) {
    super()
    this.modelWidth = width
    this.modelHeight = height
  }

  static async from(model: ModelPackage, options: Options = {}): Promise<PNGTuberModel> {
    if (model.kind !== 'pngtuber') throw new Error('Expected a PNGTuber package')
    const assets = new PackageFiles(model.files)
    const settings = await assets.json<PNGSettings>(model.entry)
    const metadataPath = relativePath(settings.pngtuber.layered_metadata, model.entry)
    const metadata = await assets.json<LayerMetadata>(metadataPath)
    if (
      !metadata.nodes?.length &&
      metadata.layers.some((layer) => layer.sprite_type === 'WiggleApp')
    )
      throw new Error(
        'This model was converted without appendage attachment data. Import the original .pngRemix again to correct its hair placement.'
      )
    const padding = Math.max(
      16,
      Math.min(80, Math.ceil(Math.max(metadata.canvas.width, metadata.canvas.height) * 0.12))
    )
    const instance = new PNGTuberModel(
      metadata.canvas.width + padding * 2,
      metadata.canvas.height + padding * 2
    )
    instance.metadata = metadata
    try {
      const cache = new Map<string, Texture>()
      const sizes = new Map<number, { width: number; height: number }>()
      for (const [index, layer] of metadata.layers.entries()) {
        const path = relativePath(layer.image, metadataPath)
        let base = cache.get(path)
        if (!base) {
          const url = URL.createObjectURL(assets.get(path))
          const image = new Image()
          try {
            image.src = url
            await image.decode()
          } finally {
            URL.revokeObjectURL(url)
          }
          instance.images.push(image)
          base = Texture.from(image)
          cache.set(path, base)
          instance.baseTextures.push(base)
        }
        sizes.set(index, { width: base.width, height: base.height })
        layer._imageIndex = index
        const texture = new Texture({
          source: base.source,
          frame: new Rectangle(0, 0, base.width, base.height),
          dynamic: true
        })
        instance.layerTextures.push(texture)
        const sprite = new Sprite(texture)
        sprite.visible = false
        instance.sprites.push(sprite)
        instance.addChild(sprite)
      }
      instance.motion = new LayeredMotion(metadata, sizes)
      instance.update(0)
      if (options.autoUpdate !== false && options.ticker) {
        instance.ticker = options.ticker
        options.ticker.add(instance.tick, instance)
      }
      return instance
    } catch (error) {
      instance.destroy()
      throw error
    }
  }

  private tick = (ticker: Ticker): void => {
    this.update(ticker.deltaMS)
  }
  update(deltaMS: number): void {
    this.elapsed += deltaMS
    const blink = this.metadata.blink
    if (this.elapsed >= this.nextBlink) {
      this.blinkUntil = this.elapsed + (blink?.duration_ms ?? 140)
      const min = blink?.interval_min_ms ?? 2800
      this.nextBlink =
        this.blinkUntil + min + Math.random() * Math.max(0, (blink?.interval_max_ms ?? 5200) - min)
    }
    this.motion.layeredBlinking = blink?.enabled !== false && this.elapsed < this.blinkUntil
    this.motion.state =
      this.speaking && Math.floor(this.elapsed / 140) % 2 === 0 ? 'talking' : 'idle'
    this.sprites.forEach((sprite) => {
      sprite.visible = false
    })
    const poses = this.motion.poses(this.elapsed)
    poses.forEach((pose, order) => {
      const sprite = this.sprites[pose.index]!
      const texture = this.layerTextures[pose.index]!
      texture.frame.copyFrom(
        new Rectangle(pose.frame.sx, pose.frame.sy, pose.frame.sw, pose.frame.sh)
      )
      texture.orig.copyFrom(new Rectangle(0, 0, pose.frame.sw, pose.frame.sh))
      texture.update()
      const [a, b, c, d, tx, ty] = pose.matrix
      sprite.setFromMatrix(new Matrix(a, b, c, d, tx, ty))
      sprite.visible = true
      this.setChildIndex(sprite, order)
    })
  }
  setState(id: string | null): void {
    const index = id === null ? 0 : Number(id.replace(/^state:/, ''))
    if (
      !Number.isInteger(index) ||
      (index !== 0 && !this.metadata.state_catalog?.some((state) => state.state_index === index))
    )
      throw new Error('Unknown PNGTuber state')
    this.motion.layeredStateIndex = index
    this.update(0)
  }
  /** True when this model's current source state defines pointer-driven movement. */
  get supportsMouseTracking(): boolean {
    return this.motion.supportsPointerTracking()
  }
  /** Same coordinate convention as Live2DModel.focus: Pixi world coordinates. */
  focus(x: number, y: number): void {
    const point = this.toLocal({ x, y })
    this.motion.setPointer(point.x, point.y)
  }
  clearFocus(): void {
    this.motion.setPointer(null)
  }
  setSpeaking(value: boolean): void {
    this.speaking = value
  }
  override destroy(): void {
    this.ticker?.remove(this.tick, this)
    super.destroy({ children: true })
    this.layerTextures.forEach((texture) => texture.destroy())
    this.baseTextures.forEach((texture) => texture.destroy(true))
    this.images.forEach((image) => {
      image.src = ''
    })
  }
}
