/*
 * Layered drawing/physics adapted from Project N.E.K.O (Apache-2.0).
 * Source: static/pngtuber-core.js, commit 683d484f5645efb7ac7e92eb8c119230352a07da.
 * Modifications: extracted rigid-layer renderer; removed N.E.K.O UI, server,
 * keyboard, audio, placement and lifecycle integration. No mesh deformation.
 * See THIRD_PARTY_NOTICES.md and licenses/NEKO-Apache-2.0.txt.
 */
const CLEAR_EMOTIONS = new Set(['neutral', 'idle', 'default', 'none', 'clear', ''])
const REMIX_FRAME_SPEED_MULTIPLIER = 4
const REMIX_EYE_POINTER_FOLLOW_MULTIPLIER = 6.5
const REMIX_BLINK_POINTER_FOLLOW_MULTIPLIER = 3.0
const REMIX_EYE_POINTER_DELAY_MULTIPLIER = 0.55
const REMIX_BLINK_POINTER_DELAY_MULTIPLIER = 0.8
const REMIX_EYE_TARGET_FOLLOW_MULTIPLIER = 1.55
const REMIX_BLINK_TARGET_FOLLOW_MULTIPLIER = 1.15
const PNGTUBER_PLUS_VISIBLE_VALUES = new Set([
  0, 10, 20, 30, 1, 21, 12, 32, 3, 13, 4, 15, 26, 36, 27, 38
])
function isPNGTuberPlusLayerVisible(showTalk, showBlink, speaking, blinking) {
  const value =
    (Number(showTalk) || 0) +
    (Number(showBlink) || 0) * 3 +
    (speaking ? 10 : 0) +
    (blinking ? 20 : 0)
  return PNGTUBER_PLUS_VISIBLE_VALUES.has(value)
}

export default class LayeredMotion {
  constructor(metadata, images) {
    this.layeredMetadata = metadata
    this.remixNodes = new Map((metadata.nodes || []).map((node) => [String(node.sprite_id), node]))
    this.config = { source_format: metadata.source_format }
    this.layeredImages = images
    this.layeredStateIndex = 0
    this.layeredBlinking = false
    this.state = 'idle'
    this.layeredAnimationStart = 1
    this.layeredCanvasPadding = Math.max(
      16,
      Math.min(80, Math.ceil(Math.max(metadata.canvas.width, metadata.canvas.height) * 0.12))
    )
    this.layeredCanvasLogicalWidth = metadata.canvas.width + this.layeredCanvasPadding * 2
    this.layeredCanvasLogicalHeight = metadata.canvas.height + this.layeredCanvasPadding * 2
    this.layeredAssetVisibility = new Map()
    this.layeredPhysicsByLayer = new Map()
    this.remixModelMotionState = null
    this.layeredDragVelocity = { x: 0, y: 0, at: 0 }
    this.layeredPointer = { x: 0, y: 0, targetX: 0, targetY: 0, active: false, at: 0, lastTime: 0 }
    this._mouseTrackingEnabled = true
    this._fallbackLayersBySpriteId = new Map()
    this._fallbackLayersBySpriteIdSource = null
    this.layeredTransientSlots = []
    this.initializeLayeredToggleState(metadata.layers)
  }
  isLayeredActive() {
    return !!this.layeredMetadata
  }
  normalizeEmotionName(value) {
    return String(value || '')
      .trim()
      .toLowerCase()
  }
  compareLayerRenderOrder(a, b, stateName) {
    const aState = this.layerStateForRender(a, stateName)
    const bState = this.layerStateForRender(b, stateName)
    return (
      this.layerDrawZIndex(a, aState) - this.layerDrawZIndex(b, bState) ||
      Number(a.order || 0) - Number(b.order || 0)
    )
  }

  currentLayeredDragVelocity(timestamp = performance.now()) {
    const velocity = this.layeredDragVelocity || { x: 0, y: 0, at: 0 }
    const age = Math.max(0, (timestamp - (Number(velocity.at) || timestamp)) / 1000)
    const decay = Math.exp(-age * 4.8)
    return {
      x: (Number(velocity.x) || 0) * decay,
      y: (Number(velocity.y) || 0) * decay
    }
  }

  currentRemixStateSettings() {
    const settings = this.layeredMetadata && this.layeredMetadata.settings
    const states = settings && Array.isArray(settings.states) ? settings.states : []
    return states[this.layeredStateIndex] || states[0] || {}
  }

