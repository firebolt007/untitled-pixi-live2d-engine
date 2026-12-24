import type { ImageAnimationPreset } from './types.js'

/** Seconds on the model's clock. Completed reactions return to breathing. */
export const imageMotionDuration: Record<ImageAnimationPreset, number> = {
  breath: Infinity,
  inflate: 3.4,
  elastic: 2.4,
  shockwave: 1.6,
  explosion: 1.8,
  shatter: 3.2,
  none: Infinity
}

export function clamp(value: number): number {
  return Math.min(1, Math.max(0, value))
}

export function smooth(value: number): number {
  const t = clamp(value)
  return t * t * (3 - 2 * t)
}

/** Stable per-particle variation, independent of global random state. */
export function variation(seed: number): number {
  const value = Math.sin(seed * 123.456 + 7.89) * 43758.5453
  return value - Math.floor(value)
}

/** Forward mesh equivalent of the demo's inverse bulge sampling. Reach is in 256-unit space. */
export function inflatedRadius(radius: number, strength: number, reach = 155): number {
  if (radius === 0 || radius >= reach || strength === 0) return radius
  let low = radius
  let high = reach
  for (let step = 0; step < 12; step++) {
    const target = (low + high) / 2
    const sample = target * (1 - strength * (1 - target / reach) ** 2)
    if (sample < radius) low = target
    else high = target
  }
  return (low + high) / 2
}
