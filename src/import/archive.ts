interface ArchiveEntry {
  file: File
  path: string
}
interface ArchiveReader {
  hasEncryptedData(): Promise<boolean>
  extractFiles(): Promise<void>
  getFilesArray(): Promise<ArchiveEntry[]>
}
interface ArchiveModule {
  Archive: {
    init(options: { getWorker(): Worker }): void
    open(file: File): Promise<ArchiveReader>
  }
}
/** Archive decoding stays separate from model interpretation and Python conversion. */
export async function extractArchive(
  file: File,
  signal: AbortSignal,
  runtimeBase: URL
): Promise<File[]> {
  const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  const zip = signature[0] === 0x50 && signature[1] === 0x4b
  const rar = new TextDecoder().decode(signature.slice(0, 4)) === 'Rar!'
  if (!zip && !rar) throw new Error('This file is not a ZIP or RAR archive')
  const { Archive } = (await import(
    /* @vite-ignore */ new URL('import/archive/libarchive.js', runtimeBase).href
  )) as ArchiveModule
  if (signal.aborted) throw new Error('Model importer has been disposed')
  let worker: Worker | undefined
  let cancel: () => void
  let fail: (error: Error) => void
  const aborted = new Promise<never>((_, reject) => {
    fail = reject
    cancel = () => reject(new Error('Model importer has been disposed'))
    signal.addEventListener('abort', cancel, { once: true })
  })
  Archive.init({
    getWorker: () => {
      worker = new Worker(new URL('import/archive/worker-bundle.js', runtimeBase), {
        type: 'module'
      })
      worker.onerror = (event) => fail(new Error(event.message || 'Archive decoder failed'))
      return worker
    }
  })
  try {
    return await Promise.race([
      aborted,
      (async () => {
        const archive = await Archive.open(file)
        if (await archive.hasEncryptedData())
          throw new Error('Choose an archive without a password')
        await archive.extractFiles()
        const entries: { file: File; path: string }[] = await archive.getFilesArray()
        return entries
          .filter(
            (entry) =>
              !entry.path.split('/').includes('__MACOSX') &&
              entry.file.name !== '.DS_Store' &&
              !entry.file.name.startsWith('._')
          )
          .map((entry) => {
            const path = entry.path
              ? `${entry.path.replace(/\/$/, '')}/${entry.file.name}`
              : entry.file.name
            const result = entry.file
            Object.defineProperty(result, 'webkitRelativePath', { value: path })
            return result
          })
      })()
    ])
  } finally {
    signal.removeEventListener('abort', cancel!)
    worker?.terminate()
  }
}
