# Save and recover a game

In Settings → **Save / restore game**, the host can export the complete game as Base64, copy it, or download a text file. The latest host game is also saved locally after state changes. Explicit exports include a SHA-256 checksum, which import verifies before replacing the game; earlier saves without a checksum remain supported. Saves include private resource hands, development cards, board placement, founding progress, robber/discard phases, scores and logs. They do not include an in-flight trade offer or dice animation.

To restore, paste the Base64 or upload the export file, choose the host's saved color, and click **Restore into a new room**. **Load last locally saved host game** loads the last automatic backup into the same form. A new room code appears on the host's board. Share it with the other players. Each arriving player appears in the host's recovery panel; select their original color and assign the seat. Restored rooms default to **Wait for guests**, with no automatic bot takeover. In the recovery panel, choose **Make remaining players bots** to continue, or switch back to **Wait for guests** to pause those absent human seats again. Connected guests and original bot seats are unaffected. Returning guests can still reclaim a seat after a bot has played it. No game resources or cards are reset. The host can also assign an original bot's seat to a person.

The home page offers saved-session buttons:

- **Reconnect to room …** rejoins the last guest room using the browser's saved seat credential. This also works for matches found through **Join Random**; the room code is stored automatically. During online games, every player's utility controls show **Room … · Copy**.
- **Resume offline game** restores the latest solo/hotseat game locally, including its original human/bot seats, without starting networking. Offline and hosted games have separate automatic saves.
- **Resume hosting room …** restores the host's automatic save, reopens the original room code, and restores guest seat credentials. Returning guests can use their own reconnect buttons to reclaim their colors automatically. The host defaults to waiting indefinitely for absent players and can choose bot takeover.

For an ordinary guest connection loss while the page stays open, reconnection retries automatically with backoff. Reloaded pages offer the button instead. A disconnected human normally has a 60-second grace period before a bot takes over; the same credential reclaims the seat afterward.

These buttons depend on localStorage in the same browser profile and site origin. Host recovery requires the saved host browser; there is no automatic election of another guest as host. Only reopen the host session after the original host tab has closed. A crash can lose changes since the latest autosave (normally debounced by 250 ms; page exit also saves). Portable exports and older saves still use the manual **Restore into a new room** workflow and host color assignment described above. Existing saves from before these session buttons remain accessible through **Load last locally saved host game**.

## Export from the older version

On the **host's still-open game tab**, open Chrome or Edge DevTools → Console and choose the main page context. The old bundle does not expose its game controller globally. Chrome's console-only `queryObjects` displays an array but returns `undefined`, so use these steps:

1. Run `queryObjects(Function)`. Right-click the resulting array and choose **Store as global variable**. Chrome normally names it `temp1`.
2. Run this command (replace `temp1` if Chrome chose a different name):

   ```js
   queryObjects(temp1.find(fn => fn.prototype &&
     typeof fn.prototype._mpBroadcastGameState === 'function' &&
     typeof fn.prototype._executePhysicsRoll === 'function'))
   ```

   Right-click the resulting controller array → **Store as global variable**. Chrome normally names it `temp2`. If it chose another name, run `globalThis.hexhavenControllers = YOUR_VARIABLE`.
3. Paste the contents of [`scripts/export-legacy-console.js`](../scripts/export-legacy-console.js). The revised helper requests a text-file download, adds a SHA-256 checksum, verifies the Base64 round trip, and copies the save to the clipboard. Check that the file exists in your Downloads folder, then paste or upload it into the new version's restore form. If you already exported with the earlier clipboard-only helper, that save remains supported.

This works with the minified production bundle because its prototype method names are preserved. It leaves the running game untouched. The helper needs the live game; it cannot recover state after the old host tab has closed.

## Network configuration

The app pins Trystero 0.26.0, using its updated default Nostr relays, reconnection fixes and relay backoff. The protocol is isolated from older Hexhaven clients with a versioned app ID, so everyone in a room must use the same release. Failed signaling initialization is reported instead of silently turning an online room into a same-browser-only session. Development and production both default to WebRTC, including localhost, so separate browsers can connect. For repeatable same-browser multi-tab tests only, development URLs can explicitly opt into `?transport=local` to use BroadcastChannel; that transport does not cross browser profiles.

