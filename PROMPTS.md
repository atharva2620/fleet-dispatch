# Prompt sharing

These are the prompts behind the Live Fleet Dispatch Console in `web/`, `backend/` and `simulator/`. The build ran as many short, iterative messages in Cursor and Codex, with no public chat link. This document is an edited version: I grouped those messages by feature and rewrote them afterwards as structured prompts. Passages marked **Original wording** are quoted from the working session.

## How the prompts are designed

| Method | How it is used here |
|---|---|
| Shared context | One brief holds the role, stack and rules, so each task prompt stays short |
| Decomposition | Work is split into phases and epics. One epic is built and checked before the next |
| Grounding | AI features may use only live database rows, and must say when data is missing |
| Explicit constraints | Each prompt says what must not change or be invented |
| Acceptance criteria | "Done" is a command, count or browser check, not a statement |
| Evidence gates | A result without a real measurement is rejected and redone |
| Baseline comparison | AI suggestions are scored against a nearest-driver rule on the same seed |
| Evaluation set | Copilot is tested with question groups, follow-ups and trap questions |

## 0. Shared brief

```text
ROLE
You are a senior full-stack engineer building a dispatch console for a delivery
fleet in Pune. Dispatchers use it under time pressure. Drivers use it on a phone.

STACK
Next.js web app, Express and TypeScript backend, PostgreSQL with PostGIS,
WebSockets, a Node simulator, Docker Compose. Free and open-source tools only.

RULES
- Build one epic at a time. Verify it before starting the next.
- Enforce roles and state changes on the server, not only in the UI.
- Never invent a driver, order, measurement or test result.
- Every screen that waits on data shows a loading skeleton.
- Keep existing behaviour working. Re-run earlier checks after each phase.

REPORT
For each epic: what changed, the command or browser check, its real output,
and what is still missing.
```

## 1. Phase 1: real-time core

### 1.1 Foundation

```text
TASK
Create /web, /backend and /simulator, with one start command.

REQUIREMENTS
- Docker Compose runs PostGIS, the backend and the web app.
- Migrations run on startup.
- The health endpoint fails until the database is ready.
- .env.example lists ports and the database URL, with no secrets.

ACCEPTANCE
docker compose up starts everything. The health endpoint returns ok.
Stop and report after this epic.
```

### 1.2 Authentication and roles

```text
TASK
Replace the demo-only login with real authentication.

REQUIREMENTS
- Persisted users, hashed passwords, signed sessions and logout.
- Dispatcher and driver roles, enforced on every server route.
- Separate sign-in and sign-up routes.
- No credentials, theme or language controls on signed-out pages.

ACCEPTANCE
A signed-out call returns 401. A call with the wrong role returns 403.
```

### 1.3 Simulator and live map

```text
TASK
Simulate a fleet on real Pune roads and show it moving on a live map.

REQUIREMENTS
- 50 drivers by default, with configurable count, speed and scenario.
- One GPS update per second, with signal drops and inaccurate readings.
- The same scenario and seed always replay the same way.
- The map shows zones, moving drivers, and a driver's last 30 minutes.

ACCEPTANCE
A GPS update reaches the map within 2 seconds. Measure from send to the marker
moving, not only server ingest. Report median and max from a real sample.
```

### 1.4 Orders and assignment safety

```text
TASK
Build the order lifecycle: created, assigned, picked up, delivered.

REQUIREMENTS
- Reject invalid transitions and incomplete orders.
- A driver has 30 seconds to accept or reject an offer.
- Two dispatchers must never both assign the same driver.
- Record events with a sequence number. Audit assign, accept, reject, expiry
  and failed assignment conflicts.

ACCEPTANCE
Send 20 simultaneous assignments for one driver. Exactly one succeeds.
Paste the success and conflict counts.
```

### 1.5 Rejecting weak evidence

The first Phase 1 report measured server ingest and presented it as map latency. This prompt sent it back.

**Original wording**

> The Phase 1 pass report is not enough to accept. Latency of median 1 ms and max 2 ms does not show map update time. Map latency measured from ping send or receive to the dispatcher seeing the update, not only server ingest. Report median and max from a real sample. 20 simultaneous assigns: paste the success and conflict counts.

## 2. Phase 2: AI assistance

### 2.1 Fact pack and Copilot

```text
ROLE
You are the operations copilot for a dispatcher. You read live data. You do not guess.

CONTEXT
A fact pack from PostGIS: drivers, orders, zones, ETAs and deadlines.

TASK
Answer questions such as "Which drivers in North Zone will miss their deadline?"

CONSTRAINTS
- Cite only ids present in the current fact pack.
- If a value is not recorded, say so. Never fill the gap.
- Label forecasts as estimates.
- Work without a model key by using local rules on the same live rows.
- Prepare an assignment, but let only the dispatcher send it.

ACCEPTANCE
An unknown zone or id is reported as unknown. Drivers cannot call this route.
```

