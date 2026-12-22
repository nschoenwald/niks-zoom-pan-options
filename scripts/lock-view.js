import { getSetting, MODULE_ID } from './settings.js'

/**
 * Compatibility with the "Lock View" module, which lets a GM lock zooming and panning of a scene for the players.
 * This module replaces the functions Lock View hooks into, so it checks Lock View's scene flags itself.
 */
const isLocked = (flag) => {
  if (!game.modules.get('LockView')?.active || game.user.isGM) return false
  if (getSetting('disable-lock-view-compatibility-fix')) return false
  return !!canvas.scene?.getFlag('LockView', flag)
}

export const isZoomLocked = () => isLocked('lockZoom')
export const isPanLocked = () => isLocked('lockPan')

/** Dragging something to the edge of the screen pans too. Only wrapped when Lock View is there. */
export function registerLockViewWrapper() {
  if (!game.modules.get('LockView')?.active) return
  libWrapper.register(MODULE_ID, 'foundry.canvas.Canvas.prototype._onDragCanvasPan', function(wrapped, ...args) {
    if (isPanLocked()) return
    return wrapped(...args)
  }, 'MIXED')
}