  // Return sprite poses in painter order. No canvas or rendering context is created.
  poses(timestamp) {
    const layers = this.layeredMetadata.layers
    const motion = this.modelMotionTransform(this.state, timestamp)
    const padding = this.layeredCanvasPadding
    const output = []
    const multiply = (left, right) => [
      left[0] * right[0] + left[2] * right[1],
      left[1] * right[0] + left[3] * right[1],
      left[0] * right[2] + left[2] * right[3],
      left[1] * right[2] + left[3] * right[3],
      left[0] * right[4] + left[2] * right[5] + left[4],
      left[1] * right[4] + left[3] * right[5] + left[5]
    ]
    const transform = (x, y, rotation, sx, sy) => [
      Math.cos(rotation) * sx,
      Math.sin(rotation) * sx,
      -Math.sin(rotation) * sy,
      Math.cos(rotation) * sy,
      x,
      y
    ]
    const scale = (layer, state, physics) => {
      const raw = Array.isArray(state.scale) ? state.scale : [1, 1]
      const base = Array.isArray(layer.base_scale) ? layer.base_scale : [1, 1]
      return [
        ((Number(raw[0]) || 1) / (Number(base[0]) || 1)) *
          (!!state.flip_sprite_h !== !!layer.base_flip_h ? -1 : 1) *
          physics.scaleX,
        ((Number(raw[1]) || 1) / (Number(base[1]) || 1)) *
          (!!state.flip_sprite_v !== !!layer.base_flip_v ? -1 : 1) *
          physics.scaleY
      ]
    }
    const emit = (layer, frame, matrix, dx, dy) => {
      output.push({
        index: layer._imageIndex,
        frame,
        matrix: multiply(matrix, [frame.dw / frame.sw, 0, 0, frame.dh / frame.sh, dx, dy])
      })
    }
    if (this.remixNodes.size) {
      const cache = new Map(),
        visiting = new Set()
      const [originX, originY] = this.layeredMetadata.canvas.origin || [0, 0]
      const resolve = (node) => {
        const id = String(node.sprite_id)
        if (cache.has(id)) return cache.get(id)
        if (visiting.has(id)) throw new Error('PNGTuber hierarchy contains a cycle')
        visiting.add(id)
        const layer = layers[node.layer_index]
        const state = layer
          ? this.layerStateForRender(layer, this.state)
          : node.states?.[this.layeredStateIndex] || node.states?.[0] || {}
        const image = layer ? this.layeredImages.get(layer._imageIndex) : { width: 1, height: 1 }
        const frame = this.stateFrameInfo(layer || node, state, image, timestamp)
        const parent = this.remixNodes.get(String(node.parent_id))
        const parentMatrix = parent
          ? resolve(parent).matrix
          : [
              1,
              0,
              0,
              1,
              padding - originX + (this.remixIgnoresModelBounce(state) ? 0 : motion.x),
              padding - originY + (this.remixIgnoresModelBounce(state) ? 0 : motion.y)
            ]
        const [px, py] = this.plusVector(state.position)
        const [sx, sy] = this.plusVector(state.scale, 1, 1)
        const base = multiply(parentMatrix, transform(px, py, Number(state.rotation) || 0, sx, sy))
        const [ox, oy] = this.plusVector(state.offset)
        const runtimeLayer = {
          ...(layer || node),
          _pointerOrigin: {
            x: base[0] * ox + base[2] * oy + base[4],
            y: base[1] * ox + base[3] * oy + base[5]
          }
        }
        const physics = this.layeredPhysicsTransform(runtimeLayer, state, timestamp, frame)
        const order = Number(layer?.order) || 0
        const enabled = this.layeredRuntimeFeatureEnabled('layer_motion')
        const dx =
          physics.x +
          (enabled ? this.motionValue(state.xAmp, state.xFrq, timestamp, order * 0.17) : 0)
        const dy =
          physics.y +
          (enabled ? this.motionValue(state.yAmp, state.yFrq, timestamp, order * 0.23) : 0)
        const wiggle = enabled
          ? this.motionValue(
              state.wiggle_amp,
              state.wiggle_freq || state.rot_frq,
              timestamp,
              order * 0.11
            )
          : 0
        const rotation =
          (wiggle * Math.PI) / 180 +
          this.remixLayerOscillationRotation(state, timestamp, order * 0.13) +
          physics.rotation
        const dynamic = multiply(base, transform(dx, dy, rotation, physics.scaleX, physics.scaleY))
        const appendage = node.sprite_type === 'WiggleApp'
        const flipX = appendage ? state.flip_h : state.flip_sprite_h
        const flipY = appendage ? state.flip_v : state.flip_sprite_v
        const matrix = multiply(dynamic, transform(ox, oy, 0, flipX ? -1 : 1, flipY ? -1 : 1))
        const result = {
          matrix,
          frame:
            physics.frame == null
              ? frame
              : this.stateFrameInfo(layer || node, state, image, timestamp, physics.frame)
        }
        cache.set(id, result)
        visiting.delete(id)
        return result
      }
      layers
        .filter((layer) => this.shouldRenderLayer(layer, this.state))
        .sort((a, b) => this.compareLayerRenderOrder(a, b, this.state))
        .forEach((layer) => {
          const node = this.remixNodes.get(String(layer.sprite_id))
          const { matrix, frame } = resolve(node)
          const state = this.layerStateForRender(layer, this.state)
          if (node.sprite_type === 'WiggleApp') {
            const length = Math.max(
              1,
              (Number(state.segm_length) || frame.dw / 5) * (Number(state.wiggle_segm) || 5)
            )
            const width = Math.max(1, Number(state.width) || frame.dh)
            const angle = ((Number(state.appendage_angle) || 0) * Math.PI) / 180
            emit(
              layer,
              { ...frame, dw: length, dh: width },
              multiply(matrix, transform(0, 0, angle, 1, 1)),
              0,
              -width / 2
            )
          } else emit(layer, frame, matrix, -frame.dw / 2, -frame.dh / 2)
        })
    } else if (this.isLayeredPlusModel()) {
      const tree = this.plusLayerTree(layers, this.state)
      const visit = (layer, parent, root, visited) => {
        const id = this.primaryLayerId(layer)
        if (!id || visited.has(id)) return
        visited.add(id)
        const image = this.layeredImages.get(layer._imageIndex)
        const children = tree.childrenByParent.get(id) || []
        if (!image) {
          children.forEach((child) => visit(child, parent, false, visited))
          visited.delete(id)
          return
        }
        const state = this.layerStateForCurrentIndex(layer)
        const physics = this.plusLayerPhysicsTransform(layer, state, timestamp)
        const frame = this.stateFrameInfo(layer, state, image, timestamp, physics.frame)
        const local = this.plusLayerTransform(layer, state, frame, root)
        const model = root && !this.remixIgnoresModelBounce(state) ? motion : { x: 0, y: 0 }
        const [sx, sy] = scale(layer, state, physics)
        const matrix = multiply(
          parent,
          transform(
            (root ? padding : 0) + local.nodeX + physics.x + model.x,
            (root ? padding : 0) + local.nodeY + physics.y + model.y,
            (Number(state.rotation) || 0) + physics.rotation,
            sx,
            sy
          )
        )
        emit(layer, frame, matrix, local.drawX, local.drawY)
        children.forEach((child) => visit(child, matrix, false, visited))
        visited.delete(id)
      }
      tree.roots.forEach((layer) => visit(layer, [1, 0, 0, 1, 0, 0], true, new Set()))
    } else {
      const enabled = this.layeredRuntimeFeatureEnabled('layer_motion')
      layers
        .filter((layer) => this.shouldRenderLayer(layer, this.state))
        .sort((a, b) => this.compareLayerRenderOrder(a, b, this.state))
        .forEach((layer) => {
          const image = this.layeredImages.get(layer._imageIndex)
          if (!image) return
          const state = this.layerStateForRender(layer, this.state)
          const initial = this.stateFrameInfo(layer, state, image, timestamp)
          const physics = this.layeredPhysicsTransform(layer, state, timestamp, initial)
          const frame =
            physics.frame == null
              ? initial
              : this.stateFrameInfo(layer, state, image, timestamp, physics.frame)
          const model = this.remixIgnoresModelBounce(state) ? { x: 0, y: 0 } : motion
          const order = Number(layer.order) || 0
          const x =
            (Number(state.x ?? layer.x) || 0) +
            frame.legacyOffsetX +
            padding +
            model.x +
            physics.x +
            (enabled ? this.motionValue(state.xAmp, state.xFrq, timestamp, order * 0.17) : 0)
          const y =
            (Number(state.y ?? layer.y) || 0) +
            frame.legacyOffsetY +
            padding +
            model.y +
            physics.y +
            (enabled ? this.motionValue(state.yAmp, state.yFrq, timestamp, order * 0.23) : 0)
          const wiggle = enabled
            ? this.motionValue(
                state.wiggle_amp,
                state.wiggle_freq || state.rot_frq,
                timestamp,
                order * 0.11
              )
            : 0
          const rotation =
            (Number(state.rotation) || 0) +
            (wiggle * Math.PI) / 180 +
            this.remixLayerOscillationRotation(state, timestamp, order * 0.13) +
            physics.rotation
          const [sx, sy] = scale(layer, state, physics)
          emit(
            layer,
            frame,
            transform(x + frame.dw / 2, y + frame.dh / 2, rotation, sx, sy),
            -frame.dw / 2,
            -frame.dh / 2
          )
        })
    }
    return output
  }
  fallbackLayerDrawZIndex(layer, layerState = null) {
    const layers = Array.isArray(this.layeredMetadata?.layers) ? this.layeredMetadata.layers : null
    if (this._fallbackLayersBySpriteIdSource !== layers) {
      this._fallbackLayersBySpriteId = new Map()
      this._fallbackLayersBySpriteIdSource = layers
      ;(layers || []).forEach((candidate) => {
        if (candidate && candidate.sprite_id !== undefined && candidate.sprite_id !== null) {
          this._fallbackLayersBySpriteId.set(String(candidate.sprite_id), candidate)
        }
      })
    }
    const layersBySpriteId = this._fallbackLayersBySpriteId
    let total = 0
    let current = layer
    let currentState = layerState || this.layerStateForCurrentIndex(current)
    const visited = new Set()
    while (current) {
      const spriteId = current.sprite_id
      const visitKey =
        spriteId !== undefined && spriteId !== null ? String(spriteId) : `order:${current.order}`
      if (visited.has(visitKey)) break
      visited.add(visitKey)
      total += this.layerLocalZIndex(current, currentState)
      const zAsRelative = currentState.z_as_relative ?? current.z_as_relative
      if (zAsRelative === false) break
      const parentId = current.parent_id
      if (parentId === undefined || parentId === null) break
      current = layersBySpriteId.get(String(parentId))
      currentState = current ? this.layerStateForCurrentIndex(current) : null
    }
    return total
  }

  getLayeredStateCount() {
    if (!this.layeredMetadata) return 1
    return Math.max(1, Number(this.layeredMetadata.state_count) || 1)
  }

  hasBlinkLayers() {
    const layers =
      this.layeredMetadata && Array.isArray(this.layeredMetadata.layers)
        ? this.layeredMetadata.layers
        : []
    return layers.some((layer) => {
      if (Number(layer.showBlink || 0) !== 0) return true
      // Scan every state, not just the default one: a model may only
      // blink in a non-default state reached via Alt+1/emotion, and
      // checking layer.state alone would leave its blink loop disabled.
      const states = Array.isArray(layer.states) ? layer.states : []
      if (states.some((state) => !!(state && state.should_blink))) return true
      return !!(layer.state && layer.state.should_blink)
    })
  }

  hasHiddenLayeredToggleAncestor(layer) {
    return this.layerToggleAncestors(layer).some(
      (id) => this.layeredToggleVisibility.get(id) === false
    )
  }

  initializeLayeredToggleState(layers) {
    this.layeredToggleVisibility = new Map()
    this.layeredLayerById = new Map()
    ;(Array.isArray(layers) ? layers : []).forEach((layer) => {
      this.layerIdentityKeys(layer).forEach((id) => {
        this.layeredLayerById.set(id, layer)
      })
      const toggle = this.normalizeLayeredToggleKey(layer.toggle || layer.state?.toggle)
      if (toggle) {
        const id = this.primaryLayerId(layer)
        if (id) this.layeredToggleVisibility.set(id, true)
      }
    })
    this.layeredToggleEntries().forEach((entry) => {
      entry.layerIds.forEach((id) => this.layeredToggleVisibility.set(String(id), true))
    })
  }

