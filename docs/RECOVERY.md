# Save and recover a game

In Settings → **Save / restore game**, the host can export the complete game as Base64, copy it, or download a text file. The latest host game is also saved locally after state changes. Saves include private resource hands, development cards, board placement, founding progress, robber/discard phases, scores and logs. They do not include an in-flight trade offer or dice animation.

To restore, paste the Base64 or upload the export file, choose the host's saved color, and click **Restore into a new room**. **Load last locally saved host game** loads the last automatic backup into the same form. A new room code appears on the host's board. Share it with the other players. Each arriving player appears in the host's recovery panel; select their original color and assign the seat. No game resources or cards are reset. The host can also assign an original bot's seat to a person.

For an ordinary connection loss, a random seat credential is kept in the guest browser's localStorage. The last room code is prefilled after reloading. A disconnected human has a 60-second grace period before a bot takes over, and the same credential reclaims the seat afterward. If the host tab is closed, restore its local save or an exported file and distribute the new room code.

## Export from the older version

On the **host's still-open game tab**, open Chrome or Edge DevTools → Console, choose the main page context, then paste the contents of [`scripts/export-legacy-console.js`](../scripts/export-legacy-console.js). It uses the console-only `queryObjects` helper to locate the existing controller even in the minified production bundle, and `copy` to put the Base64 save on the clipboard. It leaves the running game untouched. Paste that export into the new version's restore form. This helper needs the live game; it cannot recover state after the old host tab has closed.

## Network configuration

The app pins Trystero 0.26.0, using its updated default Nostr relays, reconnection fixes and relay backoff. The protocol is isolated from older Hexhaven clients with a versioned app ID, so everyone in a room must use the same release. Failed signaling initialization is reported instead of silently turning an online room into a same-browser-only session. `npm run dev` on localhost uses BroadcastChannel for repeatable multi-tab testing.

PokerChipApp's PeerJS transport was reviewed as a reference: its useful patterns are persistent identities, host-authoritative state, JOIN retries, visibility-based recovery and heartbeat/reconnect handling. Switching signaling providers alone cannot guarantee connectivity through cellular or restrictive NATs. A deployment can configure its own signaling endpoints and TURN infrastructure; public community relays have no uptime guarantee.
