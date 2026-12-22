export const MODULE_ID = 'niks-zoom-pan-options'

/** Zoom speed for touchpads. A pinch sends many small wheel events, which feel jumpy with the fixed steps of speed 0. */
const TOUCHPAD_ZOOM_SPEED = 10

// game.settings.get constructs a new Setting document on every call, which is too costly for wheel/pointer events
const cache = new Map()

export function getSetting(key) {
  if (!cache.has(key)) cache.set(key, game.settings.get(MODULE_ID, key))
  return cache.get(key)
}

const setSetting = (key, value) => game.settings.set(MODULE_ID, key, value)

/** A cleared number field is saved as null, so number settings need a fallback */
function getNumber(key, fallback) {
  const value = getSetting(key)
  return Number.isFinite(value) ? value : fallback
}

/** Zoom factors of 0 or less would break the limits (division by zero, negative scale) */
function getPositiveNumber(key, fallback) {
  const value = getNumber(key, fallback)
  return value > 0 ? value : fallback
}

// Negative speeds are kept on purpose: they reverse the direction
export const getZoomSpeed = () => getNumber('zoom-speed-multiplier', 0)
export const getPanSpeed = () => getNumber('pan-speed-multiplier', 1)
export const getMaxZoomFactor = () => getPositiveNumber('max-zoom-override', 3)
export const getMinZoomFactor = () => getPositiveNumber('min-zoom-override-v2', 1)

function register(key, config) {
  const { onChange } = config
  game.settings.register(MODULE_ID, key, {
    scope: 'client',
    config: false,
    ...config,
    onChange: (value) => {
      cache.delete(key)
      onChange?.(value)
    },
  })
}

/** Register a setting shown in the settings window. `langKey` is only needed when it differs from the setting's key. */
function registerVisible(key, config, langKey = key) {
  const prefix = `${MODULE_ID}.settings.${langKey}`
  register(key, { name: `${prefix}.name`, hint: `${prefix}.hint`, config: true, ...config })
}

const choices = (key, values) => Object.fromEntries(
  values.map(value => [value, `${MODULE_ID}.settings.${key}.choice_${value.toLowerCase()}`]),
)

/** Disable the browser's back/forward swipe gestures in the modes that pan by scrolling */
export function updateBrowserGestures() {
  document.body.style.overscrollBehaviorX = getSetting('pan-zoom-mode') === 'Mouse' ? '' : 'none'
}

/** Switching to Touchpad mode while the zoom speed is 0 applies the touchpad zoom speed of the setup prompt */
function applyTouchpadZoomSpeed() {
  if (getSetting('pan-zoom-mode') !== 'Touchpad' || getZoomSpeed() !== 0) return
  setSetting('zoom-speed-multiplier', TOUCHPAD_ZOOM_SPEED)
  ui.notifications.info(game.i18n.format(`${MODULE_ID}.notifications.touchpad-zoom-speed`,
    { speed: TOUCHPAD_ZOOM_SPEED }))
}

function onModeChange() {
  updateBrowserGestures()
  // The settings window saves its fields one after another, and the zoom speed comes after the mode: setting it right
  // here would be overwritten by the old value of the form. Client settings are saved without real waiting, so the
  // module's other fields are done when this timeout runs.
  setTimeout(applyTouchpadZoomSpeed, 0)
}

export function registerSettings({ onZoomLimitChange }) {
  registerVisible('pan-zoom-mode', {
    type: String,
    choices: choices('pan-zoom-mode', ['Mouse', 'Touchpad', 'Alternative']),
    default: 'Mouse',
    onChange: onModeChange,
  })
  registerVisible('mouse-horizontal-scroll', {
    type: String,
    choices: choices('mouse-horizontal-scroll', ['ignore', 'pan', 'zoom']),
    default: 'ignore',
  })
  registerVisible('middle-mouse-pan', { type: Boolean, default: true })
  registerVisible('max-zoom-override', { type: Number, default: 3, onChange: onZoomLimitChange })
  registerVisible('min-zoom-override-v2', { type: Number, default: 1, onChange: onZoomLimitChange }, 'min-zoom-override')
  registerVisible('invert-vertical-scroll', { type: Boolean, default: false })
  registerVisible('zoom-speed-multiplier', { type: Number, default: 0 })
  registerVisible('zoom-to-cursor', { type: Boolean, default: false })
  registerVisible('pan-speed-multiplier', { type: Number, default: 1 })

  // Hidden settings
  register('min-zoom-override', { type: Number, default: 1 / 3 }) // replaced by min-zoom-override-v2
  register('touchpad-defaults-updated', { type: Boolean, default: false })
  register('first-time-setup-done', { type: Boolean, default: false })
  register('disable-lock-view-compatibility-fix', { type: Boolean, default: false })

  migrateSettings()
}

function migrateSettings() {
  const oldMinZoom = getSetting('min-zoom-override')
  if (oldMinZoom !== null) {
    setSetting('min-zoom-override-v2', oldMinZoom * 3)
    setSetting('min-zoom-override', null)
  }
  if (!getSetting('touchpad-defaults-updated')) {
    if (getSetting('pan-zoom-mode') === 'Touchpad') {
      setSetting('zoom-speed-multiplier', TOUCHPAD_ZOOM_SPEED)
      setSetting('pan-speed-multiplier', 1)
    }
    setSetting('touchpad-defaults-updated', true)
  }
}

export function registerKeybindings() {
  const registerToggle = (action, langKey, targetMode) => game.keybindings.register(MODULE_ID, action, {
    name: `${MODULE_ID}.keybindings.${langKey}.name`,
    editable: [],
    repeat: false,
    onDown: () => {
      const mode = getSetting('pan-zoom-mode') === targetMode ? 'Mouse' : targetMode
      setSetting('pan-zoom-mode', mode)
      ui.notifications.info(`${MODULE_ID}.keybindings.notifications.${mode}`, { localize: true })
    },
  })
  registerToggle('toggleTouchpadMode', 'toggle-touchpad-mode', 'Touchpad')
  registerToggle('toggleAlternativeMode', 'toggle-alternative-mode', 'Alternative')
}

export async function promptFirstTimeSetup() {
  if (getSetting('first-time-setup-done')) return
  const prefix = `${MODULE_ID}.dialogs.setup`
  const choice = await foundry.applications.api.DialogV2.wait({
    window: { title: `${prefix}.title` },
    content: game.i18n.localize(`${prefix}.content`),
    buttons: [
      { action: 'mouse', icon: 'fas fa-mouse', label: `${prefix}.button_mouse`, default: true },
      { action: 'touchpad', icon: 'fas fa-hand-pointer', label: `${prefix}.button_touchpad` },
    ],
    // closing the dialog without choosing will ask again on the next load
    rejectClose: false,
  })
  if (!choice) return
  if (choice === 'touchpad') {
    // speeds first, so switching the mode doesn't also announce the zoom speed change
    await setSetting('zoom-speed-multiplier', TOUCHPAD_ZOOM_SPEED)
    await setSetting('pan-speed-multiplier', 1)
    await setSetting('pan-zoom-mode', 'Touchpad')
  } else {
    await setSetting('pan-zoom-mode', 'Mouse')
  }
  await setSetting('first-time-setup-done', true)
}