[PokerChips](https://github.com/RythenGlyth/PokerChips)' PeerJS transport was reviewed as a reference: its useful patterns are persistent identities, host-authoritative state, JOIN retries, visibility-based recovery and heartbeat/reconnect handling. Switching signaling providers alone cannot guarantee connectivity through cellular or restrictive NATs. A deployment can configure its own signaling endpoints and TURN infrastructure; public community relays have no uptime guarantee.

The transport now checks application heartbeats every 5 seconds, retries guest reconnection with bounded backoff, and retries immediately on network-online or tab-visible events. A fresh host snapshot repairs board visuals missed during sleep. See [`.env.example`](../.env.example) for optional `VITE_SIGNALING_RELAYS` and `VITE_WEBRTC_ICE_SERVERS` deployment settings; these can point to controlled relays and TURN servers instead of relying entirely on community infrastructure.

## Keyboard shortcuts

Space rolls dice; 1/2/3 select road/settlement/city; 4 buys a development card; T opens trade; E ends the turn; Enter confirms a complete discard. In incoming trades, A accepts and D declines. Escape closes settings, saves or the active trade. Shortcuts respect text inputs, open dialogs and disabled actions. Focus the board or use a build shortcut, then use arrow keys to navigate legal positions, Home/End to jump, Enter to place, and Escape to leave the board. In the dev sandbox, 0–4 select inspect/road/settlement/city/robber.

## Public history rule

The host can enable **Full action history** in setup or settings. Turning it off limits the log to the current and previous round. The rule is applied to guest snapshots as well as the visible panel. Hosts retain the complete state in their own backups. As with any public information already seen during a game, changing the rule cannot erase players’ memories or previously saved copies.

## Multiple trade offers

**New offer** opens another composer without cancelling existing offers. Use the offer selector to switch between up to eight pending offers. Each has its own recipients, responses, expiry and cancellation. Accepting an offer rechecks the hands on the host; an overlapping offer cannot spend the same resources twice. You can also use the give/want quantity buttons with Tab and Enter/Space instead of selecting the 3D hand.

## Contrast verification

Core muted text (`#c1cede`) against the lightest standard surface (`#384b64`) has a 5.58:1 contrast ratio. Opaque panels preserve predictable contrast over the board. Chip artwork keeps the original numbers and pips, with dark red ink (`#821410`) against warm paper (`#fff2cf`), a 9.17:1 texture-color ratio. Neutral chip ink reaches 16.02:1. Number-chip printing now uses an unlit material to preserve these source colors under scene lighting. Distance, antialiasing and perspective still affect readability. See [the contrast review](CONTRAST_AUDIT.md) for broader UI coverage and repeatable checks; this is not a claim of whole-app WCAG conformance.

## Validation for this change

- `npm test`: existing engine/bot simulations plus road continuation, concurrent discard validation, complete history, private-card redaction, credential rejoin, Unicode Base64 round trips, legacy array-map imports and transport configuration checks.
- `npm run build`: production bundle generated successfully; Vite retains its existing large-chunk advisory.
- Chromium integration: simultaneous human discard prompts, guest-first discard, page reload and complete seat/board restoration.
- Chromium recovery integration: old-console controller discovery, Base64 import into a new room, host seat reassignment, local host autosave and settings scrolling at 200%.
- Production preview: no sandbox entry point or developer application hook.
- Live Nostr/WebRTC signaling: two disposable peers exchanged an authoritative state over the real pinned transport on localhost. This does not establish reliability on every NAT or cellular network.
- Dice simulation: independent engines with different prior cup interactions produced matching seeded results and identical final host snapshots.

## Before closing the old host tab

Do not rely only on a clipboard value. Keep a downloaded save outside the browser, import it in the new version, and compare the board, player hands/development cards and current turn/phase. Confirm returning players can reclaim their seats. Only then close the old host tab. A successful checksum check establishes that the saved payload has not changed; it cannot guarantee correctness of every game state or network connection.

For the implementation status of every original suggestion, see [the request audit](REQUEST_AUDIT.md). The follow-up implementation now includes symbolic overview pieces, board keyboard placement, concurrent offers, the host history rule and a broader contrast review.

The remaining feature work has reproducible checks: `npm run test:browser` covers keyboard-only board placement, trade/discard quantities, modal focus, concurrent offers initiated by hosts and guests, history-rule synchronization and verified recovery. `npm run test:contrast` covers the UI state matrix documented in [CONTRAST_AUDIT.md](CONTRAST_AUDIT.md).
