# Prompt sharing

These are the prompts behind the Live Fleet Dispatch Console in `web/`, `backend/` and `simulator/`. I built it through many short, iterative messages to AI coding tools. There is no public chat link. This document is an edited version: I grouped those messages by feature and rewrote them afterwards as structured prompts, adding technical detail from the finished design. Section 6 holds new prompts for the next iteration, which have not been run. Passages marked **Original wording** are quoted from the working session.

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
| Invariants | Rules that must hold in every state are written down before the code |
| State and decision tables | Allowed transitions and outcomes are listed, so gaps are visible |
| Failure analysis | The prompt names the race, retry or lost connection to defend against |
| Few-shot examples | Input and output pairs fix the format, including the awkward cases |
| Counterexample search | A reviewer prompt tries to break the result before it is accepted |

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

### 1.4 Order lifecycle as a state machine

```text
TASK
Implement the order lifecycle as an explicit state machine on the server.

TRANSITIONS
| From      | Event                       | To        | Condition                 |
| created   | dispatcher sends offer      | assigned  | driver is free            |
| assigned  | driver accepts              | assigned  | within 30 seconds         |
| assigned  | driver rejects, or 30 s end | created   | offer not yet accepted    |
| assigned  | picked up                   | picked_up | offer was accepted        |
| picked_up | delivered                   | delivered | same assigned driver      |
Every other transition is rejected with 409 and changes nothing.

INVARIANTS
I1. A driver has at most one open offer or active job.
I2. An order has at most one current driver.
I3. The order, its assignment and its event commit together or not at all.
I4. Repeating a completed request does not create a second effect.

METHOD
1. For each invariant, name the write that could break it.
2. Put the guard in the database transaction, not in the UI.
3. Write one test for a valid path and one for each rejected transition.

ACCEPTANCE
A jump from created to delivered returns 409.
Repeating an idempotency key returns the same order.
```

### 1.5 Concurrent assignment

```text
PROBLEM
Two dispatchers offer different orders to the same driver at the same moment.
Both requests read "driver is free" before either one writes.

TASK
Make it impossible for both to succeed.

REASON THROUGH
1. Write the interleaving that breaks a plain check-then-insert.
2. Say which rows must be locked, and in what order, to avoid a deadlock.
3. Add a database constraint that still holds if the application check is wrong.
4. Decide what the losing dispatcher sees and what the audit records.

CONSTRAINTS
- Do not use an in-memory lock. It fails with a second backend process.
- Do not retry the losing request automatically.

ACCEPTANCE
Send 20 simultaneous assignments for one driver.
Expected: 1 success, 19 conflicts, 1 active assignment in the database.
Paste the actual counts.
```

### 1.6 Latency measurement

```text
TASK
Prove that a GPS update reaches the dispatcher's map within 2 seconds.

DEFINE BEFORE MEASURING
T0 = GPS timestamp
T1 = browser receives the update
T2 = marker starts to move
T3 = marker reaches the new position

RULES
- Report T0 to T3 as the main result. Report T1 to T2 separately.
- Match each sample by GPS sequence number.
- Exclude updates replaced by a newer one, and say so.
- Use 50 moving drivers and at least 200 completed updates.

REPORT
Sample size, median, maximum, clock used, and what the figure leaves out.
Server ingest time alone is not an answer.
```

### 1.7 Rejecting weak evidence

The first Phase 1 report measured server ingest and presented it as map latency. This prompt sent it back.

**Original wording**

> The Phase 1 pass report is not enough to accept. Latency of median 1 ms and max 2 ms does not show map update time. Map latency measured from ping send or receive to the dispatcher seeing the update, not only server ingest. Report median and max from a real sample. 20 simultaneous assigns: paste the success and conflict counts.

## 2. Phase 2: AI assistance

### 2.1 Grounded Copilot

```text
ROLE
You are the operations copilot for a dispatcher. You read live data. You do not guess.

CONTEXT
A fact pack from PostGIS: drivers, orders, zones, ETAs and deadlines.

DECISION PROCEDURE
1. RESOLVE   Match names, codes and zones to ids. "He" or "these" refers to the
             driver, order or list in the previous answer.
2. CLASSIFY  Lookup, filter, ranking, what-if, forecast, history or action.
3. CHECK     Is every needed field recorded? If not, name the missing field
             and give the nearest recorded fact.
4. COMPUTE   Filter and calculate from rows. Never estimate a stored value.
5. VERIFY    Every id in the answer must exist in this fact pack.
6. ANSWER    Result first, then the reason, then any limit on the data.

OUTCOMES
| Situation                         | Response                              |
| Unknown zone, driver or order     | Say it was not found                  |
| Valid question, no matching rows  | Say none match, not "unknown"         |
| Field is not stored               | Say it is not recorded                |
| Forecast                          | Give the estimate and its basis       |
| Request to assign                 | Prepare an offer for confirmation     |

CONSTRAINTS
- Work without a model key by using local rules on the same rows.
- An optional model may reword a question. It may never supply a fact.
- Only a dispatcher can call this route or send an offer.
```

