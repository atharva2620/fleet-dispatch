# Five-minute recording plan

Use two browser profiles, a dispatcher and a driver bound to drv-020. Start the simulator before recording. Keep the terminal with fresh test output beside the browser.

| Time | Demonstration |
|---|---|
| 0:00–0:35 | Show the startup command and health check. Open the dashboard and select a driver to reveal the trail and route. |
| 0:35–1:20 | Create a deadline order. Compare three reasons with the nearest option. Assign drv-020 manually so the driver screen receives the offer. |
| 1:20–2:05 | Accept within 30 seconds. Mark picked up. Open Voice notes. On localhost, record “Traffic delay in Shivajinagar, twelve minutes”. On a phone over LAN HTTP, type that sentence or upload `verification/voice-note.wav`. Confirm once. In dispatch show the transcript, location, +12 minutes, and linked ETA change. Open the order. |
| 2:05–2:50 | Ask Copilot about drv-020 and an unknown zone. Open the order and compare the answer to the board. |
| 2:50–3:25 | Toggle the driver tab offline. Queue delivery and reconnect. Check that the event appears once. |
| 3:25–4:10 | Show the race output and open Dashboard → Diagnostics. Explain the driver row lock and why checking only the order is insufficient. |
| 4:10–4:50 | Show the 30-order replay. Explain why nearest won, then cover the feed test through 999 drivers and the three-digit id limit at 1,000. |

Only show passing checks after rerunning them on the build being recorded. Leave ten seconds for transitions.

## Interview notes

- A conditional upsert decides which ping becomes current, so late packets can enter history without rewinding the map.
- Driver locks cover two orders competing for the same driver. The assignment uniqueness constraint protects the invariant across backend processes.
- The regression learns detours from simulated roads. It cannot infer live traffic. Signal quality and zone weights are policy choices.
- The simulation compares identical jobs and initial positions. A stronger study would use multiple seeds and account for travel-time uncertainty.
