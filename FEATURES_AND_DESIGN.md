# DreamCatcher — Features & Design Decisions

DreamCatcher is a lightweight, zero-dependency local web app: a **C (WinSock2) backend** (`server.c`) and a **vanilla HTML/CSS/JS frontend** (`index.html` for the layout, `style.css` for the styling, `app.js` for the page logic). It budgets daily spending while saving toward up to three prioritized goals. It adapts to real spending behavior, month-end paydays and weekdays, and forecasts how likely the goals are to succeed.

All maths runs in C. The browser only displays what `server.c` writes.

---

## 1. Core Features

### 1.1 Two-Phase Cash Flow & Payday Survival
* **Phase 1 (before payday):** with a month-end salary coming, the daily pool is `cash on hand ÷ days until payday`, so cash never runs out before salary day.
* **Phase 2 (after payday):** the pool is recalculated across remaining cash and upcoming paydays through the last goal deadline.
* **Pre-Payday Lock Ease:** the cash a plan starts with is usually last month's leftovers. Until the **first** salary after the plan starts, only the saving the deadlines actually need is locked, which can be 0% (`find_eased_save_pct`). The ease must still hold if the user overspends by **20% every day** (`EASE_STRESS_RATIO`), so it only spends real slack and the forecast doesn't drop. There is no ease during a Discipline recovery (payback running or split raised), nor when the plan starts on a payday. From the first payday on, the normal split (≥ 60%) applies.
  * Example: ฿1,900 cash, ฿10,000 salary in 19 days, 70% save, ฿12,000 goal in 60 days. Before: ฿30/day to spend. With the ease: ฿100/day. The goal is still funded 3 days before its deadline, and the forecast stays at 100%.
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
  * With **no salary**, a delay can't help (more days just means more days of spending), so Chill can't move deadlines. The page says so and offers a higher Save %, or cancelling/lowering a goal, instead.
* **Discipline Mode (locked deadlines) + Dynamic Amortization** — see 1.5.

### 1.5 Dynamic Amortization *(proposal algorithm 3, Discipline mode)*
The overspend is **paid back over the next 7 days** instead of being taken out of tomorrow.
* Each day's payback = `remaining debt ÷ payback days left`.
* **A day's allowance never drops below 50% of its normal size.** If that floor is hit, the leftover debt carries over and the window stretches.
* Spending below the allowance pays the debt back faster. Spending above the *normal* allowance again adds new debt and restarts the 7-day window, so the new debt is spread out too. Going over the reduced payback allowance while staying under the normal one still shrinks the debt, so it does not restart the window.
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

### 1.8a Late Goals Move Themselves (built for lazy users)
* If a goal reaches its date still short of its price, Next Day moves that goal's deadline to the **earliest date it can still be funded** at the current split (`extend_late_goals`). Other goals keep their dates. The card shows **LATE +Nd (new date set for you)**, and the Next Day review warns beforehand.
* No edit button is needed, and the plan never freezes on a missed date. Monte Carlo and the status then judge the new date instead of showing "impossible / 0%".
* If no date within 730 days works (e.g. no salary and not enough cash), the goal moves one day at a time and the page shows `CANT_AFFORD` with the fixes (cancel, lower, Fix cash).

### 1.8c Real Date vs App Date
* The app's date only moves on Next Day (that's also how the demo fast-forwards). The page compares it with today's **Bangkok date** (UTC+7, no daylight saving, so no time library is needed) on every refresh and once a minute. If the app is behind, a banner says how many days and asks the user to log each missed day and press Next Day. Being ahead (demo) shows nothing.
* New plans start on the Bangkok date (`bangkok_today`), whatever timezone the PC uses.

### 1.8b Fixing Mistakes: Undo Expense & Fix Cash
* **Undo last expense** (`POST /undospend`): today's expenses are listed under the input (up to the last 20) and can be taken back one by one, newest first. Closed days are final.
* **Big-expense check:** before logging an expense bigger than the cash left, or more than 3× today's allowance, the page asks "If it's a typo, press Cancel."
* **Fix cash** (`POST /setcash`): the user types ALL the money they really have right now, goal jars included (what a banking app shows). The server keeps the jars locked and sets `balance = real − jars + spentToday`, since today's expenses only leave `balance` when the day closes. This covers gifts, refunds, side income and forgotten expenses. Typing less than the jars makes cash negative, so the existing ฿0-until-recovered logic takes over.

