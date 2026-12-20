import { Texture, TextureSource, Ticker } from 'pixi.js'
import type { Container, MeshPlane, Sprite } from 'pixi.js'
import { expect, test } from 'vitest'
import { ImageAvatarModel } from './ImageAvatarModel.js'
import { imageAnimationConfig, imageAnimationPresets, imageFrameSize } from './config.js'
import type { ImageAnimationOptions } from './types.js'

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
  visible: plane(model).visible
})

test('configuration is cloneable and rejects invalid imports before allocating frame textures', () => {
  expect(structuredClone(imageAnimationConfig())).toEqual(imageAnimationConfig())
  for (const options of [
    { intensity: NaN },
    { speed: Infinity },
    { speed: 0 },
    { intensity: -1 },
    { spritesheet: { columns: 2.5, rows: 1 } },
    { spritesheet: { columns: 2, rows: 2, frames: 5 } },
    { spritesheet: { columns: 256, rows: 256 } },
    { spritesheet: { columns: 2, rows: 1, fps: 0 } }
  ])
    expect(() => imageAnimationConfig(options)).toThrow()
  expect(imageFrameSize(120, 80, { spritesheet: { columns: 3, rows: 2 } })).toEqual({
    width: 40,
    height: 40
  })
  expect(() => imageFrameSize(121, 80, { spritesheet: { columns: 3, rows: 2 } })).toThrow()
})

test('breath motion changes mesh vertices without changing caller layout or another instance', () => {
  const source = texture()
  const a = new ImageAvatarModel(source)
  const b = new ImageAvatarModel(source)
  a.position.set(123, 456)
  a.scale.set(2)
  const rest = positions(a)
  for (let n = 0; n < 60; n++) a.update(1000 / 60)
  expect(positions(a)).not.toEqual(rest)
  expect(positions(b)).toEqual(rest)
  expect(a.position).toMatchObject({ x: 123, y: 456 })
  expect(a.scale.x).toBe(2)
  expect(positions(a).every(Number.isFinite)).toBe(true)
  // Breathing keeps the bottom row anchored to the baseline.
  const bottom = positions(a).filter((_, index) => index % 2 === 1 && rest[index] === 80)
  expect(bottom).toEqual(rest.filter((value, index) => index % 2 === 1 && value === 80))
  a.destroy()
  b.destroy()
  expect(source.source.destroyed).toBe(false)
  source.destroy(true)
})

test('a multi-row sheet uses frame dimensions and stops on its final frame for one-shot playback', () => {
  const source = texture()
  const model = new ImageAvatarModel(source, {
    preset: 'none',
    spritesheet: { columns: 3, rows: 2, frames: 5, fps: 10, loop: false }
  })
  expect(model.modelWidth).toBe(40)
  expect(model.modelHeight).toBe(40)
  for (let n = 0; n < 5; n++) model.update(50)
  expect(plane(model).texture.frame).toMatchObject({ x: 80, y: 0, width: 40, height: 40 })
  for (let n = 0; n < 20; n++) model.update(50)
  expect(plane(model).texture.frame).toMatchObject({ x: 40, y: 40 })
  model.destroy()
  source.destroy(true)
})

test('reduced motion resets mesh and sheet to baseline; resuming restarts playback', () => {
  const source = texture()
  const model = new ImageAvatarModel(source, {
    spritesheet: { columns: 3, rows: 2, fps: 10 }
  })
  const rest = positions(model)
  for (let n = 0; n < 8; n++) model.update(50)
  expect(positions(model)).not.toEqual(rest)
  model.setReducedMotion(true)
  model.update(1000)
  expect(positions(model)).toEqual(rest)
  expect(plane(model).texture.frame).toMatchObject({ x: 0, y: 0 })
  model.setReducedMotion(false)
  model.update(50)
  expect(positions(model)).not.toEqual(rest)
  model.destroy()
  source.destroy(true)
})

test('only caller ticker drives frames and destroy removes callbacks without destroying borrowed texture', () => {
  const source = texture()
  const ticker = new Ticker()
  const model = new ImageAvatarModel(source, {}, ticker)
  expect(ticker.count).toBe(1)
  expect(ticker.started).toBe(false)
  expect(model.supportsMouseTracking).toBe(false)
  model.destroy()
  model.destroy()
  expect(ticker.count).toBe(0)
  expect(source.source.destroyed).toBe(false)
  ticker.destroy()
  source.destroy(true)
})

test('sheet clock never registers an AnimatedSprite on the shared ticker', () => {
  const count = Ticker.shared.count
  const source = texture()
  const model = new ImageAvatarModel(source, { spritesheet: { columns: 3, rows: 1 } })
  expect(Ticker.shared.count).toBe(count)
  model.destroy()
  expect(Ticker.shared.count).toBe(count)
  source.destroy(true)
})

test('motion switching restores imported breathing and leaves layout and source texture ownership intact', () => {
  const source = texture()
  const model = new ImageAvatarModel(source, { preset: 'breath' })
  const rest = positions(model)
  model.position.set(12, 34)
  model.setMotion('none')
  model.update(50)
  expect(positions(model)).toEqual(rest)
  expect(model.supportsMouseTracking).toBe(false)
  model.setMotion(null)
  model.update(50)
  expect(positions(model)).not.toEqual(rest)
  model.setMotion('none')
  expect(positions(model)).toEqual(rest)
  model.setMotion('breath')
  model.update(50)
  expect(positions(model)).not.toEqual(rest)
  expect(model.position).toMatchObject({ x: 12, y: 34 })
  model.destroy()
  expect(source.source.destroyed).toBe(false)
  source.destroy(true)
})

