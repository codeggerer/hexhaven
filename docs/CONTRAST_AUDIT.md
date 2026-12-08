# Contrast review

The requested contrast review covers the main HTML interface states, custom controls and board labels. It does not certify every possible game arrangement or whole-app WCAG conformance.

## Criteria

The checks use WCAG 2.2 AA: ordinary text requires 4.5:1; large text requires 3:1. Meaningful control boundaries, state cues and graphics require 3:1. Inactive controls have an exception. See W3C’s [text contrast explanation](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum) and [non-text contrast explanation](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast).

## Repeatable checks

```sh
npm run test:contrast
npm run test:browser
```

The contrast command starts a temporary Vite dev server and uses Playwright with axe’s `color-contrast` rule. See [Playwright’s accessibility testing documentation](https://playwright.dev/docs/accessibility-testing). It writes a JSON report to the system temporary directory (`hexhaven-contrast-audit.json`). Set `CONTRAST_REPORT` to choose another output path. `CHROMIUM_PATH` selects the browser executable; `BASE_URL` uses an existing dev server.

The audit includes:

| Area | States covered |
| --- | --- |
| Setup | Home, solo setup, online setup/error, host lobby |
| Settings | All six languages, 100%/200% scale, narrow viewport, save/restore dialog |
| Trading | Composer, decrement hover, increment focus, pending offers |
| Game | HUD, full history, robber action reminder, overview |
| Scenarios | Trade, development-card picks, knights, road building, monopoly, resource gains, both discard perspectives, stealing, development hands, purchases and both awards |
| Results | Winning/losing views and all four statistics tabs |

Blocking-dialog content is checked while that dialog is active; obscured background views are checked in their own states. The scanner records the number of assessed nodes so an empty overlay cannot silently count as coverage.

Axe flags icon-only glyphs and overlapping layers as needing review. Those entries receive a separate computed-color check: foreground colors are composited over their opaque CSS surfaces, with font-size thresholds and opacity included. The report retains the original axe findings and these supplemental measurements. Unknown image/scene backgrounds are reported as unresolved rather than accepted. The command fails on automatic violations, supplemental color-pair failures or runtime errors.

## Recorded result

The final run assessed **46 UI states** with **zero axe contrast violations**, **zero runtime errors**, **zero failing supplemental color pairs** and **zero unresolved color pairs**. Axe returned 382 overlapping-layer/icon/short-text review entries; the report retains them alongside their computed-color measurements instead of discarding them. The lowest supplemental ordinary-text ratio was 4.76:1, above 4.5:1. Every state contained assessed nodes.

## Changes from the review

- Opaque panel surfaces keep text contrast stable over water and terrain.
- Player names in trade responses use readable neutral text, with ownership shown by the adjacent color swatch.
- Sandbox selectors, error text and empty-tray counts are brighter.
- Selected segmented controls use explicit surfaces instead of a sliding pseudo-element that obscured contrast assessment.
- Custom input boundaries and checked toggles have stronger borders; focus rings remain visible.
- Long translated settings descriptions wrap without overlapping their controls.
- Chip printing retains the original artwork, with dark ink on warm paper and an unlit material. Dark red ink/paper is 9.17:1; neutral ink/paper is 16.02:1.
- Symbolic roads and buildings have light and dark outlines, so both dark and light player colors remain distinguishable from the board.

Perspective, scale, antialiasing, decorative textures and arbitrary camera zoom remain visual-review concerns. The unlit chip printing, high-contrast marker outlines, keyboard focus marker and ability to reset the camera address the game’s important board cues without treating decorative scene detail as text.
