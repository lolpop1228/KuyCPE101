# PocketGoal — Features & Design Decisions

PocketGoal is a lightweight, zero-dependency local web application built with a **C (WinSock2) backend** (`server.c`) and a **vanilla HTML/CSS/JavaScript frontend** (`index.html`). It helps users budget daily spending while saving toward up to three prioritized financial goals, dynamically adapting to real-world spending behavior and payday cycles.

---

## 1. Core Features Implemented

### 1.1 Two-Phase Cash Flow & Payday Survival Engine
* **Phase 1 (Pre-Payday Survival):** When a user has a monthly salary arriving at the end of the month, PocketGoal calculates the daily pool strictly from **current cash on hand divided by days until the next month-end payday** (`balance / days_to_payday`). This prevents running out of cash before payday.
* **Phase 2 (Post-Payday Ramp-Up):** Once the month-end salary lands (`is_month_end`), the daily pool automatically recalculates across remaining cash and upcoming paydays through the goal deadlines.
* **Spendable Cushion Tracking:** Continuously computes `Projected Cash (Balance + Future Salaries - Today's Spend) - Remaining Goal Cost` to distinguish temporary cash-flow tightness from genuine unaffordability.

### 1.2 Dual Overspend Recovery Modes
Users choose how the system reacts when daily spending exceeds the safe daily spend cap:
* **Chill Mode (Flexible Deadlines):** Keeps the user's Save % / Spend % split steady. If overspending occurs, a forward day-by-day simulator (`find_minimum_delay_days`) finds the exact minimum number of days to push uncompleted deadlines back so the user can catch up without stress.
* **Discipline Mode (Strict Deadlines):** Locks target deadlines and automatically tightens tomorrow's Save % (`compute_discipline_next_save_pct`)—shrinking daily Spend % down to `0%` (`฿0.00/day`) if necessary—to recover the shortfall on time. Deadlines only shift if even `100% Save / 0% Spend` is mathematically insufficient.
* **Switchable Mid-Plan:** Users can toggle between Chill and Discipline modes at any time from the top navigation bar.

### 1.3 Three-Goal Priority Queue, Deadline Hold & Purchase Completion
* **Sequential Priority Funding (`#1 → #2 → #3`):** Daily savings flow into Priority `#1` first until it reaches 100%, then overflow into Priority `#2` and `#3`. Users can reorder (`↑`/`↓`), add, or remove individual goals at any time.
* **Priority #1 Deadline Hold (`WAIT_DEADLINE`):** Even if Priority `#1` reaches 100% funding early, it stays locked (`HOLD TIL DEADLINE`) until its target buy date arrives to prevent impulse spending and preserve budget stability.
* **Safe Early-Buy for Priority #2 & #3 (`BUYABLE_SAFE`):** If Priority `#2` or `#3` reaches 100% funding before its deadline, the forward simulator (`is_secondary_goal_safe_to_buy_now`) verifies whether purchasing it immediately leaves Priority `#1` (and all other goals) 100% on schedule. If safe, it unlocks **`BUYABLE NOW (SAFE)`**.
* **Mark as Bought (`POST /buygoal`):** Goals marked `BUY NOW (DEADLINE)` or `BUYABLE NOW (SAFE)` display a **Mark as Bought** button that validates readiness on the backend, deducts the item's price from tracked cash, and removes the completed goal from the queue.

### 1.4 Plan Reset / Cancel Tracking (`POST /reset`)
* **One-Click Cancellation:** A **Reset Plan** button in the top bar lets users cancel their active tracking plan at any time if they change their mind or want to start over.
* **Clean State Wipe:** Prompts for confirmation to prevent accidental data loss, removes `plan.txt`, `goals.txt`, and `history.txt` on the backend, hides the active dashboard/calendar, and restores the setup form to its default state.