test('previously stored removed presets load as breathing while unknown presets still fail', () => {
  expect(imageAnimationConfig().preset).toBe('breath')
  for (const preset of ['puppet', 'float', 'jelly']) {
    const stored = JSON.parse(JSON.stringify({ preset })) as ImageAnimationOptions
    const source = texture()
    const model = new ImageAvatarModel(source, stored)
    const rest = positions(model)
    expect(imageAnimationConfig(stored).preset).toBe('breath')
    model.update(50)
    expect(positions(model)).not.toEqual(rest)
    expect(model.supportsMouseTracking).toBe(false)
    model.destroy()
    source.destroy(true)
  }
  expect(() =>
    imageAnimationConfig({ preset: 'unknown' } as unknown as ImageAnimationOptions)
  ).toThrow('Unknown image animation preset')
})

test('all reactions replay deterministically, settle into breathing, and preserve caller layout', () => {
  const source = texture()
  const model = new ImageAvatarModel(source)
  model.position.set(123, 456)
  model.scale.set(2)
  model.rotation = 0.3
  for (const preset of imageAnimationPresets.filter((id) => id !== 'breath' && id !== 'none')) {
    model.setMotion(preset)
    advance(model, 200)
    const first = pose(model)
    model.setMotion(preset)
    advance(model, 200)
    expect(pose(model), `${preset} replay`).toEqual(first)
    expect(model.position).toMatchObject({ x: 123, y: 456 })
    expect(model.scale).toMatchObject({ x: 2, y: 2 })
    expect(model.rotation).toBe(0.3)
    advance(model, 3400)
    expect(plane(model).visible).toBe(true)
    expect(model.children.slice(1).every((child) => !child.visible)).toBe(true)
    const settled = positions(model)
    advance(model, 250)
    expect(positions(model), `${preset} returns to breathing`).not.toEqual(settled)
  }
  model.destroy()
  expect(source.source.destroyed).toBe(false)
  source.destroy(true)
})

test('inflate holds an outward bulge with continuing wobble and no inward pinch', () => {
  const source = texture()
  const model = new ImageAvatarModel(source)
  const rest = positions(model)
  model.setMotion('inflate')
  advance(model, 600)
  const expanded = positions(model)
  const firstPose = pose(model)
  advance(model, 600)
  expect(positions(model)).toEqual(expanded)
  expect(pose(model)).not.toEqual(firstPose)
  // Every deformed vertex stays at least as far from the bulge center as at rest.
  for (let index = 0; index < rest.length; index += 2) {
    const radius = (points: number[]): number =>
      Math.hypot((points[index]! / 120 - 0.5) * 256, (points[index + 1]! / 80) * 256 - 135)
    expect(radius(expanded)).toBeGreaterThanOrEqual(radius(rest) - 0.001)
  }
  model.destroy()
  source.destroy(true)
})

test('switching off and reduced motion restore the full picture without particles or fragments', () => {
  const source = texture()
  const model = new ImageAvatarModel(source)
  const rest = positions(model)
  for (const preset of imageAnimationPresets) {
    model.setMotion(preset)
    advance(model, 300)
    model.setReducedMotion(true)
    advance(model, 500)
    expect(positions(model)).toEqual(rest)
    expect(plane(model).visible).toBe(true)
    expect(plane(model).scale).toMatchObject({ x: 1, y: 1 })
    expect(plane(model).rotation).toBe(0)
    expect(model.children.slice(1).every((child) => !child.visible)).toBe(true)
    model.setReducedMotion(false)
    model.setMotion('none')
    advance(model, 100)
    expect(positions(model)).toEqual(rest)
    expect(plane(model).visible).toBe(true)
    expect(model.children.slice(1).every((child) => !child.visible)).toBe(true)
  }
  model.destroy()
  source.destroy(true)
})

test('shatter follows spritesheet frames, reuses fragment textures and releases only owned resources', () => {
  const source = texture()
  const model = new ImageAvatarModel(source, {
    preset: 'shatter',
    spritesheet: { columns: 3, rows: 2, fps: 10 }
  })
  model.update(50)
  expect(plane(model).visible).toBe(false)
  const effects = model.children[1] as Container
  const pieces = effects.children[0] as Container<Sprite>
  expect(pieces.children).toHaveLength(100)
  const owned = pieces.children.map((sprite) => sprite.texture)
  const crop = { ...owned[0]!.frame }
  model.update(50)
  expect(owned[0]!.frame.x).toBe(crop.x + 40)
  expect(pieces.children.map((sprite) => sprite.texture)).toEqual(owned)
  model.destroy()
  expect(owned.every((texture) => texture.destroyed)).toBe(true)
  expect(source.source.destroyed).toBe(false)
  source.destroy(true)
})

test('zero intensity disables every reaction without allocating visual effect layers', () => {
  const source = texture()
  const model = new ImageAvatarModel(source, { intensity: 0 })
  const rest = positions(model)
  // Establish the internal pivot used for reactions without changing the displayed picture.
  model.setMotion('none')
  const baseline = pose(model)
  for (const preset of imageAnimationPresets) {
    model.setMotion(preset)
    advance(model, 400)
    expect(pose(model)).toEqual(baseline)
    expect(positions(model)).toEqual(rest)
    expect(model.children).toHaveLength(1)
  }
  model.destroy()
  source.destroy(true)
})
