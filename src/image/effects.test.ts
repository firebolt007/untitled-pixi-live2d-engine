import { Texture, TextureSource } from 'pixi.js'
import type { Graphics, MeshPlane } from 'pixi.js'
import { expect, test } from 'vitest'
import { ImageAvatarModel } from './ImageAvatarModel.js'
import { heartbeat, nagBeat } from './effects.js'
import { imageEffects } from './types.js'
import type { ImageEffect, ImagePoint } from './types.js'

const texture = (): Texture =>
  new Texture({ source: new TextureSource({ width: 120, height: 80 }) })
const plane = (model: ImageAvatarModel): MeshPlane => model.children[0] as MeshPlane
const positions = (model: ImageAvatarModel): number[] => [...plane(model).geometry.positions]
const advance = (model: ImageAvatarModel, milliseconds: number): void => {
  for (let remaining = milliseconds; remaining > 0; remaining -= 50)
    model.update(Math.min(50, remaining))
}
const pose = (model: ImageAvatarModel): unknown => ({
  vertices: positions(model),
  x: plane(model).x,
  y: plane(model).y,
  scaleX: plane(model).scale.x,
  scaleY: plane(model).scale.y,
  rotation: plane(model).rotation,
  tint: plane(model).tint
})

/** A moment at which each effect is clearly moving. */
const active: Record<ImageEffect, number> = {
  hop: 200,
  swell: 1000,
  nag: 150,
  puff: 1000,
  jolt: 50,
  sink: 1000,
  droop: 1000,
  push: 1000,
  ripple: 400,
  heartbeat: 1000,
  melt: 1000,
  jelly: 1000, // without readable pixels (as here) only the warm tint shows
  heartRipple: 1000
}

test('every effect moves the picture on top of its preset, and removing it restores the preset pose', () => {
  for (const effect of imageEffects) {
    const source = texture()
    const withEffect = new ImageAvatarModel(source, { preset: 'none' })
    const plain = new ImageAvatarModel(source, { preset: 'none' })
    withEffect.setEffect(effect)
    advance(withEffect, active[effect])
    advance(plain, active[effect])
    expect(pose(withEffect), effect).not.toEqual(pose(plain))
    expect(positions(withEffect).every(Number.isFinite), effect).toBe(true)
    withEffect.setEffect(null)
    expect(pose(withEffect), effect).toEqual(pose(plain))
    expect(plane(withEffect).tint).toBe(0xffffff)
    withEffect.destroy()
    plain.destroy()
    expect(source.source.destroyed).toBe(false)
    source.destroy(true)
  }
})

test('swell grows around the given face position', () => {
  const movement = (face: ImagePoint): { upper: number; lower: number } => {
    const source = texture()
    const model = new ImageAvatarModel(source, { preset: 'none' })
    const rest = positions(model)
    model.setEffect('swell', { face })
    advance(model, 1000)
    const now = positions(model)
    let upper = 0
    let lower = 0
    for (let index = 0; index < rest.length; index += 2) {
      const moved = Math.hypot(now[index]! - rest[index]!, now[index + 1]! - rest[index + 1]!)
      if (rest[index + 1]! < 40) upper += moved
      else lower += moved
    }
    model.destroy()
    source.destroy(true)
    return { upper, lower }
  }
  const high = movement({ x: 0.5, y: 0.2 })
  const low = movement({ x: 0.5, y: 0.8 })
  expect(high.upper).toBeGreaterThan(high.lower)
  expect(low.lower).toBeGreaterThan(low.upper)
})

