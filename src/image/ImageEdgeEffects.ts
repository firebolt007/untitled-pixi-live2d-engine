import {
  BufferImageSource,
  Filter,
  GlProgram,
  Matrix,
  Sprite,
  Texture,
  UniformGroup
} from 'pixi.js'
import type { Container } from 'pixi.js'
import { edgeMap, edgeMapSettings } from './edgeMap.js'
import type { ImagePoint } from './types.js'

const vertex = /* glsl */ `
in vec2 aPosition;
out vec2 vTextureCoord;
out vec2 vFilterUv;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;
uniform mat3 uFilterMatrix;
void main(void) {
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  gl_Position = vec4(position, 0.0, 1.0);
  vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
  vFilterUv = (uFilterMatrix * vec3(vTextureCoord, 1.0)).xy;
}
`

const fragment = /* glsl */ `
in vec2 vTextureCoord;
in vec2 vFilterUv;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uMapTexture;
uniform vec4 uInputClamp;
uniform highp vec4 uInputSize;
uniform float uTime;        // s since the jelly started
uniform float uAmp;         // jelly sway, screen px
uniform vec2 uHeart;        // heart, picture uv
uniform vec2 uImageSize;    // picture px
uniform float uHeartFront;  // heart ripple front: share of the way from the heart to the edge
uniform float uHeartAmp;    // heart ripple movement, screen px
uniform float uHeartShade;  // heart ripple light and shade, 0 to 1
void main() {
  vec2 uv = vFilterUv; // picture uv
  float onImage = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  vec4 map = texture(uMapTexture, clamp(uv, 0.0, 1.0));
  vec2 offset = vec2(0.0);
  float shade = 0.0;
  if (uAmp > 0.0) {
    // Jelly: a sideways sway travelling down the picture, stronger at the top, base held still,
    // plus a smaller vertical wobble; only inside the thin band along the outline.
    float band = map.b * onImage;
    float top = 0.45 + 0.55 * (1.0 - uv.y);
    float base = 1.0 - smoothstep(0.86, 1.0, uv.y);
    vec2 sway = vec2(
      0.75 * sin(uTime * 4.0 + uv.y * 7.0 + uv.x * 2.5) + 0.25 * sin(uTime * 6.7 - uv.y * 4.0 + uv.x * 5.0 + 1.1),
      0.5 * sin(uTime * 3.3 + uv.x * 6.0 + uv.y * 5.0 + 0.7));
    offset += sway * (uAmp * band * top * base);
  }
  if (uHeartAmp > 0.0) {
    // Heart ripple: one soft crest whose front sits at the same share of the way from the heart
    // to the edge in every direction. Only body pixels move.
    vec2 rel = (uv - uHeart) * uImageSize;
    float r = length(rel);
    float share = map.g * ${edgeMapSettings.heartRange.toFixed(2)};
    float reach = r / max(share, 0.02);
    float d = r - uHeartFront * reach;
    float packet = exp(-(d * d) / 110.0);
    vec2 away = r > 0.5 ? rel / r : vec2(0.0);
    float body = smoothstep(0.5, 3.0, map.r * ${edgeMapSettings.depthRange.toFixed(1)}) * onImage;
    offset += away * (sin(d * 0.3) * packet * uHeartAmp * body);
    shade += cos(d * 0.3) * packet * body * uHeartShade;
  }
  vec4 colour = texture(uTexture, clamp(vTextureCoord - offset * uInputSize.zw, uInputClamp.xy, uInputClamp.zw));
  colour.rgb = min(colour.rgb * (1.0 + shade), vec3(colour.a)); // premultiplied: stay within alpha
  finalColor = colour;
}
`

/** Values for one frame; amplitudes are in picture pixels. */
export interface EdgeFrame {
  jellyAmp: number
  jellyTime: number
  heartFront: number
  heartAmp: number
  heartShade: number
}

class EdgeFilter extends Filter {
  readonly values: UniformGroup
  constructor(
    private map: Sprite,
    width: number,
    height: number
  ) {
    const values = new UniformGroup({
      uFilterMatrix: { value: new Matrix(), type: 'mat3x3<f32>' },
      uTime: { value: 0, type: 'f32' },
      uAmp: { value: 0, type: 'f32' },
      uHeart: { value: new Float32Array([0.4, 0.66]), type: 'vec2<f32>' },
      uImageSize: { value: new Float32Array([width, height]), type: 'vec2<f32>' },
      uHeartFront: { value: 0, type: 'f32' },
      uHeartAmp: { value: 0, type: 'f32' },
      uHeartShade: { value: 0, type: 'f32' }
    })
    super({
      glProgram: GlProgram.from({ vertex, fragment, name: 'image-edge-effects' }),
      resources: {
        edge: values,
        uMapTexture: map.texture.source,
        uMapSampler: map.texture.source.style
      },
      padding: 16
    })
    this.values = values
  }

