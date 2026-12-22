import {
  MODULE_ID, promptFirstTimeSetup, registerKeybindings, registerSettings, updateBrowserGestures,
} from './settings.js'
import { updateZoomLimits, zoom } from './camera.js'
import { registerLockViewWrapper } from './lock-view.js'
import { activateMiddleMouseListeners } from './middle-mouse.js'
import { activateWheelListener } from './wheel.js'

Hooks.once('init', () => {
  registerSettings({ onZoomLimitChange: updateZoomLimits })
  registerKeybindings()
  activateMiddleMouseListeners()
  updateBrowserGestures()
})

Hooks.once('setup', () => {
  libWrapper.register(MODULE_ID, 'foundry.canvas.Canvas.prototype._onMouseWheel', event => zoom(event), 'OVERRIDE')
  // Foundry's wheel handler is private, so replace the method that adds it. Game calls it right after the setup hook.
  libWrapper.register(MODULE_ID, 'foundry.helpers.interaction.MouseManager.prototype._activateListeners',
    activateWheelListener, 'OVERRIDE')
  registerLockViewWrapper()
})

// canvasInit fires after Foundry computed canvas.dimensions for the new scene, and before the initial view is applied
Hooks.on('canvasInit', updateZoomLimits)

// Added before Foundry's own resize listener, which reads the updated limits from CONFIG
window.addEventListener('resize', updateZoomLimits, { passive: true })

Hooks.once('ready', promptFirstTimeSetup)
