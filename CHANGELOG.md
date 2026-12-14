# Changelog

## Fix: Discipline gave a bigger pre-payday allowance than Chill

Before the first payday the server eases the save split to the smallest one that still keeps every deadline if you overspend by 20% every day. In Discipline that stress test also ran the 7-day payback, which cancelled the 20% overspend it was meant to absorb, so the stricter mode got the bigger allowance (฿309 vs ฿177 on the same plan). The stress test now always runs as Chill, and both modes get the same allowance until an overspend starts a payback.

## UI-revamp, P3R palette

- New primary colours: #303030 sidebar and text, a #1269CC blue big-number card and buttons, a softened cyan (#5CCDDA) for the active tab, today and "within", and #6D9AC7 steel blue for ordinary spending bars. The canvas is now a cool light grey-blue.
- The big-number card is blue while you are within the allowance and turns #303030 once you are over, so the coral "Over by" figure stays readable.
- Goal colours sky and mint were swapped for leaf green and cocoa so goals don't look like the app's own blue and cyan. Saved looks using the old colours move over automatically.
- The app icon is now a moyai (stone head) on the blue tile, with cyan glints in the eyes.

## UI-revamp, round 2

New look based on inspiration2: a dark rounded sidebar, a warm off-white canvas, white cards and one lime accent. Coral means over; red only marks an unusual spike. The orange/yellow palette requirement is lifted.

### Changed
- **Hero:** a dark card. Over the allowance it reads **"Over by ฿278"** in coral. It never shows a negative amount.
- **Goals have a look:** each goal gets a colour and an emoji, picked from its name (🎧 headphones, ✈️ trips…) and editable with the brush button on its card. The look is stored in the browser (`localStorage`) under the goal's name, so `server.c` is unchanged. Each goal's colour follows it everywhere: hero, money bar, timeline, calendar, forecast.
- **Goals tab:** product cards (big picture tile, saved/price bar, buy date, on-time chance as 10 ticks) with priority, bought and remove controls.
- **Today:** a strip of goal cards under the hero. The saving part of the money bar shows which goal tonight's saving goes to.
- **Forecast, four visuals:**
  - 1,000 dots, one per simulated future, lime when every goal is on time.
  - Per-goal cards of 100 dots, on time and late.
  - A chart of the chance each goal is ready by each date, with buy-date targets.
  - The savings fan over goal-coloured zones, with 24 sample futures coloured made / missed.
- **Spending:** thin rounded bars (dark = within, coral = over, red = unusual, lime = today) against a violet recommended line, and a lollipop z-score chart with the unusual zone shaded.
- **Font:** Figtree (OFL), self-hosted at `vendor/figtree-latin.woff2`. It replaces Inter, and the `server.c` whitelist is updated.

## UI-revamp

Desktop-first redesign. The phone layout is retired. Same palette: white, `#FA4616` orange, `#FFC72C` yellow, plus a support green for "within budget / on time".

