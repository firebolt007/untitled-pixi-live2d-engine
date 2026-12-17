import type { ImageAnimationOptions } from '../image/types.js'

/** Stable adapter identifier. Additional formats are registered by application code. */
export type ModelKind = string
export interface ModelFile {
  path: string
  blob: Blob
}
export interface EmotionOption {
  id: string
  label: string
}
/** Plain, structured-cloneable data. No interpreter, GPU objects or temporary URLs. */
export interface ModelPackage {
  version?: 1
  kind: ModelKind
  motions?: EmotionOption[]
  entry: string
  files: ModelFile[]
  emotions: EmotionOption[]
  warnings: string[]
  imageAnimation?: ImageAnimationOptions
}
export type ImportPhase =
  | 'loading-runtime'
  | 'loading-converter'
  | 'converting'
  | 'extracting-archive'
  | 'preparing-model'
  | 'resizing-textures'
export interface ImportOptions {
  assets?: readonly File[]
  entry?: string
  maxTextureSize?: number
  onProgress?: (phase: ImportPhase) => void
  imageAnimation?: ImageAnimationOptions
}
export interface ConversionReport {
  source_format: string
  layers: number
  unique_images: number
  bytes: number
  warnings: string[]
}
export interface PackageFile {
  path: string
  bytes: ArrayBuffer
}
export interface ImportRequest {
  id: number
  entry: string
  files: PackageFile[]
  converterURL: string
}
export type ImportResponse =
  | { id: number; type: 'progress'; phase: ImportPhase }
  | { id: number; type: 'result'; files: PackageFile[]; report: ConversionReport }
  | { id: number; type: 'error'; message: string }
export interface LayerMetadata {
  runtime: string
  canvas: { width: number; height: number; origin?: [number, number] }
  nodes?: {
    sprite_id: number | string
    parent_id?: number | string
    layer_index?: number
    states?: Record<string, unknown>[]
  }[]
  layers: { image: string; name?: string; sprite_type?: string; _imageIndex?: number }[]
  state_catalog?: { state_index: number; name: string }[]
  blink?: {
    enabled?: boolean
    interval_min_ms?: number
    interval_max_ms?: number
    duration_ms?: number
  }
  warnings?: string[]
}
export interface PNGSettings {
  model_type: string
  pngtuber: { layered_metadata: string }
}
export interface CubismSettings {
  model?: string
  textures?: string[]
  physics?: string
  pose?: string
  expressions?: { name: string; file: string }[]
  motions?: Record<string, { file: string; sound?: string }[]>
  FileReferences?: {
    Moc: string
    Textures: string[]
    Physics?: string
    Pose?: string
    DisplayInfo?: string
    UserData?: string
    Expressions?: { Name: string; File: string }[]
    Motions?: Record<string, { File: string; Sound?: string }[]>
  }
}
