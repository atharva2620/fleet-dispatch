# Simulator

Moves simulated drivers along a Pune major-road graph extracted from OpenStreetMap.

From this folder, after `npm ci` and `npm run build`:

Normal shift, 50 drivers, 1x speed:

```bash
npm run normal-shift
```

AI versus nearest-driver comparison, seed 2026, 30 orders:

```bash
npm run ai-vs-rule
```

Scale test. Use a disposable Compose stack. This recreates the simulator and removes temporary drivers above 50:

```bash
npm run scale
```

Flags: `--drivers`, `--speed`, `--scenario`. The same scenario file and seed emit the same movement sequence.

The running simulator posts pings to the backend with the simulator service key. `GET /status` returns the current fleet snapshot.