  isLayerToggleVisible(layer) {
    const ids = this.layerIdentityKeys(layer)
    return !ids.some((id) => this.layeredToggleVisibility.get(id) === false)
  }

  isLayeredPlusModel() {
    return (
      this.isLayeredActive() &&
      (this.config.source_format === 'pngtuber_plus_save' ||
        this.layeredMetadata?.source_format === 'pngtuber_plus_save' ||
        this.layeredMetadata?.source_format === 'pngtuber-plus')
    )
  }

  isMouseTrackingEnabled() {
    return this._mouseTrackingEnabled !== false
  }

  isRemixBlinkLayer(layerState) {
    return !!(layerState && (layerState.effective_should_blink ?? layerState.should_blink))
  }

  isRemixExplicitEyeLayer(layerState) {
    return (
      !!layerState &&
      (Number(layerState.follow_eye || 0) !== 0 ||
        Number(layerState.gaze_eye || 0) !== 0 ||
        Number(layerState.style_eye || 0) !== 0)
    )
  }

  isRemixSmallRangeEyeLayer(layerState) {
    const maxPositionRange = this.remixPointerMaxPositionRange(layerState)
    return (
      this.remixPositionFollowsMouse(layerState) && maxPositionRange > 0 && maxPositionRange <= 6
    )
  }

  layerDrawZIndex(layer, layerState = null) {
    layerState = layerState || this.layerStateForCurrentIndex(layer)
    const raw = layerState.effective_z_index ?? layer.effective_zindex
    const value = Number(raw)
    if (Number.isFinite(value)) return value
    return this.fallbackLayerDrawZIndex(layer, layerState)
  }

  layerIdentityKeys(layer) {
    return [layer?.identification, layer?.sprite_id, layer?.id, layer?.key, layer?.order]
      .filter((value) => value !== undefined && value !== null && String(value).trim() !== '')
      .map((value) => String(value))
  }

  layerLocalZIndex(layer, layerState = null) {
    layerState = layerState || this.layerStateForCurrentIndex(layer)
    const value = Number(layerState.z_index ?? layer.zindex ?? 0)
    return Number.isFinite(value) ? value : 0
  }

  layerStateForCurrentIndex(layer) {
    const states = Array.isArray(layer.states) ? layer.states : []
    return states[this.layeredStateIndex] || layer.state || {}
  }

  layerStateForRender(layer, _stateName = this.state || 'idle') {
    const currentState = this.layerStateForCurrentIndex(layer)
    if (this.isLayeredPlusModel() || this.layerStateHasTalkingMouth(currentState)) {
      return currentState
    }
    const states = Array.isArray(layer.states) ? layer.states : []
    const defaultState = states[0] || layer.state || {}
    return this.layerStateHasTalkingMouth(defaultState) ? defaultState : currentState
  }

  layerStateHasTalkingMouth(layerState) {
    return !!(layerState && (layerState.effective_should_talk ?? layerState.should_talk))
  }

  layerToggleAncestors(layer) {
    if (Array.isArray(layer?.parent_chain)) {
      return layer.parent_chain.map((id) => String(id)).filter(Boolean)
    }
    const chain = []
    const visited = new Set(this.layerIdentityKeys(layer))
    let parentId = layer?.parent_id ?? layer?.parentId
    while (parentId !== undefined && parentId !== null && String(parentId).trim() !== '') {
      const id = String(parentId)
      if (visited.has(id)) break
      visited.add(id)
      chain.push(id)
      const parent = this.layeredLayerById.get(id)
      if (!parent) break
      parentId = parent.parent_id ?? parent.parentId
    }
    return chain
  }

  layeredEmotionSupported() {
    const mappings = this.layeredMetadata?.emotion_mappings || {}
    return Object.keys(mappings).some(
      (name) => !CLEAR_EMOTIONS.has(name) && this.layeredEmotionTarget(name) !== null
    )
  }

  layeredEmotionTarget(emotionName) {
    const mapping = this.layeredMetadata?.emotion_mappings?.[emotionName]
    const index = typeof mapping === 'number' ? mapping : mapping?.state_index
    return Number.isInteger(index) && index >= 0 && index < this.getLayeredStateCount()
      ? index
      : null
  }

  layeredPhysicsDepth(layer, layerState) {
    const chain = Array.isArray(layerState?.parent_chain)
      ? layerState.parent_chain
      : Array.isArray(layer?.parent_chain)
        ? layer.parent_chain
        : []
    return Math.max(0, chain.length - 1)
  }

  layeredPhysicsKey(layer) {
    return `${layer.sprite_id ?? layer.order ?? 'layer'}:${layer.order ?? 0}`
  }

