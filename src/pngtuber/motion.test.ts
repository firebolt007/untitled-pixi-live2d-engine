import { expect, test } from 'vitest'
import LayeredMotion from './motion.js'

function makeMotion(): LayeredMotion {
  const metadata = {
    runtime: 'layered_canvas',
    source_format: 'pngtube_remix_pngremix',
    canvas: { width: 100, height: 100 },
    settings: { states: [{}, {}] },
    runtime_features: { layer_motion: true },
    state_count: 2,
    layers: [
      {
        image: 'body.png',
        _imageIndex: 0,
        name: 'body',
        order: 0,
        x: 10,
        y: 20,
        width: 40,
        height: 50,
        image_width: 40,
        image_height: 50,
        base_scale: [1, 1],
        state: { visible: true },
        states: [{ visible: true, xAmp: 5, xFrq: 1 }, { visible: false }]
      }
    ]
  }
  return new LayeredMotion(metadata, new Map([[0, { width: 40, height: 50 }]]))
}

test('layer poses carry finite transforms and cropped texture coordinates without a canvas', () => {
  const motion = makeMotion(),
    poses = motion.poses(1)
  expect(poses).toHaveLength(1)
  expect(poses[0]!.index).toBe(0)
  expect(poses[0]!.frame).toMatchObject({ sx: 0, sy: 0, sw: 40, sh: 50 })
  expect(poses[0]!.matrix.every(Number.isFinite)).toBe(true)
})

test('costume visibility and animation state belong to each model instance', () => {
  const a = makeMotion(),
    b = makeMotion()
  a.layeredStateIndex = 1
  a.state = 'talking'
  expect(a.poses(1000)).toEqual([])
  expect(b.poses(1000)).toHaveLength(1)
  expect(b.layeredStateIndex).toBe(0)
  expect(b.state).toBe('idle')
})

test('motion advances with time while another instance keeps its own state', () => {
  const a = makeMotion(),
    b = makeMotion()
  const before = a.poses(1)[0]!.matrix[4]
  const after = a.poses(1000)[0]!.matrix[4]
  expect(after).not.toBe(before)
  expect(b.poses(1)[0]!.matrix[4]).toBe(before)
})

function hierarchyMotion(appendage = false): LayeredMotion {
  const state = appendage
    ? {
        position: [100, 80],
        offset: [10, 20],
        scale: [1, 1],
        rotation: Math.PI / 2,
        width: 10,
        segm_length: 8,
        wiggle_segm: 5,
        visible: true
      }
    : { position: [0, 0], offset: [50, 0], scale: [1, 1], rotation: 0, visible: true }
  const metadata = {
    runtime: 'layered_canvas',
    source_format: 'pngtube_remix_pngremix',
    canvas: { width: 200, height: 200 },
    state_count: 1,
    layers: [
      {
        image: 'part.png',
        _imageIndex: 0,
        sprite_id: 2,
        parent_id: appendage ? undefined : 1,
        sprite_type: appendage ? 'WiggleApp' : 'Sprite2D',
        states: [state],
        state
      }
    ],
    nodes: appendage
      ? [{ sprite_id: 2, sprite_type: 'WiggleApp', layer_index: 0 }]
      : [
          {
            sprite_id: 1,
            sprite_type: 'Sprite2D',
            states: [
              {
                position: [10, 20],
                offset: [100, 0],
                rotation: Math.PI / 2,
                scale: [1, 1],
                folder: true
              }
            ]
          },
          { sprite_id: 2, parent_id: 1, sprite_type: 'Sprite2D', layer_index: 0 }
        ]
  }
  return new LayeredMotion(metadata, new Map([[0, { width: 20, height: appendage ? 8 : 10 }]]))
}

test('parent rotation applies to its image offset and child positions, including image-less folders', () => {
  const pose = hierarchyMotion().poses(1)[0]!
  // Native parent origin (10,20), rotated offset (100,0), then child offset (50,0).
  // The child image centre is (10,170), plus 24px of render padding.
  const [a, b, c, d, tx, ty] = pose.matrix
  expect(a * 10 + c * 5 + tx).toBeCloseTo(34)
  expect(b * 10 + d * 5 + ty).toBeCloseTo(194)
})

