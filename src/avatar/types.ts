import type { Container, Ticker } from 'pixi.js'
import type { ImportOptions, ModelPackage } from '../import/types.js'

export interface AvatarOption {
  id: string
  label: string
}
export interface AvatarChoices {
  expressions: AvatarOption[]
  motions: AvatarOption[]
}
/** Where an effect sits on the picture, as shares of its width and height (0 to 1). */
export interface AvatarEffectOptions {
  face?: { x: number; y: number }
  heart?: { x: number; y: number }
}
/** One scene object; no canvas, collection policy or independent animation loop. */
export interface AvatarInstance {
  view: Container
  width: number
  height: number
  presentation?: 'portrait' | 'framed' | 'full'
  readonly supportsMouseTracking?: boolean
  setExpression?(id: string | null): void | Promise<void>
  setMotion?(id: string | null): void | Promise<void>
  /** Extra movement on top of the motion (images: hop, swell, …); null removes it. */
  setEffect?(id: string | null, options?: AvatarEffectOptions): void
  setSpeaking?(speaking: boolean): void
  setReducedMotion?(reduced: boolean): void
  focus?(x: number, y: number): void
  clearFocus?(): void
  destroy(): void
}
/** Minimal SDK boundary keeps optional formats importable before Cubism Core is loaded. */
export interface Live2DView extends Container {
  focus(x: number, y: number): void
  expression(id: string): Promise<boolean>
  motion(
    group: string,
    index: number,
    priority: 3,
    options: { resetExpression: boolean }
  ): Promise<boolean>
  internalModel: {
    focusController: { focus(x: number, y: number): void }
    motionManager: {
      stopAllMotions(): void
      expressionManager?: { resetExpression(): void }
    }
  }
  destroy(options: { children: boolean; texture: boolean; baseTexture: boolean }): void
}
export interface Live2DRuntime {
  Live2DModel: {
    from(
      files: File[],
      options: { ticker: Ticker; autoFocus: boolean; textureOptions: { lod: 'single-auto' } }
    ): Promise<Live2DView>
  }
}
export interface AvatarCreateContext {
  ticker: Ticker
  /** Host loads the externally distributed Cubism Core scripts before this import. */
  loadLive2D?(): Promise<Live2DRuntime>
}
export interface AvatarAdapter {
  format: string
  extensions: readonly string[]
  choices(data: ModelPackage): AvatarChoices | Promise<AvatarChoices>
  create(data: ModelPackage, context: AvatarCreateContext): Promise<AvatarInstance>
  /** Optional custom importer; ZIP/RAR and existing formats use the shared importer. */
  importModel?(file: File, options: ImportOptions): Promise<ModelPackage>
}