  layeredPhysicsTransform(layer, layerState, timestamp = performance.now(), frame = null) {
    const hasPhysics = this.stateHasRemixPhysics(layerState)
    const hasMouseSheet = this.stateHasAnimateToMouseSheet(layerState)
    if (!hasPhysics && !hasMouseSheet) {
      return { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, meshX: 0, meshY: 0, frame: null }
    }
    const key = this.layeredPhysicsKey(layer)
    let state = this.layeredPhysicsByLayer.get(key)
    if (!state) {
      state = {
        x: 0,
        y: 0,
        targetX: 0,
        targetY: 0,
        velocityDistX: 0,
        velocityDistY: 0,
        rotation: 0,
        stretch: 0,
        scaleX: 1,
        scaleY: 1,
        frameH: null,
        frameV: null,
        lastMouseX: null,
        lastMouseY: null,
        lastTime: timestamp
      }
      this.layeredPhysicsByLayer.set(key, state)
    }

    const dt = Math.max(
      0.001,
      Math.min(0.05, (timestamp - (state.lastTime || timestamp)) / 1000 || 1 / 60)
    )
    state.lastTime = timestamp

    const drag = this.currentLayeredDragVelocity(timestamp)
    const dragSpeed = Math.max(0, this.remixNumber(layerState, 'dragSpeed', 0))
    const rotationStrength = this.remixNumber(layerState, 'rdragStr', 0)
    const stretchAmount = this.remixNumber(layerState, 'stretchAmount', 0)
    const physEff = this.remixNumber(layerState, 'phys_eff', 25)
    const mouseDelay = this.remixNumber(layerState, 'mouse_delay', 0.1)
    const pointerDelay = this.remixPointerDelay(layerState, mouseDelay)
    const targetFollowMultiplier = this.remixTargetFollowMultiplier(layerState)
    const pointer = this.stateHasPointerTracking(layerState)
      ? this.layeredPointerForLayer(layer, layerState, frame, timestamp, pointerDelay)
      : { x: 0, y: 0 }
    const followsMouseVelocity = this.remixBool(layerState, 'follow_mouse_velocity')
    let velocity = { mouseDeltaX: 0, mouseDeltaY: 0, distanceX: 0, distanceY: 0, distanceLength: 0 }
    const rawX = Number(pointer.rawX)
    const rawY = Number(pointer.rawY)
    if (Number.isFinite(rawX) && Number.isFinite(rawY)) {
      const lastMouseX =
        state.lastMouseX !== null && Number.isFinite(Number(state.lastMouseX))
          ? Number(state.lastMouseX)
          : rawX
      const lastMouseY =
        state.lastMouseY !== null && Number.isFinite(Number(state.lastMouseY))
          ? Number(state.lastMouseY)
          : rawY
      const mouseDeltaX = lastMouseX - rawX
      const mouseDeltaY = lastMouseY - rawY
      const distanceX = Math.tanh(mouseDeltaX)
      const distanceY = Math.tanh(mouseDeltaY)
      const distanceLength = Math.hypot(distanceX, distanceY)
      const velocityTargetX =
        -Math.sign(mouseDeltaX) * distanceLength * this.remixNumber(layerState, 'pos_x_max', 0)
      const velocityTargetY =
        -Math.sign(mouseDeltaY) * distanceLength * this.remixNumber(layerState, 'pos_y_max', 0)
      state.velocityDistX += (velocityTargetX - state.velocityDistX) * 0.5
      state.velocityDistY += (velocityTargetY - state.velocityDistY) * 0.5
      state.lastMouseX = rawX
      state.lastMouseY = rawY
      velocity = { mouseDeltaX, mouseDeltaY, distanceX, distanceY, distanceLength }
    }

    let desiredX = 0
    let desiredY = 0
    let followRotation = 0
    let followScaleX = 1
    let followScaleY = 1
    const follow =
      dragSpeed > 0
        ? Math.max(0, Math.min(1, 1 / dragSpeed))
        : Math.max(0, Math.min(1, mouseDelay * targetFollowMultiplier * dt * 60))

    if (this.remixPositionFollowsMouse(layerState)) {
      if (followsMouseVelocity) {
        desiredX = state.velocityDistX
        desiredY = state.velocityDistY
        if (this.remixBool(layerState, 'snap_pos')) {
          if (Math.abs(velocity.distanceX) > 0.5) {
            state.targetX += (desiredX - state.targetX) * follow
          }
          if (Math.abs(velocity.distanceY) > 0.5) {
            state.targetY += (desiredY - state.targetY) * follow
          }
        } else {
          state.targetX += (desiredX - state.targetX) * follow
          state.targetY += (desiredY - state.targetY) * follow
        }
      } else {
        const pointerX = this.remixBool(layerState, 'pos_invert_x') ? -pointer.x : pointer.x
        const pointerY = this.remixBool(layerState, 'pos_invert_y') ? -pointer.y : pointer.y
        const sourceX = this.remixBool(layerState, 'pos_swap_x') ? pointerY : pointerX
        const sourceY = this.remixBool(layerState, 'pos_swap_y') ? pointerX : pointerY
        desiredX =
          sourceX < 0
            ? Math.abs(sourceX) * this.remixNumber(layerState, 'pos_x_min', 0)
            : sourceX * this.remixNumber(layerState, 'pos_x_max', 0)
        desiredY =
          sourceY < 0
            ? Math.abs(sourceY) * this.remixNumber(layerState, 'pos_y_min', 0)
            : sourceY * this.remixNumber(layerState, 'pos_y_max', 0)
        state.targetX += (desiredX - state.targetX) * follow
        state.targetY += (desiredY - state.targetY) * follow
      }
    } else {
      state.targetX += (0 - state.targetX) * follow
      state.targetY += (0 - state.targetY) * follow
    }

    if (this.remixRotationFollowsMouse(layerState)) {
      if (followsMouseVelocity) {
        const velocityDirection = -velocity.mouseDeltaX
        if (Math.abs(velocityDirection) > 0.0001) {
          const minRot = this.remixNumber(layerState, 'rot_min', 0)
          const maxRot = this.remixNumber(layerState, 'rot_max', 0)
          const limitDeg = velocityDirection >= 0 ? maxRot : minRot
          followRotation = (Math.abs(limitDeg) * Math.sign(limitDeg) * Math.PI) / 180
        }
      } else {
        const rotationPointer = this.remixBool(layerState, 'rot_invert_x') ? -pointer.x : pointer.x
        const minRot = this.remixNumber(layerState, 'rot_min', 0)
        const maxRot = this.remixNumber(layerState, 'rot_max', 0)
        const limitDeg = rotationPointer >= 0 ? maxRot : minRot
        const targetDeg = Math.abs(rotationPointer) * Math.abs(limitDeg) * Math.sign(limitDeg)
        followRotation = (targetDeg * Math.PI) / 180
      }
    }

    if (this.remixScaleFollowsMouse(layerState)) {
      if (
        followsMouseVelocity &&
        Math.abs(velocity.mouseDeltaX) + Math.abs(velocity.mouseDeltaY) > 0.0001
      ) {
        const len = Math.max(0.0001, Math.hypot(velocity.mouseDeltaX, velocity.mouseDeltaY))
        const sourceX = velocity.mouseDeltaX / len / 2
        const sourceY = velocity.mouseDeltaY / len / 2
        const limitX =
          sourceX >= 0
            ? this.remixNumber(layerState, 'scale_x_max', 0)
            : this.remixNumber(layerState, 'scale_x_min', 0)
        const limitY =
          sourceY >= 0
            ? this.remixNumber(layerState, 'scale_y_max', 0)
            : this.remixNumber(layerState, 'scale_y_min', 0)
        followScaleX = 1 + Math.abs(sourceX) * limitX
        followScaleY = 1 + Math.abs(sourceY) * limitY
      } else if (!followsMouseVelocity) {
        const scalePointerX = this.remixBool(layerState, 'scale_invert_x') ? -pointer.x : pointer.x
        const scalePointerY = this.remixBool(layerState, 'scale_invert_y') ? -pointer.y : pointer.y
        const sourceX = this.remixBool(layerState, 'scale_swap_x') ? scalePointerY : scalePointerX
        const sourceY = this.remixBool(layerState, 'scale_swap_y') ? scalePointerX : scalePointerY
        const limitX =
          sourceX >= 0
            ? this.remixNumber(layerState, 'scale_x_max', 0)
            : this.remixNumber(layerState, 'scale_x_min', 0)
        const limitY =
          sourceY >= 0
            ? this.remixNumber(layerState, 'scale_y_max', 0)
            : this.remixNumber(layerState, 'scale_y_min', 0)
        followScaleX = 1 + Math.abs(sourceX) * limitX
        followScaleY = 1 + Math.abs(sourceY) * limitY
      }
    }

    let targetX =
      this.remixValue(layerState, 'animate_to_mouse_track_pos', true) === false ? 0 : state.targetX
    let targetY =
      this.remixValue(layerState, 'animate_to_mouse_track_pos', true) === false ? 0 : state.targetY
    targetX -= drag.x * dragSpeed * 0.011
    targetY -= drag.y * dragSpeed * 0.011
    if (
      this.layeredRuntimeFeatureEnabled('physics_v2') &&
      this.remixBool(layerState, 'drag_snap')
    ) {
      const pointerActive = !!this.layeredPointer?.active
      if (!pointerActive && Math.hypot(drag.x, drag.y) < 1) {
        targetX = 0
        targetY = 0
      }
    }
    const previousX = state.x
    const previousY = state.y
    state.x += (targetX - state.x) * follow
    state.y += (targetY - state.y) * follow

    const depth = this.layeredPhysicsDepth(layer, layerState)
    const depthFactor = Math.min(2.4, 1 + depth * 0.18)
    const dragLength = (targetX - previousX + (targetY - previousY)) * depthFactor
    const stretchVelocity = dragLength * stretchAmount * 0.01 * (physEff / 200)
    const targetStretch = Math.max(-0.35, Math.min(0.35, stretchVelocity))
    const physicsV2 = this.layeredRuntimeFeatureEnabled('physics_v2')
    const minLimit =
      (this.remixNumber(
        layerState,
        physicsV2 ? 'chain_rot_min' : 'rLimitMin',
        this.remixNumber(layerState, 'rLimitMin', -180)
      ) *
        Math.PI) /
      180
    const maxLimit =
      (this.remixNumber(
        layerState,
        physicsV2 ? 'chain_rot_max' : 'rLimitMax',
        this.remixNumber(layerState, 'rLimitMax', 180)
      ) *
        Math.PI) /
      180
    const chainSoftness = physicsV2
      ? Math.max(0.08, Math.min(1, this.remixNumber(layerState, 'chain_softness', 75) / 100))
      : 1
    const dragRotationDegrees = dragLength * rotationStrength * (physEff / 200)
    const clampedDragRotation = Math.max(
      Math.min(minLimit, maxLimit),
      Math.min(Math.max(minLimit, maxLimit), (dragRotationDegrees * Math.PI) / 180)
    )
    const targetRotation = followRotation + clampedDragRotation * chainSoftness

    state.rotation += (targetRotation - state.rotation) * 0.15
    state.stretch += (targetStretch - state.stretch) * 0.15
    state.scaleX += (followScaleX - state.scaleX) * Math.max(0, Math.min(1, mouseDelay * dt * 60))
    state.scaleY += (followScaleY - state.scaleY) * Math.max(0, Math.min(1, mouseDelay * dt * 60))
    const animatedFrame = this.updateAnimateToMouseFrame(layerState, frame, pointer, state)

    return {
      x: state.x,
      y: state.y,
      rotation: state.rotation,
      scaleX: Math.max(0.1, state.scaleX * (1 - state.stretch)),
      scaleY: Math.max(0.1, state.scaleY * (1 + state.stretch)),
      meshX: state.x * (this.remixNumber(layerState, 'mesh_phys_x', 0) / 100),
      meshY: state.y * (this.remixNumber(layerState, 'mesh_phys_y', 0) / 100),
      frame: animatedFrame
    }
  }

