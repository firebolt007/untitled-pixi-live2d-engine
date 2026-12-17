import { AnimatedSprite, Container, MeshPlane, Point, Rectangle, Texture, Ticker } from 'pixi.js'
import type { DestroyOptions } from 'pixi.js'
import type { ModelPackage } from '../import/types.js'
import { imageAnimationConfig, imageFrameSize } from './config.js'
import type { ImageAnimationConfig, ImageAnimationOptions, ImageAnimationPreset } from './types.js'

/** Single-image puppet and frame playback. Uses only the caller's ticker. */
export class ImageAvatarModel extends Container {
  readonly modelWidth: number
  readonly modelHeight: number
  private defaultPreset: ImageAnimationPreset
  private config: ImageAnimationConfig
  private plane: MeshPlane
  private rest: Float32Array
  private player: AnimatedSprite
  private frames: Texture[]
  private frameClock = new Ticker()
  private elapsed = 0
  private speaking = false
  private reducedMotion = false
  private target = new Point()
  private lean = 0
  private velocity = 0
  private pulse = 0

  /** The input texture is borrowed. This class owns geometry and cropped frame textures. */
  constructor(
    texture: Texture,
    options: ImageAnimationOptions = {},
    private ticker?: Ticker
  ) {
    super()
    this.config = imageAnimationConfig(options)
    this.defaultPreset = this.config.preset
    const size = imageFrameSize(texture.width, texture.height, options)
    this.modelWidth = size.width
    this.modelHeight = size.height
    const sheet = this.config.spritesheet
    this.frames = Array.from({ length: sheet?.frames ?? 1 }, (_, index) => {
      return new Texture({
        source: texture.source,
        frame: new Rectangle(
          texture.frame.x + (index % (sheet?.columns ?? 1)) * size.width,
          texture.frame.y + Math.floor(index / (sheet?.columns ?? 1)) * size.height,
          size.width,
          size.height
        )
      })
    })
    this.player = new AnimatedSprite({
      textures: this.frames,
      autoUpdate: false,
      animationSpeed: ((sheet?.fps ?? 12) / 60) * this.config.speed,
      loop: sheet?.loop ?? true
    })
    this.player.play()
    this.plane = new MeshPlane({ texture: this.frames[0]!, verticesX: 9, verticesY: 9 })
    this.addChild(this.plane)
    this.rest = new Float32Array(this.plane.geometry.positions)
    this.ticker?.add(this.tick, this)
  }

