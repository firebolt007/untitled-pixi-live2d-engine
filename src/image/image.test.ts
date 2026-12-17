import { Texture, TextureSource, Ticker } from 'pixi.js'
import type { MeshPlane } from 'pixi.js'
import { expect, test } from 'vitest'
import { ImageAvatarModel } from './ImageAvatarModel.js'
import { imageAnimationConfig, imageFrameSize } from './config.js'

const texture = (): Texture =>
  new Texture({ source: new TextureSource({ width: 120, height: 80 }) })
const plane = (model: ImageAvatarModel): MeshPlane => model.children[0] as MeshPlane
const positions = (model: ImageAvatarModel): number[] => [...plane(model).geometry.positions]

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

test('puppet motion changes mesh vertices without changing caller layout or another instance', () => {
  const source = texture()
  const a = new ImageAvatarModel(source)
  const b = new ImageAvatarModel(source)
  a.position.set(123, 456)
  a.scale.set(2)
  const rest = positions(a)
  a.setSpeaking(true)
  for (let n = 0; n < 60; n++) a.update(1000 / 60)
  expect(positions(a)).not.toEqual(rest)
  expect(positions(b)).toEqual(rest)
  expect(a.position).toMatchObject({ x: 123, y: 456 })
  expect(a.scale.x).toBe(2)
  expect(positions(a).every(Number.isFinite)).toBe(true)
  // Bottom row stays on the baseline, including during speaking pulses.
  expect(positions(a).filter((_, index) => index >= rest.length - 18 && index % 2 === 1)).toEqual(
    Array<number>(9).fill(80)
  )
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

test('reduced motion resets mesh, pointer spring and sheet to baseline; resuming restarts playback', () => {
  const source = texture()
  const model = new ImageAvatarModel(source, {
    spritesheet: { columns: 3, rows: 2, fps: 10 }
  })
  const rest = positions(model)
  model.focus(10000, 0)
  model.setSpeaking(true)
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
  expect(model.supportsMouseTracking).toBe(true)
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

test('motion switching restores the imported preset and leaves layout and source texture ownership intact', () => {
  const source = texture()
  const model = new ImageAvatarModel(source, { preset: 'float' })
  const rest = positions(model)
  model.position.set(12, 34)
  model.setMotion('none')
  model.update(50)
  expect(positions(model)).toEqual(rest)
  expect(model.supportsMouseTracking).toBe(false)
  model.setMotion('jelly')
  model.focus(100, 0)
  model.update(50)
  expect(positions(model)).not.toEqual(rest)
  expect(model.supportsMouseTracking).toBe(true)
  model.setMotion(null)
  expect(model.supportsMouseTracking).toBe(false)
  model.update(50)
  expect(positions(model)).not.toEqual(rest)
  expect(model.position).toMatchObject({ x: 12, y: 34 })
  model.destroy()
  expect(source.source.destroyed).toBe(false)
  source.destroy(true)
})