  setPointer(x, y) {
    const pointer = this.layeredPointer
    pointer.active = x !== null
    pointer.localX = x === null ? undefined : x
    pointer.localY = x === null ? undefined : y
    pointer.targetX =
      x === null ? 0 : Math.max(-1, Math.min(1, (x / this.layeredCanvasLogicalWidth) * 2 - 1))
    pointer.targetY =
      x === null ? 0 : Math.max(-1, Math.min(1, (y / this.layeredCanvasLogicalHeight) * 2 - 1))
    pointer.rawX = 0
    pointer.rawY = 0
  }

  supportsPointerTracking() {
    const sources = this.remixNodes.size
      ? [...this.remixNodes.values()].map((node) =>
          node.layer_index !== undefined ? this.layeredMetadata.layers[node.layer_index] : node
        )
      : this.layeredMetadata.layers
    return sources.some((layer) => {
      const state = this.layerStateForCurrentIndex(layer)
      return (
        this.stateHasAnimateToMouseSheet(state) ||
        (this.remixPositionFollowsMouse(state) && this.remixPointerMaxPositionRange(state) > 0) ||
        (this.remixRotationFollowsMouse(state) &&
          ['rot_min', 'rot_max'].some((key) => Math.abs(this.remixNumber(state, key, 0)) > 0)) ||
        (this.remixScaleFollowsMouse(state) &&
          ['scale_x_min', 'scale_x_max', 'scale_y_min', 'scale_y_max'].some(
            (key) => Math.abs(this.remixNumber(state, key, 0)) > 0
          ))
      )
    })
  }

  layeredPointerForLayer(layer, layerState, frame, timestamp = performance.now(), delay = 0.1) {
    const pointer = this.updateLayeredPointer(timestamp, delay)
    if (!pointer.active || !Number.isFinite(pointer.localX) || !Number.isFinite(pointer.localY))
      return pointer
    const cx =
      layer._pointerOrigin?.x ??
      (Number(layerState.x ?? layer.x) || 0) + frame.dw / 2 + this.layeredCanvasPadding
    const cy =
      layer._pointerOrigin?.y ??
      (Number(layerState.y ?? layer.y) || 0) + frame.dh / 2 + this.layeredCanvasPadding
    const rawX = pointer.localX - cx,
      rawY = pointer.localY - cy
    const multiplier = this.remixPointerFollowMultiplier(layerState)
    return {
      ...pointer,
      rawX,
      rawY,
      x: Math.max(-1, Math.min(1, (rawX / (this.layeredCanvasLogicalWidth / 2)) * multiplier)),
      y: Math.max(-1, Math.min(1, (rawY / (this.layeredCanvasLogicalHeight / 2)) * multiplier))
    }
  }

  layeredRuntimeFeatureEnabled(featureName) {
    const features = this.layeredMetadata && this.layeredMetadata.runtime_features
    if (!features || typeof features !== 'object') return false
    return features[featureName] === true
  }

  layeredToggleEntries() {
    const toggles = this.layeredMetadata && this.layeredMetadata.toggles
    if (!toggles || typeof toggles !== 'object') return []
    if (Array.isArray(toggles)) {
      return toggles
        .map((entry) => {
          const key = this.normalizeLayeredToggleKey(entry?.key)
          const layerIds = Array.isArray(entry?.layer_ids) ? entry.layer_ids : []
          return key ? { key, layerIds: layerIds.map((id) => String(id)) } : null
        })
        .filter(Boolean)
    }
    return Object.entries(toggles)
      .map(([key, layerIds]) => {
        const normalizedKey = this.normalizeLayeredToggleKey(key)
        const ids = Array.isArray(layerIds) ? layerIds : [layerIds]
        return normalizedKey ? { key: normalizedKey, layerIds: ids.map((id) => String(id)) } : null
      })
      .filter(Boolean)
  }

  modelMotionTransform(stateName = this.state || 'idle', timestamp = performance.now()) {
    if (!this.remixModelMotionState) {
      this.remixModelMotionState = {
        x: 0,
        y: 0,
        yVel: 0,
        lastTime: timestamp,
        lastState: '',
        oneBounceDone: false
      }
    }
    const state = this.remixModelMotionState
    const previousState = state.lastState
    if (previousState !== stateName) {
      state.lastState = stateName
      state.oneBounceDone = false
    }
    const dt = Math.max(
      0.001,
      Math.min(0.05, (timestamp - (state.lastTime || timestamp)) / 1000 || 1 / 60)
    )
    state.lastTime = timestamp
    const params = this.remixStateMotionParams(stateName)
    const settings = this.currentRemixStateSettings()
    const animation = String(
      stateName === 'talking' ? settings.current_mo_anim : settings.current_mc_anim || ''
    ).toLowerCase()
    const gravity = Number(params.bounce_gravity) || 575
    const energy = Number(params.bounce_energy) || 250
    const targetX = this.motionValue(params.xAmp, params.xFrq, timestamp, 0)
    const targetY = this.motionValue(params.yAmp, params.yFrq, timestamp, 0)

    if (animation.includes('wobble')) {
      state.x += (targetX - state.x) * 0.08
      state.y += (targetY - state.y) * 0.08
      state.yVel = 0
    } else if (animation.includes('float')) {
      state.x += (0 - state.x) * 0.05
      state.y += (targetY - state.y) * 0.08
      state.yVel = 0
    } else if (animation.includes('bouncy')) {
      if (state.y > -1) state.yVel = -energy
      state.yVel = Math.max(-90000000, Math.min(90000000, state.yVel + gravity * dt))
      state.y = Math.min(0, state.y + state.yVel * dt)
      state.x += (0 - state.x) * 0.05
    } else if (animation.includes('one bounce')) {
      if (!state.oneBounceDone && state.y > -16) {
        state.yVel = -energy
        state.oneBounceDone = true
      }
      state.yVel = Math.max(-90000000, Math.min(90000000, state.yVel + gravity * dt))
      state.y = Math.min(0, state.y + state.yVel * dt)
      state.x += (0 - state.x) * 0.05
      if (state.y >= -0.01 && state.yVel > 0) {
        state.y = 0
        state.yVel = 0
      }
    } else if (animation.includes('squish')) {
      state.x += (0 - state.x) * 0.05
      state.y += (targetY - state.y) * 0.08
      state.yVel = 0
    } else {
      state.x += (0 - state.x) * 0.05
      state.y += (0 - state.y) * 0.05
      state.yVel = 0
    }
    return {
      x: state.x,
      y: state.y
    }
  }

  motionValue(amplitude, frequency, timestamp, phase = 0) {
    const amp = Number(amplitude) || 0
    const freq = Number(frequency) || 0
    if (!amp || !freq) return 0
    return Math.sin(this.remixTick(timestamp) * freq + phase) * amp
  }

  moveToward(current, target, delta) {
    const step = Math.abs(Number(delta) || 0)
    if (Math.abs(target - current) <= step) return target
    return current + Math.sign(target - current) * step
  }

  normalizeLayeredToggleKey(key) {
    const text = String(key || '').trim()
    return text && !['null', 'none'].includes(text.toLowerCase()) ? text : ''
  }

  plusLayerParentId(layer) {
    const parentId = layer?.parent_id ?? layer?.parentId
    return parentId === undefined || parentId === null || String(parentId).trim() === ''
      ? ''
      : String(parentId)
  }

