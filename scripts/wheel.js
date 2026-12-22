import { getSetting } from './settings.js'
import { panBy } from './camera.js'
import { getWheelAction, StepDampener } from './wheel-action.js'

const dampener = new StepDampener()

const getPlacementLayer = () => [canvas.regions, canvas.tokens].find(layer => layer?._placementContext)

/** Would the layer's _onMouseWheel rotate something? */
function hasRotationTarget(layer) {
  if (!layer?.options) return false
  const { controllableObjects, rotatableObjects } = layer.options
  // Layers with shapes (regions, drawings, tiles, lights, sounds) rotate the hovered object, or keep rotating the one
  // they started with. They don't depend on rotatableObjects, which regions and sounds don't set.
  if ('_mouseWheelContext' in layer) {
    if (layer._mouseWheelContext) return true
    return !!layer.hover && (!controllableObjects || layer.hover.controlled)
  }
  if (!rotatableObjects) return false
  return controllableObjects ? layer.controlled.length > 0 : !!layer.hover
}

/** Pass the wheel event to the ruler or a layer, dampened if needed */
function forward(target, event, { dampening, shiftKey }) {
  if (!target) return
  if (!dampening) return target._onMouseWheel(event)
  const steps = dampener.add(event.delta, dampening, performance.now())
  for (let i = 0; i < Math.abs(steps); i++) target._onMouseWheel({ delta: Math.sign(steps), shiftKey })
}

/**
 * Replaces the wheel handler of Foundry's MouseManager
 * @param {WheelEvent} event
 */
function onWheel(event) {
  // Prevent zooming the entire browser window
  if (event.ctrlKey || event.metaKey) event.preventDefault()

  const { deltaX, deltaY } = event
  if (deltaX === 0 && deltaY === 0) return
  event.delta = deltaY || deltaX // Foundry's own handlers expect this field

  // Take no actions if the canvas is not hovered
  if (!canvas?.ready) return
  if (document.elementFromPoint(event.clientX, event.clientY)?.id !== 'board') return
  event.preventDefault()

  const { activeLayer } = canvas
  const { ruler } = canvas.controls
  const placementLayer = getPlacementLayer()
  const action = getWheelAction({
    mode: getSetting('pan-zoom-mode'),
    deltaX,
    deltaY,
    isCtrl: game.keyboard.isModifierActive('CONTROL'), // event.ctrlKey is also set for a pinch
    isPinch: event.ctrlKey,
    isShift: event.shiftKey || game.keyboard.isModifierActive('SHIFT'),
    isAlt: event.altKey || game.keyboard.isModifierActive('ALT'),
    horizontalScroll: getSetting('mouse-horizontal-scroll'),
    isMeasuring: !!ruler?.active,
    isPlacing: !!placementLayer,
    isDraggingToken: !!activeLayer?._draggedToken,
    hasRotationTarget: hasRotationTarget(activeLayer),
  })

  switch (action.type) {
    // through the canvas method, so other modules can wrap it
    case 'zoom': return canvas._onMouseWheel(event)
    case 'pan': return panBy(action.deltaX, action.deltaY)
    case 'ruler': return forward(ruler, event, action)
    case 'placement': return forward(placementLayer, event, action)
    case 'layer': return forward(activeLayer, event, action)
  }
}

export function activateWheelListener() {
  window.addEventListener('wheel', onWheel, { passive: false })
}
