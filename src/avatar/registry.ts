import type { ImportOptions, ModelPackage } from '../import/types.js'
import type { AvatarAdapter, AvatarChoices, AvatarCreateContext, AvatarInstance } from './types.js'

/** Register developer code once; packages contain only cloneable data and Blobs. */
export class AvatarRegistry {
  private adapters = new Map<string, AvatarAdapter>()
  register(adapter: AvatarAdapter): this {
    if (this.adapters.has(adapter.format))
      throw new Error(`Avatar format already registered: ${adapter.format}`)
    this.adapters.set(adapter.format, adapter)
    return this
  }
  has(format: string): boolean {
    return this.adapters.has(format)
  }
  get accept(): string {
    return [
      ...new Set([
        '.zip',
        '.rar',
        ...[...this.adapters.values()].flatMap((adapter) => [...adapter.extensions])
      ])
    ].join(',')
  }
  private adapter(data: ModelPackage): AvatarAdapter {
    if (data.version !== undefined && data.version !== 1)
      throw new Error('Unsupported avatar package version')
    const adapter = this.adapters.get(data.kind)
    if (!adapter) throw new Error(`Unsupported avatar format: ${data.kind}`)
    return adapter
  }
  choices(data: ModelPackage): Promise<AvatarChoices> {
    return Promise.resolve(this.adapter(data).choices(data))
  }
  create(data: ModelPackage, context: AvatarCreateContext): Promise<AvatarInstance> {
    return this.adapter(data).create(data, context)
  }
  async importModel(
    file: File,
    options: ImportOptions,
    fallback: () => Promise<ModelPackage>
  ): Promise<ModelPackage> {
    const extension = `.${file.name.split('.').pop()?.toLowerCase()}`
    const adapter = [...this.adapters.values()].find(
      (item) => item.importModel && item.extensions.includes(extension)
    )
    const data = await (adapter?.importModel ? adapter.importModel(file, options) : fallback())
    this.adapter(data)
    data.version ??= 1
    return data
  }
}
