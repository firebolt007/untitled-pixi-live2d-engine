import { imageAnimationPresets } from './types.js'
import type {
  ImageAnimationConfig,
  ImageAnimationOptions,
  ImageEffectOptions,
  ImagePoint
} from './types.js'
export { imageAnimationPresets, imageEffects } from './types.js'
export { heartbeat, nagBeat, nagTiming } from './effects.js'

/** Display order and names shared by runtime choices and cached image libraries. */
export const imageMotionOptions = imageAnimationPresets.map((id) => ({
  id,
  label: id === 'shockwave' ? 'shock wave' : id === 'none' ? 'No deformation' : id
}))

function numberInRange(value: number, min: number, max: number, name: string): number {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new Error(`${name} must be between ${min} and ${max}`)
  return value
}

export function imageAnimationConfig(options: ImageAnimationOptions = {}): ImageAnimationConfig {
  // Older stored image packages may still name a removed motion.
  const legacyPreset = ['puppet', 'float', 'jelly'].includes(options.preset ?? '')
  const preset = legacyPreset ? 'breath' : (options.preset ?? 'breath')
  if (!imageAnimationPresets.includes(preset)) throw new Error('Unknown image animation preset')
  if (options.followPointer !== undefined && typeof options.followPointer !== 'boolean')
    throw new Error('followPointer must be a boolean')
  const config: ImageAnimationConfig = {
    preset,
    intensity: numberInRange(options.intensity ?? 0.6, 0, 1, 'Intensity'),
    speed: numberInRange(options.speed ?? 1, 0.1, 3, 'Speed'),
    followPointer: false
  }
  if (options.spritesheet) {
    const sheet = options.spritesheet
    const columns = numberInRange(sheet.columns, 1, 256, 'Columns')
    const rows = numberInRange(sheet.rows, 1, 256, 'Rows')
    const frames = numberInRange(sheet.frames ?? columns * rows, 1, 256, 'Frames')
    if (![columns, rows, frames].every(Number.isInteger) || frames > columns * rows)
      throw new Error(
        'Sprite sheet dimensions and frame count must be whole numbers that fit the grid'
      )
    if (sheet.loop !== undefined && typeof sheet.loop !== 'boolean')
      throw new Error('loop must be a boolean')
    config.spritesheet = {
      columns,
      rows,
      frames,
      fps: numberInRange(sheet.fps ?? 12, 1, 60, 'FPS'),
      loop: sheet.loop ?? true
    }
  }
  return config
}

/** Returns the logical size of one frame; rejects ambiguous fractional crops. */
export function imageFrameSize(
  width: number,
  height: number,
  options: ImageAnimationOptions = {}
): { width: number; height: number } {
  const { spritesheet } = imageAnimationConfig(options)
  const columns = spritesheet?.columns ?? 1
  const rows = spritesheet?.rows ?? 1
  if (!(width > 0) || !(height > 0) || width % columns || height % rows)
    throw new Error('Image dimensions must divide evenly into the sprite sheet grid')
  return { width: width / columns, height: height / rows }
}

/** Defaults for pictures whose face and heart positions are unknown. */
export const defaultImageFace: Readonly<ImagePoint> = Object.freeze({ x: 0.5, y: 0.3 })
export const defaultImageHeart: Readonly<ImagePoint> = Object.freeze({ x: 0.4, y: 0.66 })

function imagePoint(point: ImagePoint | undefined, fallback: ImagePoint, name: string): ImagePoint {
  if (point === undefined) return { x: fallback.x, y: fallback.y }
  return {
    x: numberInRange(point.x, 0, 1, `${name}.x`),
    y: numberInRange(point.y, 0, 1, `${name}.y`)
  }
}

/** Validates effect placement; missing points use the defaults. */
export function imageEffectConfig(options: ImageEffectOptions = {}): Required<ImageEffectOptions> {
  return {
    face: imagePoint(options.face, defaultImageFace, 'face'),
    heart: imagePoint(options.heart, defaultImageHeart, 'heart')
  }
}
