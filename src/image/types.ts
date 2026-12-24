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

/**
 * Extra movements layered on top of a motion preset, used for psychological states:
 * hop (happy), swell (confused), nag (nagging), puff (smug), jolt (shocked), sink (gloomy),
 * droop (bored), push (serious), ripple (a light shock wave), heartbeat (lovestruck), melt (afraid),
 * jelly (touched: the thin band along the outline sways) and heartRipple (a light ripple from the
 * heart to halfway to the edge). jelly and heartRipple need a WebGL renderer and the picture's
 * pixels; elsewhere only their colour change shows.
 */
export const imageEffects = [
  'hop',
  'swell',
  'nag',
  'puff',
  'jolt',
  'sink',
  'droop',
  'push',
  'ripple',
  'heartbeat',
  'melt',
  'jelly',
  'heartRipple'
] as const
export type ImageEffect = (typeof imageEffects)[number]

/** A point on the picture, as shares of its width and height (0 to 1). */
export interface ImagePoint {
  x: number
  y: number
}

/** Serializable placement of an effect on one picture. */
export interface ImageEffectOptions {
  /** Where the face probably is; swell, nag and puff grow around it. Default 50% across, 30% down. */
  face?: ImagePoint
  /** Where the heart is; heartbeat and heartRipple start there. Default 40% across, 66% down. */
  heart?: ImagePoint
}
