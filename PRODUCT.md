# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Desktop-first; the phone-first build is retired.

## Users
University students budgeting a monthly allowance or salary toward up to three things they want to buy. They open the app once or twice a day to log what they spent and check what they can still spend.

## Product Purpose
DreamCatcher turns "can I afford this and still get my goal on time?" into one clear daily number. Success: the student sees today's allowance, whether they're over, and whether their goals are on time — at a glance, without reading.

## Positioning
All maths runs locally in C (`server.c`): two-phase payday pools, weekday-weighted limits, Chill (move deadlines) vs Discipline (7-day amortized payback) recovery, a 1,000-timeline Monte Carlo forecast, and EMA/z-score spending anomaly detection. The browser only displays what the server computes.

## Operating Context
Local web app on `localhost:8080`, served by a WinSock2 C server with a fixed static-file whitelist. Vanilla HTML/CSS/JS frontend (`index.html`, `style.css`, `app.js`). Demo presets in the app load ready-made histories. Currency is Thai baht (฿).

## Capabilities and Constraints
- Today: allowance, spend logging, undo, next day, fix cash, streaks, no-spend bonus.
- Goals: priority queue of up to 3, deadlines, Ask Before You Buy (`/whatif`).
- Insights: Monte Carlo per-goal success curves, EMA velocity, z-score spikes.
- History: calendar of past days.
- Charts use a locally vendored library, whitelisted in `server.c` (no CDN; must work offline).

## Brand Commitments
- Name: DreamCatcher.
- Primary palette (user-set, Dec 2026, Persona 3 Reload inspired): #1269CC blue, #6D9AC7 steel blue, a softened #51EEFC cyan (shipped as #5CCDDA, not neon), #FFFFFF and #303030. Layout still follows inspiration2.png: dark sidebar, cool light canvas, white cards.
- Every goal owns a colour and an emoji (stored in the browser, editable) that follow it through every chart. No pill tags.
- Sidebar + header structure, big "left to spend today" number on top.
- Voice: short, plain, numbers first. No explanatory grey helper lines or punchlines.

## Evidence on Hand
Demo presets in `app.js` (chill_3goals, discipline_over, pre_payday, spike_anomaly, speeding_up, …). No real user data, testimonials or metrics — do not fabricate any.

## Product Principles
1. A glance beats a sentence: every state is shown as a visual (bar, gauge, chart, colour), not a phrase.
2. Numbers first, labels short.
3. Compare actual against recommended wherever possible.
4. One section per tab; never one big cluster page.
