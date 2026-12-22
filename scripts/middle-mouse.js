import { getSetting } from './settings.js'
import { clientToCanvas } from './camera.js'
import { isPanLocked } from './lock-view.js'

/** Pointer movement in pixels before a press becomes a drag, same as Foundry's right-drag */
const DRAG_RESISTANCE_PX = 10
const CURSOR = 'var(--cursor-grab-down)'

/**
 * The middle-mouse drag in progress.
 * @type {null|{startX: number, startY: number, origin: {x: number, y: number}, dragging: boolean, lastPan: number,
 *   duringWorkflow: boolean, board: HTMLElement, priorCursor: string}}
 */
let drag = null

const isMiddlePressOnCanvas = (event) => event.button === 1 && event.target?.id === 'board'
  && getSetting('middle-mouse-pan')

/** Is something else being dragged or drawn, e.g. a region, wall or token? */
function isMouseWorkflowActive() {
  return [canvas.mouseInteractionManager, canvas.currentMouseManager]
    .some(manager => manager && (manager.state > manager.states.HOVER))
}

function onPointerDown(event) {
  if (!isMiddlePressOnCanvas(event) || !canvas?.ready) return
  endDrag()
  drag = {
    startX: event.clientX,
    startY: event.clientY,
    origin: clientToCanvas(event),
    dragging: false,
    lastPan: 0,
    duringWorkflow: isMouseWorkflowActive(),
    board: event.target,
    priorCursor: '',
  }
  window.addEventListener('pointermove', onPointerMove, true)
  window.addEventListener('blur', endDrag)
}

function onPointerMove(event) {
  // After every pan Foundry dispatches an artificial pointermove without any buttons, see
  // MouseInteractionManager.emulateMoveEvent. Only a real event can tell that the button was released outside the window.
  if (event.isTrusted && !(event.buttons & 4)) return endDrag()
  if (!canvas.ready) return endDrag()

  if (!drag.dragging) {
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_RESISTANCE_PX) return
    drag.dragging = true
    drag.priorCursor = drag.board.style.cursor
    drag.board.style.cursor = CURSOR
  }
  if (isPanLocked()) return

  // Limit to the frame rate of the canvas, like Foundry does for its own drags
  const now = performance.now()
  if ((now - drag.lastPan) < canvas.app.ticker.elapsedMS) return
  drag.lastPan = now

  const destination = clientToCanvas(event)
  const distance = Math.hypot(destination.x - drag.origin.x, destination.y - drag.origin.y) * canvas.stage.scale.x
  if (distance < 0.5) return // nothing to do, and panning would only cause the next artificial pointermove

  // Pan through Foundry's right-drag method, so both feel the same and other modules can wrap it
  event.interactionData = { origin: drag.origin, destination }
  canvas._onDragRightMove(event)
}

function onPointerUp(event) {
  if (!drag || event.button !== 1) return
  const { dragging, duringWorkflow } = drag
  endDrag()
  // Foundry doesn't check the button when a drag is released: it would drop or cancel the shape being drawn.
  // A plain middle click outside of a drawing is left alone, other modules may use it.
  if (!dragging && !duringWorkflow) return
  event.stopImmediatePropagation()
  event.preventDefault()
}

function endDrag() {
  if (!drag) return
  const { board, dragging, priorCursor } = drag
  // PIXI sets the cursor itself when the pointer enters something else; then there is nothing to restore
  if (dragging && (board.style.cursor === CURSOR)) board.style.cursor = priorCursor
  drag = null
  window.removeEventListener('pointermove', onPointerMove, true)
  window.removeEventListener('blur', endDrag)
}

/** Prevent the browser's autoscroll icon on the canvas; elsewhere (journals, chat, sheets) it stays */
function onMouseDown(event) {
  if (isMiddlePressOnCanvas(event)) event.preventDefault()
}

/**
 * Must be called during `init`: the pointerup listener has to run before the one PIXI adds to the window when the canvas
 * application is created, to be able to keep the event away from it.
 */
export function activateMiddleMouseListeners() {
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('pointerup', onPointerUp, true)
  window.addEventListener('mousedown', onMouseDown, true)
}
