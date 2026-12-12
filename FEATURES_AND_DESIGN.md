# PocketGoal — Features & Design Decisions

PocketGoal is a lightweight, zero-dependency local web app: a **C (WinSock2) backend** (`server.c`) and a **vanilla HTML/CSS/JS frontend** (`index.html`). It budgets daily spending while saving toward up to three prioritized goals. It adapts to real spending behavior, month-end paydays and weekdays, and forecasts how likely the goals are to succeed.

All maths runs in C. The browser only displays what `server.c` writes.

---

## 1. Core Features

### 1.1 Two-Phase Cash Flow & Payday Survival
* **Phase 1 (before payday):** with a month-end salary coming, the daily pool is `cash on hand ÷ days until payday`, so cash never runs out before salary day.
* **Phase 2 (after payday):** the pool is recalculated across remaining cash and upcoming paydays through the last goal deadline.
* **Spendable Cushion:** `(cash + future salaries − today's spend) − remaining goal cost` separates temporary tightness from real unaffordability.

### 1.2 Weekday-Aware Limits *(proposal feature E)*
* The spend part of the pool is weighted by day of week: **Mon–Thu get 8 shares, Fri–Sun get 12 shares**, normalised so a full week still spends exactly 7 normal days.
* In practice: Mon–Thu allowance ×0.82, Fri–Sun ×1.24.
* The forward simulators use the same weights, so deadline checks match what the user actually sees.

### 1.3 Streaks & No-Spend Bonus *(proposal feature E)*
* **Under-budget streak:** consecutive days spent within the allowance, plus the best streak ever.
* **No-spend days:** a day with ฿0 spending earns **+10% on the next day's allowance**.
* No bonus is given while a Discipline payback is running.
* Everything is worked out from `history.txt`, so imported history sets streaks automatically.

### 1.4 Overspend Recovery Modes
Users pick how the app reacts when spending goes over the daily allowance. They can switch at any time from the top bar.
* **Chill Mode (flexible deadlines):** keeps the user's Save/Spend split. A forward day-by-day simulator (`find_minimum_delay_days`) finds the smallest number of days to push unfunded deadlines back. If the plan has enough slack, nothing moves.
* **Discipline Mode (locked deadlines) + Dynamic Amortization** — see 1.5.

### 1.5 Dynamic Amortization *(proposal algorithm 3, Discipline mode)*
The overspend is **paid back over the next 7 days** instead of being taken out of tomorrow.
* Each day's payback = `remaining debt ÷ payback days left`.
* **A day's allowance never drops below 50% of its normal size.** If that floor is hit, the leftover debt carries over and the window stretches.
* Spending below the allowance pays the debt back faster. Overspending again adds to the debt and restarts the 7-day window.
* The deadline check includes the payback plan. Only if the deadlines still can't be met does Discipline raise the Save % — to the *smallest* % that works, never below the user's chosen split.
* The split **relaxes back** to the user's own % once it is no longer needed.
* Deadlines move only if even 100% Save can't make it.
* *Why it replaced the old rule:* before, Discipline recovered the whole overspend in one day by raising Save % (often to 100%, ฿0/day), and that % never came back down. That is the "drop Saturday to ฿0" frustration the proposal wanted to avoid.

### 1.6 Monte Carlo Forecast *(proposal algorithm 1)*
* Simulates **1,000 possible futures** from today to the last deadline with C's `rand()`.
* Each simulated day's spending = `allowance × r`, where `r` is drawn from a normal distribution (Box-Muller) with the **mean and standard deviation of the user's own `spent ÷ limit` ratio** from history.
* With fewer than 3 history days it assumes `r = 100% ± 30%` and says so in the UI.
* Reports "**X in 1,000** timelines hit every deadline", plus a per-goal success %.
* Discipline payback is simulated inside each timeline. Chill delays are not applied, because the forecast measures the deadlines as they stand now.
* Uses a fixed seed (`MC_SEED`) so the number doesn't jump on every refresh.
* Example: preset 6 is "On Track" by the plain plan, but its uneven spending history gives about a **56%** chance.

### 1.7 Spending Velocity & Anomaly Detection *(proposal algorithm 2)*
* **EMA velocity:** fast 3-day EMA ÷ slow 14-day EMA of daily spending. A result of **≥1.5×** is flagged as *Speeding up*.
* **z-score:** an exponentially weighted mean and variance (α = 2/15) form the "normal" baseline. `z = (spent − EW mean) ÷ EW sd`, with the sd floored at `max(15% of mean, ฿5)` so near-constant histories don't explode.
* `z ≥ 2` today → *Spike today*. Yesterday → *Spike yesterday*.
* Needs at least 5 history days. Before that it shows *Learning*.