### 1.5 End-of-Day Review & Interactive Calendar
* **End-of-Day Summary Modal:** Before advancing to the next day (`POST /newday`), users review today's spend, locked goal contribution, tomorrow's projected cash balance, any incoming salary deposit, and exact mode-specific adjustments (split tightening or deadline delay).
* **Spending & Payday Calendar:** Visualizes historical daily spending (`Within Budget` vs. `Overspent`), current simulation date (`TODAY`), month-end salary deposit dates, and goal purchase deadlines across months.

### 1.6 Quick-Test Mock Data Importer
* Includes 1-click preset scenarios (**Chill 3-Goal Queue**, **Discipline Overspend**, **Pre-Payday Survival**) plus a custom JSON / pipe-delimited text and file importer (`POST /import`) for rapid testing and demos.

### 1.7 Full-Stack Input Validation & Edge-Case Hardening
* **Non-Negative & Finite Numeric Enforcement:** Rejects negative balances/salaries (`< 0`), zero or negative expenses/prices (`<= 0`), and non-finite inputs (`NaN`, `Infinity`, `1e1000`) on both the frontend (`Number.isFinite`) and C backend (`isfinite`).
* **Past-Date Protection:** Blocks target dates earlier than the current simulation date in HTML (`min`), JavaScript, and C (`400 ERR_PAST_DATE`).
* **UTF-8 Safe Goal Names:** Supports multi-byte characters (such as Thai script) with a 512-byte C buffer, pipe-sanitized `strtok_s` parsing, an 80-character UI limit, and explicit HTTP `400` error alerts so invalid submissions never fail silently.

---

## 2. Key Design Decisions & Rationale

| Design Decision | Choice Made | Why It Was Chosen |
| :--- | :--- | :--- |
| **Architecture & Persistence** | Single-file C HTTP server (`server.c`) + flat pipe-delimited files (`plan.txt`, `goals.txt`, `history.txt`) + single-file HTML/JS UI | Zero external libraries, instant compilation with `gcc`, human-readable state files for easy debugging/grading, and strict server-side source of truth. |
| **Forward Day-by-Day Simulation** | Simulate each day from `current_date` to `max_deadline` (`can_fund_goals_on_schedule`) instead of a single closed-form division | Month-end paydays occur on irregular calendar intervals (28/29/30/31 days), and goals have staggered deadlines. Day-by-day simulation guarantees exact payday timing and accurate waterfall allocation across `#1 → #2 → #3`. |
| **Minimum 60% Daily Save Floor** | Enforce `MIN_SAVE_PCT = 60.0` | Ensures PocketGoal behaves as a goal-first discipline tool rather than a passive expense tracker, keeping savings prioritized over discretionary spending. |
| **Distinguishing `ZERO_SPEND_RECOVERY` vs. `CANT_AFFORD`** | Separate `eff_cap == 0` (temporary `฿0` daily spend allowance) from `spend_cushion < 0` (total projected cash < goal cost) | A user who overspends slightly or is waiting for payday may temporarily have `฿0/day` spend allowance while still being able to afford their goals once salary lands. Marking that as "FAILED" would give false alarms. |
| **Holding Priority #1 Until Deadline** | Priority `#1` stays `WAIT_DEADLINE` until `current_date >= deadline`, while `#2/#3` can unlock early (`BUYABLE_SAFE`) | Prevents early liquidation of the primary goal buffer while rewarding surplus savings on secondary goals when mathematically proven safe for `#1`. |
| **Full Plan Reset via File Removal** | `POST /reset` deletes `plan.txt`, `goals.txt`, and `history.txt` with a UI confirmation prompt | Deleting the state files cleanly returns the server to its uninitialized state without leaving stale history rows or orphaned goal records behind, while the confirmation dialog protects against accidental clicks. |
| **Dual Frontend + Backend Validation** | Validate inputs in JS *and* enforce strict `400 Bad Request` checks in `server.c` | Frontend validation gives immediate UX feedback; backend validation prevents malformed HTTP requests, imported mock files, or edge-case numbers (`-999`, `Infinity`) from corrupting state files. |

---

## 3. Build & Run Instructions

```bash
# Compile on Windows (MinGW / GCC)
gcc server.c -o app.exe -lws2_32

# Run the server
./app.exe