### 2.2 Copilot evaluation set

Early versions handled only expected phrasings. Instead of patching one sentence at a time, I tested groups of questions that each need a different kind of reasoning.

| Group | Example |
|---|---|
| Combined conditions | Which available drivers are within 2 km of PN-2101 and have reliable GPS? |
| What-if | If I assign drv-008 to PN-2101, how will it affect other deliveries? |
| Prioritization | Which three orders should I prioritize right now and why? |
| Forecast | Which zone will face a driver shortage in the next 30 minutes? |
| Investigation | Show me the complete lifecycle of PN-2107 |
| Incidents | Which orders are affected by the latest voice note? |
| Hindi wording | Kothrud mein kitne drivers free hain? |
| Data not recorded | Questions about fuel, ratings or weather must return "not recorded" |

Follow-up memory is tested as one conversation:

```text
1. Show me all late orders
2. Which of these are unassigned?
3. Who is closest to the most expensive one?
4. Why did you choose him?
5. What about the second-best option?
6. Would choosing him improve the delivery time?
```

### 2.3 Driver suggestions and baseline

```text
TASK
Suggest the top three eligible drivers for an order, with reasons.

REQUIREMENTS
- Show the nearest-driver choice beside the suggestions.
- The dispatcher confirms before an offer is sent.
- Replay at least 30 orders twice on the same seed: suggestions, then nearest.

REPORT
On-time deliveries, distance driven, and why one policy did better.
Report the result even if the baseline wins.
```

### 2.4 Voice note to incident

```text
TASK
Turn a driver's voice note into a structured incident.

REQUIREMENTS
- Capture real audio and transcribe it. Typed text is only a fallback.
- Extract incident type, location and expected delay.
- Show the transcript and incident to the dispatcher.
- Update the ETAs of affected orders and show the old and new values.

ACCEPTANCE
Record "Traffic delay in Shivajinagar, twelve minutes". The incident shows
all three fields and the active job's ETA changes by 12 minutes.
```

## 3. Phase 3: resilience

```text
TASK
Keep the driver app and dispatcher desk correct through lost connections.

DRIVER
- While offline, queue GPS and status updates on the device and show the count.
- On reconnect, send them in their original order.
- Keep old or duplicate pings from moving the live position backward.

DISPATCHER
- On reconnect, fetch order events after the last sequence seen.
- A second reconnect must not replay the same event.

SCALE
Raise the driver count in steps until the first failure.
Report the number and what failed first.
```

## 4. Product and interface

### 4.1 One console

```text
TASK
Bring the Phase 1 and Phase 2 features into one signed-in console.

REQUIREMENTS
- Pune is the only operating city.
- Keep the header, collapsible sidebar, settings and shared components.
- Collapsed sidebar: icons with readable tooltips. Expanded: grouped labels.
- Remove demo controls and duplicate navigation from the main screen.

ACCEPTANCE
In a browser: sign in, watch drivers move, create and assign an order,
then open Copilot and suggestions.
```

### 4.2 Screen reviews

Each screen was reviewed as its user would see it, then rebuilt against a specific goal.

| Screen | Goal given in the prompt |
|---|---|
| Dashboard | Show what needs attention first, with cards, status cues and the map |
| Orders | Make a long queue workable with filters and pagination |
| Driver app | Make the next action obvious to a driver with little technical experience |
| Copilot | Follow familiar AI chat patterns and link answers to records |
| Voice notes | Make recording, review and ETA changes easy to follow |
| Events and Audit | Separate operational history from the assignment decision record |
| Notifications | Support read state, filters and opening the related order |
| Header search | Find orders, drivers, places and pages from one field |
| Settings | Go beyond theme and language, in one place |
| Public pages | Take inspiration from strong product sites without copying them |

```text
REVIEW TEMPLATE
You are reviewing the {screen} for a {dispatcher or driver}.
1. State the user's main job on this screen.
2. List what blocks or slows that job today.
3. Study how good products handle the same job. Take ideas, not branding.
4. Rebuild the screen with the shared components and realistic sample data.
5. Check loading, empty and error states, and phone width.
Do not change server behaviour or remove existing features.
```

## 5. Verification and submission

```text
TASK
Compare the finished app with the assessment, requirement by requirement.

METHOD
- Mark each item Done, Partial or Missing, with the file or command that proves it.
- Fix Partial and Missing items before polishing anything else.
- Provide simulator commands for a normal shift, the AI and rule comparison,
  and the scale test.
- Every feature in the demo has steps in the README.

ACCEPTANCE
A new clone starts with one command and its tests pass.
```

Measured results are in [README.md](README.md). Technical choices and trade-offs are in [DECISIONS.md](DECISIONS.md).