### Changed
- **One visual rule throughout:** a filled bar for what was spent, a tick for what was recommended, and orange stripes for anything over. It replaces the pill tags, the "Why?" alert banner and the plain stat boxes.
- **Sidebar tabs** renamed to say what each holds: Today, Goals, Forecast, Spending, Calendar, Settings. The Chill/Discipline switch sits in the top bar.
- **Hero:** the big "left today" number, with an allowance meter, a payday countdown, the last 7 days as dots, and the on-time chance.
- **Today:** a bar showing where today's money goes. Spent fills up to the allowance tick, and anything past it turns to stripes and eats into saving. Below it, an "If today ends now" timeline: each goal has a buy-date tick and a dot at its likely-saved date (orange when it lands past the tick), a +Nd shift in Chill, a 7-day payback in Discipline, or a Now-vs-Need save meter with a one-tap fix.
- **Calendar:** each day shows spent, a meter against its allowance, % used and an unusual-day dot. Clicking a day shows that day's meter with "Under/Over ฿X" written on it, and a vs-usual scale with the unusual tick at 2. The month summary shows a spent-vs-allowed bar and one column per day against a dashed 100% line, with the biggest day outlined.
- **Forecast and Spending headers:** labelled scales with reference ticks (futures that make it vs half, usual spending vs allowance, usual day vs recommended, today's z on a −2…4 scale). They replace the rows of same-size KPI cards.
- **Charts** now use Chart.js 4.6.3, vendored at `vendor/chart.umd.min.js`.
  - Forecast: a fan chart of total savings across the 1,000 timelines (5–95% and 25–75% bands, goal-price lines, buy dates). Below it, a dot plot of when each goal is ready, where each dot is 50 futures.
  - Spending: spent vs recommended, with the z-score "usual range" band, plus a per-day z-score chart with the unusual line at 2.
- **Inter** is now self-hosted (`vendor/inter-latin.woff2`), so the app works offline.
- Grey helper sentences are removed and the copy is shortened.

### Server (`server.c`)
- The Monte Carlo now records total saved per day in each timeline. It writes `mc_path_days`, `mc_band_p5/p25/p50/p75/p95` and `mc_sample_paths`. The forecast numbers are unchanged.
- It writes each history day's z-score and baseline (`z_series`, `base_series`, `sd_series`, `sd_today`) for the spending chart.
- Page files are now sent byte for byte (`send_static_file`), so the binary font isn't cut short. The whitelist adds the two `vendor/` files.

### Demo data
- New **Full month** preset: 45 days of weekday-weighted history with two spikes and two no-spend days, a salary and 3 goals. It fills every chart.

## huge-revamp (DreamCatcher)

Starts from `5c9e1ea` ("Harden server: localhost-only, request checks, crash-safe saves, clear errors"). Full details of every feature are in `FEATURES_AND_DESIGN.md`.

### New
- **Ask Before You Buy** (proposal features B + D). Type a price and see what buying it would do, before you pay. `POST /whatif` runs the real end-of-day code on copies of today, with and without the price, and **saves nothing**. It shows both modes side by side:
  - Chill: how many days each goal moves and its new date.
  - Discipline: tomorrow's allowance and how many days the payback lasts.
  - Per goal: on time / +N days → new date / not ready by its date.
  - A **Buy it** button logs the price through `/spend`.
- **Monte Carlo chart** ("Will I make it?"). For each goal, the chance it is fully saved by each date, with the buy date marked ("68% by 15 Mar"). The C forecast now records the day each goal gets fully saved in each of the 1,000 timelines and writes the 5%…100% points (`mc_goalN_cdf`, `mc_goalN_deadline_day`, `mc_goalN_never`), so the curve is real simulation output. The existing forecast numbers are unchanged.
- **Spending chart** (EMA + z-score). The last 20 days plus today against each day's allowance: over-budget days in orange, with the shaded "usual range" the z-score measures against. The text explains it in baht.
- **Pre-payday lock ease.** Until the first salary, only lock what the deadlines need. It is stress-tested at +20% spending and turned off during a Discipline payback.
- **Late goals move themselves.** A goal that reaches its date unfunded gets moved to the earliest date it can still be funded, instead of freezing the app.
- **Undo last expense** (today only), **big-expense check** ("typo?"), **Fix cash** (set cash to your real balance), and a `MAX_AMOUNT` cap on every amount.
- **Date banner.** It warns when the app's date is behind the real Bangkok date.

### Changed
- **Renamed to DreamCatcher** (was Goal Cap / PocketGoal).
- **New interface**, phone-first in the style of the KMUTT ModLink app:
  - An orange header always shows **left to spend today**, a used/left bar, the status and days to payday.
  - Tabs: Today, Goals, Insights, History, More. They are a bottom bar on phones and a left sidebar on screens 1000px and wider, where cards also sit two per row.
  - Palette: white, `#FA4616`, `#FFC72C`, with `#7B8189` for secondary text.
  - Installable as an app (`manifest.webmanifest`, `icon.svg`).
- **Files split:** `index.html` (markup), `style.css`, `app.js`. The server serves only a fixed list of page files: `/style.css`, `/app.js`, `/manifest.webmanifest`, `/icon.svg`. Anything else still gets 404, including `/plan.txt` and `../` paths.
- **Discipline payback** only restarts when you go over the *normal* allowance. Before, spending a little less than the reduced allowance also restarted it on gentler terms.

### Fixed
- **`escapeHtml` was a no-op.** It replaced each character with itself, so a goal name like `<img src=x onerror=...>` ran as code on the page (XSS). It now escapes `& < > " '`.

### Kept from `5c9e1ea`
Localhost-only server with Host/Origin checks, crash-safe (atomic) saves, clear error codes, Monte Carlo, EMA/z-score, weekday weights, streaks and amortized payback.

## About `1109989` ("fix edge cases") on KuyCPE101 main

That commit and this branch both rewrote `server.c` and `index.html` from `5c9e1ea`, in different directions, so they conflict on every file. This branch merges it with the **DreamCatcher versions kept**. Nothing is lost from git history: `1109989` is still a parent of the merge commit.

What `1109989` had, and where it stands here:

| In `1109989` | Here |
|---|---|
| Undo last expense (`/undospend`) | Included (our own version, today only) |
| Add income (`/income`) | Covered by **Fix cash**, which sets cash to your real total |
| `MAX_AMOUNT_THB` caps | Included as `MAX_AMOUNT` |
| Redo expense (`/redospend`) | **Not included.** Could be added on top of Undo. |
| Edit goal (`/editgoal`: name, price, date) | **Not included.** Left out on purpose: a missed date moves itself. To change a price, cancel and re-add the goal; its saved money comes back. |
| Removed the localhost/Host/Origin checks, atomic saves, Monte Carlo, z-score, streaks and payback | **Kept** here |
| Rebuilt `app.exe` | **Not included.** `app.exe` must be rebuilt from this `server.c`: `gcc -O2 server.c -o app.exe -lws2_32` |
