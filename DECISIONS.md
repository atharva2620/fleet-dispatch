# Decisions

## Console shell for Pune

The signed-in web app keeps the console header, collapsible sidebar, settings, shared components, and loading skeletons. Phase 1 and Phase 2 live in that shell. The operating city is Pune. The India-wide 24-city board is not part of the running console. The running app is `web/`. The older root Next console is not part of this tree.

Header search is the desk finder. Focus or `/` opens recent items and page jumps. Typing groups orders, drivers, places, and pages. An exact `PN-` code opens that order. The account menu shows the signed-in person, desk, and username, then Settings and Log out.


## Demo deadlines stay current

Demo order deadlines are stored as offsets from seed time. A desk that stays up overnight would otherwise show every open order as late. Backend startup rewrites open demo deadlines from those offsets. Two orders, `PN-2105` and `PN-2110`, keep negative offsets so the late queue is not empty. A newly created order keeps the deadline the dispatcher entered.

## One Compose start

`docker compose up` starts PostGIS, the backend, the web app, and the simulator. That keeps the reviewer path to one command.

## Signed cookie sessions

Passwords use scrypt. The session is an HMAC-signed HttpOnly cookie. The browser opens the live socket with a short-lived ticket so socket authorization can be short-lived and separate from the main session.

## Road graph from OpenStreetMap

The simulator walks a Pune major-road graph extracted from OpenStreetMap. Drivers stay on that graph. A drop skips the ping. A bad reading offsets the point and marks quality low.

## Assignment lock

An assign succeeds only when the order is `created` and the driver has no `offered` or `accepted` assignment. The database unique indexes are the lock. The losing request gets 409.

## Free map tiles

The dispatcher map uses Leaflet and OpenStreetMap tiles. No paid map service is required.

## Live fact pack

Copilot answers and driver suggestions read one PostGIS fact pack of drivers, orders, zones, ETAs, and deadlines. An answer may cite only ids from that pack. If a needed row is missing, the copilot returns `unknown`.

## Local reasoning, grounded answers

Options considered:

- **A language model answers directly.** It handles any wording. It also needs a paid or rate-limited key, adds seconds per question, and can invent orders or reasons.
- **A language model writes SQL.** It is flexible, but a wrong query returns a confident wrong answer.
- **Local rules compute the answer from live rows.** This is the choice. It runs without a key, gives the same result for the same data, and can be tested. The cost is that unusual wording can still be missed.

Copilot resolves the driver, order and zone in a question, then calculates the answer from PostGIS rows, the audit log, events, voice notes and recent GPS positions. Conditions such as distance, GPS quality, value, status and time left combine freely. The previous answer's driver, order and list are kept for follow-ups. A question no rule recognizes is matched to the closest example. If a model key is set, the model may only reword that question. It never supplies a fact.

Arrival chances and shortages are estimates and say so. They use distance, deadlines and the last hour of orders, and are not calibrated on past deliveries. Data the desk does not store, such as fuel, ratings or cancellation reasons, is reported as not recorded.

Assignment requests return a proposal. The offer uses the normal assign endpoint and lock, after the dispatcher confirms.

## Dispatcher confirms assignment

Suggestions rank the top three eligible drivers and also show the nearest eligible driver. The order stays `created` until the dispatcher confirms.

## Voice notes

Browser recording and file upload both produce mono 16 kHz PCM. Local Whisper Tiny English transcribes audio and a deterministic parser extracts incident type, known Pune places and delay phrases. Typed fallback uses the same parser. Accents, unfamiliar place names, ambiguous durations and negations can still be misread. The inbox preserves the original transcript for review. Audio is only retained for dispatcher playback if the driver opts in. Demo attachments stay in PostgreSQL until the data is removed.

A report ID prevents duplicate submissions of the same draft. Separate reports add their stated delays. An accepted job is identified before transcription and checked again when updating. An explicit area-wide warning can also reach accepted pickups in the named zone. A single transaction saves the report, prior and revised ETA minutes and order events. Review is shared between dispatchers and does not change delivery estimates. The inbox polls at three-second intervals.

## Backend image

The backend image uses Node on Debian so the local transcription runtime can load. Alpine could not load that native library.

## Offline driver queue

A per-vehicle FIFO persists before transmission. Overlapping flushes share a promise and use Web Locks where available. After each response the client re-reads storage and removes just the acknowledged item, preserving writes made in flight. A network failure keeps the queue. A permanent rejection is shown to the driver. Each request carries the expected vehicle ID to prevent replay against a different binding. Browser storage has quota limits. Use one driver profile per device.


