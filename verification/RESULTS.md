# Verification · 27 December 2026

The source builds were run locally with Node 26 on macOS and PostGIS on the same laptop. Each test had a separate fleet from the preview. No paid services were used. All three source builds and lint passed. Two 20-tick simulator dumps matched byte-for-byte. Two 30-order comparison runs matched. See [replay](replay-final.json), [API checks](release-checks.log) and [feed timings](scale-feed.log).

## Reproduce from the repository root

Use Node 22.18 or newer. The integration checks create real test records, bind a test driver and generate 105 orders. Use an empty disposable Compose project. Start the backend, simulator and web with the README command and wait until the dashboard shows 50 drivers.

```sh
npm --prefix backend ci
npm --prefix backend run test:phase2-scenario
node --test backend/scripts/local.test.mjs
npm --prefix backend run test:phase1 -- --api-only
npm --prefix backend run test:phase2
npm --prefix backend run test:recovery
```

The API-only flag excludes the automated Chrome probe, which could not start in the managed workspace. For the full probe omit that flag with Chrome installed. The measured browser sample was read directly in Dashboard → Diagnostics. On 50 drivers it showed 859 ms median and 942 ms maximum across 200 completed movements. The last 50 first-motion samples took 4 ms median and 9 ms maximum after receipt. These windows are independent.

To include audio, set `TEST_NOTE_WAV` to an absolute path to a 16 kHz mono 16-bit PCM WAV saying “Traffic delay in Shivajinagar twelve minutes” before running Phase 2. The original synthetic test recording was transcribed as “traffic delay in Shivaji Nagat 12 minutes.” The location alias matched Shivajinagar. The test verified a 12-minute increase after the typed report, a second increase after audio and successful pickup and completion. Microphone capture on a physical phone was not part of that API test.

The recovery test uses the production queue with simulated storage and connectivity, two simultaneous flush requests and a delivery added during replay. It checks the final database status via the API and verifies rejection, re-offer and expiry. The manual browser-offline steps are in README.

## Isolated scale procedure

Use a fresh disposable stack with its original simulator stopped. This probe creates driver records and leaves them in the test database. Do not use a shared database. The test uses the simulator library to generate five one-second batches at each size with drops disabled. It checks every sequence over one authenticated WebSocket client. It stops on missing or rejected updates or a maximum above two seconds. Other browser clients and host load can change the result.

```sh
docker compose stop simulator
npm --prefix simulator ci
npm --prefix simulator run build
npm --prefix backend run test:scale-feed
```

At 800 drivers, all 4,000 samples arrived, p95 was 1,597 ms and max was 1,800 ms. At 999, all 4,995 arrived, p95 was 3,338 ms and max was 3,758 ms. This establishes a passing step and a failing step for the feed. It does not prove a sustained 800-driver browser rate. Docker control was unavailable for the full Compose restart and Chrome scale harness. The measured test used local processes against an isolated database.

Seven backend tests and three confirmation dialog tests passed. Run `node --test web/tests/confirm-action.test.mjs` from the root. Both dispatcher and driver registration, session role, duplicate username rejection and logout were checked on the isolated server. The last fresh startup used 14 migrations and the Pune demo seed.

### Voice report regression

The updated Phase 2 test passed against an isolated PostGIS database and 50 simulated drivers. Simultaneous retries of one typed report produced one ID and a single 3 → 15 minute update. The bundled synthetic WAV then produced 15 → 27 minutes. Neutral arrival reports, an explicit no-delay message and a subsequent puncture after completion changed no orders. Order-code search, shared review, saved recording bytes and denial of driver access to dispatcher playback passed. Browser checks covered WAV upload, confirmation, the driver receipt and opening the affected order from its historical impact. Physical microphone capture remains untested.

### Driver app regression

The isolated booking test verified saved profile edits, paused assignment rejection, active job locks, registration uniqueness, trip proof status, historical plate preservation and driver-specific history. The portrait browser check covered the new navigation, active order, profile, disabled actions and refresh on History.

At a 390 × 844 browser viewport, an isolated offer appeared over Profile with an 844 px tall dialog. A full drag accepted the offer and opened the correct pickup. A 40% delivery swipe left the job active, a full swipe completed it, and a tap on another job displayed confirmation.