  plusLayerPhysicsTransform(layer, layerState, timestamp = performance.now()) {
    if (!this.plusStateHasPhysics(layerState)) {
      return { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, meshX: 0, meshY: 0, frame: null }
    }
    const key = `plus:${this.layeredPhysicsKey(layer)}`
    let state = this.layeredPhysicsByLayer.get(key)
    if (!state) {
      state = {
        draggerX: 0,
        draggerY: 0,
        previousDraggerY: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        lastTime: timestamp
      }
      this.layeredPhysicsByLayer.set(key, state)
    }

    const tick = Math.max(0, ((timestamp - (this.layeredAnimationStart || timestamp)) / 1000) * 60)
    const wobbleX = Math.sin(tick * (Number(layerState.xFrq) || 0)) * (Number(layerState.xAmp) || 0)
    const wobbleY = Math.sin(tick * (Number(layerState.yFrq) || 0)) * (Number(layerState.yAmp) || 0)
    const dragSpeed = Math.max(0, Number(layerState.dragSpeed) || 0)
    const follow = dragSpeed > 0 ? Math.max(0, Math.min(1, 1 / dragSpeed)) : 1
    state.previousDraggerY = state.draggerY
    state.draggerX += (wobbleX - state.draggerX) * follow
    state.draggerY += (wobbleY - state.draggerY) * follow

    const length = state.previousDraggerY - state.draggerY
    const minLimit = Number(layerState.rLimitMin)
    const maxLimit = Number(layerState.rLimitMax)
    const minDeg = Number.isFinite(minLimit) ? minLimit : -180
    const maxDeg = Number.isFinite(maxLimit) ? maxLimit : 180
    const rawRot = length * (Number(layerState.rdragStr) || 0)
    const clampedRot = Math.max(
      Math.min(minDeg, maxDeg),
      Math.min(Math.max(minDeg, maxDeg), rawRot)
    )
    const targetRotation = (clampedRot * Math.PI) / 180
    let deltaRotation = targetRotation - state.rotation
    while (deltaRotation > Math.PI) deltaRotation -= Math.PI * 2
    while (deltaRotation < -Math.PI) deltaRotation += Math.PI * 2
    state.rotation += deltaRotation * 0.25

    const yvel = Math.max(
      -0.35,
      Math.min(0.35, length * (Number(layerState.stretchAmount) || 0) * 0.01)
    )
    state.scaleX += (1 - yvel - state.scaleX) * 0.5
    state.scaleY += (1 + yvel - state.scaleY) * 0.5

    return {
      x: state.draggerX,
      y: state.draggerY,
      rotation: state.rotation,
      scaleX: Math.max(0.1, state.scaleX),
      scaleY: Math.max(0.1, state.scaleY),
      meshX: 0,
      meshY: 0,
      frame: null
    }
  }

  plusLayerSort(a, b) {
    const aState = this.layerStateForCurrentIndex(a)
    const bState = this.layerStateForCurrentIndex(b)
    return (
      Number(aState.z_index ?? a.zindex ?? 0) - Number(bState.z_index ?? b.zindex ?? 0) ||
      Number(a.order || 0) - Number(b.order || 0)
    )
  }

  plusLayerTransform(layer, layerState, drawFrame, isRoot = false) {
    const fallbackX = (Number(layerState.x ?? layer.x) || 0) + drawFrame.dw / 2
    const fallbackY = (Number(layerState.y ?? layer.y) || 0) + drawFrame.dh / 2
    const node = isRoot
      ? this.plusVector(layerState.node_origin || layer.node_origin, fallbackX, fallbackY)
      : this.plusVector(
          layerState.local_position || layer.local_position || layerState.position,
          0,
          0
        )
    const drawOffset = this.plusVector(
      layerState.draw_offset || layer.draw_offset,
      -drawFrame.dw / 2,
      -drawFrame.dh / 2
    )
    return {
      nodeX: node[0],
      nodeY: node[1],
      drawX: drawOffset[0] + drawFrame.legacyOffsetX,
      drawY: drawOffset[1] + drawFrame.legacyOffsetY
    }
  }