  override apply(...args: Parameters<Filter['apply']>): void {
    const [filterManager, input, output, clearMode] = args
    // Maps filter coordinates to picture uv through the hidden map sprite, like DisplacementFilter.
    filterManager.calculateSpriteMatrix(this.values.uniforms.uFilterMatrix as Matrix, this.map)
    filterManager.applyFilter(this, input, output, clearMode)
  }
}

type PictureSource = CanvasImageSource & { width: number; height: number }
type DrawingContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

function drawingContext(width: number, height: number): DrawingContext | null {
  if (typeof OffscreenCanvas !== 'undefined')
    return new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas.getContext('2d', { willReadFrequently: true })
}

/**
 * The edge effects of one picture: a hidden map sprite (a child of the model, lined up with the
 * picture) and the filter that reads it. Built on first use from the first frame's pixels.
 */
export class ImageEdgeEffects {
  readonly filter: Filter
  private values: UniformGroup
  private map: Sprite
  private heart: ImagePoint
  private constructor(
    private owner: Container,
    private source: PictureSource,
    private frame: { x: number; y: number; width: number; height: number },
    heart: ImagePoint
  ) {
    this.heart = { ...heart }
    this.map = new Sprite(this.mapTexture())
    this.map.renderable = false
    this.map.width = frame.width
    this.map.height = frame.height
    owner.addChild(this.map)
    const filter = new EdgeFilter(this.map, frame.width, frame.height)
    this.filter = filter
    this.values = filter.values
    this.setHeart(heart)
  }

  /** Null when the picture's pixels cannot be read here (no canvas, as in tests). */
  static create(owner: Container, texture: Texture, heart: ImagePoint): ImageEdgeEffects | null {
    const resource = texture.source.resource as unknown
    const drawable =
      resource !== null &&
      typeof resource === 'object' &&
      'width' in resource &&
      'height' in resource
    if (!drawable || !drawingContext(1, 1)) return null
    const { x, y, width, height } = texture.frame
    return new ImageEdgeEffects(owner, resource as PictureSource, { x, y, width, height }, heart)
  }

  private mapTexture(): Texture {
    const { maxSize } = edgeMapSettings
    const reduce = Math.min(1, maxSize / Math.max(this.frame.width, this.frame.height))
    const width = Math.max(1, Math.round(this.frame.width * reduce))
    const height = Math.max(1, Math.round(this.frame.height * reduce))
    const context = drawingContext(width, height)
    if (!context) throw new Error('Cannot read the picture')
    const { x, y, width: fw, height: fh } = this.frame
    context.drawImage(this.source, x, y, fw, fh, 0, 0, width, height)
    const pixels = context.getImageData(0, 0, width, height).data
    const data = edgeMap(pixels, width, height, this.heart, 1 / reduce)
    return new Texture({ source: new BufferImageSource({ resource: data, width, height }) })
  }

  /** The heart ripple's map depends on the heart; rebuild it when the heart moves. */
  setHeart(heart: ImagePoint): void {
    const uniforms = this.values.uniforms as { uHeart: Float32Array }
    if (heart.x !== this.heart.x || heart.y !== this.heart.y) {
      this.heart = { ...heart }
      const previous = this.map.texture
      this.map.texture = this.mapTexture()
      this.map.width = this.frame.width
      this.map.height = this.frame.height
      this.filter.resources.uMapTexture = this.map.texture.source
      previous.destroy(true)
    }
    uniforms.uHeart[0] = heart.x
    uniforms.uHeart[1] = heart.y
  }

  /** screenScale: screen pixels per picture pixel. */
  update(values: EdgeFrame, screenScale: number): void {
    const u = this.values.uniforms as Record<string, number>
    u.uTime = values.jellyTime
    u.uAmp = values.jellyAmp * screenScale
    u.uHeartFront = values.heartFront
    u.uHeartAmp = values.heartAmp * screenScale
    u.uHeartShade = values.heartShade
  }

  destroy(): void {
    this.owner.removeChild(this.map)
    this.map.texture.destroy(true)
    this.map.destroy()
    this.filter.destroy()
  }
}
