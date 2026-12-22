import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getWheelAction, StepDampener } from '../scripts/wheel-action.js'

const act = (mode, input = {}) => getWheelAction({
  mode, deltaX: 0, deltaY: 100, isCtrl: false, isPinch: false, isShift: false, isAlt: false, horizontalScroll: 'ignore',
  isMeasuring: false, isPlacing: false, isDraggingToken: false, hasRotationTarget: false, ...input,
})
const ctrl = { isCtrl: true, isPinch: true }
const shift = { isShift: true }
const alt = { isAlt: true }
const pinch = { isPinch: true }
const pan = (deltaX, deltaY) => ({ type: 'pan', deltaX, deltaY })
const step = (type, dampening, shiftKey) => ({ type, dampening, shiftKey })

test('Mouse mode', () => {
  assert.equal(act('Mouse').type, 'zoom')
  assert.equal(act('Mouse', pinch).type, 'zoom')
  assert.deepEqual(act('Mouse', shift), step('layer', null, true))
  assert.deepEqual(act('Mouse', ctrl), step('layer', null, false))
  assert.deepEqual(act('Mouse', { ...ctrl, isPlacing: true }), step('placement', null, false))
  assert.deepEqual(act('Mouse', { ...ctrl, isMeasuring: true }), step('ruler', null, false))
  assert.equal(act('Mouse', { isMeasuring: true }).type, 'zoom')
})

test('Mouse mode: horizontal scroll follows the setting', () => {
  const horizontal = { deltaX: 30, deltaY: 0 }
  assert.equal(act('Mouse', horizontal).type, 'none')
  assert.deepEqual(act('Mouse', { ...horizontal, horizontalScroll: 'pan' }), pan(30, 0))
  assert.equal(act('Mouse', { ...horizontal, horizontalScroll: 'zoom' }).type, 'zoom')
  // Shift+wheel arrives as horizontal scroll on macOS and still rotates
  assert.equal(act('Mouse', { ...horizontal, ...shift }).type, 'layer')
})

test('Touchpad mode: pan and zoom', () => {
  assert.deepEqual(act('Touchpad', { deltaX: 5, deltaY: 7 }), pan(5, 7))
  assert.equal(act('Touchpad', pinch).type, 'zoom')
  assert.equal(act('Touchpad', ctrl).type, 'zoom')
  assert.deepEqual(act('Touchpad', shift), pan(0, 100))
})

test('Touchpad mode: Shift rotates in small steps, Ctrl+Shift in large ones', () => {
  const target = { hasRotationTarget: true }
  assert.deepEqual(act('Touchpad', { ...shift, ...target }), step('layer', 'notch', false))
  assert.deepEqual(act('Touchpad', { ...shift, ...ctrl, ...target }), step('layer', 'notch', true))
  assert.equal(act('Touchpad', { ...ctrl, ...target }).type, 'zoom')
  assert.deepEqual(act('Touchpad', { ...shift, isPlacing: true }), step('placement', 'fine', false))
  assert.deepEqual(act('Touchpad', { ...shift, ...ctrl, isPlacing: true }), step('placement', 'fine', true))
})

test('Touchpad mode: elevation while measuring or dragging a token', () => {
  const dragging = { isDraggingToken: true, hasRotationTarget: true }
  assert.deepEqual(act('Touchpad', { ...ctrl, ...dragging }), step('layer', 'notch', false))
  assert.deepEqual(act('Touchpad', { ...ctrl, ...shift, ...dragging }), step('layer', 'notch', true))
  assert.equal(act('Touchpad', { ...pinch, ...dragging }).type, 'zoom')
  assert.deepEqual(act('Touchpad', { ...ctrl, isMeasuring: true }), step('ruler', 'notch', false))
  assert.equal(act('Touchpad', { ...pinch, isMeasuring: true }).type, 'zoom')
})

test('Alternative mode', () => {
  const target = { hasRotationTarget: true }
  assert.deepEqual(act('Alternative', { deltaX: 5, deltaY: 7 }), pan(5, 7))
  assert.deepEqual(act('Alternative', shift), pan(100, 0))
  assert.deepEqual(act('Alternative', { ...shift, deltaX: 100, deltaY: 0 }), pan(100, 0))
  assert.equal(act('Alternative', pinch).type, 'zoom')
  assert.equal(act('Alternative', { ...ctrl, ...target }).type, 'zoom')
  assert.deepEqual(act('Alternative', { ...alt, ...shift, ...target }), step('layer', 'notch', true))
  assert.deepEqual(act('Alternative', { ...alt, ...ctrl, ...target }), step('layer', 'notch', false))
  assert.deepEqual(act('Alternative', { ...alt, ...shift, isPlacing: true }), step('placement', 'notch', true))
  assert.deepEqual(act('Alternative', { ...ctrl, isMeasuring: true }), step('ruler', 'notch', false))
})

const swipe = (dampener, count, delta, mode, start = 0) => {
  let steps = 0
  for (let i = 0; i < count; i++) steps += dampener.add(delta, mode, start + (i * 8))
  return steps
}

test('Dampening: a swipe of 40 small events gives a few steps, not 40', () => {
  assert.equal(swipe(new StepDampener(), 40, 4, 'notch'), 2)
  assert.equal(swipe(new StepDampener(), 40, 4, 'fine'), 4)
})

test('Dampening: a single wheel notch counts right away, in both directions', () => {
  const dampener = new StepDampener()
  assert.equal(dampener.add(4, 'notch', 0), 1)
  assert.equal(dampener.add(-120, 'notch', 1000), -1)
  assert.equal(dampener.add(-120, 'notch', 1100), -1)
})

test('Dampening: a pause clears what was gathered, and steps per event are limited', () => {
  const dampener = new StepDampener()
  assert.equal(dampener.add(39, 'fine', 0), 0)
  assert.equal(dampener.add(39, 'fine', 1000), 0)
  assert.equal(dampener.add(1000, 'fine', 1010), 2)
})
