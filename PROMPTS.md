# Prompt sharing

This is the prompt-sharing document for the Live Fleet Dispatch Console. There is no public chat-share link for the Cursor threads. The quotes below are the owner prompts that shaped the finished Pune console in `web/`, `backend/`, and `simulator/`.

Local machine paths, demo passwords, and unrelated conversation are omitted. The first local console was an India-wide demo. Later prompts kept the signed-in shell and moved the operating city to Pune.

## Console before the assessment build

> Run the fleet dispatch app locally on this MacBook. Do not invent the app. Confirm the sign-in page loads.

> Study the Adaption app for sidebar behavior and BuildableLabs for their logo and favicon. Use the BuildableLabs logo and favicon only. Do not copy Adaption branding. Remove Live and Reset sample board from the main chrome. They are demo controls, not dispatcher tools. Add shared themed UI components for controls such as dropdowns and date selectors. Make the sidebar behave like the Adaption app sidebar. Add a user profile control in the header. Settings must appear in only one place. Add universal search in the header, a voice command control beside search, and a notifications icon. Expand Settings beyond theme and language.

> Remove every remaining "Night desk" label. Show the signed-in user only.

> Match the fleet sidebar to this behavior. Collapsed: a narrow icon rail. Expanded: the same rail widens and each item shows icon plus label. Settings stays in the header profile menu.

> Replace the demo-only login with real authentication: persisted users, hashed passwords, signed sessions, and logout. Add role-based access. Enforce roles on the server, not only by hiding buttons.

> Remove the demo credentials and the theme and language switches from the login page.

## Phase 1 foundation

> Build ONLY Phase 1 Epic 1, then stop and report. Create /web, /backend, and /simulator directories. Add Docker Compose for PostGIS, backend, and web. Add a health endpoint that fails until the database is ready. Add startup that runs migrations. Add one start path documented in README: docker compose up. Add .env.example with ports, database URL, and no secrets. If any screen waits on data, show a loading skeleton. Verify: docker compose up, health returns ok.

> Install Docker yourself. After Docker is running, run docker compose up, then check the backend health endpoint.

> If Epic 1 health check passes, continue Epic 2, then 3, and so on through Epic 14, one epic at a time. Verify each epic before starting the next. Do not skip a failed check.

> The Phase 1 pass report is not enough to accept. Latency of median 1 ms and max 2 ms does not show map update time. Map latency measured from ping send or receive to the dispatcher seeing the update, not only server ingest. Report median and max from a real sample. 20 simultaneous assigns: paste the success and conflict counts.

> Finish only the missing Phase 1 items, one at a time: events with a sequence number; audit for assign, accept, reject, expiry, and failed assign conflicts; failure handling; README steps for each Phase 1 feature; change the latency check so it measures send-to-marker, not ingest only. Re-run the full Phase 1 suite, including the 20-assign race.

## Phase 2 AI

> Start Phase 2. Build one epic at a time. Verify each epic with a real command or browser check before starting the next. Do not mark an epic passed without evidence.

> Epic 1: live fact pack from PostGIS for drivers, orders, zones, ETAs, and deadlines. Answers may cite only ids in that pack.

> Epic 2: dispatcher copilot. Example question: which drivers in a zone will miss a deadline. Live data only. Unknown when data is missing. If no key is present, use a local rules answer that still cites only live rows. Do not invent ids.

> Epic 3: top three eligible drivers with reasons. Nearest-driver baseline on the same set. Dispatcher still confirms.

> Epic 4: capture a real driver voice note, transcribe, structure type, location, and delay, show the dispatcher, update affected ETAs. Typed text is backup only. The demo path must capture audio.

> Epic 5: scenario of at least 30 orders, same seed, AI suggestion versus nearest driver. Report on-time count and distance.

> Epic 6: tests, Phase 1 regression, README steps, DECISIONS.md.

## Pune console integration

