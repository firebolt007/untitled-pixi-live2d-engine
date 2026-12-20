export const imageAnimationPresets = [
  'breath',
  'inflate',
  'elastic',
  'shockwave',
  'explosion',
  'shatter',
  'none'
] as const
export type ImageAnimationPreset = (typeof imageAnimationPresets)[number]

/** An evenly spaced sheet, read left-to-right, then top-to-bottom. */
export interface ImageSpriteSheet {
  columns: number
  rows: number
  frames?: number
  fps?: number
  loop?: boolean
}

/** Serializable; independent of reader state, DOM controls and GPU resources. */
export interface ImageAnimationOptions {
  preset?: ImageAnimationPreset
  intensity?: number
  speed?: number
  /** @deprecated Accepted for stored packages; image motions do not follow the pointer. */
  followPointer?: boolean
  spritesheet?: ImageSpriteSheet
}

export interface ImageAnimationConfig {
  preset: ImageAnimationPreset
  intensity: number
  speed: number
  followPointer: boolean
  spritesheet?: Required<ImageSpriteSheet>
}
