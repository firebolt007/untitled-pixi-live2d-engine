import { cp, mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const resolveDependency = createRequire(import.meta.url)
const archiveManifest = pathToFileURL(resolveDependency.resolve('libarchive.js/package.json'))
const archivePackage = new URL('./', archiveManifest)
const resolveArchiveDependency = createRequire(archiveManifest)
const comlinkPackage = new URL(
  './',
  pathToFileURL(resolveArchiveDependency.resolve('comlink/package.json'))
)
const root = new URL('../', import.meta.url)
const output = new URL('dist/pngtuber/', root)
await mkdir(output, { recursive: true })
await cp(new URL('src/pngtuber/motion.js', root), new URL('motion.js', output))
const modules = [
  'convert.py',
  'importers/__init__.py',
  'importers/godot_variant.py',
  'importers/pngtube_remix.py',
  'importers/pngtuber_plus.py'
]
for (const name of modules) {
  const target = new URL(`python/${name}`, output)
  await mkdir(new URL('./', target), { recursive: true })
  await cp(new URL(`pngtuber/${name}`, root), target)
}
await writeFile(new URL('python/files.json', output), JSON.stringify(modules))
const archive = new URL('dist/import/archive/', root)
await mkdir(archive, { recursive: true })
for (const name of ['libarchive.js', 'worker-bundle.js', 'libarchive.wasm']) {
  await cp(new URL(`dist/${name}`, archivePackage), new URL(name, archive))
}
await cp(new URL('LICENSE', archivePackage), new URL('LICENSE-libarchivejs', archive))
await cp(new URL('LICENSE', comlinkPackage), new URL('LICENSE-comlink', archive))
await cp(new URL('licenses/Libarchive-COPYING.txt', root), new URL('COPYING-libarchive', archive))