> Yesterday's console is the base web app: header, sidebar, settings, shared UI, and the signed-in shell. Do not leave Phase 1 and Phase 2 as a separate visionless demo. Integrate the Phase 1 and Phase 2 behavior into that existing console UI. Keep the header, collapsible sidebar, settings, skeletons, and shared components. Drop the India-wide 24-city board. The operating city is Pune.

> Verify in the browser on the running console: sign in, see header and sidebar, open the Pune map with moving drivers, create and assign an order, open copilot and suggestions. Loading skeletons stay on screens that wait on data.

## Phase 3 resilience

> Start Phase 3 inside the existing Pune console shell. Do not restore the India board.

> Driver page offline: queue GPS and status updates on the device, keep order and sequence, show that updates are waiting. On reconnect, sync in the original order. Duplicate or older pings stay in history and do not move the live point backward.

> Dispatcher reconnect receives missed order events after the last sequence. A second reconnect does not replay the same event twice.

> Scale test: raise driver count in steps until the first failure. Record the count and what failed first.

> Also fix the zone counts so drivers outside the six polygons are counted or the polygons cover the simulated drivers.

## Product and UI review

> Where's the dashboard? where's the map? where's the orders? Why driver in sidebar in lower left when it's in headbar? where's the universal search in header? where's notifications? Where's UI components? Is this even a proper app?

> So even if it is driver's account, where is the proper detail to attention this is how a less studied 7th pass driver gonna understand UI/UX which you've built? Pls fix things.

> Is this how a dashboard is supposed to look? Where are cards, where are cues, where's the UI/UX?

> The orders page doesn't have pagination, is this really the engineering you're supposed to do?

> The copilot UI should be similar to how claude, gemini or copilot ui is.

> Voice notes also needs to be improved UI/UX wise, pls do it.

> Events as well.

> All the data you've added looks so dummy, pls make the dummy data look real for better understanding.

> Audit trail page as well needs revamp.

> Even the settings page as well.

> Notifications when opened is not proper, no usability, no features, no functions.

> remove collapse sidebar text as a button see how it is of YouTube sidebar and header, so clean and good like that I want something.

> Header size also so big.

> When hovered on icons those are not readable with hover message of that icon when sidebar is closed.

> sidebar doesn't have grouped categories.

> See the Porter landing page. We don't even have a landing page like them. No footer section?

> You cannot keep those language and theme settings even when user haven't signed in.

> Sign and signup page both should be different with proper routes.

> The landing page you copied like porter, it should be matching our theme. Don't do copy paste work, just take inspirations.

> Sign in page and sign up page looks so boring old, all our system should look modern.

> See how the BuildableLabs site landing page opens and how it is, that's how we should get inspired and build.

> I cannot open this in phone?

> What are login credentials?

> Copilot page needs a revamp, identify missing gaps and improvise the page.

## Later console revamps

These prompts came after the first assessment build, while the Pune desk was being prepared for recording.

> See how well and nicely Codex revamped things with logic. You do it for the Events page and show me your capability.

> Now revamp the Audit page logically. Check how an audit page usually is and then edit accordingly.

> Settings page still needs a revamp. Please check the web and then do changes.

> Now revamp and improve the header along with the search in the header, which is the universal search. See how Jira universal search is like that and develop it. And overall improvise everything in the header.

> You haven't improved that section where dispatcher is there clicked in the header. That needs a revamp.

> Now will you please cross check if we've completed all the things as per the PDF and the email sent by the team, review it and let me know what is pending.

> Fix the issues which you said needs to be fixed before recording.

## Submission checks

> Are we ready to push to GitHub now as a public repo as per their instructions?

> And what about the docker related thing which they asked in the PDF?

> Make It Testable. What is pending? Give me answer simply.

> Partial: normal shift is a simulator command. The AI vs rule comparison and the scale test are backend commands, not simulator commands. Work on this partial part. I want the status of this as done.

> Submit. What is pending of these?

> Fix the Partial part of PROMPTS.md first, then fix the GitHub repo, then the partial README.md. Start.
