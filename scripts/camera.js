import { getMaxZoomFactor, getMinZoomFactor, getPanSpeed, getSetting, getZoomSpeed } from './settings.js'
import { isPanLocked, isZoomLocked } from './lock-view.js'

/** Most a single wheel event may zoom (in) with a zoom speed set. One mouse wheel notch at speed 10 would be 1.63. */
const MAX_ZOOM_PER_EVENT = 1.25

/** Convert a position in the browser window to canvas coordinates */
export function clientToCanvas({ clientX, clientY }) {
  const { pivot, position, scale } = canvas.stage // position is the screen center, see Canvas#_onResize
  return {
    x: pivot.x + ((clientX - position.x) / scale.x),
    y: pivot.y + ((clientY - position.y) / scale.x),
  }
}

/**
 * How much a wheel event changes the canvas scale.
 * @param {number} delta    The scroll distance
 * @param {number} speed    The zoom speed setting. 0 zooms in fixed steps, like Foundry
 */
export function getZoomRatio(delta, speed) {
  // Foundry uses 1.05 and 0.95. With 1/1.05, one step in and one step out cancel each other.
  if (speed === 0) return delta < 0 ? 1.05 : 1 / 1.05
  return Math.clamp(1.05 ** (-delta * 0.01 * speed), 1 / MAX_ZOOM_PER_EVENT, MAX_ZOOM_PER_EVENT)
}

/** Replaces Canvas#_onMouseWheel */
export function zoom(event) {
  if (isZoomLocked()) return
  const delta = event.delta ?? (event.deltaY || event.deltaX)
  if (!delta) return

  const scale = canvas.stage.scale.x
  const { min, max } = canvas.dimensions.scale
  // Canvas#_constrainView would clamp too, but zooming to the cursor needs the final scale
  const newScale = Math.clamp(scale * getZoomRatio(delta, getZoomSpeed()), min, max)
  if (newScale === scale) return

  let { x, y } = canvas.stage.pivot
  // Events from other callers may have no cursor position; those zoom around the screen center like Foundry does
  if (getSetting('zoom-to-cursor') && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
    const cursor = clientToCanvas(event)
    const ratio = scale / newScale
    x = cursor.x - ((cursor.x - x) * ratio)
    y = cursor.y - ((cursor.y - y) * ratio)
  }
  canvas.pan({ x, y, scale: newScale })
}

/** Pan the canvas by a scroll distance in screen pixels */
export function panBy(deltaX, deltaY) {
  if (isPanLocked()) return
  const { pivot, scale } = canvas.stage
  const multiplier = getPanSpeed() / scale.x
  const invert = getSetting('invert-vertical-scroll') ? -1 : 1
  canvas.pan({
    x: pivot.x + (deltaX * multiplier),
    y: pivot.y + (deltaY * multiplier * invert),
  })
}

/** Repeats the calculation of Canvas##getDimensions, with configurable factors */
export function updateZoomLimits() {
  const dimensions = globalThis.canvas?.dimensions
  if (!dimensions) return
  const { scene } = canvas
  const { innerWidth, innerHeight } = window
  const { grid } = scene
  const sourceGridSize = scene._source.grid.size
  const paddedWidth = dimensions.width + (2 * dimensions.size)
  const paddedHeight = dimensions.height + (2 * dimensions.size)
  const factor = (9 / getMaxZoomFactor()) * (sourceGridSize / grid.size)
  let min = Math.min(innerWidth / paddedWidth, innerHeight / paddedHeight, 1) * getMinZoomFactor()
  let max = Math.max(Math.min(innerWidth / grid.sizeX, innerHeight / grid.sizeY) / factor, min)
  const initialScale = scene.initial?.scale
  if (Number.isFinite(initialScale)) {
    min = Math.min(min, initialScale)
    max = Math.max(max, initialScale)
  }
  // Foundry reads CONFIG when it computes canvas.dimensions (scene draw, window resize). For the current scene that has
  // already happened, with the limits of the previous scene, so all three values are updated there too.
  CONFIG.Canvas.minZoom = min
  CONFIG.Canvas.maxZoom = max
  Object.assign(dimensions.scale, { min, max, default: Math.clamp(0.5 / (sourceGridSize / 100), min, max) })
}