test('an appendage starts at its endpoint, with its offset rotated around the saved origin', () => {
  const pose = hierarchyMotion(true).poses(1)[0]!
  const [a, b, c, d, tx, ty] = pose.matrix
  // Native endpoint: (100,80) + rotate90(10,20) = (80,90).
  // A 40x10 strip starts there, rather than centring on the endpoint.
  expect(tx).toBeCloseTo(109)
  expect(ty).toBeCloseTo(114)
  expect(a * 20 + c * 8 + tx).toBeCloseTo(99)
  expect(b * 20 + d * 8 + ty).toBeCloseTo(154)
})

function pointerMotion(): LayeredMotion {
  const parent = {
    position: [0, 0],
    offset: [0, 0],
    scale: [1, 1],
    visible: true,
    follow_type: 0,
    pos_x_min: -10,
    pos_x_max: 10,
    pos_y_min: 0,
    pos_y_max: 0,
    mouse_delay: 0.1
  }
  const child = { position: [0, 0], offset: [0, 0], scale: [1, 1], visible: true }
  const metadata = {
    runtime: 'layered_canvas',
    source_format: 'pngtube_remix_pngremix',
    canvas: { width: 100, height: 100 },
    layers: [
      { image: 'parent.png', _imageIndex: 0, sprite_id: 1, states: [parent] },
      { image: 'child.png', _imageIndex: 1, sprite_id: 2, states: [child] }
    ],
    nodes: [
      { sprite_id: 1, layer_index: 0 },
      { sprite_id: 2, parent_id: 1, layer_index: 1 }
    ]
  }
  return new LayeredMotion(
    metadata,
    new Map([
      [0, { width: 10, height: 10 }],
      [1, { width: 10, height: 10 }]
    ])
  )
}

test('pointer motion reaches its configured range, children inherit it, and other instances stay neutral', () => {
  const a = pointerMotion(),
    b = pointerMotion()
  const neutral = b.poses(1)
  expect(a.supportsPointerTracking()).toBe(true)
  a.setPointer(10000, 50)
  let poses = a.poses(1)
  for (let n = 1; n < 120; n++) poses = a.poses(1 + n * 16)
  expect(poses[0]!.matrix[4] - neutral[0]!.matrix[4]).toBeCloseTo(10, 1)
  expect(poses[1]!.matrix[4] - neutral[1]!.matrix[4]).toBeCloseTo(10, 1)
  expect(b.poses(2000)[0]!.matrix).toEqual(neutral[0]!.matrix)
  a.setPointer(null)
  for (let n = 120; n < 360; n++) poses = a.poses(1 + n * 16)
  expect(poses[0]!.matrix[4]).toBeCloseTo(neutral[0]!.matrix[4], 1)
})

test('oscillation alone does not advertise a mouse control', () => {
  expect(makeMotion().supportsPointerTracking()).toBe(false)
})

test('native advanced lipsync crops one mouth from its 14-frame atlas instead of drawing the entire strip', () => {
  const state = {
    position: [0, 0],
    offset: [0, 0],
    scale: [1, 1],
    advanced_lipsync: true,
    hframes: 1,
    visible: true,
    animation_speed: 1
  }
  const metadata = {
    runtime: 'layered_canvas',
    source_format: 'pngtube_remix_pngremix',
    canvas: { width: 100, height: 100 },
    runtime_features: { sprite_sheet_animation: true },
    layers: [{ image: 'mouth.png', sprite_id: 1, _imageIndex: 0, states: [state] }],
    nodes: [{ sprite_id: 1, layer_index: 0 }]
  }
  const motion = new LayeredMotion(metadata, new Map([[0, { width: 140, height: 10 }]]))
  expect(motion.poses(5000)[0]!.frame).toMatchObject({ sx: 130, sy: 0, sw: 10, sh: 10 })
  motion.state = 'talking'
  expect(motion.poses(6000)[0]!.frame).toMatchObject({ sx: 0, sy: 0, sw: 10, sh: 10 })
})