### 1.8 Three-Goal Priority Queue, Deadline Hold & Purchase
* **Sequential funding #1 → #2 → #3**, with reorder (↑/↓), add and remove.
* **#1 holds until its deadline** (`WAIT_DEADLINE`). **#2/#3 can be bought early** (`BUYABLE_SAFE`) when the simulator proves #1 and the others stay on schedule.
* **Mark as Bought** (`POST /buygoal`) pays from the goal's own locked fund. Cash on hand does not change, because that money already left it when it was locked.
* **Remove goal** (`POST /delgoal`) asks for confirmation and returns the goal's locked money to cash on hand.

### 1.9 Plan Reset, End-of-Day Review & Calendar
* **Reset Plan** deletes `plan.txt`, `goals.txt`, `history.txt` and `insights.txt` after confirmation.
* **End-of-Day modal** shows today's spend, the amount locked into goals, tomorrow's cash, any salary deposit, and the mode's reaction (delay or payback plan).
* The preview comes from the same `close_day()` function that really closes the day, so it always matches.
* **Calendar** shows daily spending (within budget / overspent), today, paydays and goal buy dates.

### 1.10 Input Validation
* Finite, non-negative numbers are enforced in JS (`Number.isFinite`) and C (`isfinite`).
* Save % must be 60–100, also on `/resplit`.
* Past dates are rejected (`ERR_PAST_DATE`). Imported plans must have a valid date and at least one goal.
* Adding to a full queue gives `ERR_QUEUE_FULL` instead of failing silently.
* A rejected import no longer wipes the current history.
* Requests up to 256 KB are accepted. Anything larger gets `413 ERR_TOO_LARGE` instead of being silently cut off.
* Goal deadlines can be at most ~5 years ahead (`MAX_PLAN_DAYS`, `ERR_DEADLINE_TOO_FAR`), so every request stays fast.
* Every action endpoint reports failure with a code (e.g. `ERR_BAD_GOAL_INDEX`, `ERR_NO_PLAN`) instead of replying `OK` when it did nothing. The page shows the message, and also says so when the server can't be reached.

### 1.11 Local-Only Server & Safe Saving
* The server listens on `127.0.0.1` only, so other devices on the network can't reach it.
* Requests must have `Host: localhost:8080` (or `127.0.0.1:8080`). If the browser sends an `Origin`, it must be the same. Other websites therefore can't reset or change the plan through your browser (`403 ERR_FORBIDDEN`).
* Each connection gets a 1 s receive timeout, so an idle browser connection can't freeze the single-threaded server.
* State files are written to `<name>.tmp` and then swapped in with `MoveFileExA(..., MOVEFILE_REPLACE_EXISTING)`. A crash mid-write leaves the previous file intact instead of an empty one.
* `/newday` writes the history row first, then the plan. If a crash hits between the two, the retry sees the day already in history and does not record it twice.
* On startup the server reloads the plan and recalculates every derived number, so files from an older build never show stale values.
* `history.txt` keeps growing, but only the latest 4,000 days are loaded for streaks, EMA and Monte Carlo.
* UTF-8 goal names (e.g. Thai) up to 80 characters.

---

## 2. Mock Data (Quick Test card)

Each preset button says what it tests and what to try. All dates are relative to today.

| # | Preset | What it tests | Try this |
|---|---|---|---|
| 1 | Chill 3-Goal Queue | Priority queue, Chill delay, calendar, payday | Log ฿300 → Next Day → deadlines move back |
| 2 | Discipline Overspend | Discipline + amortized payback. The plan already needs ~88% save, so the split also rises | Next Day → Payback card + forecast jump |
| 3 | Pre-Payday Survival | Two-phase pool, payday deposit, ฿0-spend recovery | Overspend once → pre-payday deficit |
| 4 | Spending Spike | EMA baseline + z-score → *Spike today* (z ≈ 17) | Compare with preset 5 |
| 5 | Speeding Up | EMA velocity ×1.55 → *Speeding up* | Next Day with no spending → speed drops |
| 6 | Monte Carlo: Risky Plan | Plan says On Track, but the forecast is only ≈ 561 in 1,000 | No-spend days → chance climbs |
| 7 | No-Spend Streak + Weekdays | 7-day streak, +10% bonus, Mon–Thu vs Fri–Sun | Next Day a few times |
| 8 | Mid-Payback (Discipline) | Imported ฿600 debt, 4 days left, 50% floor | Spend under the cap → debt clears faster |

**Custom mock data** can be JSON or pipe text:

```text
mode|balance|monthlyIncome|savePct|YYYY-MM-DD|spentToday|daysPassed[|baseSavePct|amortDebt|amortDaysLeft]
GOAL|name|price|YYYY-MM-DD|saved|delayedDays
HIST|YYYY-MM-DD|spent|limit|saved|overspent(0/1)
```

