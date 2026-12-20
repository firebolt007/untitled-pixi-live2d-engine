import { Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js'
import { clamp, smooth, variation } from './motion.js'
import type { ImageAnimationPreset } from './types.js'

interface Fragment {
  sprite: Sprite
  texture: Texture
  x: number
  y: number
  dx: number
  dy: number
  rotation: number
}

/** Temporary visual layers; textures share the image source and use the model's clock. */
export class ImageMotionEffects extends Container {
  private graphics = new Graphics()
  private pieces = new Container()
  private fragments: Fragment[] = []
  private frame?: Texture

  constructor(
    private modelWidth: number,
    private modelHeight: number
  ) {
    super()
    this.graphics.position.set(modelWidth / 2, modelHeight / 2)
    this.graphics.scale.set(modelWidth / 256, modelHeight / 256)
    this.pieces.position.set(modelWidth / 2, modelHeight / 2)
    this.addChild(this.pieces, this.graphics)
  }

  reset(): void {
    this.visible = false
    this.pieces.visible = false
    this.graphics.clear()
  }

  update(preset: ImageAnimationPreset, time: number, strength: number, frame: Texture): void {
    this.reset()
    this.visible = true
    if (preset === 'shatter') this.shatter(time, strength, frame)
    else if (preset === 'explosion') this.explosion(time, strength)
    else if (preset === 'shockwave' && time < 1.1) {
      this.graphics.circle(0, 7, time * 240).stroke({
        color: 0x91c9ef,
        width: 3,
        alpha: clamp(1 - time / 1.1) * 0.65 * clamp(strength)
      })
    }
  }

  private prepareFragments(frame: Texture): void {
    if (this.frame === frame) return
    const width = frame.width / 10
    const height = frame.height / 10
    for (let index = 0; index < 100; index++) {
      const x = (index % 10) * width
      const y = Math.floor(index / 10) * height
      const crop = new Rectangle(frame.frame.x + x, frame.frame.y + y, width, height)
      const existing = this.fragments[index]
      if (existing) {
        existing.texture.frame.copyFrom(crop)
        existing.texture.update()
        continue
      }
      const texture = new Texture({ source: frame.source, frame: crop, dynamic: true })
      const sprite = new Sprite(texture)
      sprite.anchor.set(0.5)
      this.pieces.addChild(sprite)
      const angle =
        Math.atan2(y / height - 4.5, x / width - 4.5) + (variation(index + 29) - 0.5) * 0.45
      this.fragments.push({
        sprite,
        texture,
        x: x + width / 2 - this.modelWidth / 2,
        y: y + height / 2 - this.modelHeight / 2,
        dx: (Math.cos(angle) * (80 + variation(index + 30) * 95) * this.modelWidth) / 256,
        dy: (Math.sin(angle) * (60 + variation(index + 31) * 90) * this.modelHeight) / 256,
        rotation: (variation(index + 32) - 0.5) * 3
      })
    }
    this.frame = frame
  }

  private shatter(time: number, strength: number, frame: Texture): void {
    this.prepareFragments(frame)
    this.pieces.visible = true
    const spread =
      time < 0.9
        ? 1 - (1 - clamp(time / 0.9)) ** 3
        : time < 1.65
          ? 1
          : 1 - smooth((time - 1.65) / 1.25)
    const amount = spread * Math.min(strength, 1.25)
    // Pull back as the pieces fly out, keeping the reaction inside its portrait slot.
    this.pieces.scale.set(1 - amount * 0.5)
    for (const fragment of this.fragments) {
      fragment.sprite.position.set(
        fragment.x + fragment.dx * amount,
        fragment.y + fragment.dy * amount
      )
      fragment.sprite.rotation = fragment.rotation * amount
      fragment.sprite.scale.set(1 - amount * 0.18)
    }
  }

  private explosion(time: number, strength: number): void {
    const graphics = this.graphics
    const alpha = clamp(strength)
    const age = Math.max(0, time - 0.06)
    for (let index = 0; index < 14; index++) {
      const angle = (index / 14) * Math.PI * 2
      const distance = (25 + age * 95) * strength
      graphics
        .circle(Math.cos(angle) * distance, Math.sin(angle) * distance - age * 28, 8 + age * 30)
        .fill({ color: 0x90949e, alpha: clamp((1.5 - time) / 1.5) * 0.2 * alpha })
    }
    for (let index = 0; index < 68; index++) {
      const age = time - variation(index + 12) * 0.14
      if (age < 0 || age > 1.3) continue
      const angle = (index / 68) * Math.PI * 2 + variation(index + 8) * 0.3
      const distance = (28 + (90 + variation(index + 9) * 170) * age) * strength
      const x = Math.cos(angle) * distance
      const y = Math.sin(angle) * distance + age * age * 70
      const rotation = variation(index + 11) * 6 + age * 3
      const size = (3 + variation(index + 10) * 10) * (1 - age * 0.45)
      const dx = (Math.cos(rotation) * size) / 2
      const dy = (Math.sin(rotation) * size) / 2
      const nx = -dy * 0.45
      const ny = dx * 0.45
      graphics
        .poly([
          x - dx - nx,
          y - dy - ny,
          x + dx - nx,
          y + dy - ny,
          x + dx + nx,
          y + dy + ny,
          x - dx + nx,
          y - dy + ny
        ])
        .fill({ color: index % 3 ? 0xff8a30 : 0xffd36a, alpha: clamp(1 - age / 1.3) * alpha })
    }
    if (time < 0.65) {
      graphics.circle(0, 0, (15 + time * 285) * strength).stroke({
        color: 0xff8a30,
        width: 6 * (1 - time / 0.65) + 1,
        alpha: (1 - time / 0.65) * 0.8 * alpha
      })
    }
  }

  override destroy(): void {
    if (this.destroyed) return
    super.destroy({ children: true })
    this.fragments.forEach(({ texture }) => texture.destroy(false))
    this.fragments = []
    this.frame = undefined
  }
}
