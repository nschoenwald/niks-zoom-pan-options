# Nik's Zoom / Pan Options

[![Latest Downloads](https://img.shields.io/github/downloads/nschoenwald/niks-zoom-pan-options/latest/module.zip?label=latest%20downloads)](https://github.com/nschoenwald/niks-zoom-pan-options/releases/latest)
[![Total Downloads](https://img.shields.io/github/downloads/nschoenwald/niks-zoom-pan-options/module.zip?label=total%20downloads)](https://github.com/nschoenwald/niks-zoom-pan-options/releases)

Adds touchpad and scroll wheel pan and zoom controls, along with other canvas navigation options for Foundry VTT.

## Installation

This module isn't in Foundry's package browser. To install it, open **Add-on Modules** on Foundry's setup screen, click **Install Module**, paste this URL into **Manifest URL** and click **Install**:

```
https://github.com/nschoenwald/niks-zoom-pan-options/releases/latest/download/module.json
```

## Features

- **Pan/Zoom Modes**:
  - **Mouse**: Standard Foundry controls (wheel to zoom, Shift/Ctrl + wheel to rotate), with configurable horizontal scroll handling (ignore by default or pan horizontally for mouse thumb wheels like Logitech MX Master).
  - **Touchpad**: Natural two-finger panning, two-finger pinch or Ctrl+scroll to zoom. Rotate with trackpad dampening: Shift + scroll in small steps, Ctrl + Shift + scroll in large steps. While dragging a token or measuring with the ruler, Ctrl + scroll changes the elevation (Ctrl + Shift + scroll in small steps); pinch still zooms.
  - **Alternative**: Pan with drag, wheel, or Shift+wheel; zoom with pinch or Ctrl+wheel; rotate with Alt + Shift + wheel (large steps) or Alt + Ctrl + wheel (small steps). Alt + Ctrl + wheel also changes the elevation of a dragged token.
- **Horizontal Scroll Behavior**: In Mouse mode, configure horizontal scrolling (e.g., Logitech MX Master thumb wheels or tilt wheels) to ignore (default), pan the canvas horizontally, or zoom.
- **Rotation Dampening**: In Touchpad and Alternative mode, scroll input is gathered before rotating or changing the elevation, so a trackpad swipe doesn't spin the target. In Touchpad mode, template and token placement previews turn in smooth small steps. Tokens, tiles, regions and other objects already on the scene (and placement previews in Alternative mode) turn one step per mouse-wheel notch.
- **Zoom Toward Cursor** (optional): Zooming with the scroll wheel or a pinch keeps the spot under the mouse cursor in place, instead of zooming toward the center of the screen.
- **Zoom Speed**: 0 zooms in fixed steps like Foundry. Other values follow how far you scroll, up to 25% per scroll event.
- **Middle-Mouse Drag Pan**: Middle-click drag to pan the canvas just like right-click drag, while preventing the browser's autoscroll icon over the canvas (autoscroll still works in journals, chat and sheets). Also works while drawing a region, drawing, wall or other shape, without interrupting it.
- **Custom Min/Max Zoom Limits**: Configurable overrides for scene zoom scale limits (values above 0) with dynamic viewport resize synchronization.
- **Keybinding Toggles**: Easily switch between Mouse, Touchpad, and Alternative modes on the fly. Switching to Touchpad mode with a zoom speed of 0 sets it to 10 for smooth pinch-zooming.
- **First-Time Setup Prompt**: On first load, choose Mouse or Touchpad and settings are tuned accordingly (closing the prompt asks again next time).

---

## Compatibility

- **Foundry VTT**: V14 (14.371 or newer)
- **System**: System-agnostic
- **Dependency**: Requires [libWrapper](https://foundryvtt.com/packages/lib-wrapper)

---

## Languages

🇬🇧 English · 🇩🇪 Deutsch · 🇫🇷 Français (reviewed by Kameleau) · 🇯🇵 日本語

Translations into other languages by native speakers are welcome as an issue or pull request.

---

## Modules by Nik

All modules by Nik, with what they do: **[nschoenwald.github.io](https://nschoenwald.github.io/)**
