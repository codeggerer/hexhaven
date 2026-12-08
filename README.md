# Hexhaven

A 3D hexagonal island-strategy tabletop game running natively in the browser with [Three.js](https://threejs.org/) and [Vite](https://vite.dev/).

Play solo against adaptive AI opponents or host peer-to-peer multiplayer matches directly in the browser — featuring an animated modular 3D brick island, physics-simulated 2d6 dice rolling, animated tabletop card trays, harbor & player trading, and responsive HUD customization.

## Features

- **3D Tabletop Island & Camera**
  - Standard 3–4 player (19 hexes) and expanded 5–6 player (30 hexes, with optional Special Build Phase) boards
  - Balanced or random terrain layouts with animated tile drops, robber movement, and angled / top-down camera views
  - Animated 3D card stage: fanned resource hands, development cards, played knights, and Longest Road / Largest Army awards
- **Physics 2d6 Dice Bowl**
  - Interactive dice cup & roll animations with Web Audio foley sound effects
- **Solo AI & Online Multiplayer**
  - 4 AI bot difficulty levels (`Easy`, `Medium`, `Hard`, `Pro`) with tactical placement, development card strategy, and trade evaluation
  - Serverless Peer-to-Peer online rooms (host/join via room code or random public lobby)
- **Customizable HUD & Accessibility**
  - **UI Scale Calibration (50%–200%)** with live non-pausing preview overlay
  - Toggleable build cost hints, remaining piece counters, turn log, sound effects, right/bottom action bar, and fullscreen mode
  - Localized in **6 languages**: English, Deutsch, Español, Français, Português, Italiano

## Getting Started

```bash
# Install dependencies
npm install

# Start the local development server
npm run dev

# Build for production (outputs to dist/)
npm run build

# Run engine and regression tests
npm test

# Run browser flows and WCAG contrast checks (starts a test dev server)
npm run test:browser
npm run test:contrast
```

## Development and recovery

The **Sandbox · Dev** entry point is available only with `npm run dev`. Both development and production use WebRTC by default, including connections between separate browsers on the same device. Add `?transport=local` only for isolated same-browser multi-tab tests.

Overview uses resource icons, road lines, settlement circles and city squares. The board supports arrow-key navigation and Enter to place. Hosts can choose full or recent-round history, and players can keep multiple trade offers open.

Hosts can export, import, or recover their last locally saved game through **Settings → Save / restore game**. See [game recovery, the old-version console exporter, networking configuration and keyboard shortcuts](docs/RECOVERY.md).

Browser checks use an installed Chromium when available; otherwise run `npx playwright install chromium` first. Set `CHROMIUM_PATH` to choose another Chromium executable, or `BASE_URL` to test an existing dev server. See [contrast review details](docs/CONTRAST_AUDIT.md).

## Project Structure

- `index.html` — Application shell, lobby/match setup, settings, and tabletop HUD overlays
- `src/` — Core game engine (`gameEngine.js`), AI (`botAI.js`), P2P sync (`net.js`, `mpSync.js`), Three.js scene & 3D card stage (`main.js`, `cardStage.js`), 2d6 dice physics (`dicePhysics.js`), audio (`sound.js`), and localization (`i18n.js`)
- `public/assets/` — Optimized GLB 3D models, environment textures, and sound effects
- `public/data/` — Pre-calibrated hex/vertex/edge coordinates (`board_slots.json`) and card tray slots (`card_slots.json`)
- `scripts/` — Engine test suite (`test_game_engine.mjs`) and offline asset-pipeline utilities

## Legal Disclaimer

Independent, non-commercial hobby project with no monetization. Hexhaven is not affiliated with, endorsed by, or sponsored by any board game or interlocking-brick brand.
