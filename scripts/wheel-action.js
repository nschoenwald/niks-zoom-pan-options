/**
 * Decides what a wheel event over the canvas does. Pure logic without Foundry access, tested in tests/.
 *
 * @typedef {object} WheelInput
 * @property {"Mouse"|"Touchpad"|"Alternative"} mode
 * @property {number} deltaX
 * @property {number} deltaY
 * @property {boolean} isCtrl               Ctrl or Cmd is really held down
 * @property {boolean} isPinch              The event claims Ctrl, which browsers also do for a pinch
 * @property {boolean} isShift
 * @property {boolean} isAlt
 * @property {"ignore"|"pan"|"zoom"} horizontalScroll    The setting for Mouse mode
 * @property {boolean} isMeasuring          The ruler is in use
 * @property {boolean} isPlacing            A region or token is being placed
 * @property {boolean} isDraggingToken
 * @property {boolean} hasRotationTarget    The active layer has something to rotate
 *
 * @typedef {object} WheelAction
 * @property {"none"|"zoom"|"pan"|"ruler"|"placement"|"layer"} type
 *   ruler, placement and layer pass the wheel to that object: it rotates, or changes the elevation while measuring or
 *   dragging a token
 * @property {number} [deltaX]              For pan
 * @property {number} [deltaY]              For pan
 * @property {null|"fine"|"notch"} [dampening]    Gather scroll input into steps, see StepDampener
 * @property {boolean} [shiftKey]           What to report as Shift. Foundry rotates in large steps with Shift, but
 *                                          changes the elevation in small ones
 */

/**
 * @param {WheelInput} input
 * @returns {WheelAction}
 */
export function getWheelAction(input) {
  const { mode, deltaX, deltaY, isCtrl, isShift, isAlt } = input
  const isMouse = mode === 'Mouse'

  // Ruler: Ctrl changes the elevation. Shift alone does nothing, but is taken as well, like in Foundry.
  if (input.isMeasuring && (isCtrl || isShift)) {
    return { type: 'ruler', dampening: isMouse ? null : 'notch', shiftKey: isShift }
  }

  if (isMouse) {
    if (isCtrl || isShift) return { type: input.isPlacing ? 'placement' : 'layer', dampening: null, shiftKey: isShift }
    if (deltaY !== 0) return { type: 'zoom' }
    if (input.horizontalScroll === 'pan') return { type: 'pan', deltaX, deltaY }
    return { type: input.horizontalScroll === 'zoom' ? 'zoom' : 'none' }
  }

  if (mode === 'Touchpad') {
    // Shift turns in small steps, Ctrl+Shift in large ones
    if (input.isPlacing && isShift) return { type: 'placement', dampening: 'fine', shiftKey: isCtrl }
    // Dragged tokens use the same keys as Foundry and the ruler: Ctrl for full elevation steps, Ctrl+Shift for small ones
    if (input.isDraggingToken && isCtrl) return { type: 'layer', dampening: 'notch', shiftKey: isShift }
    if (input.hasRotationTarget && isShift) return { type: 'layer', dampening: 'notch', shiftKey: isCtrl }
  }

  if (mode === 'Alternative' && isAlt && (isCtrl || isShift)) {
    if (input.isPlacing) return { type: 'placement', dampening: 'notch', shiftKey: isShift }
    if (input.hasRotationTarget) return { type: 'layer', dampening: 'notch', shiftKey: isShift }
  }

  if (isCtrl || input.isPinch) return { type: 'zoom' }

  // The OS may already have turned Shift+wheel into a horizontal scroll (macOS)
  if (mode === 'Alternative' && isShift) return { type: 'pan', deltaX: deltaY || deltaX, deltaY: 0 }
  return { type: 'pan', deltaX, deltaY }
}

/**
 * Turns scroll input into single steps, so a trackpad swipe (dozens of wheel events, plus momentum) doesn't spin the
 * target or send it into the sky.
 */
export class StepDampener {
  static #PAUSE_MS = 250

  static #MODES = {
    /** For placement previews, which turn locally */
    fine: { threshold: 40, maxSteps: 2, immediate: false },
    /**
     * About one step per mouse wheel notch. The first event after a pause counts right away, so a single notch always
     * works, whatever its delta.
     */
    notch: { threshold: 100, maxSteps: 1, immediate: true },
  }

  #sum = 0
  #lastTime = -Infinity

  /**
   * @param {number} delta             The scroll distance
   * @param {"fine"|"notch"} mode
   * @param {number} now               The current time in ms
   * @returns {number}                 The number of steps to take now, negative for the other direction
   */
  add(delta, mode, now) {
    const { threshold, maxSteps, immediate } = StepDampener.#MODES[mode]
    const isNewGesture = (now - this.#lastTime) > StepDampener.#PAUSE_MS
    this.#lastTime = now
    if (isNewGesture) this.#sum = 0
    if (isNewGesture && immediate) return Math.sign(delta)
    this.#sum += delta
    const steps = Math.trunc(this.#sum / threshold)
    this.#sum -= steps * threshold
    return Math.min(Math.max(steps, -maxSteps), maxSteps)
  }
}
