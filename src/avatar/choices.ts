import type { CubismSettings, ModelPackage } from '../import/types.js'
import { imageMotionOptions } from '../image/config.js'
import type { AvatarChoices } from './types.js'

/** Also reads old stored packages, without rewriting the user's source files. */
export async function modelChoices(data: ModelPackage): Promise<AvatarChoices> {
  if (data.kind === 'image')
    return {
      expressions: [],
      motions: imageMotionOptions.map((option) => ({ ...option }))
    }
  if (data.kind !== 'live2d') return { expressions: data.emotions, motions: data.motions ?? [] }
  if (data.motions) return { expressions: data.emotions, motions: data.motions }
  const entry = data.files.find((file) => file.path === data.entry)
  if (!entry) throw new Error('Missing Live2D manifest')
  const settings = JSON.parse(await entry.blob.text()) as CubismSettings
  const groups: Record<string, readonly unknown[]> =
    settings.FileReferences?.Motions ?? settings.motions ?? {}
  return {
    expressions: data.emotions,
    motions: Object.entries(groups).flatMap(([group, motions]) =>
      motions.map((_, index) => ({
        id: `motion:${encodeURIComponent(group)}:${index}`,
        label: `${group || 'Motion'} ${index + 1}`
      }))
    )
  }
}
