import { expect, test } from 'vitest'
import { inputFiles, normalizePath, relativePath, toBrowserFiles } from './assets.js'

test('nested model references retain their package root and reject escaping paths', () => {
  expect(relativePath('../textures/body.png', 'Hero/model/hero.model3.json')).toBe(
    'Hero/textures/body.png'
  )
  expect(normalizePath('Hero\\textures/./body.png')).toBe('Hero/textures/body.png')
  expect(() => relativePath('../../outside.png', 'Hero/model.json')).toThrow('escapes')
  expect(() => relativePath('https://example.test/texture.png', 'model.json')).toThrow(
    'own package'
  )
})

test('engine FileLoader receives the explicit entry first and preserves folder paths', () => {
  const files = toBrowserFiles({
    kind: 'live2d',
    entry: 'Hero/hero.model3.json',
    emotions: [],
    warnings: [],
    files: [
      { path: 'Hero/texture.png', blob: new Blob(['texture']) },
      { path: 'Hero/hero.model3.json', blob: new Blob(['{}']) }
    ]
  })
  expect(files.map((file) => file.webkitRelativePath)).toEqual([
    'Hero/hero.model3.json',
    'Hero/texture.png'
  ])
})

test('a separately selected source keeps the companion folder prefix without duplicate files', () => {
  const entry = new File(['source'], 'hero.save')
  const folderEntry = new File(['source'], 'hero.save')
  const image = new File(['image'], 'body.png')
  Object.defineProperty(folderEntry, 'webkitRelativePath', { value: 'Hero/hero.save' })
  Object.defineProperty(image, 'webkitRelativePath', { value: 'Hero/art/body.png' })
  const prepared = inputFiles(entry, [folderEntry, image])
  expect(prepared.entry).toBe('Hero/hero.save')
  expect(prepared.files.map((file) => file.path)).toEqual(['Hero/hero.save', 'Hero/art/body.png'])
  expect(prepared.files[0]!.blob).toBe(entry)
})
