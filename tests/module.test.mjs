import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { createStub } from './foundry-stub.mjs'
import { updateZoomLimits, zoom } from '../scripts/camera.js'
import { activateMiddleMouseListeners } from '../scripts/middle-mouse.js'
import { registerKeybindings, registerSettings } from '../scripts/settings.js'
import { activateWheelListener } from '../scripts/wheel.js'

let stub
const setSetting = (key, value) => game.settings.set(null, key, value)
const near = (actual, expected, tolerance = 1) => assert.ok(Math.abs(actual - expected) <= tolerance,
  `${actual} should be about ${expected}`)

beforeEach(() => {
  stub = createStub()
  registerSettings({ onZoomLimitChange: updateZoomLimits })
  // settings are cached by the module: reset them all for each test
  for (const [key, config] of stub.registered) { stub.stored.delete(key); config.onChange(config.default) }
  registerKeybindings()
  activateMiddleMouseListeners()
  activateWheelListener()
  canvas._onMouseWheel = zoom
})

const press = () => stub.dispatch('pointerdown', { button: 1, buttons: 4, clientX: 100, clientY: 100 })
const release = () => stub.dispatch('pointerup', { button: 1 })

test('Middle-mouse drag follows the cursor to the end, despite Foundry\'s artificial pointer events', () => {
  press()
  for (let i = 1; i <= 10; i++) stub.movePointer(100 + (i * 10), 100)
  near(canvas.stage.pivot.x, -100)
  assert.equal(stub.board.style.cursor, 'var(--cursor-grab-down)')
  assert.equal(release(), false)
  assert.equal(stub.board.style.cursor, 'default')
  assert.equal(stub.countListeners('pointermove'), 0)
})

test('Middle-mouse drag stops causing pans when the pointer rests', () => {
  press()
  assert.ok(stub.movePointer(200, 100) < 10)
})

test('Middle-mouse release while drawing never reaches Foundry, even without a drag', () => {
  canvas.mouseInteractionManager.state = 4
  press()
  assert.equal(release(), false)
  press()
  stub.movePointer(200, 100)
  near(canvas.stage.pivot.x, -100)
  assert.equal(release(), false)
})

test('A plain middle click is left alone, and tiny movements don\'t pan', () => {
  press()
  stub.movePointer(105, 100)
  assert.equal(canvas.pans, 0)
  assert.equal(release(), true)
})

test('Middle-mouse drag ends when the button was released outside the window', () => {
  press()
  stub.movePointer(200, 100)
  const { x } = canvas.stage.pivot
  stub.movePointer(300, 100, 0)
  assert.equal(canvas.stage.pivot.x, x)
  assert.equal(stub.countListeners('pointermove'), 0)
})

test('Middle-mouse pan can be turned off', async () => {
  await setSetting('middle-mouse-pan', false)
  press()
  stub.movePointer(200, 100)
  assert.equal(canvas.pans, 0)
})

test('Switching to Touchpad in the settings window sets the zoom speed', async () => {
  await stub.saveSettingsWindow({ 'pan-zoom-mode': 'Touchpad' })
  assert.equal(stub.stored.get('zoom-speed-multiplier'), 10)
  assert.equal(stub.notifications.length, 1)
})

test('Switching to Touchpad keeps a zoom speed the user chose', async () => {
  await stub.saveSettingsWindow({ 'pan-zoom-mode': 'Touchpad', 'zoom-speed-multiplier': 4 })
  assert.equal(stub.stored.get('zoom-speed-multiplier'), 4)
  assert.equal(stub.notifications.length, 0)
})

test('Keybindings toggle between Mouse and their mode', () => {
  stub.toggleTouchpadMode()
  assert.equal(stub.stored.get('pan-zoom-mode'), 'Touchpad')
  stub.toggleAlternativeMode()
  assert.equal(stub.stored.get('pan-zoom-mode'), 'Alternative')
  stub.toggleAlternativeMode()
  assert.equal(stub.stored.get('pan-zoom-mode'), 'Mouse')
})

test('Zooming works with a cleared speed field, and is limited per event', async () => {
  await setSetting('zoom-speed-multiplier', null)
  stub.dispatch('wheel', { deltaY: -100 })
  near(canvas.stage.scale.x, 1.05, 1e-9)
  await setSetting('zoom-speed-multiplier', 10)
  canvas.stage.scale.x = 1
  stub.dispatch('wheel', { deltaY: -100 })
  near(canvas.stage.scale.x, 1.25, 1e-9)
})

test('Zoom toward cursor keeps the spot under the cursor', async () => {
  await setSetting('zoom-to-cursor', true)
  stub.dispatch('wheel', { deltaY: -100, clientX: 700, clientY: 400 })
  // the canvas point 200 px right of the center was at x = 200
  near(canvas.stage.pivot.x + (200 / canvas.stage.scale.x), 200, 1e-9)
})

test('Scroll panning works with a cleared speed field', async () => {
  await setSetting('pan-zoom-mode', 'Touchpad')
  await setSetting('pan-speed-multiplier', null)
  stub.dispatch('wheel', { deltaX: 3, deltaY: 7 })
  assert.deepEqual(canvas.stage.pivot, { x: 3, y: 7 })
})

test('Touchpad mode rotates a hovered region, but only if it is controlled', async () => {
  await setSetting('pan-zoom-mode', 'Touchpad')
  const calls = []
  canvas.activeLayer = {
    options: { controllableObjects: true, rotatableObjects: false }, controlled: [{}], hover: { controlled: true },
    _mouseWheelContext: null, _onMouseWheel: event => calls.push(event),
  }
  stub.dispatch('wheel', { deltaY: 100, shiftKey: true })
  assert.deepEqual(calls, [{ delta: 1, shiftKey: false }])
  canvas.activeLayer.hover.controlled = false
  stub.dispatch('wheel', { deltaY: 100, shiftKey: true })
  assert.equal(calls.length, 1)
  assert.equal(canvas.pans, 1)
})

test('Lock View flags stop players, not GMs', () => {
  game.modules.set('LockView', { active: true })
  canvas.scene.getFlag = () => true
  stub.dispatch('wheel', { deltaY: -100 })
  press()
  stub.movePointer(200, 100)
  release()
  assert.equal(canvas.pans, 0)
  game.user.isGM = true
  stub.dispatch('wheel', { deltaY: -100 })
  assert.equal(canvas.pans, 1)
})

test('Zoom limits match Foundry with the default settings', () => {
  updateZoomLimits()
  const { min, max } = canvas.dimensions.scale
  near(min, Math.min(1000 / 4200, 800 / 3200, 1), 1e-9)
  near(max, 8 / 3, 1e-9)
  assert.equal(CONFIG.Canvas.maxZoom, max)
})
