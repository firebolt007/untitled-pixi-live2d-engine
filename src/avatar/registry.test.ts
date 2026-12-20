import { Container, Ticker } from 'pixi.js'
import { expect, test, vi } from 'vitest'
import { AvatarRegistry } from './registry.js'
import { modelChoices } from './choices.js'
import { live2dAdapter } from './index.js'
import type { ModelPackage } from '../import/types.js'

const data = (kind = 'test'): ModelPackage => ({
  kind,
  entry: 'model.json',
  files: [],
  emotions: [],
  warnings: []
})

test('a registered format supplies its importer, choices, view and lifecycle without scene format branches', async () => {
  const registry = new AvatarRegistry()
  const view = new Container()
  const adapter = {
    format: 'test',
    extensions: ['.avatar'],
    importModel: () => Promise.resolve(data()),
    choices: () => ({
      expressions: [{ id: 'open', label: 'Open' }],
      motions: [{ id: 'wave', label: 'Wave' }]
    }),
    create: () => Promise.resolve({ view, width: 10, height: 20, destroy: () => view.destroy() })
  } satisfies import('./types.js').AvatarAdapter
  registry.register(adapter)
  const imported = await registry.importModel(new File([], 'test.avatar'), {}, () => {
    throw new Error('Fallback must not run')
  })
  expect(imported.version).toBe(1)
  expect(structuredClone(imported)).toEqual(imported)
  expect(registry.accept).toBe('.zip,.rar,.avatar')
  expect((await registry.choices(imported)).motions[0]?.id).toBe('wave')
  const ticker = new Ticker()
  const instance = await registry.create(imported, { ticker })
  expect(instance.view).toBe(view)
  instance.destroy()
  ticker.destroy()
  expect(view.destroyed).toBe(true)
  expect(() => registry.register(adapter)).toThrow('already registered')
  expect(() => registry.choices(data('missing'))).toThrow('Unsupported avatar format')
})

test('legacy Cubism 2 and modern Cubism packages expose expressions and stable group/index motion IDs independently', async () => {
  for (const settings of [
    { motions: { 'tap:body': [{ file: 'tap.mtn' }, { file: 'next.mtn' }] } },
    {
      FileReferences: {
        Motions: { 'tap:body': [{ File: 'tap.motion3.json' }, { File: 'next.motion3.json' }] }
      }
    }
  ]) {
    const model = data('live2d')
    model.emotions = [{ id: 'smile', label: 'Smile' }]
    model.files = [{ path: model.entry, blob: new Blob([JSON.stringify(settings)]) }]
    expect(await modelChoices(model)).toEqual({
      expressions: model.emotions,
      motions: [
        { id: 'motion:tap%3Abody:0', label: 'tap:body 1' },
        { id: 'motion:tap%3Abody:1', label: 'tap:body 2' }
      ]
    })
  }
  const image = await modelChoices(data('image'))
  expect(image.expressions).toEqual([])
  expect(image.motions).toEqual([
    { id: 'breath', label: 'breath' },
    { id: 'inflate', label: 'inflate' },
    { id: 'elastic', label: 'elastic' },
    { id: 'shockwave', label: 'shock wave' },
    { id: 'explosion', label: 'explosion' },
    { id: 'shatter', label: 'shatter' },
    { id: 'none', label: 'No deformation' }
  ])
  expect((await modelChoices(data('pngtuber'))).motions).toEqual([])
})

test('Live2D adapter applies expressions and native motions through independent hooks', async () => {
  const expression = vi.fn(() => Promise.resolve(true))
  const motion = vi.fn(() => Promise.resolve(true))
  const resetExpression = vi.fn()
  const stopAllMotions = vi.fn()
  const model = Object.assign(new Container(), {
    focus: vi.fn(),
    expression,
    motion,
    internalModel: {
      focusController: { focus: vi.fn() },
      motionManager: {
        stopAllMotions,
        expressionManager: { resetExpression }
      }
    }
  })
  const ticker = new Ticker()
  const avatar = await live2dAdapter.create(data('live2d'), {
    ticker,
    loadLive2D: () => Promise.resolve({ Live2DModel: { from: () => Promise.resolve(model) } })
  })
  await avatar.setExpression?.('smile')
  await avatar.setMotion?.('motion:tap%3Abody:1')
  expect(expression).toHaveBeenCalledWith('smile')
  expect(motion).toHaveBeenCalledWith('tap:body', 1, 3, { resetExpression: false })
  expect(resetExpression).not.toHaveBeenCalled()
  await avatar.setMotion?.(null)
  expect(stopAllMotions).toHaveBeenCalledOnce()
  await avatar.setExpression?.(null)
  expect(resetExpression).toHaveBeenCalledOnce()
  avatar.destroy()
  ticker.destroy()
})
