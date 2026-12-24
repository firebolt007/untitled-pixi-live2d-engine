import { imageAnimationPresets, imageEffects } from '../image/types.js'
import { toBrowserFiles } from '../import/assets.js'
import { AvatarRegistry } from './registry.js'
import { modelChoices } from './choices.js'
import type { AvatarAdapter, AvatarInstance } from './types.js'

export { AvatarRegistry, modelChoices }
export type {
  AvatarAdapter,
  AvatarChoices,
  AvatarCreateContext,
  AvatarEffectOptions,
  AvatarInstance,
  AvatarOption
} from './types.js'

export const imageAdapter: AvatarAdapter = {
  format: 'image',
  extensions: ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
  choices: modelChoices,
  async create(data, { ticker }): Promise<AvatarInstance> {
    const { ImageAvatarModel } = await import('../image/ImageAvatarModel.js')
    const model = await ImageAvatarModel.from(data, { ticker })
    return {
      view: model,
      width: model.modelWidth,
      height: model.modelHeight,
      presentation: 'portrait',
      get supportsMouseTracking() {
        return model.supportsMouseTracking
      },
      setMotion(id) {
        if (id !== null && !imageAnimationPresets.some((preset) => preset === id))
          throw new Error('Unknown image motion')
        model.setMotion(id as (typeof imageAnimationPresets)[number] | null)
      },
      setEffect(id, options) {
        if (id !== null && !imageEffects.some((effect) => effect === id))
          throw new Error('Unknown image effect')
        model.setEffect(id as (typeof imageEffects)[number] | null, options)
      },
      setReducedMotion: (value) => model.setReducedMotion(value),
      destroy: () => model.destroy()
    }
  }
}
export const pngtuberAdapter: AvatarAdapter = {
  format: 'pngtuber',
  extensions: ['.pngremix', '.save', '.json'],
  choices: modelChoices,
  async create(data, { ticker }): Promise<AvatarInstance> {
    const { PNGTuberModel } = await import('../pngtuber/PNGTuberModel.js')
    const model = await PNGTuberModel.from(data, { ticker })
    return {
      view: model,
      width: model.modelWidth,
      height: model.modelHeight,
      presentation: 'framed',
      get supportsMouseTracking() {
        return model.supportsMouseTracking
      },
      setExpression: (id) => model.setState(id),
      setSpeaking: (value) => model.setSpeaking(value),
      focus: (x, y) => model.focus(x, y),
      clearFocus: () => model.clearFocus(),
      destroy: () => model.destroy()
    }
  }
}
export const live2dAdapter: AvatarAdapter = {
  format: 'live2d',
  extensions: ['.json'],
  choices: modelChoices,
  async create(data, context): Promise<AvatarInstance> {
    if (!context.loadLive2D) throw new Error('Configure the Cubism runtime loader')
    const module = await context.loadLive2D()
    const model = await module.Live2DModel.from(toBrowserFiles(data), {
      ticker: context.ticker,
      autoFocus: false,
      textureOptions: { lod: 'single-auto' }
    })
    return {
      view: model,
      width: model.width,
      height: model.height,
      presentation: 'full',
      supportsMouseTracking: true,
      async setExpression(id) {
        if (id === null) model.internalModel.motionManager.expressionManager?.resetExpression()
        else if (!(await model.expression(id))) throw new Error('Could not apply expression')
      },
      async setMotion(id) {
        if (id === null) {
          model.internalModel.motionManager.stopAllMotions()
          return
        }
        const match = /^motion:(.*):(\d+)$/.exec(id)
        if (!match) throw new Error('Unknown Live2D motion')
        const started = await model.motion(decodeURIComponent(match[1]!), Number(match[2]), 3, {
          resetExpression: false
        })
        if (!started) throw new Error('Could not start motion')
      },
      focus: (x, y) => model.focus(x, y),
      clearFocus: () => model.internalModel.focusController.focus(0, 0),
      destroy: () => model.destroy({ children: true, texture: true, baseTexture: true })
    }
  }
}
export function createAvatarRegistry(): AvatarRegistry {
  return new AvatarRegistry()
    .register(live2dAdapter)
    .register(pngtuberAdapter)
    .register(imageAdapter)
}
