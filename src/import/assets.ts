import type { ModelFile, ModelPackage } from './types.js'

export function normalizePath(path: string): string {
  const parts: string[] = []
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!parts.length) throw new Error('Model reference escapes its package')
      parts.pop()
    } else parts.push(part)
  }
  return parts.join('/')
}
export function relativePath(reference: string, from: string): string {
  if (/^(?:[a-z]+:|\/)/i.test(reference))
    throw new Error('Model files must reference their own package')
  return normalizePath(from.slice(0, from.lastIndexOf('/') + 1) + reference)
}
export function readJSON<T>(blob: Blob): Promise<T> {
  return blob.text().then((text) => JSON.parse(text.replace(/^\uFEFF/, '')) as T)
}
export class PackageFiles {
  readonly files: Map<string, Blob>
  constructor(files: readonly ModelFile[]) {
    this.files = new Map(files.map((file) => [normalizePath(file.path), file.blob]))
  }
  get(path: string): Blob {
    const file = this.files.get(path)
    if (!file) throw new Error(`Missing model file: ${path}`)
    return file
  }
  json<T>(path: string): Promise<T> {
    return readJSON<T>(this.get(path))
  }
  setJSON(path: string, value: unknown): void {
    this.files.set(path, new Blob([JSON.stringify(value)], { type: 'application/json' }))
  }
  select(paths: Iterable<string>): ModelFile[] {
    return [...new Set(paths)].map((path) => ({ path, blob: this.get(path) }))
  }
}
/** Use the engine's existing FileLoader; it owns URLs until the model is destroyed. */
export function toBrowserFiles(model: ModelPackage): File[] {
  return [...model.files]
    .sort((a, b) => Number(b.path === model.entry) - Number(a.path === model.entry))
    .map(({ path, blob }) => {
      const file = new File([blob], path.split('/').pop()!, { type: blob.type })
      Object.defineProperty(file, 'webkitRelativePath', { value: path })
      return file
    })
}

/** Match a separately picked entry to the same file in a selected companion folder. */
export function inputFiles(
  file: File,
  assets: readonly File[] = []
): { entry: string; files: ModelFile[] } {
  const entry =
    file.webkitRelativePath ||
    assets.find((asset) => asset.name === file.name)?.webkitRelativePath ||
    file.name
  const files = new Map(
    assets.map((asset) => [asset.webkitRelativePath || asset.name, asset] as const)
  )
  files.set(entry, file)
  return { entry, files: [...files].map(([path, blob]) => ({ path, blob })) }
}
