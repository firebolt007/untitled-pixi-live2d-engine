import type { ImagePoint } from './types.js'

/** Sizes in the picture's pixels, and the ranges stored in the map's 8-bit channels. */
export const edgeMapSettings = Object.freeze({
  /** How far inside the outline the jelly reaches (it fades out by here). */
  bandIn: 34,
  /** How far outside the outline can be pulled out when the edge sways outward. */
  bandOut: 22,
  /** Depth below the outline stored in the red channel. */
  depthRange: 128,
  /** The green channel stores (distance from heart / heart-to-edge distance) / heartRange. */
  heartRange: 1.5,
  /** Longest side of the map; larger pictures are measured at a reduced size. */
  maxSize: 1024
})

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Chamfer (3-4) distance in pixels to the nearest seed. Off-picture pixels are never seeds. */
export function distanceTo(seed: Uint8Array, width: number, height: number): Float32Array {
  const d = new Float32Array(width * height)
  for (let i = 0; i < d.length; i++) d[i] = seed[i] ? 0 : 1e9
  const at = (i: number): number => d[i] ?? 1e9
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      let v = at(i)
      if (x > 0) v = Math.min(v, at(i - 1) + 3)
      if (y > 0) {
        v = Math.min(v, at(i - width) + 3)
        if (x > 0) v = Math.min(v, at(i - width - 1) + 4)
        if (x < width - 1) v = Math.min(v, at(i - width + 1) + 4)
      }
      d[i] = v
    }
  for (let y = height - 1; y >= 0; y--)
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x
      let v = at(i)
      if (x < width - 1) v = Math.min(v, at(i + 1) + 3)
      if (y < height - 1) {
        v = Math.min(v, at(i + width) + 3)
        if (x < width - 1) v = Math.min(v, at(i + width + 1) + 4)
        if (x > 0) v = Math.min(v, at(i + width - 1) + 4)
      }
      d[i] = v
    }
  for (let i = 0; i < d.length; i++) d[i] = at(i) / 3
  return d
}

/**
 * Distance from the heart to the body's edge in each direction (the first transparent gap
 * along the ray, ignoring gaps under 5 pixels), smoothed to its overall shape: the average plus
 * the first two harmonics around the circle. Following the exact edge makes a torn front.
 */
export function heartReach(
  inside: Uint8Array,
  width: number,
  height: number,
  hx: number,
  hy: number,
  bins = 720
): Float32Array {
  const raw = new Float32Array(bins)
  for (let bin = 0; bin < bins; bin++) {
    const angle = (bin / bins) * Math.PI * 2
    const cx = Math.cos(angle)
    const cy = Math.sin(angle)
    let r = 0
    let gap = 0
    for (; r < width + height; r++) {
      const x = Math.round(hx + cx * r)
      const y = Math.round(hy + cy * r)
      if (x < 0 || y < 0 || x >= width || y >= height) break // the picture's border counts
      gap = inside[y * width + x] ? 0 : gap + 1
      if (gap >= 5) {
        r -= 4
        break
      }
    }
    raw[bin] = Math.max(r, 4)
  }
  const coefficients: [number, number][] = []
  for (let order = 0; order <= 2; order++) {
    let c = 0
    let s = 0
    for (let bin = 0; bin < bins; bin++) {
      const a = (bin / bins) * Math.PI * 2 * order
      c += (raw[bin] ?? 0) * Math.cos(a)
      s += (raw[bin] ?? 0) * Math.sin(a)
    }
    coefficients.push([(c / bins) * (order ? 2 : 1), (s / bins) * (order ? 2 : 1)])
  }
  const reach = new Float32Array(bins)
  for (let bin = 0; bin < bins; bin++) {
    let value = 0
    coefficients.forEach(([c, s], order) => {
      const a = (bin / bins) * Math.PI * 2 * order
      value += c * Math.cos(a) + s * Math.sin(a)
    })
    reach[bin] = Math.max(8, value)
  }
  return reach
}

/**
 * RGBA map of one picture, from its alpha (RGBA data, row by row):
 * R = depth below the outline, G = share of the way from the heart to the edge,
 * B = how much a pixel takes part in the jelly, A = 255.
 * scale converts map pixels to picture pixels (1 / the reduction for large pictures).
 */
export function edgeMap(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  heart: ImagePoint,
  scale = 1
): Uint8ClampedArray {
  const { bandIn, bandOut, depthRange, heartRange } = edgeMapSettings
  const inside = new Uint8Array(width * height)
  const outside = new Uint8Array(width * height)
  for (let i = 0; i < width * height; i++) {
    inside[i] = (rgba[i * 4 + 3] ?? 0) >= 128 ? 1 : 0
    outside[i] = 1 - (inside[i] ?? 0)
  }
  const toOutside = distanceTo(outside, width, height) // body pixels: depth below the outline
  const toInside = distanceTo(inside, width, height) // empty pixels: distance out from the outline
  const hx = heart.x * width
  const hy = heart.y * height
  const reach = heartReach(inside, width, height, hx, hy)
  const bins = reach.length
  const out = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const isInside = inside[i] === 1
      // signed distance in picture pixels: negative inside, positive outside
      const signed = (isInside ? -((toOutside[i] ?? 0) - 0.5) : (toInside[i] ?? 0) - 0.5) * scale
      const band =
        signed < 0
          ? 1 - smoothstep(bandIn * 0.3, bandIn, -signed)
          : 1 - smoothstep(bandOut * 0.55, bandOut, signed)
      let share: number = heartRange // outside the body: never reached
      if (isInside) {
        const dx = x - hx
        const dy = y - hy
        const f = ((Math.atan2(dy, dx) / (Math.PI * 2)) * bins + bins) % bins
        const i0 = Math.floor(f)
        const k = f - i0
        const edge = (reach[i0] ?? 1) * (1 - k) + (reach[(i0 + 1) % bins] ?? 1) * k
        share = Math.min(heartRange, Math.hypot(dx, dy) / edge)
      }
      out[i * 4] = Math.round(Math.min(1, (isInside ? -signed : 0) / depthRange) * 255)
      out[i * 4 + 1] = Math.round((share / heartRange) * 255)
      out[i * 4 + 2] = Math.round(band * 255)
      out[i * 4 + 3] = 255
    }
  return out
}
