# Design decisions

This document covers the main technical decisions in the Live Fleet Dispatch Console, the realistic options for each, and the trade-offs I accepted. Method and full measurements are in [README.md](README.md) and the [verification notes](verification/RESULTS.md).

## Goals and constraints

**Priorities, in order**

1. **Correct:** two dispatchers can never both assign one driver, and no order event is lost.
2. **Live:** a GPS update reaches the map within 2 seconds.
3. **Trustworthy:** AI output is based on recorded data, and a person makes the final decision.
4. **Easy to verify:** one command starts the system on a laptop, using free tools and no API key.

**Outside this version:** several backend instances, live traffic and payment processing.

## Summary

| Decision | Choice | Main trade-off | Evidence |
|---|---|---|---|
| Assignment safety | Row locks plus unique indexes in PostgreSQL | Conflicting requests wait briefly | 20 simultaneous requests: 1 success, 19 conflicts |
| Live transport | WebSockets | Broadcast is limited to one backend process | 854 ms median, 905 ms maximum with 50 drivers |
| Location storage | PostGIS, with separate history and live tables | Several database writes per GPS update | 999 drivers passed the 2-second limit |
| Reconnection | Ordered event log with a saved position | Order event writes are serialized | 105 events recovered, no duplicates |
| Offline driver | Queue saved on the device before sending | Limited by browser storage | GPS, pickup and delivery synced in order |
| Copilot | Rules calculate answers from live rows | Unusual wording can be missed | Repeatable answers, covered by local tests |
| Dispatch suggestions | Small learned distance model plus visible scoring | One job at a time, not a global optimum | 25 of 30 on time, nearest driver 26 of 30 |
| Map | Leaflet with OpenStreetMap | Less suited to thousands of moving markers | Latency measured with 50 moving drivers |

## 1. Assignment safety

**Problem.** Two dispatchers can both read "driver is free" before either one writes. Checking and then inserting is not safe.

| Option | Benefit | Cost |
|---|---|---|
| Lock in application memory | Simple and fast | Fails with a second backend process or after a restart |
| Distributed lock, such as Redis | Works across processes | Another service to run, and lock expiry can still allow a double assignment |
| Serializable transactions | Strong general guarantee | Every caller needs retry logic |
| **Row locks plus unique indexes** | The database enforces the rule for every writer | Conflicting requests wait for the lock |

**Decision.** The transaction locks the order, then the driver, always in that sequence. It then checks that the driver has no active job. Partial unique indexes allow one active assignment per driver and one per order, even if the application check is wrong. The losing request gets HTTP 409 and an audit record. An idempotency key makes a repeated request return the original assignment.

**Trade-off accepted.** Requests for the same driver are handled one after another. Assignments for different drivers wait only for the short event write described in section 4. Correctness matters more than speed here.

**Revisit when** one driver can carry several orders. The rule would then become a capacity check.

## 2. Live transport

**Problem.** Every GPS update must reach open dispatcher screens within 2 seconds.

| Option | Benefit | Cost |
|---|---|---|
| Polling | Simplest to run | Wasted requests, and delay depends on the interval |
| Server-Sent Events | Simple one-way stream with automatic reconnect | One direction only |
| MQTT with Mosquitto | Built for devices on unreliable networks | A broker to run, secure and monitor |
| **WebSockets** | Low delay, and no extra service | Reconnect and recovery must be built |

**Decision.** GPS arrives over HTTP, is stored, and is then broadcast over WebSockets. The browser opens the socket with a short-lived ticket, so the main session is never placed in the URL.

**Trade-off accepted.** Broadcast lives in one backend process. That is enough for this scope and keeps startup to one command.

**Revisit when** a second backend is needed. A shared message channel would then carry updates between processes. MQTT becomes the better choice if real vehicle devices connect directly.

## 3. Location storage

**Problem.** The map needs the latest position quickly. Trails need 30 minutes of history. Late updates must not move a driver backward.

| Option | Benefit | Cost |
|---|---|---|
| One history table | Single source | Finding the latest position gets more expensive as history grows |
| Redis for live, PostgreSQL for history | Very fast live reads | Two stores that can disagree |
| **PostGIS with history and live tables** | One database, spatial queries and clear ordering rules | More writes for each update |

**Decision.** `driver_pings` keeps every unique update. `driver_live` keeps one row per driver and changes only when the new sequence number is higher. The ordering rule is inside the SQL statement, so two overlapping updates cannot break it.

**Trade-off accepted.** Each GPS update makes several database statements. This is the first place I would optimize for scale.

**Revisit when** the fleet grows well beyond 1,000 drivers. The next step is batched writes, then splitting history by time.

## 4. Recovery after a lost connection

**Problem.** A dispatcher who reconnects must see every missed order event once.

| Option | Benefit | Cost |
|---|---|---|
| Reload the current state | Very simple | Loses what happened in between |
| Ask for events after a timestamp | Easy to understand | Two events can share a time, and clocks can differ |
| **Ask for events after a sequence number** | Exact order and simple to resume | Numbers can become visible out of order without extra care |

