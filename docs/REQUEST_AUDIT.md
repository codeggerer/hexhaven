# Request audit

Rechecked against the complete pasted request list on 2026-12-08. “Implemented” identifies code present in this branch; it is not a guarantee of correct behavior on every browser or network. The original checklist was too broad about a few optional or scoped suggestions. Those limits are explicit below.

| Request | Status and implementation |
| --- | --- |
| Resource field hover popup | Implemented: board raycasting shows localized resource names in `main.js` (`_showResourceTooltip`). |
| Settings scroll at high scale | Implemented: constrained settings height and a scrolling body retain the header/close button. Browser checked at 200%. |
| Generic brand disclaimer | Implemented in the application shell, README and all six interface languages. |
| Larger, clearer build prices | Implemented: larger cost symbols with a neutral background in `.gtool-cost`. |
| Muted/minimal overview | Implemented: terrain is replaced by flat hexes, with small resource symbols; surroundings are muted/translucent. Roads are colored lines, settlements circles, cities squares, and the robber a marked disc. Original 3D models return when overview is disabled. |
| Distinguish blue player from border | Implemented: layout blue materials are recolored independently of player materials. |
| Complete chronological history | Implemented: previous turns and repeated actions are retained, labeled by turn, scrollable and synchronized to guests. The host can choose full history or current/previous-round history before or during a match. Both displayed history and guest snapshots follow the rule; guests cannot change it. |
| General WCAG contrast check | Implemented contrast review across setup, all six settings languages, trading, game scenarios, HUD and statistics, with repeatable axe scans and supplemental computed-color checks. Chip printing is unlit to preserve ink/paper contrast. See `CONTRAST_AUDIT.md` for coverage, results and limits; this is not a claim of whole-app WCAG certification. |
| Stronger number-chip text | Implemented by modifying ink/paper contrast in the original chip texture, preserving numbers and pips. No extra number plaques. |
| Pending robber reminder | Implemented: localized pending-action banner and blinking warning symbol; reduced-motion users get a static symbol. |
| Trade give/want labels and hand instructions | Implemented in the composer, with localized text. |
| Trade quantity +/- | Implemented: separate increment/decrement controls and a passive count badge. Decrement controls now remain neutral when hovered too. |
| Keyboard navigation | Requested shortcuts implemented: Space, number row 1–4, T, E, Enter, A/D and Escape. Native controls are tabbable, blocking dialogs retain Tab focus, and trade/discard resource quantities can be selected with native keyboard buttons. The board is also tabbable: arrow keys navigate valid positions relative to the camera, Home/End select endpoints, Enter places, and Escape exits. A visible live status announces the target only during keyboard navigation. Mouse/touch focus and camera dragging do not show it; returning to pointer input hides the hint and marker. |
| Cancel trade | Implemented: proposer can cancel while an offer is pending, with cancellation synchronized to guests. |
| Quick trading from cards | Implemented by clicking a hand card, which opens the composer and selects it. Dragging cards upward is **not implemented**; clicking was the alternative requested. |
| Build through opponents' cities | Implemented in engine and sandbox placement. Foreign buildings still interrupt longest-road scoring. |
| Harbor rates | Implemented: upright enlarged 3:1 / resource-specific 2:1 markings placed outward beyond harbor decorations. |
| New offer while current is pending | Implemented: up to eight offers can remain active, each with its own deadline, recipients and responses. The offer selector and New offer button let the proposer compose another without cancelling existing offers. Acceptance revalidates resources, preventing double spending. |
| Public VP + unknown points | Implemented next to player names via public-score calculation and `VP + ?`. |
| Scale +/- buttons | Implemented in the UI-scale preview, alongside the slider. |
| Highlight log locations | Implemented for road, settlement, city and robber entries, on hover or keyboard focus. |
| Trade arrows should not resemble a button | Implemented for both composer and proposal popup; decorative arrows have no button background, border, shadow or pointer interaction. |
| Action-panel double-arrow icon | Previously missed; now implemented with a localized accessible name and tooltip. |
| Dice/cup physics mismatch | Implemented: canonical seeded initial roll conditions, cleared drag/display offsets, and authoritative final host value/pose snapshots. Independent engines with differing cup histories were tested. |
| Simultaneous discards | Implemented for online humans; hotseat is sequential. Engine and two-browser flow tested. |
| Persistent guest rejoin | Implemented: stored seat credential and last room, reconnect/wake handling, full board reconstruction and a 60-second grace period before bot takeover. Home-page buttons reconnect guests (including public matches), resume offline games without networking, and reopen locally saved host sessions with the original code and seat credentials. Portable imports use a new code. Host recovery defaults to waiting indefinitely, with controls to make remaining seats bots or resume waiting. |
| Relay failures/rate limits | Addressed with pinned Trystero 0.26.0, maintained defaults/backoff, less discovery traffic, heartbeats, retries and optional controlled relay/TURN settings. Public-network availability is **not guaranteed**. |
| Sandbox only in dev | Implemented using `import.meta.env.DEV`; production browser check confirms no entry point or developer hook. |
| Small overview resource icons | Implemented separately from chip numbers. |
| Host Base64 export | Implemented: export, copy, download and local host autosave. Explicit exports now include SHA-256 integrity data and validate their encoding. |
| Export from old DevTools | Implemented in `scripts/export-legacy-console.js`, with the two required controller-discovery steps documented. The revised helper requests a file download and copies Base64; verify that the downloaded file exists. |
| Import pasted/file exports and reassign seats | Implemented: schema/integrity validation, full state reconstruction, fresh room and explicit host seat assignment. Legacy saves without checksums remain supported. |
| Compare networking reference | Reviewed [PokerChips](https://github.com/RythenGlyth/PokerChips); its heartbeat, persistent identity and wake/retry patterns informed the changes. |
| Same-device separate-browser connection | Fixed: WebRTC is the default even on localhost. BroadcastChannel requires explicit dev-only `?transport=local`. Live signaling/state exchange tested. |
| Sandbox default camera | Fixed: vertical tool rail no longer reserves the bottom half; desktop framing fits between both side panels. Normal gameplay framing is unchanged. |
| Harbor labels obscured in normal mode | Fixed by moving labels outward beyond the harbor models. |

## Recovery confidence and safe handoff

The tests now include a save generated with the **unmodified upstream game engine**, containing six founding roads, six settlements, private hands/development cards, and an outstanding discard phase. The importer is checked against the **entire persisted state**, not just the visible board. Verified exports also reject a changed resource count and truncated Base64.

This is stronger evidence than a round trip of the new version alone, but it does not verify the user's particular running game. Keep the old host tab open until a downloaded export has been imported successfully and the board, hands, development cards, current turn/phase and returning seats have been checked. A checksum detects accidental file changes; it is not proof of game correctness or save authorship. In-flight trade offers and dice animations are not restored.
