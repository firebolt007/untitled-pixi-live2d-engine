import type { EdgeFrame } from './ImageEdgeEffects.js'
import { clamp, inflatedRadius, smooth } from './motion.js'
import type { ImageEffect, ImagePoint } from './types.js'

/** The mesh and plane transform of one frame, after the motion preset has been applied. */
export interface EffectFrame {
  positions: Float32Array
  plane: {
    x: number
    y: number
    scale: { x: number; y: number; set(x: number, y?: number): unknown }
  }
  width: number
  height: number
}

export interface EffectSettings {
  face: ImagePoint
  heart: ImagePoint
  /** 1 at the default intensity (0.6); 0 turns every effect off. */
  strength: number
}

export interface EffectResult {
  /** Multiply colour for the picture; 0xffffff leaves it unchanged. */
  tint: number
  /** A faint ring to draw (ripple), in the picture's 256-unit space around its centre. */
  ring?: { radius: number; alpha: number }
  /** Values for the edge filter (jelly, heartRipple); amplitudes in picture pixels. */
  edge?: EdgeFrame
}

const WHITE = 0xffffff

function mix(a: number, b: number, k: number): number {
  const channel = (shift: number): number => {
    const from = (a >> shift) & 255
    const to = (b >> shift) & 255
    return Math.round(from + (to - from) * clamp(k))
  }
  return (channel(16) << 16) | (channel(8) << 8) | channel(0)
}

/** Lub-dub: a strong beat, a softer one 0.22s later, then rest. Peaks overshoot like a cartoon. */
export function heartbeat(time: number): number {
  const phase = time % 0.95
  const bump = (start: number, length: number): number => {
    const p = (phase - start) / length
    return p < 0 || p > 1 ? 0 : Math.sin(p * Math.PI) * (1 - p * 0.3)
  }
  return bump(0, 0.14) + 0.65 * bump(0.22, 0.13)
}

/** Nagging rhythm: three beats ("blah blah blah"), then a pause, repeating. */
export const nagTiming = Object.freeze({
  beatLength: 0.55,
  beats: 3,
  pause: 0.75,
  inflateShare: 0.65
})

/**
 * Each beat puffs out (swell > 0) for most of the beat, then pulls in below rest (swell < 0) for
 * a shorter moment. beat counts the beats since the start, or is -1 during a pause, so a host
 * can keep a symbol in time with the picture.
 */
export function nagBeat(time: number): { swell: number; beat: number } {
  const { beatLength, beats, pause, inflateShare } = nagTiming
  const cycle = beats * beatLength + pause
  const round = Math.floor(time / cycle)
  const local = time - round * cycle
  const index = Math.floor(local / beatLength)
  if (index >= beats) return { swell: 0, beat: -1 }
  const p = (local - index * beatLength) / beatLength
  const insist = [1, 0.85, 1.1][index] ?? 1 // the last word of each burst is the strongest
  const swell =
    p < inflateShare
      ? 0.45 * Math.sin((Math.PI * p) / inflateShare)
      : -0.3 * Math.sin((Math.PI * (p - inflateShare)) / (1 - inflateShare))
  return { swell: insist * swell, beat: round * beats + index }
}

/**
 * Swell (amount > 0) or pinch (amount < 0) around a point. Reach is in 256-unit space.
 * keepPeak scales the amount so the biggest push matches the engine's reach of 155.
 */
function bulge(
  frame: EffectFrame,
  centre: ImagePoint,
  reach: number,
  amount: number,
  keepPeak: boolean
): void {
  const { positions, width: w, height: h } = frame
  const strength = keepPeak ? amount * (155 / reach) : amount
  if (strength === 0) return
  for (let index = 0; index < positions.length; index += 2) {
    const dx = ((positions[index] ?? 0) / w - centre.x) * 256
    const dy = ((positions[index + 1] ?? 0) / h - centre.y) * 256
    const radius = Math.hypot(dx, dy)
    if (radius === 0 || radius >= reach) continue
    const target =
      strength >= 0
        ? inflatedRadius(radius, strength, reach)
        : radius * (1 + strength * (1 - radius / reach) ** 2)
    positions[index] = (positions[index] ?? 0) + ((dx / radius) * (target - radius) * w) / 256
    positions[index + 1] =
      (positions[index + 1] ?? 0) + ((dy / radius) * (target - radius) * h) / 256
  }
}

/** Light shock wave (ripple): the motion preset's shock wave is strength 14 at 240 units/s. */
const RIPPLE = { strength: 3.5, speed: 150, life: 1.8, every: 2.6 }

