import { inputFiles } from '../import/assets.js'
import type { ImportOptions, ImportRequest, ImportResponse, ModelFile } from '../import/types.js'

interface Pending {
  resolve(files: { files: ModelFile[]; warnings: string[] }): void
  reject(error: Error): void
  progress: ImportOptions['onProgress']
}
/** One lazy interpreter, with no rendering lifetime attached to it. */
export class PNGTuberImporter {
  private worker: Worker | undefined
  private pending = new Map<number, Pending>()
  private nextId = 0
  private disposed = false
  constructor(private runtimeBase: URL) {}

  async convert(
    file: File,
    options: ImportOptions
  ): Promise<{ files: ModelFile[]; warnings: string[] }> {
    if (this.disposed) throw new Error('Converter has been disposed')
    const input = inputFiles(file, options.assets)
    const files = await Promise.all(
      input.files.map(async (asset) => ({
        path: asset.path,
        bytes: await asset.blob.arrayBuffer()
      }))
    )
    if (this.disposed) throw new Error('Converter has been disposed')
    const id = ++this.nextId
    const worker = this.getWorker()
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, progress: options.onProgress })
      const request: ImportRequest = {
        id,
        entry: input.entry,
        files,
        converterURL: new URL('pngtuber/python/', this.runtimeBase).href
      }
      worker.postMessage(
        request,
        files.map((asset) => asset.bytes)
      )
    })
  }
  private getWorker(): Worker {
    if (this.worker) return this.worker
    const worker = new Worker(new URL('./python.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<ImportResponse>) => {
      const pending = this.pending.get(data.id)
      if (!pending) return
      if (data.type === 'progress') {
        pending.progress?.(data.phase)
        return
      }
      this.pending.delete(data.id)
      if (data.type === 'error') pending.reject(new Error(data.message))
      else
        pending.resolve({
          files: data.files.map((file) => ({ path: file.path, blob: new Blob([file.bytes]) })),
          warnings: data.report.warnings
        })
    }
    worker.onerror = (event) => {
      for (const pending of this.pending.values()) pending.reject(new Error(event.message))
      this.pending.clear()
      worker.terminate()
      this.worker = undefined
    }
    this.worker = worker
    return worker
  }
  dispose(): void {
    this.disposed = true
    this.worker?.terminate()
    for (const pending of this.pending.values())
      pending.reject(new Error('Converter has been disposed'))
    this.pending.clear()
  }
}
