import type { LayerMetadata } from '../import/types.js'
export interface LayerPose {
  index: number
  frame: { sx: number; sy: number; sw: number; sh: number }
  matrix: [number, number, number, number, number, number]
}
export default class LayeredMotion {
  constructor(metadata: LayerMetadata, images: Map<number, { width: number; height: number }>)
  layeredCanvasLogicalWidth: number
  layeredCanvasLogicalHeight: number
  layeredStateIndex: number
  layeredBlinking: boolean
  state: 'idle' | 'talking'
  poses(timestamp: number): LayerPose[]
  setPointer(x: number | null, y?: number): void
  supportsPointerTracking(): boolean
}