  static async from(
    data: ModelPackage,
    options: { ticker?: Ticker } = {}
  ): Promise<ImageAvatarModel> {
    if (data.kind !== 'image') throw new Error('Expected an image package')
    const blob = data.files.find((file) => file.path === data.entry)?.blob
    if (!blob) throw new Error('Image package is missing its entry')
    const image = new Image()
    const url = URL.createObjectURL(blob)
    let texture: Texture | undefined
    try {
      image.src = url
      await image.decode()
      texture = Texture.from(image)
      const model = new ImageAvatarModel(texture, data.imageAnimation, options.ticker)
      model.once('destroyed', () => {
        texture?.destroy(true)
        image.src = ''
      })
      return model
    } catch (error) {
      texture?.destroy(true)
      image.src = ''
      throw error
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  get supportsMouseTracking(): boolean {
    return (
      this.config.followPointer &&
      this.config.intensity > 0 &&
      (this.config.preset === 'puppet' || this.config.preset === 'jelly')
    )
  }

  /** Stage coordinates, matching the engine's other model focus hooks. */
  focus(x: number, y: number): void {
    if (!this.supportsMouseTracking || !Number.isFinite(x) || !Number.isFinite(y)) return
    const local = this.toLocal(new Point(x, y))
    this.target.set(
      Math.max(-1, Math.min(1, (local.x / this.modelWidth - 0.5) * 2)),
      Math.max(-1, Math.min(1, (local.y / this.modelHeight - 0.5) * 2))
    )
  }

  clearFocus(): void {
    this.target.set(0, 0)
  }

  /** Null restores the imported preset. Frame playback is independent of mesh motion. */
  setMotion(preset: ImageAnimationPreset | null): void {
    this.config = imageAnimationConfig({ ...this.config, preset: preset ?? this.defaultPreset })
    this.elapsed = this.lean = this.velocity = this.pulse = 0
    this.clearFocus()
    this.deform()
  }

  setSpeaking(speaking: boolean): void {
    if (speaking && !this.speaking) this.pulse = 1
    this.speaking = speaking
  }

  setReducedMotion(reduced: boolean): void {
    if (this.reducedMotion === reduced) return
    this.reducedMotion = reduced
    this.elapsed = this.lean = this.velocity = this.pulse = 0
    this.clearFocus()
    this.player.gotoAndStop(0)
    this.plane.texture = this.player.texture
    if (!reduced) this.player.play()
    this.deform()
  }

  private tick = (ticker: Ticker): void => {
    this.update(ticker.deltaMS)
  }

  /** Deterministic manual driving is also supported when no ticker is supplied. */
  update(deltaMS: number): void {
    if (this.destroyed || this.reducedMotion || !Number.isFinite(deltaMS) || deltaMS <= 0) return
    const delta = Math.min(deltaMS, 50)
    this.elapsed += (delta * this.config.speed) / 1000
    // Small integration steps keep the damped spring stable after a slow frame.
    const steps = Math.ceil(delta / 8)
    const dt = delta / steps / 1000
    for (let step = 0; step < steps; step++) {
      this.velocity += ((this.target.x - this.lean) * 100 - this.velocity * 14) * dt
      this.lean += this.velocity * dt
    }
    this.pulse *= Math.exp(-delta / 260)
    if (this.config.spritesheet) {
      this.frameClock.deltaTime = delta / (1000 / 60)
      this.player.update(this.frameClock)
      this.plane.texture = this.player.texture
    }
    this.deform()
  }

  private deform(): void {
    const positions = this.plane.geometry.positions
    const { preset, intensity } = this.config
    const strength = this.reducedMotion || preset === 'none' ? 0 : intensity
    const t = this.elapsed
    const breath = Math.sin(t * 2.1)
    const puppet = preset === 'puppet' || preset === 'jelly'
    const talk = puppet && this.speaking ? Math.sin(t * 15) * 0.008 : 0
    const squash = puppet ? this.pulse * 0.035 + talk : 0
    for (let index = 0; index < positions.length; index += 2) {
      const x = this.rest[index]!
      const y = this.rest[index + 1]!
      const u = x / this.modelWidth
      const v = y / this.modelHeight
      const weight = (1 - v) ** 2
      const lean = puppet ? this.lean * 0.045 + Math.sin(t * 1.4) * 0.012 : 0
      const wave = preset === 'jelly' ? Math.sin(t * 4 + v * 7) * 0.025 * weight : 0
      const float = preset === 'float' ? Math.sin(t * 2) * 0.035 : 0
      const stretch = preset === 'float' ? 0 : breath * 0.012 - squash
      positions[index] =
        x +
        strength *
          (this.modelWidth * (lean * weight + wave) +
            (u - 0.5) * this.modelWidth * (breath * 0.008 + squash))
      positions[index + 1] =
        y +
        strength *
          this.modelHeight *
          (-(1 - v) * stretch - float + (puppet ? this.target.y * weight * 0.008 : 0))
    }
    this.plane.geometry.getBuffer('aPosition').update()
  }

  override destroy(options?: DestroyOptions): void {
    if (this.destroyed) return
    this.ticker?.remove(this.tick, this)
    // Never pass texture ownership flags through to a shared source.
    const geometry = this.plane.geometry
    this.player.destroy()
    this.frameClock.destroy()
    this.plane.destroy()
    geometry.destroy()
    this.frames.forEach((frame) => frame.destroy(false))
    super.destroy(options)
  }
}