**Decision.** Order and assignment events use a sequence number. A database number alone is not enough: a later number can commit first, and a reader could skip the earlier one. A PostgreSQL advisory lock therefore keeps these events in commit order. GPS updates skip this lock because they are far more frequent. The client moves its saved position only after it has read a full page.

**Trade-off accepted.** Order events are written one at a time. Their volume is low compared with GPS updates.

**Revisit when** order volume makes that lock a measurable delay. Events could then be ordered per zone or per order.

## 5. Offline driver

**Problem.** A driver can lose signal after collecting a package. Updates must survive a refresh and arrive in order.

| Option | Benefit | Cost |
|---|---|---|
| Retry from memory | Simple | A refresh loses the updates |
| Service worker with background sync | Can sync while the page is closed | Browser support varies, and it is harder to test |
| **Saved queue on the device** | Survives a refresh and is easy to inspect | Limited space, and the app must be open to sync |

**Decision.** A per-vehicle FIFO persists before transmission. Overlapping flushes share a promise and use Web Locks where available. After each response the client re-reads storage and removes just the acknowledged item, preserving writes made in flight. A network failure keeps the queue. A permanent rejection is shown to the driver. Each request carries the expected vehicle ID to prevent replay against a different binding. Browser storage has quota limits. Use one driver profile per device.

**Revisit when** drivers need photos or long trips offline. IndexedDB would then replace local storage.

## 6. Grounded Copilot

**Problem.** A dispatcher may act on an answer straight away. A confident wrong answer is worse than "not recorded".

| Option | Benefit | Cost |
|---|---|---|
| Language model answers directly | Handles any wording | Needs a key, adds delay, and can invent orders or reasons |
| Language model writes SQL | Flexible questions | A wrong query gives a confident wrong answer |
| **Rules calculate from live rows** | Repeatable, testable and works without a key | Unusual wording can be missed |

**Decision.** Copilot finds the driver, order and zone in a question, then calculates the answer from PostGIS rows, the audit log, events, voice notes and recent GPS positions. Conditions such as distance, GPS quality, value, status and time left combine freely. The previous answer's driver, order and list are kept for follow-ups. If a model key is set, the model may only reword a question the rules did not recognize. It never supplies a fact.

**Safeguards.** Arrival chances and shortages are labelled as estimates. They are not calibrated on past deliveries. Data the desk does not store, such as fuel or ratings, is reported as not recorded. An assignment request only prepares an offer. The dispatcher must confirm it, and it then goes through the same lock as any other assignment.

**Revisit when** logs show which questions are missed. A model could then choose from the same tested calculations, while the facts still come from the database.

## 7. Dispatch suggestions

**Problem.** The nearest driver in a straight line is not always the best choice. A suggestion must also be easy for a dispatcher to question.

| Option | Benefit | Cost |
|---|---|---|
| Nearest driver | Fast, clear and a strong baseline | Ignores roads, deadlines and GPS quality |
| Language model ranks drivers | Fluent reasons | Results vary, and the reason may not match the ranking |
| Match all orders together | Can improve the whole fleet | More complex, and changes as each new order arrives |
| **Learned road distance plus visible scoring** | Fast, repeatable, and each reason comes from the score | Weights need tuning across many scenarios |

**Decision.** A small linear regression estimates road distance. It is trained on 8,000 pairs from the Pune road graph with a separate seed, 7041. The score combines that distance with zone, position freshness, GPS quality and deadline. Busy and paused drivers are removed first. The nearest driver is always shown beside the top three.

**Result.** On the same 30 orders, the suggestions delivered 25 on time over 190.609 km. Nearest driver delivered 26 over 177.475 km. The learned distance improved on my earlier scoring, which delivered 24 over 191.789 km. The remaining gap comes from the score favouring local coverage and fresh GPS, while this replay rewards only travel time. One seed cannot establish a general winner.

**What I did with that result.** I kept the baseline visible and left the final choice with the dispatcher. I would not automate dispatch on this evidence.

**Revisit with** many training and test seeds, one scoring term removed at a time, and a comparison with matching all orders together.

## 8. Map

| Option | Benefit | Cost |
|---|---|---|
| Google Maps | Rich data and live traffic | Requires a billing account, which breaks the free-tools rule |
| MapLibre | Smooth vector maps and strong at high marker counts | More setup, and its main strengths need a vector tile source |
| **Leaflet with OpenStreetMap** | Small, familiar and quick to verify | Each marker is a page element, which limits very large fleets |

**Decision.** Leaflet handles 50 moving drivers well. Each marker moves over 800 ms, ignores older sequence numbers, and cancels a movement when a newer position arrives.

**Revisit when** one screen must show many hundreds of moving drivers. MapLibre would then be the better choice.

## How I measured

- **Latency** runs from the GPS timestamp to the marker reaching its final position. Server ingest time alone would look much faster, but it is not what a dispatcher sees.
- **Scale** is the last driver count where every sampled update arrived within 2 seconds. 999 passed with a 1,154 ms maximum. 1,000 failed because driver ids have three digits. This tests the live feed, not how many markers a browser can draw. Overlapping batches of GPS writes are the likely next bottleneck, but the timings do not prove it.
- **AI against baseline** uses the same orders, seed, fleet and road graph. Only the selection rule changes.

