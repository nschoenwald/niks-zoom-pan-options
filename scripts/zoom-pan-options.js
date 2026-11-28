const MODULE_ID = 'niks-zoom-pan-options'

let isConflictingWithLockView = false
// the pointermove listener attached for an active middle-click drag, so it can be detached again
let _middleDragMoveHandler = null
// screen position of the last pointer event of a "standalone" middle-click pan (see startStandaloneMiddlePan)
let _standalonePan = null

const MODIFIERS = foundry.helpers.interaction.KeyboardManager.MODIFIER_KEYS

// game.settings.get constructs a new Setting document on every call, which is too costly for wheel/pointer events
const settingsCache = new Map()

function getSetting(settingName) {
  if (!settingsCache.has(settingName)) settingsCache.set(settingName, game.settings.get(MODULE_ID, settingName))
  return settingsCache.get(settingName)
}

function registerSetting(settingName, config) {
  const { onChange } = config
  game.settings.register(MODULE_ID, settingName, {
    ...config,
    onChange: (value, ...args) => {
      settingsCache.delete(settingName)
      return onChange?.(value, ...args)
    },
  })
}

function localizeSetting(scope, str) {
  return game.i18n.localize(MODULE_ID + '.settings.' + scope + '.' + str)
}

function localizeKeybinding(scope, str) {
  return game.i18n.localize(MODULE_ID + '.keybindings.' + scope + '.' + str)
}

// zoom factors of 0, negative or non-numeric values would break the limits (division by zero, negative scale)
const positiveOr = (value, fallback) => (Number.isFinite(value) && value > 0 ? value : fallback)

const updateMinMaxZoomLimits = () => {
  const c = globalThis.canvas
  if (!c?.scene) return
  const maxZoomFactor = positiveOr(getSetting('max-zoom-override'), 3)
  const minZoomFactor = positiveOr(getSetting('min-zoom-override-v2'), 1)
  // code based on the fvtt getDimensions function, which defaults to particular min and max scale values;
  // in my code here I repeat the calculation but allow changing the factors
  const sceneDimensions = c.dimensions ?? c.scene.getDimensions()
  const padding = sceneDimensions.size
  const paddedSceneWidth = sceneDimensions.width + (2 * padding)
  const paddedSceneHeight = sceneDimensions.height + (2 * padding)
  const { innerWidth, innerHeight } = window
  const grid = c.scene.grid
  const sizeX = grid?.sizeX ?? grid?.size ?? 100
  const sizeY = grid?.sizeY ?? grid?.size ?? 100
  const sourceGridSize = c.scene._source?.grid?.size ?? grid?.size ?? 100
  const factor = (9 / maxZoomFactor) * (sourceGridSize / (grid?.size ?? 100))
  let minZoom = Math.min(innerWidth / paddedSceneWidth, innerHeight / paddedSceneHeight, 1) * minZoomFactor
  let maxZoom = Math.max(Math.min(innerWidth / sizeX, innerHeight / sizeY) / factor, minZoom)
  const initialScale = Number.isNumeric(c.scene.initial?.scale) ? c.scene.initial.scale : null
  if (initialScale !== null) {
    minZoom = Math.min(minZoom, initialScale)
    maxZoom = Math.max(maxZoom, initialScale)
  }
  // CONFIG is read by Foundry whenever it recomputes canvas.dimensions (scene draw, window resize).
  // canvas.dimensions has already been computed for the current scene at this point, so update it directly too;
  // Canvas#_constrainView clamps against canvas.dimensions.scale.
  CONFIG.Canvas.minZoom = minZoom
  CONFIG.Canvas.maxZoom = maxZoom
  if (c.dimensions?.scale) {
    c.dimensions.scale.min = minZoom
    c.dimensions.scale.max = maxZoom
    // Foundry clamped the default scale (used for scenes without an initial view) against the limits of the
    // previous scene, because canvas.dimensions is computed before canvasInit. Recompute it the same way.
    const s = sourceGridSize / 100
    c.dimensions.scale.default = Math.clamp(0.5 / s, minZoom, maxZoom)
  }
}

/**
 * Replacement for the wheel handling of Foundry's MouseManager.
 * Foundry's MouseManager#_activateListeners is overridden (via libWrapper) to attach this handler instead.
 */
class ZoomPanWheelHandler {
  #rotationAccumulator = 0
  #lastRotationTime = 0

  /**
   * Scroll distance (in pixels) per rotation step.
   * Touchpad placement previews rotate locally, so they get fine steps. Placed objects are rotated through a document
   * update per step, so one step needs about one mouse-wheel notch (~100 px); Alternative-mode placement uses the same
   * per-notch steps, as before.
   */
  static FINE_ROTATION_THRESHOLD = 40
  static NOTCH_ROTATION_THRESHOLD = 100

