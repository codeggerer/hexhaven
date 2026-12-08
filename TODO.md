# Gameplay and accessibility improvements

- [x] Resource hover names and harbor rate labels
- [x] Scrollable settings at high scale; scale step buttons
- [x] Generic board game / interlocking brick disclaimer in all languages
- [x] Larger build cost icons; measured UI/chip contrast and a repeatable WCAG contrast review
- [x] Muted translucent board overview; distinguish coast from blue player
- [x] Chronological complete log with turn labels and map hover highlights
- [x] Prominent pending robber action notice
- [x] Trade give/want labels, hand guidance, explicit quantity controls
- [x] Keyboard shortcuts for dice, building, trades and dismissal
- [x] Cancel and replace pending trade offers
- [x] Quick trade by clicking hand cards
- [x] Roads may extend through opponents' buildings
- [x] Public VP plus unknown hidden VP indication
- [x] Dice authority and cup interaction synchronization
- [x] Simultaneous multiplayer discards
- [x] Persistent authenticated guest rejoin
- [x] Review relay failures and reduce discovery churn
- [x] Restore sandbox entry point only in Vite development mode
- [x] Engine regression tests, production build, browser verification
- [x] Regular commits and upstream pull request: https://github.com/codeggerer/hexhaven/pull/1
- [x] Small resource symbols in overview mode
- [x] Host Base64 export and old-version DevTools export snippet
- [x] Paste/file import, local host autosave and seat assignment for restored rooms
- [x] Disconnect grace period before bot takeover
- [x] Center the sandbox camera without treating its vertical tool rail as a bottom dock
- [x] Upright, enlarged harbor labels outside the harbor models
- [x] Real WebRTC by default on localhost; opt-in BroadcastChannel testing

## Follow-up audit

Detailed mapping of every pasted request: [request audit](docs/REQUEST_AUDIT.md).

- [x] Add the previously missed action-panel trade icon
- [x] Remove button styling from proposal arrows as well as composer arrows
- [x] Keep decrement controls neutral on hover
- [x] Link the networking reference to [PokerChips](https://github.com/RythenGlyth/PokerChips)
- [x] Add verified export/download and upstream legacy-save compatibility coverage
- [x] WCAG contrast review across UI flows, component states and 3D labels (see docs/CONTRAST_AUDIT.md)
- [x] Line/circle/rectangle replacements for 3D playing pieces in overview
- [x] Multiple simultaneously pending offers with independent timers, responses and cancellation
- [x] Full keyboard placement/navigation of the 3D board

- [x] Restored-room host control: wait indefinitely or make remaining players bots

- [x] Host rule for full history versus current/previous-round history, including guest snapshot filtering
- [x] Keyboard quantity selection for trading/discards and focus retention in blocking dialogs
- [x] Reproducible browser and contrast regression commands

- [x] Show board navigation hints only after keyboard use; hide hints/markers on pointer input

- [x] Home-page guest reconnect, separate offline resume and same-room host recovery with saved seat credentials; visible online room codes, including public matches.