The JSON keys match the presets in `index.html`: `mode, balance, monthlyIncome, savePct, currentDate, spentToday, daysPassed, baseSavePct, amortDebt, amortDaysLeft, goals[], history[]`.

---

## 3. Files & Endpoints

| File | Written by | Contents |
|---|---|---|
| `plan.txt` | `save_state` | One line. Fields 0–6 + 21–23 are state; the rest are computed for the UI |
| `goals.txt` | `save_state` | `name\|price\|deadline\|saved\|delayedDays\|pendingDelay\|status` per goal |
| `history.txt` | `/newday`, `/import` | `date\|spent\|limit\|saved\|overspent` per closed day |
| `insights.txt` | `save_state` | `key=value` lines: Monte Carlo, EMA/z-score, streaks, weekday, payback |

`plan.txt` field order:
* 0 `mode`, 1 `balance`, 2 `income`, 3 `savePct`, 4 `date`, 5 `spentToday`, 6 `daysPassed`
* 7 `spendPct`, 8 `daysLeft`, 9 `paydaysLeft`, 10 `pool`, 11 `dailySave`, 12 `dailySpend`, 13 `effCap`, 14 `leftToday`, 15 `reqSavePct`, 16 `pendingDelay`, 17 `previewSavePct`, 18 `cushion`, 19 `daysToPayday`, 20 `status`
* 21 `baseSavePct`, 22 `amortDebt`, 23 `amortDaysLeft`
* 24 `weekdayWeight`, 25 `planCap`, 26 `bonus`, 27 `installment`, 28 `previewDebt`, 29 `previewAmortDays`

Old 21-field `plan.txt` files still load.

Endpoints: `GET / /plan /goals /history /insights`, `POST /setup /import /addgoal /movegoal /buygoal /delgoal /setmode /resplit /spend /newday /reset`. Any other `GET` returns `404`.

**C structs:** `PlanState`, `Goal`, `HistoryRow` (transaction log), `DailyMetrics`, `StreakInfo`, `SpendNoise`.

---

## 4. Key Design Decisions

| Decision | Choice | Why |
|---|---|---|
| Architecture | Single-file C HTTP server + flat pipe-delimited files + single-file HTML/JS | No external libraries, compiles instantly with `gcc`, state files are readable for grading, the server is the source of truth |
| Logging spends | Users log each expense | Needed for streaks, anomaly detection and the forecast. Slip/OCR import is the planned future upgrade |
| Income | Fixed monthly salary paid on the last day of the month | Simple and predictable for a student project |
| Date maths | Integer day numbers (days since 1970-01-01), no `mktime` | No timezone/DST surprises, and fast enough to run 1,000 Monte Carlo timelines on every request |
| Day-by-day simulation | Simulate every day to the last deadline | Paydays fall on irregular intervals and deadlines are staggered; exact waterfall across #1 → #2 → #3 |
| One `close_day()` for real + preview | `/newday` and the End-of-Day preview call the same function | The preview can never disagree with what actually happens |
| Minimum 60% Save | `MIN_SAVE_PCT = 60` (weekday weighting averages back to it over a week) | Goal-first tool, not a passive expense tracker |
| Amortization over 7 days, 50% floor | `AMORT_WINDOW_DAYS = 7`, `AMORT_FLOOR_RATIO = 0.5` | One bad day shouldn't wipe out the next. Students quit when a day drops to ฿0 |
| Monte Carlo uses the user's own ratio | Normal distribution on `spent ÷ limit` from history | Shows how *this* user's spending varies, not a made-up number |
| Fixed random seed | `srand(MC_SEED)` before each forecast | Same plan → same forecast, so the number doesn't flicker on refresh |
| `ZERO_SPEND_RECOVERY` vs `CANT_AFFORD` | `effCap == 0` is separate from `cushion < 0` | A temporary ฿0 allowance before payday isn't a failure |
| Dual validation | JS for instant feedback, C `400` codes for safety | Imported files and hand-made requests can't corrupt the state |

**Out of scope:** Wait Mode (cancelled), Guilty Pleasure Tax (cut), committed bills / 3-pool split (not built), slip OCR (future).

---

## 5. Build & Run

```bash
# Windows (MinGW / GCC) — the real target
gcc -O2 server.c -o app.exe -lws2_32
./app.exe            # then open http://localhost:8080
```

Run it from the folder that contains `index.html`. State files are created there and are git-ignored.

> `app.exe` in the repo is built from the **old** `server.c`. Rebuild it on Windows before demoing.

**Local Linux testing (not committed):** `.linux-build/` contains stand-in `winsock2.h` / `ws2tcpip.h` headers and `build.sh`. They let the same `server.c` compile on Linux without any `#ifdef`s:

```bash
.linux-build/build.sh && (cd some-run-dir && /path/to/.linux-build/pocketgoal)
```