### 2.2 What-if reasoning

```text
TASK
Answer "If I assign drv-008 to PN-2101, how will it affect other deliveries?"

METHOD
1. State the current facts: the driver's job, position and GPS quality.
2. Apply the change to a copy of the snapshot. Never write to the database.
3. Compare before and after: pickup time, deadline margin, other orders,
   and drivers left in the zone.
4. If the driver is busy or on a break, say the assignment is not possible
   and offer the next eligible driver.

OUTPUT
Verdict, before and after figures, main risk, and a better option if one exists.
Mark every calculated time as an estimate.
```

### 2.3 Copilot evaluation set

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

### 2.4 Driver suggestions

```text
TASK
Rank the top three drivers for a waiting order, with reasons a dispatcher can check.

STEP 1: HARD FILTERS
Remove drivers who are busy, on a break or have no live position.
A high score must never bring back a filtered driver.

STEP 2: SCORE
Combine these signals with visible weights:
- predicted road distance to pickup (strongest)
- driver already in the pickup zone
- fresh or stale position
- GPS quality
- minutes left before the deadline, capped so it cannot dominate

STEP 3: EXPLAIN
Show the actual values behind each rank. Do not write a reason the score
did not use.

STEP 4: COMPARE
Show the nearest driver beside the suggestions, from the same eligible set.

CONSTRAINTS
Break ties the same way every time. The dispatcher confirms before an offer is sent.
```

### 2.5 Fair comparison with the baseline

```text
QUESTION
Do the suggestions beat a simple nearest-driver rule?

CONTROL
Same 30 or more orders, seed, fleet, speed and road graph for both policies.
Change only the selection rule. Each driver takes one job.

MEASURE
On-time deliveries and total road distance.

RULES
- Run each policy twice. Different results on one seed mean a bug.
- Report the result even if the baseline wins.
- Explain the difference from the scoring terms, and state what one seed
  cannot prove.
```

### 2.6 Voice note to incident

```text
TASK
Turn a driver's voice note into a structured incident.

OUTPUT
{ "type": "delay | incident | location | note",
  "location": "known Pune zone or unknown",
  "delayMinutes": 0,
  "transcript": "original words" }

EXAMPLES
"Traffic delay in Shivajinagar, twelve minutes"
-> type delay, location Shivajinagar, delayMinutes 12

"Puncture in Baner, delayed 15 minutes"
-> type incident, location Baner, delayMinutes 15

"Traffic delay near Kharadi"
-> type delay, delayMinutes 0. No duration was given, so do not invent one.

RULES
- Capture real audio. Typed text is only a fallback and uses the same parser.
- "No delay" must not become a delay.
- Submitting the same report twice must not add its delay twice.
- Save the report, the old and new ETA, and the event in one transaction.

ACCEPTANCE
The first example changes the active job's ETA by 12 minutes, and the
dispatcher sees the transcript with both ETA values.
```

## 3. Phase 3: resilience

### 3.1 Offline driver queue

```text
TASK
Keep GPS and status updates correct while the driver's phone is offline.

INVARIANTS
I1. An update is saved on the device before it is sent.
I2. Updates are sent in the order they were created.
I3. An update leaves the queue only after the server responds to it.
I4. An older ping is kept in history but never moves the live position back.

FAILURES TO HANDLE
| Failure                          | Required behaviour                    |
| Network drops during sync        | Keep the unsent items and their order |
| Server saved it, reply was lost  | A retry has no second effect          |
| New update arrives during sync   | It joins the end and is not lost      |
| Server rejects it permanently    | Show why, then continue the queue     |
| Driver switched vehicle          | Do not replay to the new vehicle      |

ACCEPTANCE
Go offline, pick up and deliver, then reconnect. The server shows both
changes once and in order. The screen shows how many updates are waiting.
```

### 3.2 Dispatcher reconnect