test('reduced motion and zero intensity turn effects off without extra layers', () => {
  const source = texture()
  const model = new ImageAvatarModel(source, { preset: 'none' })
  model.setMotion('none') // lays out the rest pose
  const rest = pose(model)
  model.setEffect('sink')
  advance(model, 1000)
  expect(pose(model)).not.toEqual(rest)
  model.setReducedMotion(true)
  expect(pose(model)).toEqual(rest)
  advance(model, 1000)
  expect(pose(model)).toEqual(rest)
  // Resuming restarts the effect's clock: sink starts from the rest pose again.
  model.setReducedMotion(false)
  expect(pose(model)).toEqual(rest)
  model.destroy()

  const quiet = new ImageAvatarModel(source, { preset: 'none', intensity: 0 })
  quiet.setMotion('none')
  const quietRest = pose(quiet)
  quiet.setEffect('ripple')
  advance(quiet, 400)
  expect(pose(quiet)).toEqual(quietRest)
  expect(quiet.children).toHaveLength(1)
  quiet.destroy()
  source.destroy(true)
})

test('the ripple ring layer is created on first use, shown only while a ripple is active, and released', () => {
  const source = texture()
  const model = new ImageAvatarModel(source, { preset: 'none' })
  model.setEffect('ripple')
  expect(model.children).toHaveLength(2)
  advance(model, 400)
  const ring = model.children[1] as Graphics
  expect(ring.visible).toBe(true)
  advance(model, 2000) // 2.4s: between ripples
  expect(ring.visible).toBe(false)
  advance(model, 400) // the next ripple
  expect(ring.visible).toBe(true)
  model.setEffect(null)
  expect(ring.visible).toBe(false)
  model.destroy()
  expect(ring.destroyed).toBe(true)
  expect(source.source.destroyed).toBe(false)
  source.destroy(true)
})

test('unknown effects and invalid placements are rejected without changing the current effect', () => {
  const source = texture()
  const model = new ImageAvatarModel(source, { preset: 'none' })
  model.setEffect('swell')
  advance(model, 500)
  const before = pose(model)
  expect(() => model.setEffect('wobble' as ImageEffect)).toThrow()
  expect(() => model.setEffect('nag', { face: { x: 2, y: 0.3 } })).toThrow()
  expect(() => model.setEffect('heartbeat', { heart: { x: 0.5, y: NaN } })).toThrow()
  expect(pose(model)).toEqual(before)
  model.destroy()
  source.destroy(true)
})

test('nagging rhythm: three beats then a pause, each puff longer than its pull-in', () => {
  let puffing = 0
  let pulling = 0
  let resting = 0
  const step = 0.001
  for (let time = 0; time < 2.4; time += step) {
    const { swell } = nagBeat(time)
    if (swell > 1e-9) puffing += step
    else if (swell < -1e-9) pulling += step
    else resting += step
  }
  expect(puffing).toBeCloseTo(3 * 0.55 * 0.65, 1)
  expect(pulling).toBeCloseTo(3 * 0.55 * 0.35, 1)
  expect(resting).toBeCloseTo(0.75, 1)
  expect(nagBeat(1.7).beat).toBe(-1)
  expect(nagBeat(2.45).beat).toBe(3)
})

test('heartbeat: a strong beat, a softer one, then rest, every 0.95s', () => {
  expect(heartbeat(0.07)).toBeGreaterThan(heartbeat(0.285))
  expect(heartbeat(0.285)).toBeGreaterThan(0)
  expect(heartbeat(0.6)).toBe(0)
  expect(heartbeat(0.95 + 0.07)).toBeCloseTo(heartbeat(0.07), 6)
})

test('jelly and heartRipple only warm the colour when the picture cannot be read, without extra layers', () => {
  const source = texture()
  for (const effect of ['jelly', 'heartRipple'] as const) {
    const model = new ImageAvatarModel(source, { preset: 'none' })
    model.setMotion('none')
    const rest = positions(model)
    model.setEffect(effect)
    advance(model, 2500)
    expect(positions(model)).toEqual(rest)
    expect(plane(model).tint).not.toBe(0xffffff)
    expect(plane(model).filters ?? []).toHaveLength(0)
    expect(model.children).toHaveLength(1)
    model.setEffect(null)
    expect(plane(model).tint).toBe(0xffffff)
    model.destroy()
  }
  source.destroy(true)
})