/**
 * Adds one effect to a frame. Time is seconds since the effect was set. Mutates the frame's
 * positions and plane transform; returns the picture tint and an optional ring to draw.
 */
export function applyImageEffect(
  effect: ImageEffect,
  time: number,
  frame: EffectFrame,
  settings: EffectSettings
): EffectResult {
  const { positions, plane, width: w, height: h } = frame
  const s = settings.strength
  const colour = Math.min(1, s)
  const t = Math.max(0, time)
  switch (effect) {
    case 'hop': {
      // A small, regular hop: one every 0.9s, a little stretch in the air and a squash on landing.
      const local = t % 0.9
      const air = 0.38
      if (local < air) {
        const p = local / air
        plane.y -= h * 0.04 * s * 4 * p * (1 - p)
        plane.scale.set(plane.scale.x * (1 - 0.015 * s), plane.scale.y * (1 + 0.02 * s))
      } else if (local < air + 0.14) {
        const q = Math.sin(((local - air) / 0.14) * Math.PI)
        plane.scale.set(plane.scale.x * (1 + 0.035 * s * q), plane.scale.y * (1 - 0.045 * s * q))
      }
      return { tint: WHITE }
    }
    case 'swell': {
      // Swells around the face, holds with the inflate preset's timing, then settles.
      const amount =
        Math.min(0.95, 0.82 * (1 - (1 - clamp(t / 0.16)) ** 3) * (1 - smooth((t - 2.85) / 0.55))) *
        s
      bulge(frame, settings.face, 205, amount, true)
      return { tint: WHITE }
    }
    case 'nag':
      // Puffs out and pulls in around the face on the nagging rhythm.
      bulge(frame, settings.face, 205, nagBeat(t).swell * smooth(t / 0.2) * s, true)
      return { tint: WHITE }
    case 'puff': {
      // ドヤ: the whole figure puffs up a little in 0.6s, then stays expanded.
      const grow = 1 - (1 - clamp(t / 0.6)) ** 3
      bulge(frame, settings.face, 330, 0.22 * grow * s, false)
      return { tint: WHITE }
    }
    case 'jolt': {
      // ガーン: one hard jolt with a squash, then still and a little drained of colour.
      const shake = t < 0.35 ? Math.exp(-t * 9) * Math.sin(t * 70) : 0
      plane.x += shake * 0.02 * w * s
      const hit = t < 0.12 ? Math.sin((t / 0.12) * Math.PI) : 0
      plane.scale.set(plane.scale.x * (1 + 0.04 * hit * s), plane.scale.y * (1 - 0.06 * hit * s))
      return { tint: mix(WHITE, 0xd3d8e2, smooth((t - 0.1) / 0.4) * colour) }
    }
    case 'sink': {
      // Sinks a little and slumps (the top comes down more than the base); colour drains.
      const k = smooth(t / 1.6)
      for (let index = 1; index < positions.length; index += 2) {
        const v = (positions[index] ?? 0) / h
        positions[index] = (positions[index] ?? 0) + k * s * 0.035 * h * (1 - v)
      }
      plane.y += k * s * 0.012 * h
      plane.scale.set(plane.scale.x, plane.scale.y * (1 + 0.004 * s * Math.sin(t * 1.3)))
      return { tint: mix(WHITE, 0xc3cad8, k * colour) }
    }
    case 'droop': {
      // Slow, heavy breathing; the top sags and leans a little to one side.
      const k = smooth(t / 1.2)
      const breath = Math.sin(t * 1.1)
      for (let index = 0; index < positions.length; index += 2) {
        const v = (positions[index + 1] ?? 0) / h
        positions[index + 1] =
          (positions[index + 1] ?? 0) +
          s * (k * 0.02 * h * (1 - v) ** 1.5 - breath * 0.006 * h * (1 - v))
        positions[index] = (positions[index] ?? 0) + s * k * 0.012 * w * (1 - v) ** 2
      }
      return { tint: WHITE }
    }
    case 'push': {
      // A slow push-in toward the viewer, then still.
      const grow = 1 + 0.07 * s * smooth(t / 2.4)
      plane.scale.set(plane.scale.x * grow, plane.scale.y * grow)
      return { tint: WHITE }
    }
    case 'ripple': {
      // A light, slow shock wave from the picture's centre, one every 2.6s.
      const local = t % RIPPLE.every
      if (local >= RIPPLE.life) return { tint: WHITE }
      for (let index = 0; index < positions.length; index += 2) {
        const dx = ((positions[index] ?? 0) / w - 0.5) * 256
        const dy = ((positions[index + 1] ?? 0) / h - 135 / 256) * 256
        const radius = Math.hypot(dx, dy)
        if (radius === 0) continue
        const distance = radius - local * RIPPLE.speed
        const wave =
          Math.sin(distance * 0.16) *
          Math.exp((-distance * distance) / 1100) *
          RIPPLE.strength *
          s *
          Math.exp(-local * 0.45)
        positions[index] = (positions[index] ?? 0) - ((dx / radius) * wave * w) / 256
        positions[index + 1] = (positions[index + 1] ?? 0) - ((dy / radius) * wave * h) / 256
      }
      return {
        tint: WHITE,
        ring: { radius: local * RIPPLE.speed, alpha: clamp(1 - local / RIPPLE.life) * 0.2 * colour }
      }
    }
    case 'heartbeat': {
      // The chest swells toward the heart on each beat, and the body squashes a little with it.
      const beat = heartbeat(t) * smooth(t / 0.4) * s
      const cx = settings.heart.x * w
      const cy = settings.heart.y * h
      const radius = 0.26 * Math.min(w, h)
      for (let index = 0; index < positions.length; index += 2) {
        const dx = (positions[index] ?? 0) - cx
        const dy = (positions[index + 1] ?? 0) - cy
        const distance = Math.hypot(dx, dy)
        if (distance >= radius || distance === 0) continue
        const push = beat * 0.09 * radius * (1 - distance / radius) ** 2
        positions[index] = (positions[index] ?? 0) + (dx / distance) * push
        positions[index + 1] = (positions[index + 1] ?? 0) + (dy / distance) * push
      }
      plane.scale.set(plane.scale.x * (1 + 0.025 * beat), plane.scale.y * (1 - 0.018 * beat))
      return { tint: WHITE }
    }
    case 'jelly':
      // Only the thin band along the outline sways (the engine's old Jelly motion); warmth
      // arrives slowly after the jelly has started, then stays.
      return {
        tint: mix(WHITE, 0xffe6d0, smooth((t - 0.5) / 1.8) * colour),
        edge: {
          jellyAmp: 5 * s * smooth(t / 0.5),
          jellyTime: t,
          heartFront: 0,
          heartAmp: 0,
          heartShade: 0
        }
      }
    case 'heartRipple': {
      // One light ripple from the heart, slowing as it nears halfway to the edge, where it fades;
      // a little warmth arrives with it and stays.
      const rt = t - 0.2
      const edge: EdgeFrame = {
        jellyAmp: 0,
        jellyTime: 0,
        heartFront: 0,
        heartAmp: 0,
        heartShade: 0
      }
      if (rt > 0 && rt < 1.3) {
        const p = rt / 1.3
        const envelope = smooth(rt / 0.15) * (1 - smooth((p - 0.6) / 0.4))
        edge.heartFront = 0.5 * (1 - (1 - p) ** 2)
        edge.heartAmp = 3 * s * envelope
        edge.heartShade = 0.05 * colour * envelope
      }
      return { tint: mix(WHITE, 0xfff0e2, smooth((t - 0.2) / 1.6) * colour), edge }
    }
    case 'melt': {
      // Faint tremble in bursts; the lower half melts and drips; colours cool.
      const k = smooth(t / 1.8)
      for (let index = 0; index < positions.length; index += 2) {
        const u = (positions[index] ?? 0) / w
        const v = (positions[index + 1] ?? 0) / h
        const drip = 0.55 + 0.45 * Math.sin(u * 11 + 1.7) * Math.sin(u * 5.3 + t * 0.4)
        positions[index + 1] = (positions[index + 1] ?? 0) + k * s * 0.05 * h * v ** 2.2 * drip
        positions[index] =
          (positions[index] ?? 0) +
          k *
            s *
            ((u - 0.5) * w * 0.05 * v ** 3 +
              0.008 * w * v * Math.sin(v * 13 - t * 1.4 * 2 * Math.PI))
      }
      const burst = 0.55 + 0.45 * Math.max(0, Math.sin(t * 1.7))
      plane.x += k * s * burst * 0.0025 * w * (Math.sin(t * 9 * 6.28) + 0.5 * Math.sin(t * 9 * 9.1))
      plane.y += k * s * burst * 0.00125 * h * Math.sin(t * 9 * 7.3)
      return { tint: mix(WHITE, 0xb9c6de, k * colour) }
    }
  }
}
