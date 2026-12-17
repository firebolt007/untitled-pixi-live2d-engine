import { imageAnimationPresets } from './types.js'
import type { ImageAnimationConfig, ImageAnimationOptions } from './types.js'
export { imageAnimationPresets } from './types.js'

function numberInRange(value: number, min: number, max: number, name: string): number {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new Error(`${name} must be between ${min} and ${max}`)
  return value
}

export function imageAnimationConfig(options: ImageAnimationOptions = {}): ImageAnimationConfig {
  const preset = options.preset ?? 'puppet'
  if (!imageAnimationPresets.includes(preset)) throw new Error('Unknown image animation preset')
  if (options.followPointer !== undefined && typeof options.followPointer !== 'boolean')
    throw new Error('followPointer must be a boolean')
  const config: ImageAnimationConfig = {
    preset,
    intensity: numberInRange(options.intensity ?? 0.6, 0, 1, 'Intensity'),
    speed: numberInRange(options.speed ?? 1, 0.1, 3, 'Speed'),
    followPointer: options.followPointer ?? true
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