## What I would do next

1. **Remove the three-digit id limit,** batch GPS writes, and measure queue, database and broadcast time separately.
2. **Limit the live feed by role,** so a driver's connection receives only what that driver needs.
3. **Evaluate dispatch on many scenarios** before changing any weights.
4. **Add a shared message channel,** so more than one backend can run.
5. **Compare arrival forecasts with real outcomes** once there are enough completed deliveries.

## Supporting decisions

### One Compose start

`docker compose up` starts PostGIS, the backend, the web app, and the simulator. That keeps the reviewer path to one command.

### Signed cookie sessions

Passwords use scrypt. The session is an HMAC-signed HttpOnly cookie. The browser opens the live socket with a short-lived ticket so socket authorization can be short-lived and separate from the main session.

### Road graph from OpenStreetMap

The simulator walks a Pune major-road graph extracted from OpenStreetMap. Drivers stay on that graph. A drop skips the ping. A bad reading offsets the point and marks quality low.

### Zone coverage

The six Pune zone polygons tile the simulated road graph. Drivers or open pickups outside those polygons are counted in an Outside zones row so the zone totals still match the live fleet.

### Order invariants

A PostgreSQL sequence allocates display codes above the demo range. Counting rows caused duplicate codes on concurrent inserts. Gaps in the sequence are acceptable. Pickup requires an accepted offer. Both dispatcher and driver status changes lock the order and update the assignment ledger, order and events in one transaction. A completion retry is idempotent.

### Voice notes

Browser recording and file upload both produce mono 16 kHz PCM. Local Whisper Tiny English transcribes audio and a deterministic parser extracts incident type, known Pune places and delay phrases. Typed fallback uses the same parser. Accents, unfamiliar place names, ambiguous durations and negations can still be misread. The inbox preserves the original transcript for review. Audio is only retained for dispatcher playback if the driver opts in. Demo attachments stay in PostgreSQL until the data is removed.

A report ID prevents duplicate submissions of the same draft. Separate reports add their stated delays. An accepted job is identified before transcription and checked again when updating. An explicit area-wide warning can also reach accepted pickups in the named zone. A single transaction saves the report, prior and revised ETA minutes and order events. Review is shared between dispatchers and does not change delivery estimates. The inbox polls at three-second intervals.

### Backend image

The backend image uses Node on Debian so the local transcription runtime can load. Alpine could not load that native library.

### Demo deadlines stay current

Demo order deadlines are stored as offsets from seed time. A desk that stays up overnight would otherwise show every open order as late. Backend startup rewrites open demo deadlines from those offsets. Two orders, `PN-2105` and `PN-2110`, keep negative offsets so the late queue is not empty. A newly created order keeps the deadline the dispatcher entered.

### Routing and operational risk

The web client loads a copy of the simulator’s OpenStreetMap graph on demand. A queue-based shortest-path search uses road lengths and a connected component. Endpoints are snapped within roughly 1.6 km. The blue plan refreshes every 15 seconds. It is an estimate on an undirected graph without traffic or turn restrictions. The seeded simulator continues independently. Risk means that snapshot time plus ETA exceeds the deadline while the job is still on time. Trend lines use up to five minutes of snapshots from the open dashboard.

### Operator feedback

The inbox reads the 40 most recent desk events, suppresses mirrored assignment status changes, and adds unresolved deadlines and signal alerts. Per-account read IDs stay in browser storage, so another device has independent unread counts. Polling every four seconds reuses the existing API but can miss older items during a burst. Events remains the historical record.

Native dialogs handle focus, Escape and inert background controls. Sending offers and confirming delivery have consequences outside the current screen. Accept stays immediate to preserve the 30-second window. Copilot links into Orders for confirmation instead of dispatching silently.

The new-order form runs in a modal to keep the dispatcher’s current screen intact on cancellation. A retry with unchanged fields reuses the order key. Driver incident reports require consent before sending because they can change delivery ETAs. The inbox also includes the latest 20 voice-note records filtered to incidents and delays. Stars are local flags, not a permanent alert archive. Copilot stores up to 40 messages per username in session storage for tab-local history. The application clears this history on explicit sign-out.

### Console shell for Pune

The signed-in web app keeps the console header, collapsible sidebar, settings, shared components, and loading skeletons. Phase 1 and Phase 2 live in that shell. The operating city is Pune. The India-wide 24-city board is not part of the running console. The running app is `web/`. The older root Next console is not part of this tree.

Header search is the desk finder. Focus or `/` opens recent items and page jumps. Typing groups orders, drivers, places, and pages. An exact `PN-` code opens that order. The account menu shows the signed-in person, desk, and username, then Settings and Log out.

### Public pages and phone access

Separate landing, sign-in and registration routes keep public pages independent of account settings. The browser derives the socket host from the page, so a phone on the same network connects to the laptop. System font fallbacks avoid font downloads during the build.
