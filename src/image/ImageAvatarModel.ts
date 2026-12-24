import { AnimatedSprite, Container, Graphics, MeshPlane, Rectangle, Texture, Ticker } from 'pixi.js'
import type { DestroyOptions } from 'pixi.js'
import type { ModelPackage } from '../import/types.js'
import { imageAnimationConfig, imageEffectConfig, imageFrameSize } from './config.js'
import { applyImageEffect, type EffectResult } from './effects.js'
import { ImageEdgeEffects } from './ImageEdgeEffects.js'
import { ImageMotionEffects } from './ImageMotionEffects.js'
import { clamp, imageMotionDuration, inflatedRadius, smooth } from './motion.js'
import { imageEffects } from './types.js'
import type {
  ImageAnimationConfig,
  ImageAnimationOptions,
  ImageAnimationPreset,
  ImageEffect,
  ImageEffectOptions
} from './types.js'

/** Image mesh reactions, particles and frame playback. Uses only the caller's ticker. */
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
  private reducedMotion = false
  private motionEffects?: ImageMotionEffects
  private effect: ImageEffect | null = null
  private effectSettings = imageEffectConfig()
  private effectElapsed = 0
  private effectLayer?: Graphics
  /** Built on first use of jelly or heartRipple; null when the pixels cannot be read here. */
  private edgeEffects?: ImageEdgeEffects | null
  readonly supportsMouseTracking = false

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
    this.plane = new MeshPlane({ texture: this.frames[0]!, verticesX: 25, verticesY: 25 })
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

  /** Null restores the imported preset. Frame playback is independent of mesh motion. */
  setMotion(preset: ImageAnimationPreset | null): void {
    this.config = imageAnimationConfig({ ...this.config, preset: preset ?? this.defaultPreset })
    this.elapsed = 0
    this.deform()
  }

  /**
   * Adds a movement on top of the motion preset, for psychological states; null removes it.
   * The effect's clock restarts on every call. Options place the face and heart on this picture.
   */
  setEffect(effect: ImageEffect | null, options: ImageEffectOptions = {}): void {
    if (effect !== null && !imageEffects.includes(effect)) throw new Error('Unknown image effect')
    const settings = imageEffectConfig(options) // validate before changing anything
    this.effect = effect
    this.effectSettings = settings
    this.effectElapsed = 0
    this.deform()
  }

  setReducedMotion(reduced: boolean): void {
    if (this.reducedMotion === reduced) return
    this.reducedMotion = reduced
    this.elapsed = 0
    this.effectElapsed = 0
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
    if (this.effect) this.effectElapsed += (delta * this.config.speed) / 1000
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
    const duration = imageMotionDuration[preset]
    const active =
      strength > 0 && this.elapsed < duration && preset !== 'breath' && preset !== 'none'
    const effectStrength = strength / 0.6
    const time = this.elapsed
    const breathTime = preset === 'breath' ? time : Math.max(0, time - duration)
    const breath = active || strength === 0 ? 0 : Math.sin(breathTime * 2.1)
    const bulge = Math.min(
      0.95,
      0.82 *
        effectStrength *
        (1 - (1 - clamp(time / 0.16)) ** 3) *
        (1 - smooth((time - 2.85) / 0.55))
    )
    this.plane.visible = true
    this.plane.pivot.set(this.modelWidth / 2, this.modelHeight)
    this.plane.position.copyFrom(this.plane.pivot)
    this.plane.scale.set(1)
    this.plane.rotation = 0
    this.motionEffects?.reset()
    for (let index = 0; index < positions.length; index += 2) {
      const x = this.rest[index]!
      const y = this.rest[index + 1]!
      const u = x / this.modelWidth
      const v = y / this.modelHeight
      positions[index] = x + strength * (u - 0.5) * this.modelWidth * breath * 0.008
      positions[index + 1] = y - strength * this.modelHeight * (1 - v) * breath * 0.012
      if (active && (preset === 'inflate' || preset === 'shockwave')) {
        const dx = (u - 0.5) * 256
        const dy = (v - 135 / 256) * 256
        const radius = Math.hypot(dx, dy)
        if (radius === 0) continue
        let target: number
        if (preset === 'inflate') target = inflatedRadius(radius, bulge)
        else {
          const distance = radius - time * 240
          const wave =
            Math.sin(distance * 0.16) *
            Math.exp((-distance * distance) / 1100) *
            14 *
            Math.exp(-time * 0.7) *
            effectStrength
          target = Math.max(0, radius - wave)
        }
        positions[index] = x + ((dx / radius) * (target - radius) * this.modelWidth) / 256
        positions[index + 1] = y + ((dy / radius) * (target - radius) * this.modelHeight) / 256
      }
    }
    this.plane.geometry.getBuffer('aPosition').update()
    if (active) this.applyReaction(preset, time, effectStrength)
    this.applyEffect()
  }

  /** Attaches the edge filter while jelly or heartRipple runs, and detaches it otherwise. */
  private applyEdge(edge: EffectResult['edge']): void {
    const plane = this.plane
    if (!edge) {
      if (this.edgeEffects && plane.filters?.length) plane.filters = null
      return
    }
    if (this.edgeEffects === undefined)
      this.edgeEffects = ImageEdgeEffects.create(this, this.frames[0]!, this.effectSettings.heart)
    if (!this.edgeEffects) return
    this.edgeEffects.setHeart(this.effectSettings.heart)
    const scale = Math.hypot(this.worldTransform.a, this.worldTransform.b) || 1
    this.edgeEffects.update(edge, scale)
    if (!plane.filters?.length) plane.filters = [this.edgeEffects.filter]
  }

  /** The effect runs after the preset, adding to its mesh and plane transform. */
  private applyEffect(): void {
    const plane = this.plane
    const strength = this.reducedMotion ? 0 : this.config.intensity / 0.6
    const result =
      this.effect && strength > 0
        ? applyImageEffect(
            this.effect,
            this.effectElapsed,
            {
              positions: plane.geometry.positions,
              plane,
              width: this.modelWidth,
              height: this.modelHeight
            },
            { ...this.effectSettings, strength }
          )
        : { tint: 0xffffff }
    if (this.effect && strength > 0) plane.geometry.getBuffer('aPosition').update()
    plane.tint = result.tint
    this.applyEdge(result.edge)
    if (result.ring) {
      // Created on first use, so pictures without a ripple get no extra layer.
      const layer = (this.effectLayer ??= this.addChild(new Graphics()))
      layer.clear()
      layer.visible = true
      layer.position.set(this.modelWidth / 2, this.modelHeight / 2)
      layer.scale.set(this.modelWidth / 256, this.modelHeight / 256)
      layer
        .circle(0, 7, result.ring.radius)
        .stroke({ color: 0xf5b8cf, width: 3, alpha: result.ring.alpha })
    } else if (this.effectLayer) {
      this.effectLayer.clear()
      this.effectLayer.visible = false
    }
  }

  private applyReaction(preset: ImageAnimationPreset, time: number, strength: number): void {
    const plane = this.plane
    if (preset === 'inflate') {
      const reaction = smooth((time - 0.12) / 0.2) * (1 - smooth((time - 2.85) / 0.55))
      const phase = Math.max(0, time - 0.16)
      const wobble = (Math.sin(phase * 11) + 0.25 * Math.sin(phase * 21)) * reaction * strength
      plane.x += (wobble * 3 * this.modelWidth) / 256
      plane.y -=
        (Math.abs(Math.sin(phase * 8)) * 2.3 * reaction * strength * this.modelHeight) / 256
      plane.rotation = wobble * 0.018
    } else if (preset === 'elastic' || preset === 'explosion') {
      const elastic = preset === 'elastic'
      const spring =
        Math.exp(-time * (elastic ? 2.9 : 6)) * Math.sin(time * (elastic ? 15 : 27)) * strength
      plane.scale.set(1 + spring * (elastic ? 0.4 : -0.12), 1 + spring * (elastic ? -0.32 : 0.1))
      plane.rotation = spring * (elastic ? 0.1 : 0.06)
      if (elastic)
        plane.y -=
          (Math.abs(Math.sin(time * 9)) *
            Math.exp(-time * 2.5) *
            63 *
            strength *
            this.modelHeight) /
          256
      else plane.x += (spring * 8 * this.modelWidth) / 256
    }
    if (preset === 'shatter' || preset === 'explosion' || preset === 'shockwave') {
      if (!this.motionEffects) {
        this.motionEffects = new ImageMotionEffects(this.modelWidth, this.modelHeight)
        this.addChild(this.motionEffects)
      }
      plane.visible = preset !== 'shatter'
      this.motionEffects.update(preset, time, strength, plane.texture)
    }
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
    this.motionEffects?.destroy()
    this.effectLayer?.destroy()
    if (this.edgeEffects) {
      this.plane.filters = null
      this.edgeEffects.destroy()
    }
    this.frames.forEach((frame) => frame.destroy(false))
    super.destroy(options)
  }
}