### 1.8d Ask Before You Buy *(proposal features B + D)*
* The user types a price **before** buying (`POST /whatif`) and gets the answer to "Can I afford this today, and how many days does it delay my goal?"
* The server closes two **copies** of today: one with the price added, one without. Both go through the real `close_day()`, so the answer matches what Next Day would do. Nothing is saved: the handler never calls `save_state`.
* It answers for **both modes**. The user's mode is outlined; the other is marked "if you switch" and uses the same reset as switching mode.
  * **Chill:** how many days unfinished goals move back, and tomorrow's allowance before → after.
  * **Discipline:** how much goes into the payback, how many days until it's paid back (with vs without the buy, assuming the user spends exactly each allowance), any rise in Save %, and tomorrow's allowance before → after.
  * **Per goal (D):** each goal shows *on time*, *+N days → new date*, or *not ready by its date* (from the simulator's per-goal result). Example: "Concert on time, iPad +1 day".
* A headline says whether it fits today's remaining allowance, how far over it is, or that it's more than the cash on hand.
* **Buy it** logs the price through the normal `/spend`. **Not now** closes the answer. Any change to the plan clears it, since it would be out of date.
* Note: tomorrow's allowance can drop by more than the price ÷ days. Buying loses the no-spend bonus, and in Discipline a payback switches off the pre-payday ease (1.1). The what-if shows these effects instead of hiding them.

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
* Every amount (cash, salary, price, expense, fixed cash) is capped at ฿1,000,000,000 (`MAX_AMOUNT`, `ERR_AMOUNT_TOO_LARGE`), so a typo like `1e300` can't break the maths.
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

### 1.12 Phone-First Interface
* One page, five tabs (bottom bar): **Today, Goals, Insights, History, More**. The URL hash keeps the tab on refresh (`#insights`).
* An orange header is always on top. It shows the one number that matters, **left to spend today** (or how far over), a used/left bar, the status in a few words, and days to payday.
* **Today** has what a normal day needs:
  * the status, with a tap-to-open "Why?"
  * the goal being saved for, with its buy date, today's saving and its on-time chance
  * Log expense and Ask Before You Buy
  * Next Day
* **Insights** has two charts drawn in plain SVG (no library), plus the money breakdown, streak and payback:
  * **Will I make it?** (Monte Carlo): the chance each goal is fully saved by each date, with the buy date marked and its exact on-time %. The C forecast records *when* each goal gets fully saved in each of the 1,000 timelines and writes the 5%…100% points (`mc_goalN_cdf`), so the curve is exact data, not smoothed.
  * **Your spending** (EMA + z-score): the last 20 days and today against each day's allowance, with the "usual range" (EW mean ± 2 SD) the z-score is measured against.
* **Desktop (1000px and wider):** the tab bar becomes a left sidebar, the page widens to about 1040px, and cards sit two per row (Today: goal + Log expense; Insights: the two charts side by side; Goals: one card per goal). Narrower screens keep the phone layout.
* Colours: white base; KMUTT orange `#FA4616` for actions and "over"; yellow `#FFC72C` for highlights; grey `#7B8189` only for secondary text.
* **Installable:** `manifest.webmanifest` + `icon.svg`, so Chrome/Edge offer "Install app" and it opens in its own window. The server is still `127.0.0.1` only (1.11), so a phone can't reach it unless that is changed on purpose.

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
| 9 | Pre-Payday Lock Ease | ฿1,900 until a ฿10k salary, 70% save, ฿12,000 goal in 60 days → 0% locked before payday | Next Day until payday → the 70% lock returns |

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
| `goals.txt` | `save_state` | `name\|price\|deadline\|saved\|delayedDays\|pendingDelay\|status\|lateDays` per goal (`lateDays` = part of the delay from auto-moving a missed date) |
| `history.txt` | `/newday`, `/import` | `date\|spent\|limit\|saved\|overspent` per closed day |
| `insights.txt` | `save_state` | `key=value` lines: Monte Carlo (incl. per-goal funded-day points for the chart), EMA/z-score, streaks, weekday, payback, today's eased split |

`plan.txt` field order:
* 0 `mode`, 1 `balance`, 2 `income`, 3 `savePct`, 4 `date`, 5 `spentToday`, 6 `daysPassed`
* 7 `spendPct`, 8 `daysLeft`, 9 `paydaysLeft`, 10 `pool`, 11 `dailySave`, 12 `dailySpend`, 13 `effCap`, 14 `leftToday`, 15 `reqSavePct`, 16 `pendingDelay`, 17 `previewSavePct`, 18 `cushion`, 19 `daysToPayday`, 20 `status`
* 21 `baseSavePct`, 22 `amortDebt`, 23 `amortDaysLeft`
* 24 `weekdayWeight`, 25 `planCap`, 26 `bonus`, 27 `installment`, 28 `previewDebt`, 29 `previewAmortDays`
* 30 `todaySavePct` (split used today; below `savePct` while the pre-payday ease is active)
* 31 `todaySpends` — today's expenses, comma-separated, oldest first (`-` when none). State: cleared by `/newday`
* 32 `previewLateGoals` (goals that would miss their date if the day closed now)

Old 21-field `plan.txt` files still load.

Endpoints: `GET / /style.css /app.js /manifest.webmanifest /icon.svg /plan /goals /history /insights`, `POST /setup /import /addgoal /movegoal /buygoal /delgoal /setmode /resplit /spend /whatif /undospend /setcash /newday /reset`. `/whatif` is the only POST that never saves. Any other `GET` returns `404`.

**C structs:** `PlanState`, `Goal`, `HistoryRow` (transaction log), `DailyMetrics`, `StreakInfo`, `SpendNoise`.

---

## 4. Key Design Decisions

| Decision | Choice | Why |
|---|---|---|
| Architecture | Single-file C HTTP server + flat pipe-delimited files + plain HTML, CSS and JS files | No external libraries, compiles instantly with `gcc`, state files are readable for grading, the server is the source of truth |
| Logging spends | Users log each expense | Needed for streaks, anomaly detection and the forecast. Slip/OCR import is the planned future upgrade |
| Income | Fixed monthly salary paid on the last day of the month | Simple and predictable for a student project |
| Date maths | Integer day numbers (days since 1970-01-01), no `mktime` | No timezone/DST surprises, and fast enough to run 1,000 Monte Carlo timelines on every request |
| Day-by-day simulation | Simulate every day to the last deadline | Paydays fall on irregular intervals and deadlines are staggered; exact waterfall across #1 → #2 → #3 |
| One `close_day()` for real + preview | `/newday` and the End-of-Day preview call the same function | The preview can never disagree with what actually happens |
| Minimum 60% Save | `MIN_SAVE_PCT = 60` (weekday weighting averages back to it over a week) | Goal-first tool, not a passive expense tracker |
| Ease the lock before the first payday | Lock only what the deadlines need, stress-tested at +20% spending | "Pay yourself first": the salary does the saving. Squeezing last month's leftovers (e.g. ฿30/day) makes students quit, even when the plan has plenty of room |
| Amortization over 7 days, 50% floor | `AMORT_WINDOW_DAYS = 7`, `AMORT_FLOOR_RATIO = 0.5` | One bad day shouldn't wipe out the next. Students quit when a day drops to ฿0 |
| Monte Carlo uses the user's own ratio | Normal distribution on `spent ÷ limit` from history | Shows how *this* user's spending varies, not a made-up number |
| Fixed random seed | `srand(MC_SEED)` before each forecast | Same plan → same forecast, so the number doesn't flicker on refresh |
| `ZERO_SPEND_RECOVERY` vs `CANT_AFFORD` | `effCap == 0` is separate from `cushion < 0` | A temporary ฿0 allowance before payday isn't a failure |
| Dual validation | JS for instant feedback, C `400` codes for safety | Imported files and hand-made requests can't corrupt the state |

**Out of scope:** Wait Mode (cancelled), Guilty Pleasure Tax (cut), committed bills / 3-pool split (dropped: users enter cash and income *after* fixed bills, and goal money is already locked apart from spendable cash, so two of the three pools already exist), slip OCR (future).

---

## 5. Build & Run

```bash
# Windows (MinGW / GCC) — the real target
gcc -O2 server.c -o app.exe -lws2_32
./app.exe            # then open http://localhost:8080
```

Run it from the folder that contains `index.html`, `style.css`, `app.js`, `manifest.webmanifest` and `icon.svg`. State files are created there and are git-ignored.

> `app.exe` in the repo is built from the **old** `server.c`. Rebuild it on Windows before demoing.

**Local Linux testing (not committed):** `.linux-build/` contains stand-in `winsock2.h` / `ws2tcpip.h` headers and `build.sh`. They let the same `server.c` compile on Linux without any `#ifdef`s:

```bash
.linux-build/build.sh run    # builds .linux-build/app, starts it from the project folder
```