## Live point follows the newest sequence

Unique pings are stored in `driver_pings`, including older sequences. Duplicate sequences are ignored. `driver_live` updates only when the incoming sequence is newer than the current live sequence. A delayed reconnect therefore cannot move the live point backward.

## Dispatcher reconnect cursor

Order and assignment writers serialize sequence allocation with a Postgres transaction advisory lock. GPS writes bypass that lock. The dashboard consumes pages of 100 in ascending order and persists only a fully read cursor. Using the maximum event ID from a separate query could skip the second page or a concurrent write. A partial index keeps GPS traffic out of these lookups.


## Zone coverage

The six Pune zone polygons tile the simulated road graph. Drivers or open pickups outside those polygons are counted in an Outside zones row so the zone totals still match the live fleet.

## Measured driver limit

The isolated feed test on 28 December 2026 passed at 999 drivers with a 1,154 ms maximum. The next step, 1,000, failed because driver ids are three digits. Every sample through 999 arrived under the two-second threshold on that run. Sequential database statements per ping can still build a backlog when batches overlap. The timings alone do not isolate the bottleneck. A future improvement would batch the PostGIS writes and measure queue time separately. Browser capacity, the three-digit identifier limit and WebSocket delay are different constraints.


## Dispatch model and evaluation

A small linear regression estimates pickup distance from east-west, north-south, diagonal and radial displacement. Training uses 8,000 pairs from the bundled Pune graph, seed 7041. From backend, run `npm run build && node scripts/train.mjs && npm run build`. The committed weights keep startup independent of training. A routing query for each candidate would provide more precise distances at a higher per-request cost.

The model supplies road distance and pickup time to a score with explicit zone, freshness, quality and deadline terms. The dispatcher makes the final choice. The replay uses the same prediction and score functions, spherical candidate distances for the baseline, approximate zone boundaries and a fixed fleet. It removes each selected driver before ranking the next order. The earlier heuristic scored 24/30 and 191.789 km on this replay. The learned version improved both outcomes but still lost to nearest.

## Public pages, mobile and Copilot

Separate landing, sign-in and registration routes keep public pages independent of account settings. The browser derives the socket host from the page so a phone connects to the laptop. The web proxy returns the configured public socket port with its ticket. Use a trusted demo LAN. System font fallbacks avoid build-time font downloads. Copilot separates the latest facts from point-in-time answers. Rules work offline from external model services but cover limited questions. Checking cited IDs alone cannot validate every factual claim in generated prose.

## Concurrency and measurement

Row locks serialize conflicting assignments and the busy check includes seeded active jobs. A unique index remains the final guard. A conditional PostGIS upsert determines which GPS message can be broadcast. A marker ignores earlier sequences and cancels superseded movement. The latency probe matches the injected sequence to its first animation update, excluding the remaining interpolation time.

## Operator feedback

The inbox reads the 40 most recent desk events, suppresses mirrored assignment status changes, and adds unresolved deadlines and signal alerts. Per-account read IDs stay in browser storage, so another device has independent unread counts. Polling every four seconds reuses the existing API but can miss older items during a burst. Events remains the historical record.

Native dialogs handle focus, Escape and inert background controls. Sending offers and confirming delivery have consequences outside the current screen. Accept stays immediate to preserve the 30-second window. Copilot links into Orders for confirmation instead of dispatching silently.

The new-order form runs in a modal to keep the dispatcher’s current screen intact on cancellation. A retry with unchanged fields reuses the order key. Driver incident reports require consent before sending because they can change delivery ETAs. The inbox also includes the latest 20 voice-note records filtered to incidents and delays. Stars are local flags, not a permanent alert archive. Copilot stores up to 40 messages per username in session storage for tab-local history. The application clears this history on explicit sign-out.

## Routing and operational risk

The web client loads a copy of the simulator’s OpenStreetMap graph on demand. A queue-based shortest-path search uses road lengths and a connected component. Endpoints are snapped within roughly 1.6 km. The blue plan refreshes every 15 seconds. It is an estimate on an undirected graph without traffic or turn restrictions. The seeded simulator continues independently. Risk means that snapshot time plus ETA exceeds the deadline while the job is still on time. Trend lines use up to five minutes of snapshots from the open dashboard.

## Order invariants

A PostgreSQL sequence allocates display codes above the demo range. Counting rows caused duplicate codes on concurrent inserts. Gaps in the sequence are acceptable. Pickup requires an accepted offer. Both dispatcher and driver status changes lock the order and update the assignment ledger, order and events in one transaction. A completion retry is idempotent.
