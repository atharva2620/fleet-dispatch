# Fleet Dispatch Console

Dispatch a simulated fleet on Pune roads, take over a vehicle in a second browser profile and trace each offer through delivery. The application lives in `web/`, `backend/` and `simulator/`. No paid API or key is required. Prompt history is in [PROMPTS.md](PROMPTS.md). Design notes are in [DECISIONS.md](DECISIONS.md).

## Measured results · 28 December 2026

| Check | Result |
|---|---|
| 50 drivers, 200 completed marker updates | GPS timestamp to final interpolated position, median 854 ms and max 905 ms |
| 50 receive-to-first-motion observations | Median 9 ms and max 19 ms, excluding ingestion and network |
| Chrome send-to-marker probe, 20 GPS sequences | Median 15 ms and max 35 ms |
| Two dispatchers, 20 concurrent requests for one driver | 1 created, 19 conflicts |
| Same 30 orders, seed 2026 | Suggestions 25 on time, 190.609 km. Nearest 26 on time, 177.475 km |
| Typed and recorded incidents | One accepted job progressed from 3 to 15 to 27 minutes after separate 12-minute reports |
| Reconnection | 105 order events, no duplicates. GPS, pickup and delivery synchronized in order |
| Feed scale, five one-second batches per step | 999 passed with 1,154 ms max. 1,000 failed because driver ids stop at `drv-999` |

Measured on a Mac against a fresh Compose stack with PostGIS, the backend, the web app, and the simulator. The normal-load map measurement used Dashboard Diagnostics in Chrome. The scale probe measured ingest through one WebSocket subscriber. Its counts are sampled steps and do not establish browser capacity. The recovery script used the real queue and API with simulated storage and network state. See [verification notes](verification/RESULTS.md) for methods, commands and logs.

## Start

Docker is required.

```bash
docker compose up --build
```

Then open:

- Web: [http://127.0.0.1:3000](http://127.0.0.1:3000)
- Backend health: [http://127.0.0.1:4000/health](http://127.0.0.1:4000/health)
- Simulator status: [http://127.0.0.1:4010/status](http://127.0.0.1:4010/status)

`/health` returns HTTP 503 until the database is ready. After migrations and seed finish, it returns `{"status":"ok","database":"ok"}`. On each backend start, open demo orders get fresh deadlines from the seed offsets. `PN-2105` and `PN-2110` stay late on purpose. Delivered demo orders keep their original deadlines.

Copy `.env.example` only if you need to change the local ports or database URL. The Compose file already has those defaults.

Simulator commands, from `simulator/` after `npm ci` and `npm run build`:

```bash
npm run normal-shift
npm run ai-vs-rule
npm run scale
```

Compose already starts the normal shift. `ai-vs-rule` prints the 30-order comparison for seed 2026. `scale` raises the driver count until the first failure. Run `scale` only on a disposable stack.

Copilot runs a local intent classifier and formats answers from current PostGIS data. A free-tier compatible model can optionally reword a question the local rules do not recognize. It never supplies facts. Leave API variables empty for the default local path. Whisper downloads its free English model weights on first recording. Map tiles also need internet access. Use the typed fallback if microphone access is unavailable.

## Sign in

Signed-out visitors land on `/`. Use `/signin` or create a demo account at `/signup`. Use a separate browser profile for the driver. On the same trusted Wi-Fi, replace 127.0.0.1 with the laptop's LAN address. Allow ports 3000 and 4000. A phone opened over plain LAN HTTP cannot use the microphone. For a recording on that phone, type the note or upload `verification/voice-note.wav`. Microphone capture works on localhost or HTTPS.

Local accounts:

- Dispatcher: `dispatcher` / `Dispatch!2026`
- Second dispatcher: `dispatcher2` / `Dispatch!2026`
- Driver: `driver` / `Driver!2026`

A signed-out API call returns 401. A dispatcher calling a driver-only route, or a driver calling a dispatcher-only route, returns 403. The simulator uses `Authorization: Bearer` with `SIMULATOR_KEY`, not a user cookie.

## Phase 1 steps

Run these against the Compose stack.

1. Start the stack.
   ```bash
   docker compose up --build
   docker compose ps
   curl -sS http://127.0.0.1:4000/health
   ```
   Health returns `{"status":"ok","database":"ok"}`.

2. Sign in and check roles.
   Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and sign in as `dispatcher`.
   ```bash
   curl -sS -D - http://127.0.0.1:4000/dispatcher/orders
   ```
   That signed-out call returns 401. After login, a dispatcher call to `/driver/offer` returns 403, and a driver call to `/dispatcher/orders` returns 403. Log out returns the sign-in form.

3. Watch the simulator.
   ```bash
   curl -sS http://127.0.0.1:4010/status
   ```
   The status body shows 50 drivers. The Compose simulator already runs the normal shift. Flags: `--drivers`, `--speed`, `--scenario`.
   ```bash
   docker compose up -d simulator
   # For accelerated movement
   SIMULATOR_SPEED=10 docker compose up -d simulator
   ```

4. Watch the live map.
   Sign in as `dispatcher`. The map shows 50 moving markers, Pune zones, and zone counts. Use All zones to focus the map, metrics and queue on one area. Select Open orders, Active jobs, Free drivers or Late orders to filter the queue. Free drivers excludes busy drivers and GPS readings over five seconds old. Select GPS to investigate stale signals or Diagnostics for receive-to-marker latency. Click an order to open its exact record.

5. Open a driver trail.
   Click a driver marker. The map draws the last 30 minutes of recorded movement in grey and highlights up to 12 recent GPS points in red. It reloads `GET /dispatcher/drivers/:driverId/history` every 15 seconds while selected. The red segment shows observed movement. Blue shows the proposed shortest road path for the active job. After pickup only the remaining drop-off leg is shown. Replay follows the seeded driving scenario independently. A point outside road coverage produces an explicit unavailable message. Use Fit fleet to reset.

6. Create an order.
   Use pickup, dropoff, and a deadline. An empty body returns 400. Repeating the same idempotency key returns the same order. A jump from `created` to `delivered` returns 409.

7. Assign a driver.
   Click Free drivers, select a vehicle, choose a waiting order on its map panel and confirm Send offer. Alternatively, open Orders and compare suggestions. A second assign of that driver returns 409. Twenty simultaneous assigns produce one success and 19 conflicts:
   ```bash
   cd backend && npm run test:assign-race
   ```
   An unanswered offer expires after 30 seconds and the order returns to `created`.

8. Drive the phone flow.
   Sign in as `driver` on a phone-width screen, take over the assigned simulated driver, then accept, mark picked up, and mark delivered. Refreshing the driver page restores the current offer from the server.

9. Read events and audit. Events is the operational history. Audit is the assignment-decision record. Settings stores theme, language, and alert choices in this browser.
   ```bash
   curl -sS -b cookies.txt http://127.0.0.1:4000/dispatcher/events
   curl -sS -b cookies.txt http://127.0.0.1:4000/dispatcher/audit
   ```
   Events cover order, assignment, and driver pings, each with a sequence number. Audit records assign, accept, reject, expiry, and failed assign conflicts.

10. Check failure handling.
    - Stop the database with `docker compose stop db`. `/health` returns 503 and the dispatcher page shows database unavailable. Start it again with `docker compose start db`.
    - Stop the simulator with `docker compose stop simulator`. After 5 seconds the map stale count rises. Start it again with `docker compose start simulator`.
    - Stop the backend, confirm the map shows Reconnecting, then start the backend and confirm the count returns.
    - An expired session returns the sign-in form.

## Checks

Use Node 22.18+ or 24+, npm and Chrome. Set `CHROME_PATH` outside macOS. Browser checks use a test Chrome profile on port 9226. Use a disposable demo database. Tests create orders and offers. From the project root, get a cookie for the curl examples and run the checks.

```bash
curl -sS -c cookies.txt -H 'Content-Type: application/json' -d '{"username":"dispatcher","password":"Dispatch!2026"}' http://127.0.0.1:4000/auth/login
```


```bash
cd backend && npm install && npm run lint && npm run typecheck && npm run test:phase1
cd ../web && npm install && npm run lint && npm run typecheck
cd ../simulator && npm install && npm run lint && npm run typecheck
```

`npm run test:phase1` covers auth, roles, order validation, the 20-request assign race, and a send-to-marker latency sample. The race test alone is `npm run test:assign-race`.

To reproduce the visible-browser result, keep Dashboard open in the foreground, choose All zones and expand Diagnostics. Wait for 200 completed GPS updates. The first metric measures receipt to the first positive animation step. The second includes ingestion and the 800 ms interpolation. It uses a common host clock and excludes superseded fixes that never reach the final frame. The Chrome probe separately sends 20 unique GPS sequences and times their first movement. With no Chrome launcher, use `npm --prefix backend run test:phase1 -- --api-only` and inspect Diagnostics separately.

## Phase 2 steps

1. Keep the Compose stack running and sign in as `dispatcher`.
2. Open the live fact pack:
   ```bash
   curl -sS -b cookies.txt http://127.0.0.1:4000/dispatcher/facts
   ```
   It returns drivers, orders, zones, ETAs, and deadlines from PostGIS. `POST /dispatcher/facts/check` rejects any id that is not in that pack.
3. Ask the dispatcher copilot: `Which drivers in zone-shivajinagar will miss a deadline?`
   The answer uses live rows only. Missing data returns `unknown`. A driver call returns 403. The request times out after `COPILOT_TIMEOUT_MS`.
   Try `Which orders are unassigned?`, `Who is available in Baner?`, `Which drivers in North Zone will miss their deadline?`, `Which driver is running the sahyadri labs order?`, `Where is the birthday cake going?`, `What is the status of the lab samples?`, `Tell me about Hadapsar`, `Which drivers are in Kothrud?`, `Drivers which are enroute?`, `Where is drv-014?` and an unknown zone such as `zone-notreal`. Copilot resolves the command against the live fact pack: zones, driver ids and names, and orders by code, title, merchant, customer, or stop. It answers the asked fact from that snapshot. It keeps the last driver and order, so `Where is drv-008?`, `What is his current assignment?`, `When will he finish it?` and `Who can replace him?` work in sequence.
   Also try `Which three orders should I prioritize right now and why?`, `If I assign drv-008 to PN-2101, how will it affect other deliveries?`, `Which zone will face a driver shortage in the next 30 minutes?`, `What is the probability of PN-2106 arriving on time?`, `Which driver has rejected the most assignments?` and `Which orders are affected by the latest voice note?`. Forecasts are estimates from distance, deadlines and the last hour of orders. They are not calibrated on past deliveries.
   Conditions combine, for example `Which available drivers are within 2 km of PN-2101 and have reliable GPS?` or `Find overdue orders worth more than ₹1,000.` It also covers what-if questions, GPS movement, order value and cash, assignment history, voice-note incidents, `Show me the complete lifecycle of PN-2107`, and common Hindi wording such as `Kothrud mein kitne drivers free hain?`. Replies are in English.
   For list memory, ask in order: `Show me all late orders`, `Which of these are unassigned?`, `Who is closest to the most expensive one?`, `Why did you choose him?`, `What about the second-best option?`, `Would choosing him improve the delivery time?`.
   Fuel, profit, live traffic, speed limits, ratings, licences, weather and cancellation reasons are not recorded. Copilot says so and gives the nearest recorded fact.
   `Assign the nearest available driver to PN-2101` and `Can you optimize assignments for all pending orders simultaneously?` prepare offers. Nothing is sent until the dispatcher confirms. The desk has no cancel action and cannot move a job after an offer is sent.
4. On a created order, click Suggest. The board shows the top three eligible drivers with reasons and the nearest-driver baseline. The dispatcher still confirms the assign.
5. In a separate browser profile, sign in as `driver` and accept a job or take over `drv-014` on a fresh seed. Check the current ETA. In Voice notes choose Record voice note, say “Traffic delay in Shivajinagar, twelve minutes”, then Stop and review. Alternatively upload `verification/voice-note.wav` (synthetic English speech). Use Type instead if audio is unavailable. Send and confirm **one** report. Save audio for dispatcher playback is optional. The microphone needs HTTPS or localhost. A phone on plain LAN HTTP can upload or type.
   On the dispatcher’s Voice notes page, select ETA changed and check the transcript, location, expected delay and prior → updated minutes. Click the order code to check its ETA in Orders. Mark reviewed acknowledges the report without changing the ETA again. The driver receipt shows the same change. Sample reports have no historical ETA figures.
   From the repository root, run `TEST_NOTE_WAV="$PWD/verification/voice-note.wav" npm --prefix backend run test:phase2` with a running simulator and a disposable seeded backend. The test creates and completes a delivery, including separate typed and audio reports. The first audio request needs access to the free model download unless already cached.
6. Compare 30 orders on the same seed:
   ```bash
   cd simulator && npm run ai-vs-rule
   ```
   The same replay is also `cd backend && npm run test:phase2-scenario`. Run `node --test scripts/local.test.mjs` from backend after building.

### Replayed results

Seed 2026, 50 available drivers, 30 simultaneous jobs, one job per driver. Two runs produced identical results.

| Dispatch policy | On time | Road distance |
|---|---:|---:|
| Learned pickup distance plus dispatch rules | 25/30 | 190.609 km |
| Nearest available by straight-line distance | 26/30 | 177.475 km |

Nearest won by one delivery and 13.134 km. The hybrid policy rewards local coverage and fresh signals even when a closer driver exists. The simulation gives no extra travel penalty to unreliable GPS. It evaluates travel on the bundled undirected Pune graph at 22 km/h, including pickup and drop-off. These are simulated distances, with no traffic or turn restrictions. One seed cannot establish a general winner.

## Phase 3 steps

Keep the Compose stack running. The driver page and dispatcher dashboard stay inside the Pune console shell.

1. Queue driver updates while the phone is offline.
   Sign in as `driver` on a phone-width screen. Bind `drv-020` if the page asks. The page shows `Device queue is clear.` while the browser is online.
   Turn the network off, or use the browser offline mode. GPS pings keep their order in `localStorage` under `fleet:queue:v2:<driverId>`. A status change, such as picked up or delivered, joins the same queue. The page shows how many updates are waiting to sync.

2. Sync on reconnect.
   Turn the network back on. The device sends the queue in the original sequence. Retryable failures preserve the remaining queue. Permanent validation errors such as expired offers are displayed so they do not block following GPS fixes.
   A duplicate ping, or a ping with an older sequence, is stored in `driver_pings` and does not move `driver_live` backward.

3. Recover missed dispatcher events.
   Sign in as `dispatcher`. The dashboard stores the last event sequence. Take only this tab offline, create an order from a second online dispatcher profile, then reconnect or refresh. The Order event sync panel lists order and assignment events after that sequence. A second reconnect does not list the same event again.

4. Run the failure checks and the earlier regressions.
   ```bash
   cd backend && npm run test:phase1 && npm run test:phase2 && npm run test:phase2-scenario
   ```
   Offline status changes stay in the driver queue. A reconnect that overlaps a newer live ping keeps the newer live point. A dispatcher refresh recovers events missed after the saved sequence.

5. Measure the driver-count limit on a fresh demo database only. This recreates the simulator and removes temporary driver data above 50.
   ```bash
   cd simulator && npm run scale
   ```
   The same scale harness is also `cd backend && npm run test:phase3-scale`.
   The Compose test changes the simulator count and inspects Chrome. For the measured single-subscriber feed test use the separate procedure in [verification notes](verification/RESULTS.md). Never run either scale test against a shared fleet. Above 999, the three-digit ID format is also a hard limit.

Zone counts include an Outside zones row for any live driver or open pickup that the six polygons do not cover. Screens that wait on data still show loading skeletons.

## What Phase 1 includes

- `/web`, `/backend`, and `/simulator`
- Docker Compose for PostGIS, backend, web, and simulator
- Session auth, roles, and a simulator service key
- 50 drivers moving on Pune roads, with drops and low-quality readings
- Live map, 30-minute history, zones, orders, assignment lock, and the driver phone flow
- Order, assignment, and driver events, plus assignment audit records

## What Phase 2 includes

- Live PostGIS fact pack for drivers, orders, zones, ETAs, and deadlines
- Dispatcher copilot with local intent recognition, deterministic fact lookup, dispatcher-only access and optional model timeout
- Top three driver suggestions with reasons, plus a nearest-driver baseline
- Driver voice-note capture, transcription, structured delay updates, and a typed backup
- A 30-order comparison of AI suggestions versus nearest driver

## Dispatcher walkthrough

- Open the bell after creating an order. The inbox combines recent assignment and order events with current overdue and stale-signal alerts. Select an order to open its record. Mark an item unread or mark all read, then reload. Read state is local to this browser and username.
- Open Copilot. Select a zone to change the suggested questions. A waiting order adds a driver recommendation shortcut. Type `Recommend drivers for PN-2112` if that order is still waiting, or substitute another visible order code. Open its order link to review the offer. Copilot can prepare offers, but only a dispatcher's confirmation sends them.
- Cancel a proposed assignment with Escape, then confirm it. Driver acceptance is immediate. Rejection and final delivery require confirmation. Sign-out and clearing an active chat also ask for confirmation.
- Voice transcription downloads Whisper Tiny English on first use. Allow time and internet access or use the typed fallback. Map tiles also need connectivity.

From a fresh demo checkout with the stack running, use `sh verify.sh` for an integrated run with logs in `evidence/`. Use `sh verify.sh --api-only` without a Chrome launcher, then read the map diagnostics manually. These checks add over 100 test orders and rebind a driver. Use a disposable stack. The `--scale` option also recreates the simulator. This installs backend dependencies with npm ci, which replaces that folder’s installed dependencies.

### Revised interface checks

1. In the dispatcher header, press `/` or click Search. An empty search shows recent items and desk pages. Type `PN-2112` to open that order, or a driver name to focus the driver on the map. Open Create order. Cancel to stay on the current page. Reopen it, enter coordinates and a future deadline, and submit once. The resulting order opens in Orders. The account button shows the signed-in name. Open it for the account card, Settings, and Log out.
2. Open the bell. Star the new event, toggle its read state, and check Starred and Unread. Open the event to jump to its order. The Incidents filter shows recent driver reports with delays or incidents when delay alerts are enabled. Stars and read flags apply to items in the current feed and persist per username in local browser storage.
3. Ask Copilot to recommend drivers for a waiting order. Compare the candidates, open the order, and return to Copilot. The last 40 messages are retained in the current browser tab until cleared or signed out. Each question runs against a fresh request. Previous answers remain timestamped snapshots.
4. Cancel the sign-out dialog and check that the session remains active. Run `cd web && node --test tests/confirm-action.test.mjs` after npm ci to test dialog decisions with a DOM double.

For a Mac with an existing backend on port 4000, `./Start-Fleet.command` builds and runs just the new interface on http://127.0.0.1:3107. It shares the existing data. Use the full Compose start above for a fresh install with the updated backend.

### Booking and delivery proof

Open Orders → Create order. Search the Pune demo stops or choose Custom map pin and click each location. Add the street, unit and landmark to the address. Text does not move a pin automatically. Confirm the pins, enter the package, quantity, total weight, unit price and delivery fare, then review. The total is quantity × unit price + fare. Payment is a recorded instruction only. There is no payment processing or automatic tariff.

Select a waiting order to edit. Assignment locks editing. Active orders display the driver and a simulated registration based on driver ID. The assigned driver can see an optional package photo after acceptance and attach optional delivery proof before marking delivered. Use Delivered to review proof. Images are compressed in the browser and stored with the demo order in Postgres. Use sample data only.

Run `cd backend && BACKEND_URL=http://127.0.0.1:4000 node scripts/bookings.mjs` against a disposable seeded instance with drv-020 available. This creates a delivery and binds the demo driver.

### Comparing drivers

Select a waiting order and choose Suggest drivers. Each row shows estimated pickup time, predicted road distance, zone, GPS quality and estimated delivery margin. Nearest uses straight-line distance. Select one row and press Send offer. Refresh clears the selection. After 30 seconds the comparison requires refresh. The separate 30-second acceptance window starts only when an offer is sent. Manual search also supports driver names.

### Phone layout and refresh

Use the driver account on a portrait phone or narrow browser. My job shows the vehicle, GPS, route and current stop. Use Switch vehicle while idle. The pickup or delivery action stays above the tabs. Voice notes and Settings keep the active trip and queue running while the app remains open. The recenter control fits the current stops. An order outside the local road network may show pins only.

Refresh restores the current main page in the same browser tab for the signed-in account. Explicit sign-out clears that page. Drafts and open dialogs are not persisted.

### Driver profile, history and vehicle

Choose a simulated driver on first login. Profile shows delivery totals, on-time percentage and today's deliveries in IST. Edit the simulated name and contact here. Use demo data only. The profile follows the simulated driver, while login and sign-out belong to the account.

History includes the current job and searchable delivered, missed and declined entries. On a fresh seed, drv-003 and drv-011 have completed deliveries. Open a receipt for times, fee, payment and proof status. Delivery fees are order charges, not payout records. Customer phone numbers and proof images are excluded from history.

Vehicle allows registration, model and type changes while idle. Take a break removes the driver from new offers until Resume offers. Simulator GPS continues. To test, pause an idle driver and check the dispatcher’s manual list, resume, then assign and accept. Active jobs lock vehicle changes. Complete a delivery and check History again. Switch simulated driver is available under Vehicle when idle.

### Incoming offer demo

Keep the driver app open on any tab with an idle driver. Send that driver an offer from dispatch. The full-screen offer shows the remaining server deadline, map and stops. Drag the round handle right to the end and release to accept. Tap Picked up at collection. Add optional proof and swipe to deliver after handoff. A short drag resets. Tap the handle or use Enter then confirm for an alternative to dragging. Decline requires confirmation. The app polls offers each second while open.