  plusLayerTree(layers, stateName) {
    const allIds = new Set()
    layers.forEach((layer) => this.layerIdentityKeys(layer).forEach((id) => allIds.add(id)))
    const childrenByParent = new Map()
    const roots = []
    layers
      .filter((layer) => this.shouldRenderLayer(layer, stateName))
      .forEach((layer) => {
        const parentId = this.plusLayerParentId(layer)
        if (parentId && allIds.has(parentId)) {
          if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, [])
          childrenByParent.get(parentId).push(layer)
        } else {
          roots.push(layer)
        }
      })
    roots.sort((a, b) => this.plusLayerSort(a, b))
    childrenByParent.forEach((items) => items.sort((a, b) => this.plusLayerSort(a, b)))
    return { roots, childrenByParent }
  }

  plusStateHasPhysics(layerState) {
    if (!layerState || !this.isLayeredPlusModel()) return false
    return (
      Math.abs(Number(layerState.xAmp) || 0) > 0.0001 ||
      Math.abs(Number(layerState.yAmp) || 0) > 0.0001 ||
      Math.abs(Number(layerState.rdragStr) || 0) > 0.0001 ||
      Math.abs(Number(layerState.dragSpeed) || 0) > 0.0001 ||
      Math.abs(Number(layerState.stretchAmount) || 0) > 0.0001 ||
      this.stateHasFrameAnimation(layerState)
    )
  }

  plusVector(value, fallbackX = 0, fallbackY = 0) {
    if (!Array.isArray(value) || value.length < 2) return [fallbackX, fallbackY]
    const x = Number(value[0])
    const y = Number(value[1])
    return [Number.isFinite(x) ? x : fallbackX, Number.isFinite(y) ? y : fallbackY]
  }

  primaryLayerId(layer) {
    return this.layerIdentityKeys(layer)[0] || ''
  }

  remixBool(layerState, key) {
    return !!this.remixValue(layerState, key, false)
  }

  remixDirectValue(layerState, key) {
    if (!layerState) return undefined
    const prefix = layerState.shared_movement ? '' : this.remixStatePrefix()
    const prefixedKey = `${prefix}${key}`
    return prefix && Object.prototype.hasOwnProperty.call(layerState, prefixedKey)
      ? layerState[prefixedKey]
      : layerState[key]
  }

  remixFollowType(layerState, key) {
    const value = Number(this.remixValue(layerState, key, 15))
    return Number.isFinite(value) ? value : 15
  }

  remixHasLegacyFollowMotion(layerState, keys) {
    if (!layerState || layerState.updated_follow_movement === true) return false
    return keys.some(
      (key) => Math.abs(Number(this.remixDirectValue(layerState, key)) || 0) > 0.0001
    )
  }

  remixIgnoresModelBounce(layerState) {
    return this.remixBool(layerState, 'ignore_bounce') && !this.remixBool(layerState, 'static_obj')
  }

  remixLayerOscillationRotation(layerState, timestamp = performance.now(), phase = 0) {
    if (!this.stateHasRemixLayerOscillation(layerState)) return 0
    const rotFreq = this.remixNumber(layerState, 'rot_frq', 0)
    const rotationDegrees = this.motionValue(
      this.remixNumber(layerState, 'rdragStr', 0),
      rotFreq,
      timestamp,
      phase
    )
    const autoRotation = this.remixBool(layerState, 'should_rotate')
      ? this.remixTick(timestamp) * this.remixNumber(layerState, 'should_rot_speed', 0) * 60
      : 0
    return ((rotationDegrees + autoRotation) * Math.PI) / 180
  }

  remixLegacyFollowValue(layerState, key) {
    if (!layerState || layerState.updated_follow_movement === true) return undefined
    const legacyNumber = (legacyKey) => {
      const value = Number(this.remixDirectValue(layerState, legacyKey))
      return Number.isFinite(value) ? value : 0
    }
    const hasLegacyMotion = (legacyKeys) =>
      legacyKeys.some((legacyKey) => Math.abs(legacyNumber(legacyKey)) > 0.0001)

    if ((key === 'pos_x_min' || key === 'pos_x_max') && hasLegacyMotion(['look_at_mouse_pos'])) {
      const value = Math.abs(legacyNumber('look_at_mouse_pos'))
      return key === 'pos_x_min' ? -value : value
    }
    if ((key === 'pos_y_min' || key === 'pos_y_max') && hasLegacyMotion(['look_at_mouse_pos_y'])) {
      const value = Math.abs(legacyNumber('look_at_mouse_pos_y'))
      return key === 'pos_y_min' ? -value : value
    }
    if (key === 'pos_invert_x' && hasLegacyMotion(['look_at_mouse_pos'])) {
      return legacyNumber('look_at_mouse_pos') < 0
    }
    if (key === 'pos_invert_y' && hasLegacyMotion(['look_at_mouse_pos_y'])) {
      return legacyNumber('look_at_mouse_pos_y') < 0
    }
    if (
      (key === 'rot_min' || key === 'rot_max') &&
      hasLegacyMotion(['mouse_rotation', 'mouse_rotation_max'])
    ) {
      return key === 'rot_min' ? legacyNumber('mouse_rotation') : legacyNumber('mouse_rotation_max')
    }
    if (
      (key === 'scale_x_min' || key === 'scale_x_max') &&
      hasLegacyMotion(['mouse_scale_x', 'mouse_scale_x_max'])
    ) {
      return key === 'scale_x_min'
        ? legacyNumber('mouse_scale_x')
        : legacyNumber('mouse_scale_x_max')
    }
    if (
      (key === 'scale_y_min' || key === 'scale_y_max') &&
      hasLegacyMotion(['mouse_scale_y', 'mouse_scale_y_max'])
    ) {
      return key === 'scale_y_min'
        ? legacyNumber('mouse_scale_y')
        : legacyNumber('mouse_scale_y_max')
    }
    return undefined
  }

  remixNumber(layerState, key, fallback = 0) {
    const value = Number(this.remixValue(layerState, key, fallback))
    return Number.isFinite(value) ? value : fallback
  }

  remixPointerDelay(layerState, delay) {
    const baseDelay = Math.max(0.025, Number(delay) || 0.1)
    if (this.isRemixExplicitEyeLayer(layerState) || this.isRemixSmallRangeEyeLayer(layerState)) {
      return Math.max(0.025, baseDelay * REMIX_EYE_POINTER_DELAY_MULTIPLIER)
    }
    if (this.isRemixBlinkLayer(layerState)) {
      return Math.max(0.025, baseDelay * REMIX_BLINK_POINTER_DELAY_MULTIPLIER)
    }
    return baseDelay
  }

  remixPointerFollowMultiplier(layerState) {
    if (this.isRemixExplicitEyeLayer(layerState) || this.isRemixSmallRangeEyeLayer(layerState)) {
      return REMIX_EYE_POINTER_FOLLOW_MULTIPLIER
    }
    return this.isRemixBlinkLayer(layerState) ? REMIX_BLINK_POINTER_FOLLOW_MULTIPLIER : 1
  }

  remixPointerMaxPositionRange(layerState) {
    if (!layerState) return 0
    return Math.max(
      Math.abs(this.remixNumber(layerState, 'pos_x_min', 0)),
      Math.abs(this.remixNumber(layerState, 'pos_x_max', 0)),
      Math.abs(this.remixNumber(layerState, 'pos_y_min', 0)),
      Math.abs(this.remixNumber(layerState, 'pos_y_max', 0))
    )
  }

  remixPositionFollowsMouse(layerState) {
    return (
      this.remixFollowType(layerState, 'follow_type') === 0 ||
      this.remixHasLegacyFollowMotion(layerState, ['look_at_mouse_pos', 'look_at_mouse_pos_y'])
    )
  }

  remixRotationFollowsMouse(layerState) {
    return (
      this.remixFollowType(layerState, 'follow_type2') === 0 ||
      this.remixHasLegacyFollowMotion(layerState, ['mouse_rotation', 'mouse_rotation_max'])
    )
  }

  remixScaleFollowsMouse(layerState) {
    return (
      this.remixFollowType(layerState, 'follow_type3') === 0 ||
      this.remixHasLegacyFollowMotion(layerState, [
        'mouse_scale_x',
        'mouse_scale_x_max',
        'mouse_scale_y',
        'mouse_scale_y_max'
      ])
    )
  }

  remixStateMotionParams(stateName = this.state || 'idle') {
    const settings = this.currentRemixStateSettings()
    const key = stateName === 'talking' ? 'state_param_mo' : 'state_param_mc'
    const params = settings && typeof settings[key] === 'object' ? settings[key] : null
    return params || {}
  }

  remixStatePrefix() {
    if ((this.state || 'idle') === 'scream') return 'scream_'
    if ((this.state || 'idle') === 'talking') return 'mo_'
    return ''
  }

  remixTargetFollowMultiplier(layerState) {
    if (this.isRemixExplicitEyeLayer(layerState) || this.isRemixSmallRangeEyeLayer(layerState)) {
      return REMIX_EYE_TARGET_FOLLOW_MULTIPLIER
    }
    return this.isRemixBlinkLayer(layerState) ? REMIX_BLINK_TARGET_FOLLOW_MULTIPLIER : 1
  }

  remixTick(timestamp = performance.now()) {
    return Math.max(0, (timestamp - (this.layeredAnimationStart || timestamp)) / 1000)
  }

  remixValue(layerState, key, fallback = 0) {
    if (!layerState) return fallback
    const legacyValue = this.remixLegacyFollowValue(layerState, key)
    if (legacyValue !== undefined) return legacyValue
    const value = this.remixDirectValue(layerState, key)
    if (value !== undefined && value !== null) return value
    return fallback
  }

  shouldRenderLayer(layer, stateName) {
    const assetVisibility = this.layeredAssetVisibility.get(String(layer.sprite_id))
    const assetForcedVisible = assetVisibility === true
    if (assetVisibility === false) return false
    if (layer.inactive_asset_ancestor && !assetForcedVisible) return false
    const mode = stateName === 'talking' ? 'talking' : 'idle'
    const layerState = this.layerStateForRender(layer, stateName)
    if (layerState.folder) return false
    if (layerState.visible === false && !assetForcedVisible) return false
    if (layerState.ancestor_visible === false && !assetForcedVisible) return false
    if (
      layerState.ancestor_visible === undefined &&
      layer.ancestor_visible === false &&
      !assetForcedVisible
    )
      return false
    if (!this.isLayerToggleVisible(layer)) return false
    if (this.hasHiddenLayeredToggleAncestor(layer)) return false
    if (
      !isPNGTuberPlusLayerVisible(
        layer.showTalk,
        layer.showBlink,
        mode === 'talking',
        this.layeredBlinking
      )
    )
      return false

    const shouldTalk = !!(layerState.effective_should_talk ?? layerState.should_talk)
    if (shouldTalk) {
      const openMouth = !!(layerState.effective_open_mouth ?? layerState.open_mouth)
      if (mode === 'idle' && openMouth) return false
      if (mode === 'talking' && !openMouth) return false
    }
    const shouldBlink = !!(layerState.effective_should_blink ?? layerState.should_blink)
    if (shouldBlink) {
      const openEyes = (layerState.effective_open_eyes ?? layerState.open_eyes) !== false
      if (!this.layeredBlinking && !openEyes) return false
      if (this.layeredBlinking && openEyes) return false
    }
    return true
  }

  stateFrameInfo(layer, layerState, img, timestamp = performance.now(), overrideFrame = null) {
    const advancedLipsync = layerState.advanced_lipsync === true
    const imageWidth = Number(layer.image_width || img.width) || img.width
    const imageHeight = Number(layer.image_height || img.height) || img.height
    const hframes = Math.max(
      1,
      Math.floor(advancedLipsync ? 14 : Number(layerState.hframes) || Number(layer.hframes) || 1)
    )
    const vframes = Math.max(
      1,
      Math.floor(advancedLipsync ? 1 : Number(layerState.vframes) || Number(layer.vframes) || 1)
    )
    const declaredFrames = Math.floor(
      advancedLipsync ? 14 : Number(layerState.frames) || Number(layer.frames) || hframes * vframes
    )
    const frames = Math.max(1, declaredFrames)
    const rows = Math.max(vframes, Math.ceil(frames / hframes))
    const hasSheet = hframes > 1 || rows > 1
    const computedFrameWidth = imageWidth / hframes
    const computedFrameHeight = imageHeight / rows
    const explicitFrameWidth = Number(layerState.frame_width) || Number(layer.frame_width)
    const explicitFrameHeight = Number(layerState.frame_height) || Number(layer.frame_height)
    const layerWidth = Number(layer.width) || 0
    const layerHeight = Number(layer.height) || 0
    const frameWidth = Math.max(
      1,
      Math.floor(
        explicitFrameWidth || (hasSheet ? computedFrameWidth : layerWidth) || computedFrameWidth
      )
    )
    const frameHeight = Math.max(
      1,
      Math.floor(
        explicitFrameHeight || (hasSheet ? computedFrameHeight : layerHeight) || computedFrameHeight
      )
    )
    const legacyFullSheetX = hasSheet && !explicitFrameWidth && layerWidth >= imageWidth
    const legacyFullSheetY = hasSheet && !explicitFrameHeight && layerHeight >= imageHeight
    let frame =
      overrideFrame === null || overrideFrame === undefined
        ? Math.max(0, Math.floor(Number(layerState.frame) || 0))
        : Math.max(0, Math.floor(Number(overrideFrame) || 0))
    const speed = Math.max(
      0,
      Number(layerState.animation_speed) || Number(layer.animation_speed) || 0
    )
    const fps = speed * REMIX_FRAME_SPEED_MULTIPLIER
    if (advancedLipsync) frame = this.state === 'talking' ? 0 : 13
    const canAnimate =
      !advancedLipsync &&
      this.layeredRuntimeFeatureEnabled('sprite_sheet_animation') &&
      frames > 1 &&
      speed > 0 &&
      hasSheet &&
      layerState.non_animated_sheet !== true
    if (overrideFrame === null && canAnimate) {
      const elapsedSeconds = Math.max(
        0,
        (timestamp - (this.layeredAnimationStart || timestamp)) / 1000
      )
      const elapsedFrames = Math.floor(elapsedSeconds * fps)
      frame =
        this.layeredTransientSlots?.at(-1)?.kind === 'click'
          ? elapsedFrames
          : elapsedFrames % frames
    }
    frame = Math.min(frames - 1, frame)
    return {
      sx: (frame % hframes) * frameWidth,
      sy: Math.floor(frame / hframes) * frameHeight,
      sw: frameWidth,
      sh: frameHeight,
      dw: frameWidth,
      dh: frameHeight,
      frame,
      frames,
      hframes,
      vframes,
      animated: canAnimate,
      durationMs: canAnimate ? (frames * 1000) / fps : 0,
      legacyOffsetX: legacyFullSheetX ? (imageWidth - frameWidth) / 2 : 0,
      legacyOffsetY: legacyFullSheetY ? (imageHeight - frameHeight) / 2 : 0
    }
  }

  stateHasAnimateToMouseSheet(layerState) {
    if (!layerState) return false
    return (
      layerState.non_animated_sheet === true &&
      this.remixBool(layerState, 'animate_to_mouse') &&
      (Math.max(1, Math.floor(Number(layerState.hframes) || 1)) > 1 ||
        Math.max(1, Math.floor(Number(layerState.vframes) || 1)) > 1)
    )
  }

  stateHasFrameAnimation(layerState) {
    if (this.stateHasAnimateToMouseSheet(layerState)) return true
    const hframes = Math.max(1, Math.floor(Number(layerState.hframes) || 1))
    const vframes = Math.max(1, Math.floor(Number(layerState.vframes) || 1))
    const frames = Math.max(1, Math.floor(Number(layerState.frames) || hframes * vframes))
    const speed = Math.max(0, Number(layerState.animation_speed) || 0)
    return (
      frames > 1 &&
      speed > 0 &&
      (hframes > 1 || vframes > 1 || Math.ceil(frames / hframes) > 1) &&
      layerState.non_animated_sheet !== true
    )
  }

  stateHasPointerTracking(layerState) {
    return this.stateHasRemixMouseFollow(layerState) || this.stateHasAnimateToMouseSheet(layerState)
  }

  stateHasRemixLayerOscillation(layerState) {
    if (!layerState || !layerState.physics) return false
    return (
      (Math.abs(Number(layerState.rot_frq) || 0) > 0.0001 &&
        Math.abs(Number(layerState.rdragStr) || 0) > 0.0001) ||
      (!!layerState.should_rotate && Math.abs(Number(layerState.should_rot_speed) || 0) > 0.0001)
    )
  }

  stateHasRemixMouseFollow(layerState) {
    if (!layerState) return false
    return (
      this.remixPositionFollowsMouse(layerState) ||
      this.remixRotationFollowsMouse(layerState) ||
      this.remixScaleFollowsMouse(layerState)
    )
  }

  stateHasRemixPhysics(layerState) {
    if (!layerState) return false
    if (this.stateHasRemixMouseFollow(layerState)) return true
    if (
      this.layeredRuntimeFeatureEnabled('physics_v2') &&
      (this.remixValue(layerState, 'tip_point', null) !== null ||
        Math.abs(this.remixNumber(layerState, 'mesh_phys_x', 0)) > 0.0001 ||
        Math.abs(this.remixNumber(layerState, 'mesh_phys_y', 0)) > 0.0001 ||
        Math.abs(this.remixNumber(layerState, 'chain_rot_min', 0)) > 0.0001 ||
        Math.abs(this.remixNumber(layerState, 'chain_rot_max', 0)) > 0.0001 ||
        this.remixBool(layerState, 'drag_snap'))
    )
      return true
    if (!layerState.physics && !layerState.wiggle && !layerState.wiggle_physics) return false
    return (
      Math.abs(Number(layerState.rdragStr) || 0) > 0.0001 ||
      Math.abs(Number(layerState.dragSpeed) || 0) > 0.0001 ||
      Math.abs(Number(layerState.stretchAmount) || 0) > 0.0001 ||
      Math.abs(Number(layerState.rot_frq) || 0) > 0.0001
    )
  }

  updateAnimateToMouseFrame(layerState, frame, pointer, physicsState) {
    if (!this.stateHasAnimateToMouseSheet(layerState) || !frame || !pointer) return null
    const hframes = Math.max(
      1,
      Math.floor(Number(frame.hframes) || Number(layerState.hframes) || 1)
    )
    const vframes = Math.max(
      1,
      Math.floor(Number(frame.vframes) || Number(layerState.vframes) || 1)
    )
    const rangeX = Math.abs(this.remixNumber(layerState, 'pos_x_max', 0))
    const rangeY = Math.abs(this.remixNumber(layerState, 'pos_y_max', 0))
    // One-dimensional sheets are valid: stateHasAnimateToMouseSheet()
    // enables sheets with only hframes > 1 or only vframes > 1 (e.g. a
    // horizontal look sheet with just pos_x_max). Bail only when neither
    // axis has a follow range; an axis with no range stays on frame 0.
    if (!rangeX && !rangeY) return null
    const rawX = Number(pointer.rawX) || 0
    const rawY = Number(pointer.rawY) || 0
    const dist = Math.hypot(rawX, rawY)
    const dirX = dist > 0.0001 ? rawX / dist : 0
    const dirY = dist > 0.0001 ? rawY / dist : 0
    const normX = rangeX ? (dirX * Math.min(dist, rangeX)) / (2 * rangeX) + 0.5 : 0
    const normY = rangeY ? (dirY * Math.min(dist, rangeY)) / (2 * rangeY) + 0.5 : 0
    const targetFrameX = Math.max(0, Math.min(hframes - 1, Math.floor(normX * hframes)))
    const targetFrameY = Math.max(0, Math.min(vframes - 1, Math.floor(normY * vframes)))
    const speed = Math.max(0, this.remixNumber(layerState, 'animate_to_mouse_speed', 1))
    physicsState.frameH = this.moveToward(
      Number(physicsState.frameH ?? targetFrameX),
      targetFrameX,
      speed
    )
    physicsState.frameV = this.moveToward(
      Number(physicsState.frameV ?? targetFrameY),
      targetFrameY,
      speed
    )
    return Math.max(
      0,
      Math.min(
        frame.frames - 1,
        Math.floor(physicsState.frameV) * hframes + Math.floor(physicsState.frameH)
      )
    )
  }

  updateLayeredPointer(timestamp = performance.now(), delay = 0.1) {
    const pointer = this.layeredPointer || {
      x: 0,
      y: 0,
      targetX: 0,
      targetY: 0,
      active: false,
      at: 0,
      lastTime: 0
    }
    if (!this.isMouseTrackingEnabled()) {
      pointer.targetX = 0
      pointer.targetY = 0
      pointer.clientX = undefined
      pointer.clientY = undefined
      pointer.active = false
    }
    const lastTime = Number(pointer.lastTime) || timestamp
    const dt = Math.max(0.001, Math.min(0.05, (timestamp - lastTime) / 1000 || 1 / 60))
    pointer.lastTime = timestamp
    const speed = 1 / Math.max(0.025, Number(delay) || 0.1)
    const follow = 1 - Math.exp(-dt * speed)
    pointer.x += ((Number(pointer.targetX) || 0) - pointer.x) * follow
    pointer.y += ((Number(pointer.targetY) || 0) - pointer.y) * follow
    this.layeredPointer = pointer
    return pointer
  }
}
