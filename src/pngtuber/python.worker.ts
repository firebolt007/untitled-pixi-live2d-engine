import type {
  ConversionReport,
  ImportPhase,
  ImportRequest,
  ImportResponse,
  PackageFile
} from '../import/types.js'

const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.29.3/full/'

// Small boundary for the Pyodide APIs used here; no Python runtime dependency in the normal engine bundle.
interface PythonRuntime {
  FS: {
    mkdirTree(path: string): void
    writeFile(path: string, data: Uint8Array): void
    readFile(path: string): Uint8Array
    readdir(path: string): string[]
    stat(path: string): { mode: number }
    isDir(mode: number): boolean
  }
  globals: { set(name: string, value: string): void; delete(name: string): void }
  loadPackage(name: string): Promise<void>
  runPython(code: string): unknown
  runPythonAsync(code: string): Promise<unknown>
}

const worker = self as unknown as {
  onmessage: (event: MessageEvent<ImportRequest>) => void
  postMessage(message: ImportResponse, transfer?: Transferable[]): void
}
let runtime: Promise<PythonRuntime> | undefined
let queue = Promise.resolve()

worker.onmessage = ({ data }) => {
  // One interpreter, one conversion at a time; a failed model does not poison the queue.
  queue = queue
    .then(() => convertModel(data))
    .catch((error: unknown) => {
      worker.postMessage({
        id: data.id,
        type: 'error',
        message: error instanceof Error ? error.message : String(error)
      })
    })
}

function progress(id: number, phase: ImportPhase) {
  worker.postMessage({ id, type: 'progress', phase })
}

async function initialize(id: number, converterURL: string): Promise<PythonRuntime> {
  progress(id, 'loading-runtime')
  const { loadPyodide } = (await import(/* @vite-ignore */ PYODIDE_URL + 'pyodide.mjs')) as {
    loadPyodide(this: void, options: { indexURL: string }): Promise<PythonRuntime>
  }
  const python: PythonRuntime = await loadPyodide({ indexURL: PYODIDE_URL })
  await python.loadPackage('pillow')
  progress(id, 'loading-converter')
  const response = await fetch(new URL('files.json', converterURL))
  if (!response.ok) throw new Error(`Could not load converter manifest (${response.status})`)
  const paths = (await response.json()) as string[]
  await Promise.all(
    paths.map(async (path) => {
      const source = await fetch(new URL(path, converterURL))
      if (!source.ok) throw new Error(`Could not load Python module ${path} (${source.status})`)
      const target = `/converter/${path}`
      python.FS.mkdirTree(target.slice(0, target.lastIndexOf('/')))
      python.FS.writeFile(target, new Uint8Array(await source.arrayBuffer()))
    })
  )
  python.runPython(
    'import sys\nsys.path.insert(0, "/converter")\nfrom convert import convert\nimport json, shutil\nfrom pathlib import Path'
  )
  return python
}

async function convertModel(request: ImportRequest) {
  if (!runtime)
    runtime = initialize(request.id, request.converterURL).catch((error: unknown) => {
      runtime = undefined
      throw error
    })
  const python = await runtime
  const root = `/imports/${request.id}`
  python.FS.mkdirTree(`${root}/input`)
  python.globals.set('_import_root', root)
  python.globals.set('_import_entry', `${root}/input/${relativePath(request.entry)}`)
  try {
    for (const file of request.files) {
      const target = `${root}/input/${relativePath(file.path)}`
      python.FS.mkdirTree(target.slice(0, target.lastIndexOf('/')))
      python.FS.writeFile(target, new Uint8Array(file.bytes))
    }
    progress(request.id, 'converting')
    const report = JSON.parse(
      (await python.runPythonAsync(
        'json.dumps(convert(Path(_import_entry), Path(_import_root) / "output"))'
      )) as string
    ) as ConversionReport
    const files = readPackage(python, `${root}/output`)
    worker.postMessage(
      { id: request.id, type: 'result', files, report },
      files.map((file) => file.bytes)
    )
  } finally {
    python.runPython('shutil.rmtree(_import_root, ignore_errors=True)')
    python.globals.delete('_import_entry')
    python.globals.delete('_import_root')
  }
}

function readPackage(python: PythonRuntime, root: string, directory = ''): PackageFile[] {
  return python.FS.readdir(`${root}/${directory}`)
    .filter((name) => name !== '.' && name !== '..')
    .flatMap((name) => {
      const path = directory ? `${directory}/${name}` : name
      if (python.FS.isDir(python.FS.stat(`${root}/${path}`).mode))
        return readPackage(python, root, path)
      const bytes = python.FS.readFile(`${root}/${path}`)
      return [{ path, bytes: new Uint8Array(bytes).buffer }]
    })
}

function relativePath(path: string) {
  const normalized = path.replace(/\\/g, '/')
  if (
    normalized.startsWith('/') ||
    normalized.split('/').some((part) => part === '..' || part === '.')
  ) {
    throw new Error('Model files must use relative paths within their package')
  }
  return normalized
}