```text
TASK
A dispatcher who reconnects receives every missed order event exactly once.

REASON THROUGH
1. A timestamp is not a safe cursor. Explain why two events can break it.
2. Sequence numbers can commit out of order. Say how a reader could skip one.
3. Choose a fix that does not slow down GPS writes.
4. Decide when the cursor may move: only after a full page has been read.

ACCEPTANCE
Create more than 100 events while the dispatcher is offline.
On reconnect: none missing, none repeated, ascending order.
A second reconnect returns nothing new.
```

### 3.3 Finding the scale limit

```text
TASK
Increase the driver count until the first failure.

METHOD
- Set the pass limit first: every update in the sample arrives within 2 seconds.
- Raise the count in steps and record the maximum latency at each one.
- At the first failure, say what failed: identifiers, database, socket or browser.
- Separate what was observed from what is only suspected.
- Use a disposable database.

REPORT
Last passing count, first failing count, cause, and the next likely bottleneck.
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

### 4.3 Driver offer screen

```text
CONTEXT
The driver may be on a bike, in sunlight, with one free hand and 30 seconds.

TASK
Design the incoming offer so the right action is clear without reading much.

REQUIREMENTS
- Use the server's deadline for the countdown, so a refresh cannot extend it.
- Show the pickup, drop-off and map before the driver decides.
- Accept with a deliberate swipe. A short drag resets.
- Give a tap or keyboard alternative to the swipe.
- Ask for confirmation before a decline.

EDGE CASES
The offer expires mid-swipe. The network drops after accepting.
The page reloads with an offer open.
```

### 4.4 Universal search

```text
TASK
Let a dispatcher reach any record or page from one search field.

LOGIC
- Empty field: recent items and common pages.
- Exact order code: open that order directly.
- Partial text: group results into orders, drivers, places and pages.
- Nothing found: say so and suggest what can be searched.

ACCEPTANCE
The full flow works from the keyboard: "/" opens it, arrows move,
Enter opens and Escape closes.
```

## 5. Verification and submission

### 5.1 Break it before accepting it

```text
ROLE
You are reviewing work you did not write. Your job is to disprove "it works".

METHOD
1. List each claim in the report.
2. For each claim, find the cheapest test that could prove it false.
3. Try duplicates, late messages, wrong roles, missing data, two users
   acting at once, and a restart in the middle of an action.
4. Run the tests. Record the command and actual output.

OUTPUT
| Claim | Test that could break it | Result | Evidence |
A claim without evidence is "not verified", not "passed".
```

### 5.2 Find the cause of a bug

```text
METHOD
1. Reproduce the failure with the smallest input.
2. State what was expected and what happened.
3. List possible causes, then run the check that separates them.
4. Fix the cause, not the one input that exposed it.
5. Add a test that fails before the fix and passes after it.
6. Look for the same mistake elsewhere.

EXAMPLE
Copilot misses one phrasing of a question. Do not add that phrase.
Find which step failed: resolving, classifying or computing.
```

### 5.3 Compare with the assessment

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

## 6. Next iteration (not run yet)

These prompts target known limits of the current build.

### 6.1 Test dispatch across many scenarios

```text
TASK
Find out whether the suggestions can reliably beat nearest-driver.

METHOD
1. Create separate training and test seeds. Never tune on the test seeds.
2. Remove one scoring term at a time and measure its effect.
3. Compare assigning one order at a time with matching all orders together.
4. Report the average difference and its spread, not only the best run.

DECISION RULE
Change the default only if on-time deliveries improve across the test seeds
without a clear increase in distance. Otherwise keep the simpler rule.
```

### 6.2 Raise the driver limit

```text
TASK
Support more than 999 drivers and find the next real bottleneck.

METHOD
1. Remove the three-digit id limit without breaking existing links.
2. Measure queue time, database time and broadcast time separately.
3. Change one thing at a time, starting with batched GPS writes.
4. Keep the rule that an older ping never replaces a newer position.

REPORT
Latency at each step before and after, and the new first failure.
```

### 6.3 Calibrate arrival forecasts

```text
TASK
Check whether a stated 80% chance of arriving on time is right 80% of the time.

METHOD
1. Save each forecast with its time, inputs and final outcome.
2. Group forecasts by stated chance and compare with actual results.
3. Correct the forecast only when there are enough completed deliveries.

CONSTRAINT
Until then, keep describing the figure as an estimate.
```

Measured results are in [README.md](README.md). Technical choices and trade-offs are in [DECISIONS.md](DECISIONS.md).