  /**
   * Rotate a placement preview or the controlled/hovered placeables with sensitivity dampening.
   * Accumulates the scroll delta before triggering a rotation step, so a trackpad swipe (which sends dozens of wheel
   * events, plus momentum) doesn't spin the target.
   * @param {CanvasLayer} layer
   * @param {WheelEvent} event
   * @param {object} options
   * @param {boolean} options.coarse     Rotate in large steps (passed to the layer as `shiftKey`)
   * @param {number} options.threshold   Scroll distance per step
   * @param {number} options.maxSteps    Maximum steps per wheel event
   * @param {boolean} [options.immediateFirstStep]  Rotate one step right away on the first event after a pause, so a
   *                                                single wheel notch always rotates, whatever its delta
   * @returns {boolean}
   */
  _rotateDampened(layer, event, { coarse, threshold, maxSteps, immediateFirstStep = false }) {
    const now = Date.now()
    const isNewGesture = (now - this.#lastRotationTime) > 250
    if (isNewGesture) {
      this.#rotationAccumulator = 0
    }
    this.#lastRotationTime = now

    const delta = event.delta ?? (event.deltaY === 0 ? event.deltaX : event.deltaY)
    if (isNewGesture && immediateFirstStep && delta) {
      layer._onMouseWheel({ delta: Math.sign(delta), shiftKey: coarse })
      return true
    }
    this.#rotationAccumulator += delta

    if (Math.abs(this.#rotationAccumulator) >= threshold) {
      const steps = Math.trunc(this.#rotationAccumulator / threshold)
      this.#rotationAccumulator -= steps * threshold
      const stepCount = Math.min(Math.abs(steps), maxSteps)
      const sign = Math.sign(steps)
      for (let i = 0; i < stepCount; i++) {
        layer._onMouseWheel({
          delta: sign,
          shiftKey: coarse,
        })
      }
    }
    return true
  }

  _rotateFine(layer, event, coarse) {
    return this._rotateDampened(layer, event, {
      coarse, threshold: ZoomPanWheelHandler.FINE_ROTATION_THRESHOLD, maxSteps: 2,
    })
  }

  _rotateByNotch(layer, event, coarse) {
    return this._rotateDampened(layer, event, {
      coarse, threshold: ZoomPanWheelHandler.NOTCH_ROTATION_THRESHOLD, maxSteps: 1, immediateFirstStep: true,
    })
  }

  /**
   * Begin listening to mouse events.
   * @internal
   */
  _activateListeners() {
    window.addEventListener('wheel', this.#onWheel.bind(this), { passive: false })
  }

  /* -------------------------------------------- */

  /**
   * Master mouse-wheel event handler
   * @param {WheelEvent} event    The mouse wheel event
   */
  #onWheel(event) {
    // Prevent zooming the entire browser window
    // ZPO:  ctrl and meta should work the same way
    if (event.ctrlKey || event.metaKey) event.preventDefault()

    // ZPO:  rewritten (compared to Foundry) in a way that allows for horizontal-only scroll (via trackpad for example)
    const deltaY = event.deltaY
    const deltaX = event.deltaX
    if (deltaY === 0 && deltaX === 0) return
    // Foundry internally invents a field, `event.delta`, so we must define it (same way)
    event.delta = deltaY === 0 ? deltaX : deltaY

    // Take no actions if the canvas is not hovered
    const c = globalThis.canvas
    if (!c?.ready) return
    const hover = document.elementFromPoint(event.clientX, event.clientY)
    if (!hover || (hover.id !== 'board')) return
    event.preventDefault()

    const isCtrl = game.keyboard.isModifierActive(MODIFIERS.CONTROL) // We cannot trust event.ctrlKey because of touchpads
    const isShift = event.shiftKey || game.keyboard.isModifierActive(MODIFIERS.SHIFT)
    const isAlt = event.altKey || game.keyboard.isModifierActive(MODIFIERS.ALT)

    // Select scrolling mode
    const mode = getSetting('pan-zoom-mode')

    // Case 1 - active ruler
    const ruler = c.controls?.ruler
    if (ruler?.active && (isCtrl || isShift)) return ruler._onMouseWheel(event)

    // Resolve any active placement layer (Foundry V14 Region templates or Tokens)
    const placementLayer = c.regions?._placementContext ? c.regions : (c.tokens?._placementContext ? c.tokens : null)

    // Case 2 - active layer / placement rotation in Mouse mode
    if (mode === 'Mouse') {
      if (isCtrl || isShift) {
        if (placementLayer) return placementLayer._onMouseWheel(event)
        return c.activeLayer?._onMouseWheel(event)
      }
    }

    // Touchpad mode rotates with Shift (fine steps) or Ctrl+Shift (coarse steps), for placement previews and placed
    // objects alike
    const touchpadCoarse = isCtrl

    // Case 2.1 - active placement rotation (regions/templates or tokens) in Touchpad mode
    if (mode === 'Touchpad' && isShift && placementLayer) {
      return checkZoomLock() && this._rotateFine(placementLayer, event, touchpadCoarse)
    }

    // Case 2.2 - active layer handling (e.g. placeable rotation) for non-standard pan/zoom mode
    const layer = c.activeLayer
    const layerPossiblyHasRotatableObjects = layer?.options?.rotatableObjects
    const currentlyHasRotationTarget = layer?.options?.controllableObjects ? layer?.controlled?.length : !!layer?.hover
    if (layerPossiblyHasRotatableObjects && currentlyHasRotationTarget) {
      // (Mouse mode with Ctrl/Shift is already handled in Case 2)
      if (mode === 'Touchpad' && isShift) {
        return checkZoomLock() && this._rotateByNotch(layer, event, touchpadCoarse)
      }
      if (mode === 'Alternative' && isAlt && (isCtrl || isShift)) {
        return checkZoomLock() && this._rotateByNotch(layer, event, isShift)
      }
    }

    // Case 2.3 - active placement rotation in Alternative mode
    if (mode === 'Alternative' && isAlt && (isCtrl || isShift) && placementLayer) {
      return checkZoomLock() && this._rotateByNotch(placementLayer, event, isShift)
    }

    // ZPO:  detailed override/rewrite for zooming and panning

    // Case 3 - zoom or handle horizontal scroll in Mouse mode
    if (mode === 'Mouse') {
      const isHorizontal = deltaY === 0 && deltaX !== 0
      if (isHorizontal) {
        const action = getSetting('mouse-horizontal-scroll') ?? 'ignore'
        if (action === 'pan') {
          return panWithMultiplier(event)
        }
        if (action === 'zoom') {
          return zoom(event)
        }
        // Default: 'ignore' - do nothing
        return
      }
      return zoom(event)
    }

    // Case 3.1 - zoom the canvas if holding Ctrl (Touchpad or Alternative mode)
    if (
      (mode === 'Touchpad' && isCtrl)
      || (mode === 'Alternative' && isCtrl)
    ) {
      return zoom(event)
    }
    // Case 3.2 - zoom the canvas if the user is doing a pinch gesture (which sends a wheel event with ctrlKey=true)
    if ((mode === 'Touchpad' || mode === 'Alternative') && event.ctrlKey) {
      return zoom(event)
    }

    // Case 4 - pan the canvas horizontally (shift+scroll)
    if (mode === 'Alternative' && isShift) {
      // event.delta is deltaY, or deltaX when the OS already turned Shift+wheel into a horizontal scroll (macOS)
      return panWithMultiplier({
        deltaX: event.delta,
        deltaY: 0,
      })
    }

    // Case 5 - pan the canvas in the direction of the mouse/touchpad event
    panWithMultiplier(event)
  }
}

/**
 * Will zoom based on delta.
 */
function zoom(event) {
  if (!checkZoomLock()) return
  const delta = event?.delta ?? (event?.deltaY === 0 ? event?.deltaX : event?.deltaY)
  if (!delta) return

  const multiplier = getSetting('zoom-speed-multiplier')

  // scaleChangeRatio was originally called "dz" but that's not really descriptive.  it's usually 1.05 or 0.95.
  // default foundry behavior is 1.05 and 0.95, but I actually change it to 1.05 and 0.95238 (*105% and /105%).
  // I do this because it makes one zoom-in tick plus one zoom-out tick cancel each other; their product is 1.
  const fivePercentZoom = delta < 0 ? 1.05 : (1 / 1.05)
  const speedBasedZoom = 1.05 ** (-delta * 0.01 * multiplier)
  const scaleChangeRatio = multiplier === 0 ? fivePercentZoom : speedBasedZoom

  const c = globalThis.canvas
  if (!c?.stage?.scale || !c?.stage?.pivot) return
  const scale = c.stage.scale.x // scale x and scale y are the same
  // Prefer canvas.dimensions values (set on V13), fall back to CONFIG.Canvas (set on both V13/V14)
  const max = c.dimensions?.scale?.max ?? CONFIG.Canvas.maxZoom
  const min = c.dimensions?.scale?.min ?? CONFIG.Canvas.minZoom
  // _constrainView would clamp too, but the zoom-to-cursor pivot must be computed with the final scale
  const newScale = Math.clamp(scaleChangeRatio * scale, min, max)
  if (newScale === scale) return

  let { x, y } = c.stage.pivot
  // Keep the canvas point under the cursor in place. Events from other callers (e.g. Canvas#_onMouseWheel called
  // by other modules) may have no cursor position; those zoom around the screen center like Foundry does.
  if (getSetting('zoom-to-cursor') && Number.isFinite(event?.clientX) && Number.isFinite(event?.clientY)) {
    const { x: centerX, y: centerY } = c.stage.position // the screen center, see Canvas#_onResize
    const cursorX = x + ((event.clientX - centerX) / scale)
    const cursorY = y + ((event.clientY - centerY) / scale)
    const ratio = scale / newScale
    x = cursorX - ((cursorX - x) * ratio)
    y = cursorY - ((cursorY - y) * ratio)
  }
  c.pan({ x, y, scale: newScale })
}

function panWithMultiplier(event) {
  if (!checkPanLock()) return
  const c = globalThis.canvas
  if (!c?.stage?.scale || !c?.stage?.pivot) return
  const multiplier = (1 / c.stage.scale.x) * getSetting('pan-speed-multiplier')
  const invertVerticalScroll = getSetting('invert-vertical-scroll') ? -1 : 1
  const x = c.stage.pivot.x + event.deltaX * multiplier
  const y = c.stage.pivot.y + event.deltaY * multiplier * invertVerticalScroll
  c.pan({ x, y })
}

// prevents the browser's middle-click autoscroll icon on the canvas; elsewhere (journals, chat, sheets) it stays
const preventMiddleClickAutoscrollOnCanvas = (event) => {
  if (event.button === 1 && event.target?.id === 'board') event.preventDefault()
}

function disableMiddleMouseScrollIfMiddleMousePanIsActive(isActive) {
  // removing first keeps a single listener, whatever the order of calls
  document.removeEventListener('mousedown', preventMiddleClickAutoscrollOnCanvas, true)
  if (isActive) document.addEventListener('mousedown', preventMiddleClickAutoscrollOnCanvas, true)
}

const detachMiddleDragMoveHandler = () => {
  if (!_middleDragMoveHandler) return
  globalThis.canvas?.mouseInteractionManager?.layer?.off('pointermove', _middleDragMoveHandler)
  _middleDragMoveHandler = null
}

const disableBrowserGesturesIfTouchpad = (panZoomMode) => {
  if (panZoomMode === 'Touchpad' || panZoomMode === 'Alternative') {
    // disable browser back/forward gestures
    document.body.style.overscrollBehaviorX = 'none'
  } else if (document.body.style.overscrollBehaviorX === 'none') {
    document.body.style.overscrollBehaviorX = ''
  }
}

// Touchpad pinch-zoom sends many small wheel events; with the fixed 5% steps of zoom speed 0 it zooms in jumps.
// Switching to Touchpad mode (setting or keybinding) therefore applies the touchpad zoom speed of the setup prompt.
const TOUCHPAD_ZOOM_SPEED = 10

const onPanZoomModeChange = (mode) => {
  disableBrowserGesturesIfTouchpad(mode)
  if (mode === 'Touchpad' && getSetting('zoom-speed-multiplier') === 0) {
    game.settings.set(MODULE_ID, 'zoom-speed-multiplier', TOUCHPAD_ZOOM_SPEED)
    ui.notifications?.info(game.i18n.format(`${MODULE_ID}.notifications.touchpad-zoom-speed`,
      { speed: TOUCHPAD_ZOOM_SPEED }))
  }
}

const createMimDebug = (mim) => (action, event, outcome = mim.handlerOutcomes.ACCEPTED) => {
  if (CONFIG.debug.mouseInteraction) {
    const name = mim.object.constructor.name
    const targetName = event.target?.constructor.name
    const { eventPhase, type, button } = event
    const state = Object.keys(mim.states)[mim.state.toString()]
    let msg = `${name} | ${action} | state:${state} | target:${targetName} | phase:${eventPhase} | type:${type} | `
      + `btn:${button} | skipped:${outcome <= -2} | allowed:${outcome > -1} | handled:${outcome > 1}`
    console.debug(msg)
  }
}

/**
 * Is another canvas interaction workflow in progress (e.g. drawing a region, drawing, wall or template, or dragging
 * a placeable)? Middle-click panning must then not touch any MouseInteractionManager: pretending to be a right-drag
 * would overwrite the workflow's origin and later cancel it as a right-drag, so the left-drag workflow never got its
 * own drop/cancel and its preview was left broken.
 */
const isOtherMouseWorkflowActive = (mim) => {
  const states = mim.states
  if (mim.state > states.HOVER && !mim._dragRight) return true
  const current = globalThis.canvas?.currentMouseManager
  return !!current && current !== mim && current.state > states.HOVER
}

const panByStandaloneMiddleDrag = (event) => {
  if (!_standalonePan) return
  if (!(event.buttons & 4)) return endStandaloneMiddlePan() // middle button was released outside of the window
  const c = globalThis.canvas
  const scale = c?.stage?.scale?.x
  if (!scale) return
  const speed = CONFIG.Canvas.dragSpeedModifier ?? 1
  const dx = (event.clientX - _standalonePan.x) / scale * speed
  const dy = (event.clientY - _standalonePan.y) / scale * speed
  _standalonePan = { x: event.clientX, y: event.clientY }
  if (dx || dy) c.pan({ x: c.stage.pivot.x - dx, y: c.stage.pivot.y - dy })
}

const startStandaloneMiddlePan = (event) => {
  endStandaloneMiddlePan()
  const x = event.clientX ?? event.nativeEvent?.clientX
  const y = event.clientY ?? event.nativeEvent?.clientY
  if (x === undefined || y === undefined) return
  _standalonePan = { x, y }
  window.addEventListener('pointermove', panByStandaloneMiddleDrag, true)
  window.addEventListener('blur', endStandaloneMiddlePan)
}

const endStandaloneMiddlePan = () => {
  if (!_standalonePan) return
  _standalonePan = null
  window.removeEventListener('pointermove', panByStandaloneMiddleDrag, true)
  window.removeEventListener('blur', endStandaloneMiddlePan)
}

/**
 * Registered on window (capture) during `init`, i.e. before PIXI's own window `pointerup` listener, which is added when
 * the canvas application is created after `init`. Swallowing the middle-button release keeps it away from the
 * MouseInteractionManager, which does not filter `pointerup` by button and would otherwise treat it as the drop
 * (or cancel) of the region / drawing that is being created.
 */
const handleWindowPointerUp_forStandaloneMiddlePan = (event) => {
  if (!_standalonePan || event.button !== 1) return
  endStandaloneMiddlePan()
  event.stopImmediatePropagation()
  event.preventDefault()
}

const handleMouseDown_forMiddleClickDrag = (mouseDownEvent) => {
  if (!getSetting('middle-mouse-pan')) return true
  const button = mouseDownEvent?.button ?? mouseDownEvent?.nativeEvent?.button ?? mouseDownEvent?.data?.originalEvent?.button
  if (button !== 1) return true // buttons other than middle click - ignoring
  const c = globalThis.canvas
  const mim = c?.mouseInteractionManager
  if (!mim) return true

  if (isOtherMouseWorkflowActive(mim)) {
    startStandaloneMiddlePan(mouseDownEvent)
    return false
  }

  /*
   * --- This section is awkward ---
   *
   * I'm copying a lot of code from MouseInteractionManager functions, and:
   * - replacing `this` with `mim`
   * - replacing `this.#function` with `mim_function`
   * - commenting out code that is not necessary for the "pretend middle-click-drag is right-click-drag" thing
   */

  const mim_handleRightDown = (event) => {
    if (!mim.state.between(mim.states.HOVER, mim.states.DRAG)) return

    //// Determine double vs single click
    //const isDouble = ((event.timeStamp - mim.rcTime) <= MouseInteractionManager.DOUBLE_CLICK_TIME_MS)
    //  && (Math.hypot(event.clientX - mim.lastClick.x, event.clientY - mim.lastClick.y)
    //    <= MouseInteractionManager.DOUBLE_CLICK_DISTANCE_PX);
    //mim.rcTime = isDouble ? 0 : event.timeStamp;
    mim.rcTime = event.timeStamp
    mim.lastClick.set(event.clientX, event.clientY)

    // Assign origin data
    mim_assignOriginData(event)

    // Update event data
    mim.interactionData.origin = event.getLocalPosition(mim.layer)

    //// Dispatch to double and single-click handlers
    //if ( isDouble && mim.can("clickRight2", event) ) return mim_handleClickRight2(event);
    //else return mim_handleClickRight(event);
    return mim_handleClickRight(event)
  }

  const mim_handleClickRight = (event) => {
    const action = 'clickRight'
    if (!mim.can(action, event)) return mim_debug(action, event, mim.handlerOutcomes.DISALLOWED)
    mim._dragRight = true

    //// Was the right-click event handled by the callback?
    //const priorState = mim.state;
    if (mim.state === mim.states.HOVER) mim.state = mim.states.CLICKED
    if (c) c.currentMouseManager = mim
    //if ( mim.callback(action, event) === false ) {
    //  mim.state = priorState;
    //  canvas.currentMouseManager = null;
    //  return mim_debug(action, event, mim.handlerOutcomes.REFUSED);
    //}

    // Activate drag event handlers
    if ((mim.state === mim.states.CLICKED) && mim.can('dragRight', event)) {
      mim.state = mim.states.GRABBED
      mim_activateDragEvents()
    }
    //return mim_debug(action, event);
  }

  const mim_activateDragEvents = () => {
    // ZPO:  the handler is a new closure on every middle-click, so the previous one must be detached explicitly
    detachMiddleDragMoveHandler()
    _middleDragMoveHandler = mim_handlers_pointermove
    mim.layer.on('pointermove', mim_handlers_pointermove)
    //if ( !mim._dragRight ) {
    //  canvas.app.view.addEventListener("contextmenu", mim.#handlers.contextmenu, {capture: true});
    //}
  }

  /**
   * based on #handlePointerMove code
   */
  const mim_handlers_pointermove = (event) => {
    // ZPO:  a left-click resets _dragRight; a stale middle-drag handler must not drive that drag workflow
    if (!mim._dragRight) return detachMiddleDragMoveHandler()
    if (!mim.state.between(mim.states.GRABBED, mim.states.DRAG)) return

    // Limit dragging to 60 updates per second
    const now = Date.now()
    if (c?.app?.ticker && (now - mim.dragTime) < c.app.ticker.elapsedMS) return
    mim.dragTime = now

    // Update interaction data
    const data = mim.interactionData
    data.destination = event.getLocalPosition(mim.layer, data.destination)

    // Begin a new drag event
    if (mim.state !== mim.states.DRAG) {
      const dx = event.global.x - data.screenOrigin.x
      const dy = event.global.y - data.screenOrigin.y
      const dz = Math.hypot(dx, dy)
      const r = mim.options.dragResistance ||
        foundry.canvas.interaction.MouseInteractionManager.DEFAULT_DRAG_RESISTANCE_PX
      if (dz >= r) mim_handleDragStart(event)
    }

    // Continue a drag event
    if (mim.state === mim.states.DRAG) mim_handleDragMove(event)
  }

  const mim_handleDragStart = (event) => {
    clearTimeout(mim.constructor.longPressTimeout)
    const action = mim._dragRight ? 'dragRightStart' : 'dragLeftStart'
    if (!mim.can(action, event)) {
      mim_debug(action, event, mim.handlerOutcomes.DISALLOWED)
      mim.cancel(event)
      return
    }
    mim.state = mim.states.DRAG
    if (mim.callback(action, event) === false) {
      mim.state = mim.states.GRABBED
      return mim_debug(action, event, mim.handlerOutcomes.REFUSED)
    }
    return mim_debug(action, event, mim.handlerOutcomes.ACCEPTED)
  }

  const mim_handleDragMove = (event) => {
    clearTimeout(mim.constructor.longPressTimeout)
    const action = mim._dragRight ? 'dragRightMove' : 'dragLeftMove'
    if (!mim.can(action, event)) return mim_debug(action, event, mim.handlerOutcomes.DISALLOWED)
    const handled = mim.callback(action, event)
    return mim_debug(action, event, handled ? mim.handlerOutcomes.ACCEPTED : mim.handlerOutcomes.REFUSED)
  }

  const mim_assignOriginData = (event) => {
    // Set the origin point from layer local position
    mim.interactionData.origin = event.getLocalPosition(mim.layer)

    // Set screenOrigin as the screen coordinates of the origin
    mim.interactionData.screenOrigin = new PIXI.Point(event.global.x, event.global.y)
  }

  const mim_debug = createMimDebug(mim)

  mim_handleRightDown(mouseDownEvent)
  // `return false` will call stopPropagation and preventDefault
  return false
}

const handleMouseUp_forMiddleClickDrag = (mouseUpEvent) => {
  if (!getSetting('middle-mouse-pan')) return true
  const button = mouseUpEvent?.button ?? mouseUpEvent?.nativeEvent?.button ?? mouseUpEvent?.data?.originalEvent?.button
  if (button !== 1) return true // buttons other than middle click - ignoring
  const c = globalThis.canvas
  const mim = c?.mouseInteractionManager
  if (!mim) return true
  // the middle-click drag ends here no matter how the workflow below resolves
  detachMiddleDragMoveHandler()
  // Copying (and mildly altering) code from MouseInteractionManager functions. mostly replacing references

  const mim_handlePointerUp = (event) => {
    //clearTimeout(mim.constructor.longPressTimeout);
    //// If this is a touch hover event, treat it as a drag
    //if ( (mim.state === mim.states.HOVER) && (event.pointerType === "touch") ) {
    //  mim.state = mim.states.DRAG;
    //}

    // Save prior state
    const priorState = mim.state

    // Update event data
    mim.interactionData.destination = event.getLocalPosition(mim.layer, mim.interactionData.destination)

    if (mim.state >= mim.states.DRAG) {
      event.stopPropagation()
      if (event.type.startsWith('right') && !mim._dragRight) return
      if (mim.state === mim.states.DRAG) mim_handleDragDrop(event)
    }

    // Continue a multi-click drag workflow
    if (event.defaultPrevented) {
      mim.state = priorState
      return mim_debug('mouseUp', event, mim.handlerOutcomes.SKIPPED)
    }

    // Handle the unclick event
    mim_handleUnclick(event)

    // Cancel the workflow
    return mim_handleDragCancel(event)
  }

  const mim_handleDragDrop = (event) => {
    const action = 'dragRightDrop'
    if (!mim.can(action, event)) return mim_debug(action, event, mim.handlerOutcomes.DISALLOWED)

    // Was the drag-drop event handled by the callback?
    mim.state = mim.states.DROP
    if (mim.callback(action, event) === false) {
      mim.state = mim.states.DRAG
      return mim_debug(action, event, mim.handlerOutcomes.DISALLOWED)
    }

    // Update the workflow state
    return mim_debug(action, event)
  }

  const mim_handleDragCancel = (event) => {
    mim.cancel(event)
  }

  const mim_handleUnclick = (event) => {
    // I'm just simplifying the code here
    event.stopPropagation()
  }

  const mim_debug = createMimDebug(mim)

  mim_handlePointerUp(mouseUpEvent)
  // `return false` will call stopPropagation and preventDefault
  return false
}

const checkZoomLock = () => {
  // LockView compatibility workaround
  if (isConflictingWithLockView) {
    const lockZoom = globalThis.canvas?.scene?.getFlag('LockView', 'lockZoom')
    if (lockZoom) {
      return false
    }
  }
  return true
}

const checkPanLock = () => {
  if (isConflictingWithLockView) {
    const lockPan = globalThis.canvas?.scene?.getFlag('LockView', 'lockPan')
    if (lockPan) {
      return false
    }
  }
  return true
}

function _onDragCanvasPan_override(event) {
  if (!checkPanLock()) {
    return
  }

  // Throttle panning by 200ms
  const now = Date.now()
  if (now - (this._panTime || 0) <= 200) return
  this._panTime = now

  // Shift by a few grid spaces at a time
  const { x, y } = event
  const pad = 50
  const shift = (this.dimensions.size * 3) / this.stage.scale.x

  // Shift horizontally
  let dx = 0
  if (x < pad) dx = -shift
  else if (x > window.innerWidth - pad) dx = shift

  // Shift vertically
  let dy = 0
  if (y < pad) dy = -shift
  else if (y > window.innerHeight - pad) dy = shift

  // Enact panning
  if (dx || dy) return this.animatePan({ x: this.stage.pivot.x + dx, y: this.stage.pivot.y + dy, duration: 200 })
}

const avoidLockViewIncompatibility = () => {
  Hooks.on('libWrapper.ConflictDetected', (p1, p2, target, frozenNames) => {
    if ((p1 === MODULE_ID && p2 === 'LockView') || (p2 === MODULE_ID && p1 === 'LockView')) {
      if (frozenNames.includes('foundry.canvas.Canvas.prototype._onDragCanvasPan')) {
        if (!game.user.isGM) {
          if (!getSetting('disable-lock-view-compatibility-fix')) {
            isConflictingWithLockView = true
          }
        }
      }
    }
  })
  registerSetting('disable-lock-view-compatibility-fix', {
    name: 'hidden setting in case I fuck up my attempt to fix that bug',
    scope: 'client',
    config: false,
    default: false,
    type: Boolean,
  })
  registerSetting('first-time-setup-done', {
    scope: 'client',
    config: false,
    default: false,
    type: Boolean,
  })
}

Hooks.on('init', function () {
  window.removeEventListener('pointerup', handleWindowPointerUp_forStandaloneMiddlePan, true)
  window.addEventListener('pointerup', handleWindowPointerUp_forStandaloneMiddlePan, true)
  console.log("Initializing Nik's Zoom / Pan Options")
  registerSetting('pan-zoom-mode', {
    name: localizeSetting('pan-zoom-mode', 'name'),
    hint: localizeSetting('pan-zoom-mode', 'hint'),
    scope: 'client',
    config: true,
    type: String,
    choices: {
      'Mouse': localizeSetting('pan-zoom-mode', 'choice_mouse'),
      'Touchpad': localizeSetting('pan-zoom-mode', 'choice_touchpad'),
      'Alternative': localizeSetting('pan-zoom-mode', 'choice_alternative'),
    },
    onChange: onPanZoomModeChange,
    default: 'Mouse',
  })
  registerSetting('mouse-horizontal-scroll', {
    name: localizeSetting('mouse-horizontal-scroll', 'name'),
    hint: localizeSetting('mouse-horizontal-scroll', 'hint'),
    scope: 'client',
    config: true,
    type: String,
    choices: {
      'ignore': localizeSetting('mouse-horizontal-scroll', 'choice_ignore'),
      'pan': localizeSetting('mouse-horizontal-scroll', 'choice_pan'),
      'zoom': localizeSetting('mouse-horizontal-scroll', 'choice_zoom'),
    },
    default: 'ignore',
  })
  registerSetting('middle-mouse-pan', {
    name: localizeSetting('middle-mouse-pan', 'name'),
    hint: localizeSetting('middle-mouse-pan', 'hint'),
    scope: 'client',
    config: true,
    default: true,
    type: Boolean,
    onChange: disableMiddleMouseScrollIfMiddleMousePanIsActive,
  })
  registerSetting('max-zoom-override', {
    name: localizeSetting('max-zoom-override', 'name'),
    hint: localizeSetting('max-zoom-override', 'hint'),
    scope: 'client',
    config: true,
    default: 3,
    type: Number,
    onChange: updateMinMaxZoomLimits,
  })
  // migrating away from this...
  registerSetting('min-zoom-override', {
    name: localizeSetting('min-zoom-override', 'name'),
    hint: localizeSetting('min-zoom-override', 'hint'),
    scope: 'client',
    config: false,
    default: 1 / 3,
    type: Number,
    onChange: updateMinMaxZoomLimits,
  })
  // ...to this:
  registerSetting('min-zoom-override-v2', {
    name: localizeSetting('min-zoom-override', 'name'),
    hint: localizeSetting('min-zoom-override', 'hint'),
    scope: 'client',
    config: true,
    default: 1,
    type: Number,
    onChange: updateMinMaxZoomLimits,
  })
  if (game.settings.get(MODULE_ID, 'min-zoom-override') !== null) {
    console.log("Nik's Zoom / Pan Options |", 'migrating min-zoom-override to min-zoom-override-v2')
    console.log("Nik's Zoom / Pan Options |",
      `old setting value was: ${game.settings.get(MODULE_ID, 'min-zoom-override')}`)
    game.settings.set(MODULE_ID, 'min-zoom-override-v2', game.settings.get(MODULE_ID, 'min-zoom-override') * 3)
    game.settings.set(MODULE_ID, 'min-zoom-override', null)
  }

  registerSetting('invert-vertical-scroll', {
    name: localizeSetting('invert-vertical-scroll', 'name'),
    hint: localizeSetting('invert-vertical-scroll', 'hint'),
    scope: 'client',
    config: true,
    default: false,
    type: Boolean,
  })
  registerSetting('zoom-speed-multiplier', {
    name: localizeSetting('zoom-speed-multiplier', 'name'),
    hint: localizeSetting('zoom-speed-multiplier', 'hint'),
    scope: 'client',
    config: true,
    default: 0,
    type: Number,
  })
  registerSetting('zoom-to-cursor', {
    name: localizeSetting('zoom-to-cursor', 'name'),
    hint: localizeSetting('zoom-to-cursor', 'hint'),
    scope: 'client',
    config: true,
    default: false,
    type: Boolean,
  })
  registerSetting('pan-speed-multiplier', {
    name: localizeSetting('pan-speed-multiplier', 'name'),
    hint: localizeSetting('pan-speed-multiplier', 'hint'),
    scope: 'client',
    config: true,
    default: 1,
    type: Number,
  })

  registerSetting('touchpad-defaults-updated', {
    scope: 'client',
    config: false,
    default: false,
    type: Boolean,
  })

  if (!game.settings.get(MODULE_ID, 'touchpad-defaults-updated')) {
    const currentMode = game.settings.get(MODULE_ID, 'pan-zoom-mode')
    const currentZoom = game.settings.get(MODULE_ID, 'zoom-speed-multiplier')
    const currentPan = game.settings.get(MODULE_ID, 'pan-speed-multiplier')

    if (currentMode === 'Touchpad' && (currentZoom !== 10 || currentPan !== 1)) {
      game.settings.set(MODULE_ID, 'zoom-speed-multiplier', TOUCHPAD_ZOOM_SPEED)
      game.settings.set(MODULE_ID, 'pan-speed-multiplier', 1)
    }
    game.settings.set(MODULE_ID, 'touchpad-defaults-updated', true)
  }

  // Register Keybindings

  game.keybindings.register(MODULE_ID, 'toggleTouchpadMode', {
    name: localizeKeybinding('toggle-touchpad-mode', 'name'),
    editable: [],
    onDown: () => {
      // will toggle between Mouse and Touchpad
      const mode = ['Mouse', 'Alternative'].includes(game.settings.get(MODULE_ID, 'pan-zoom-mode'))
        ? 'Touchpad'
        : 'Mouse'
      game.settings.set(MODULE_ID, 'pan-zoom-mode', mode)
      ui.notifications.info(localizeKeybinding('notifications', mode))
    },
    repeat: false,
  })

  game.keybindings.register(MODULE_ID, 'toggleAlternativeMode', {
    name: localizeKeybinding('toggle-alternative-mode', 'name'),
    editable: [],
    onDown: () => {
      // will toggle between Mouse and Alternative
      const mode = ['Mouse', 'Touchpad'].includes(game.settings.get(MODULE_ID, 'pan-zoom-mode'))
        ? 'Alternative'
        : 'Mouse'
      game.settings.set(MODULE_ID, 'pan-zoom-mode', mode)
      ui.notifications.info(localizeKeybinding('notifications', mode))
    },
    repeat: false,
  })

  avoidLockViewIncompatibility()
})

Hooks.once('setup', function () {
  libWrapper.register(
    MODULE_ID,
    'foundry.canvas.Canvas.prototype._onMouseWheel',
    (event) => {
      // Delegate to custom zoom handler if called externally (e.g. from template hud or other tools)
      zoom(event)
    },
    'OVERRIDE',
  )
  libWrapper.register(
    MODULE_ID,
    'foundry.canvas.Canvas.prototype._onDragCanvasPan',
    _onDragCanvasPan_override,
    'OVERRIDE',
  )
  // replace Foundry's wheel listener with ours.  game.mouse is a non-configurable read-only property, so instead of
  // replacing the MouseManager instance we override its listener activation (called by Game after the setup hook).
  const wheelHandler = new ZoomPanWheelHandler()
  libWrapper.register(
    MODULE_ID,
    'foundry.helpers.interaction.MouseManager.prototype._activateListeners',
    () => wheelHandler._activateListeners(),
    'OVERRIDE',
  )
  disableMiddleMouseScrollIfMiddleMousePanIsActive(getSetting('middle-mouse-pan'))
  disableBrowserGesturesIfTouchpad(getSetting('pan-zoom-mode'))

  console.log("Done setting up Nik's Zoom / Pan Options.")
})

Hooks.on('canvasReady', (canvas) => {
  const c = canvas ?? globalThis.canvas
  c?.stage?.off('mousedown', handleMouseDown_forMiddleClickDrag)
  c?.stage?.off('mouseup', handleMouseUp_forMiddleClickDrag)
  c?.stage?.on('mousedown', handleMouseDown_forMiddleClickDrag)
  c?.stage?.on('mouseup', handleMouseUp_forMiddleClickDrag)
})

// canvasInit fires after Foundry computed canvas.dimensions for the new scene, and before the initial view is applied
Hooks.on('canvasInit', () => {
  updateMinMaxZoomLimits()
})

window.addEventListener('resize', () => {
  if (globalThis.canvas?.ready) updateMinMaxZoomLimits()
}, { passive: true })

Hooks.once('ready', async () => {
  if (getSetting('first-time-setup-done')) return
  const choice = await foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.localize(`${MODULE_ID}.dialogs.setup.title`) },
    content: game.i18n.localize(`${MODULE_ID}.dialogs.setup.content`),
    buttons: [
      {
        action: 'mouse',
        icon: 'fas fa-mouse',
        label: `${MODULE_ID}.dialogs.setup.button_mouse`,
        default: true,
      },
      {
        action: 'touchpad',
        icon: 'fas fa-hand-pointer',
        label: `${MODULE_ID}.dialogs.setup.button_touchpad`,
      },
    ],
    // closing the dialog without choosing will ask again on the next load
    rejectClose: false,
  })
  if (!choice) return
  if (choice === 'touchpad') {
    // speeds first, so switching the mode doesn't also announce the zoom speed change
    await game.settings.set(MODULE_ID, 'zoom-speed-multiplier', TOUCHPAD_ZOOM_SPEED)
    await game.settings.set(MODULE_ID, 'pan-speed-multiplier', 1)
    await game.settings.set(MODULE_ID, 'pan-zoom-mode', 'Touchpad')
  }
  await game.settings.set(MODULE_ID, 'first-time-setup-done', true)
})
