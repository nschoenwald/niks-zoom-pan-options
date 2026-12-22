/** The small part of Foundry and the browser that the module touches */
export function createStub() {
  const registered = new Map()
  const stored = new Map()
  const listeners = new Map()
  const stub = { registered, stored, notifications: [], keys: new Set(), timers: [] }

  Math.clamp ??= (value, min, max) => Math.min(Math.max(value, min), max)
  globalThis.window = {
    innerWidth: 1000,
    innerHeight: 800,
    addEventListener: (type, fn) => listeners.set(type, (listeners.get(type) ?? new Set()).add(fn)),
    removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
  }
  stub.board = { id: 'board', style: { cursor: 'default' } }
  globalThis.document = { body: { style: {} }, elementFromPoint: () => stub.board }
  globalThis.ui = { notifications: { info: message => stub.notifications.push(message) } }
  globalThis.CONFIG = { Canvas: { dragSpeedModifier: 0.8 } }
  globalThis.game = {
    i18n: { format: key => key, localize: key => key },
    keyboard: { isModifierActive: key => stub.keys.has(key) },
    keybindings: { register: (id, action, config) => { stub[action] = config.onDown } },
    modules: new Map(),
    user: { isGM: false },
    settings: {
      register: (id, key, config) => registered.set(key, config),
      get: (id, key) => (stored.has(key) ? stored.get(key) : registered.get(key).default),
      set: async (id, key, value) => {
        if (stored.has(key) && stored.get(key) === value) return
        stored.set(key, value)
        registered.get(key).onChange(value)
      },
    },
  }

  /** Dispatch an event to the module's listeners. Returns whether it would have reached Foundry. */
  stub.dispatch = (type, data = {}) => {
    let stopped = false
    const event = {
      isTrusted: true, button: 0, buttons: 0, target: stub.board, clientX: 0, clientY: 0, deltaX: 0, deltaY: 0,
      preventDefault() {}, stopImmediatePropagation() { stopped = true }, ...data,
    }
    for (const fn of [...(listeners.get(type) ?? [])]) if (!stopped) fn(event)
    return !stopped
  }
  stub.countListeners = type => listeners.get(type)?.size ?? 0

  /** Save the settings window: Foundry saves all fields one after another */
  stub.saveSettingsWindow = async (changes) => {
    const form = {}
    for (const [key, config] of registered) if (config.config) form[key] = game.settings.get(null, key)
    for (const [key, value] of Object.entries({ ...form, ...changes })) await game.settings.set(null, key, value)
    await new Promise(resolve => setTimeout(resolve, 5))
  }

  const states = { NONE: 0, HOVER: 1, CLICKED: 2, GRABBED: 3, DRAG: 4, DROP: 5 }
  globalThis.canvas = {
    ready: true,
    app: { ticker: { elapsedMS: 0 } },
    stage: { pivot: { x: 0, y: 0 }, position: { x: 500, y: 400 }, scale: { x: 1 } },
    dimensions: { width: 4000, height: 3000, size: 100, scale: { min: 0.1, max: 5 } },
    scene: { _source: { grid: { size: 100 } }, grid: { size: 100, sizeX: 100, sizeY: 100 }, initial: {} },
    controls: { ruler: { active: false } },
    mouseInteractionManager: { state: states.HOVER, states },
    currentMouseManager: null,
    pans: 0,
    lastMove: { clientX: 0, clientY: 0 },
    pan({ x, y, scale }) {
      this.pans++
      this.stage.pivot = { x: x ?? this.stage.pivot.x, y: y ?? this.stage.pivot.y }
      if (scale) this.stage.scale.x = scale
      this.pendingMove = true
    },
    // same calculation as in Foundry
    _onDragRightMove({ interactionData: { origin, destination } }) {
      const { pivot } = this.stage
      const speed = CONFIG.Canvas.dragSpeedModifier
      this.pan({ x: pivot.x - ((destination.x - origin.x) * speed), y: pivot.y - ((destination.y - origin.y) * speed) })
    },
  }

  /** A real pointer movement, followed by the artificial ones Foundry dispatches after a pan */
  stub.movePointer = (clientX, clientY, buttons = 4) => {
    stub.dispatch('pointermove', { clientX, clientY, buttons })
    let count = 0
    while (canvas.pendingMove && (count++ < 100)) {
      canvas.pendingMove = false
      stub.dispatch('pointermove', { clientX, clientY, isTrusted: false })
    }
    return count
  }
  return stub
}
