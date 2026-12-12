# Changelog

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
