# Hexhaven

> **Build routes, settle thriving coasts, trade with rivals, and rule a handcrafted 3D modular brick island — right in your browser.**

### Play Now: [codeggerer.github.io/hexhaven](https://codeggerer.github.io/hexhaven/)

No downloads, no accounts, no paywalls. Open the link on desktop or mobile and jump straight into a solo match against adaptive bots or host a live peer-to-peer tabletop session with friends.

---

## Why Hexhaven?

- **Tactile 3D Modular Island**
  - Built in **Three.js** with custom modular interlocking-brick terrain hexes, harbors, settlements, cities, roads, and animated tile/token setup drops.
  - Switch effortlessly between an atmospheric angled **3D tabletop camera** and a crisp **Top-Down Overview Mode** (with your choice of terrain icons or color-coded hexes with centered number tokens).
- **Real-Time Physics 2d6 Dice Bowl**
  - Interactive dice cup & 3D physics collisions inside a dedicated tray with synchronized studio impact audio.
- **3D Tabletop Card Stage**
  - Fanned resource hands, face-down/revealed development cards, interactive card-tray hover inspection, animated bank/player card flights, and Longest Trade Route / Largest Knight Power award transfers.
- **Live Trading & Negotiation**
  - Negotiate live offers with opponents or bots via a 15-second response countdown, scaled multi-card trade fans, and instant harbor/maritime bank swaps (`4:1`, `3:1`, `2:1`).
- **Solo AI & Serverless P2P Multiplayer**
  - **4 AI Bot Tiers** (`Easy`, `Medium`, `Hard`, `Pro`) featuring tactical vertex scoring, robber targeting, development card timing, and realistic staggered trade responses.
  - **Serverless Peer-to-Peer Online Rooms** — create a room with a shareable code or join a public lobby, complete with turn-undo voting, disconnect handling, and background-tab resilience.
- **Atmosphere & Audio**
  - Tactile real-brick build snaps, loudness-normalized tabletop dice/card foley, and crafted musical cues.
  - **28-track shuffled medieval & folk soundtrack** hidden cleanly inside Settings (`M` to mute, `Shift + ← / →` or keyboard media keys to skip tracks).
- **Polished Controls & Accessibility**
  - Works on desktop, laptop, and mobile viewports; supports **UI Scale Calibration (50%–200%)**, colorblind palettes, export/import save snapshots, and **6 languages** (`English`, `Deutsch`, `Español`, `Français`, `Português`, `Italiano`).

---

## Planned Expansions

Hexhaven's modular board & perimeter architecture is actively being expanded for future updates:

- **Sea & Archipelago Expansions** — larger multi-island maps, coastal shipping lanes, and variable-shape modular border frames (`src/scaffoldBorderPlanner.js`).
- **Scenario & Custom Map Variants** — richer exploration setups, dynamic tile/harbor layouts, and new strategic victory conditions.

---

## Quick Controls

| Shortcut | Action |
| --- | --- |
| `Space` | Roll dice when active |
| `1` – `6` | Quick-select Road / Settlement / City / Dev Card / Trade / End Turn |
| `Arrow Keys` + `Enter` | Navigate & confirm valid board placements |
| `F` | Toggle fullscreen |
| `M` | Toggle background music on/off |
| `Shift + ←` / `Shift + →` (or media keys) | Previous / restart (>5s) / next music track |

---

## Local Development

```bash
# Install dependencies
npm install

# Start the local Vite dev server
npm run dev

# Build the production bundle into dist/
npm run build

# Run the automated game-engine & bot-simulation test suite
node scripts/test_game_engine.mjs
```

### Project Structure

- `index.html` — Application shell, match setup, settings modal, and responsive HUD overlays
- `src/` — Game engine (`gameEngine.js`), bot AI (`botAI.js`), P2P networking & sync (`net.js`, `mpSync.js`), Three.js island & 3D card stage (`main.js`, `cardStage.js`), 2d6 physics (`dicePhysics.js`), Web Audio sound & music engine (`sound.js`), modular border/harbor planner (`scaffoldBorderPlanner.js`), and translations (`i18n.js`)
- `public/assets/` — Optimized GLB 3D models, environment textures, normalized SFX, and 28 soundtrack tracks
- `public/data/` — Pre-calibrated hex/vertex/edge coordinates (`board_slots.json`), card stage slots (`card_slots.json`), and border metadata (`scaffolding_meta.json`)
- `scripts/` — Simulation test suite (`test_game_engine.mjs`) and offline asset-pipeline utilities

---

## Credits & Audio Attribution

- **Sound Effects:** Custom physical recordings & CC0 tabletop dice/card samples from [Kenney](https://kenney.nl/)
- **Soundtrack:** Curated royalty-free medieval & folk tracks sourced from [OpenGameArt.org](https://opengameart.org/) and [Incompetech](https://incompetech.com/)

---

## Disclaimer

Hexhaven is an independent, non-commercial hobby project created purely for fun, with no monetization or revenue. It is not affiliated with, endorsed by, sponsored by, or associated with any tabletop board game publisher or interlocking-brick trademark holders.
