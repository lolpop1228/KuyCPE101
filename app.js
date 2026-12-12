const MIN_SAVE_PCT = 60;
const MAX_GOAL_NAME_CHARS = 80;
let selectedSetupMode = 'chill';
let currentPlan = null;
let currentGoals = [];
let historyMap = {};
let currentInsights = {};
let calYear = null;
let calMonth = null;

const statusLabels = {
  ON_TRACK: "ON TRACK — SPLIT HITS ALL GOALS",
  PRE_PAYDAY_SURVIVAL: "PHASE 1: SURVIVING UNTIL PAYDAY",
  SPLIT_TOO_LOW: "SAVE % TOO LOW FOR DEADLINES",
  WAITING_DEADLINE: "100% FUNDED — HOLDING UNTIL DEADLINE DAY",
  ALL_GOALS_FUNDED: "ALL GOALS READY TO BUY ON DEADLINE!",
  CANT_AFFORD: "FAILED — SPENDABLE CUSHION BELOW ฿0",
  OVERSPENT_TODAY: "OVERSPENT TODAY",
  PRE_PAYDAY_DEFICIT: "PRE-PAYDAY RECOVERY — ฿0 SPEND UNTIL PAYDAY",
  ZERO_SPEND_RECOVERY: "0-SPEND RECOVERY — ฿0 ALLOWANCE TODAY",
  DEADLINE_PASSED: "DEADLINE REACHED",
  NO_GOALS: "NO GOALS IN QUEUE"
};

const goalTagLabels = {
  ACTIVE: "ACTIVE",
  QUEUED: "QUEUED",
  WAIT_DEADLINE: "HOLD TIL DEADLINE",
  BUYABLE_SAFE: "BUYABLE NOW (SAFE)",
  BUY_NOW: "BUY NOW (DEADLINE)",
  OVERSPENT: "OVERSPENT",
  OVERDUE: "OVERDUE"
};

const backendErrorMessages = {
  ERR_PAST_DATE: "Target date has already passed. Please choose today or a future date.",
  ERR_NEGATIVE_BALANCE: "Cash on hand and monthly salary cannot be negative.",
  ERR_NEGATIVE_VALUE: "Mock data cannot contain negative balance, salary, price, or expense values.",
  ERR_INVALID_PRICE: "Goal price must be a valid finite number greater than 0.",
  ERR_INVALID_SPEND: "Expense amount must be a valid finite number greater than 0.",
  ERR_INVALID_SAVE_PCT: "Daily Save % must be between 60% and 100%.",
  ERR_EMPTY_GOAL_NAME: "Goal name cannot be empty.",
  ERR_MALFORMED_GOAL: "Goal data could not be parsed. Please keep goal names under 80 characters.",
  ERR_NO_GOALS: "Please add at least one goal.",
  ERR_NOT_READY_TO_BUY: "This goal is not ready to be marked as bought yet.",
  ERR_QUEUE_FULL: "The goal queue is full (max 3 goals).",
  ERR_MALFORMED_PLAN: "Mock data first line must be: mode|balance|income|save%|YYYY-MM-DD|spentToday|daysPassed",
  ERR_NO_PLAN: "No active plan yet. Start a plan or import mock data first.",
  ERR_TOO_LARGE: "Request is too large (import fewer history rows).",
  ERR_EMPTY_BODY: "Request body was empty.",
  ERR_DEADLINE_TOO_FAR: "Target date is too far away. Please choose a date within 5 years.",
  ERR_DEADLINE_REACHED: "The last deadline has been reached, so there is no next day to plan.",
  ERR_BAD_GOAL_INDEX: "That goal no longer exists. The page has been refreshed.",
  ERR_BAD_REQUEST: "The server could not understand that request.",
  ERR_FORBIDDEN: "The server refused the request. Open the app at http://localhost:8080.",
  ERR_WRITE_FAILED: "The server could not save your data. Check that the app folder is writable.",
  ERR_AMOUNT_TOO_LARGE: "That amount is too large (the limit is ฿1,000,000,000). Check for an extra zero.",
  ERR_NOTHING_TO_UNDO: "There is no expense from today left to undo.",
  ERR_INVALID_CASH: "Your real cash must be 0 or a positive number.",
  ERR_NETWORK: "Cannot reach the DreamCatcher server. Is app.exe still running?"
};

/* POSTs to the server and reports any failure. Returns true on success. */
async function postAction(path, body, failPrefix) {
  let res;
  try {
    res = await fetch(path, { method: 'POST', body });
  } catch (err) {
    alert(backendErrorMessages.ERR_NETWORK);
    return false;
  }
  if (!res.ok) {
    const code = (await res.text()).trim();
    alert(backendErrorMessages[code] || `${failPrefix} (${code || res.status}).`);
    if (code === 'ERR_BAD_GOAL_INDEX') loadAll();
    return false;
  }
  return true;
}

const anomalyLabels = {
  LEARNING: "Still learning",
  NORMAL: "Normal",
  SPIKE_TODAY: "Unusually high today",
  SPIKE_YESTERDAY: "Unusually high yesterday",
  SPEEDING_UP: "Speeding up"
};

const anomalyHints = {
  LEARNING: "your usual spending",
  NORMAL: "nothing out of the ordinary",
  SPIKE_TODAY: "today is far above your usual day",
  SPIKE_YESTERDAY: "yesterday was far above your usual day",
  SPEEDING_UP: "the last 3 days are 1.5× your usual or more"
};

/* Short status for the hero (the Today card explains it). tone: ok | warn | bad */
const heroStatus = {
  ON_TRACK: ["On track", "ok"],
  PRE_PAYDAY_SURVIVAL: ["On track · tight until payday", "ok"],
  SPLIT_TOO_LOW: ["Behind: save more", "warn"],
  WAITING_DEADLINE: ["All saved · waiting for the date", "ok"],
  ALL_GOALS_FUNDED: ["Ready to buy!", "ok"],
  CANT_AFFORD: ["Goals out of reach", "bad"],
  OVERSPENT_TODAY: ["Over budget today", "bad"],
  PRE_PAYDAY_DEFICIT: ["Recovering until payday", "warn"],
  ZERO_SPEND_RECOVERY: ["No-spend day", "warn"],
  DEADLINE_PASSED: ["Last goal date reached", "ok"],
  NO_GOALS: ["No goals yet", "warn"]
};

const monthNames = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

function formatBaht(num) {
  return '\u0E3F' + parseFloat(num).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatShortBaht(num) {
  const n = parseFloat(num);
  return '\u0E3F' + (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(0));
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* Today's date in Thailand (UTC+7 all year, no daylight saving),
 * whatever timezone this PC is set to. Matches the server. */
function getTodayISO() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function daysBetweenISO(fromISO, toISO) {
  return Math.round((Date.parse(toISO + 'T00:00:00Z') - Date.parse(fromISO + 'T00:00:00Z')) / 86400000);
}

/* The app's date only moves on Next Day. If it falls behind the real
 * (Bangkok) date, say so. Ahead is fine: that's the demo fast-forward. */
function renderDateBehindBanner() {
  const el = document.getElementById('dateBehindBanner');
  if (!el) return;
  const behind = currentPlan ? daysBetweenISO(currentPlan.currentDate, getTodayISO()) : 0;
  if (behind <= 0) {
    el.style.display = 'none';
    return;
  }
  el.style.display = 'block';
  el.innerHTML = `<strong>The app is ${behind} day${behind === 1 ? '' : 's'} behind.</strong> ` +
    `It's on <strong>${currentPlan.currentDate}</strong>, but today is <strong>${getTodayISO()}</strong> (Bangkok). ` +
    `For each missed day: log what you spent that day, then press <strong>Next Day</strong> ` +
    `(${behind} time${behind === 1 ? '' : 's'}).`;
}
setInterval(renderDateBehindBanner, 60000);

function addDaysISO(dateStr, daysToAdd) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + daysToAdd);
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function isLastDayOfMonthISO(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return d === new Date(y, m, 0).getDate();
}

function selectSetupMode(mode) {
  selectedSetupMode = mode;
  document.getElementById('optChill').className = 'mode-option' + (mode === 'chill' ? ' selected-chill' : '');
  document.getElementById('optDiscipline').className = 'mode-option' + (mode === 'discipline' ? ' selected-discipline' : '');
}

function previewSplit() {
  let s = parseFloat(document.getElementById('savePct').value);
  if (!Number.isFinite(s)) s = MIN_SAVE_PCT;
  s = Math.max(MIN_SAVE_PCT, Math.min(100, s));
  document.getElementById('splitPreviewHint').textContent = `${s}% Save / ${100 - s}% Spend each day`;
}

function addSetupGoalRow(name = '', price = '', deadline = '') {
  const container = document.getElementById('setupGoalRows');
  if (container.children.length >= 3) return;

  const today = getTodayISO();
  const idx = container.children.length + 1;
  const row = document.createElement('div');
  row.className = 'setup-goal-row';
  row.innerHTML = `
    <span class="priority-badge">#${idx}</span>
    <input type="text" class="sg-name" maxlength="${MAX_GOAL_NAME_CHARS}" placeholder="Goal #${idx} item name (max 80 chars)..." value="${escapeHtml(name)}" />
    <input type="number" class="sg-price" min="0.01" placeholder="Price (\u0E3F > 0)" step="0.01" value="${price}" />
    <input type="date" class="sg-deadline" min="${today}" value="${deadline}" />
    <button type="button" class="mini-btn del" onclick="removeSetupGoalRow(this)">×</button>
  `;
  container.appendChild(row);
  renumberSetupRows();
}

function removeSetupGoalRow(btn) {
  const container = document.getElementById('setupGoalRows');
  if (container.children.length <= 1) return;
  btn.parentElement.remove();
  renumberSetupRows();
}

function renumberSetupRows() {
  const container = document.getElementById('setupGoalRows');
  Array.from(container.children).forEach((row, i) => {
    row.querySelector('.priority-badge').textContent = `#${i + 1}`;
    row.querySelector('.sg-name').placeholder = `Goal #${i + 1} item name (max 80 chars)...`;
  });
  document.getElementById('setupAddRowBtn').style.display = (container.children.length >= 3) ? 'none' : 'inline-block';
}

function toggleCustomMockBox() {
  const box = document.getElementById('customMockBox');
  box.style.display = (box.style.display === 'none') ? 'block' : 'none';
}

async function resetPlan() {
  const ok = confirm("Cancel your current tracking plan and reset everything?\n\nThis will clear your active goals, locked savings progress, and calendar history so you can start over.");
  if (!ok) return;

  if (!await postAction('/reset', 'reset', 'Could not reset the plan')) return;

  currentPlan = null;
  currentGoals = [];
  historyMap = {};
  calYear = null;
  calMonth = null;

  document.getElementById('dashboard').style.display = 'none';
  document.getElementById('calendarCard').style.display = 'none';
  document.getElementById('topModeBar').style.display = 'none';

  document.getElementById('balance').value = '';
  document.getElementById('monthlyIncome').value = '0';
  document.getElementById('savePct').value = '60';
  previewSplit();
  selectSetupMode('chill');

  const container = document.getElementById('setupGoalRows');
  container.innerHTML = '';
  addSetupGoalRow();

  document.getElementById('setupCard').scrollIntoView({ behavior: 'smooth' });
}

async function sendImportObject(data) {
  const lines = [];
  const curDate = data.currentDate || getTodayISO();
  const rawSave = parseFloat(data.savePct ?? MIN_SAVE_PCT);
  const clampedSave = Number.isFinite(rawSave) ? Math.max(MIN_SAVE_PCT, Math.min(100, rawSave)) : MIN_SAVE_PCT;
  const bal = parseFloat(data.balance ?? 5000);
  const inc = parseFloat(data.monthlyIncome ?? 0);
  const spent = parseFloat(data.spentToday ?? 0);

  if (!Number.isFinite(bal) || bal < 0 || !Number.isFinite(inc) || inc < 0 || !Number.isFinite(spent) || spent < 0) {
    alert("Import rejected: balance, monthlyIncome, and spentToday must be finite non-negative numbers.");
    return;
  }

  const goalsList = (data.goals || []).slice(0, 3);
  for (const g of goalsList) {
    const dl = g.deadline || addDaysISO(curDate, 30);
    const priceVal = parseFloat(g.price || 0);
    if (!Number.isFinite(priceVal) || priceVal <= 0) {
      alert(`Cannot import goal "${g.name}": price must be a finite number greater than 0.`);
      return;
    }
    if (dl < curDate) {
      alert(`Cannot import goal "${g.name}": deadline (${dl}) has already passed current date (${curDate}).`);
      return;
    }
  }

  lines.push(
    `${data.mode || 'chill'}|${bal}|${inc}|${clampedSave}|${curDate}|${spent}|${data.daysPassed ?? 0}` +
    `|${data.baseSavePct ?? clampedSave}|${Math.max(0, data.amortDebt || 0)}|${Math.max(0, data.amortDaysLeft || 0)}`
  );

  goalsList.forEach(g => {
    const cleanName = String(g.name || 'Goal').replace(/\|/g, ' ').slice(0, MAX_GOAL_NAME_CHARS);
    lines.push(`GOAL|${cleanName}|${g.price}|${g.deadline || addDaysISO(curDate, 30)}|${Math.max(0, g.saved || 0)}|${g.delayedDays || 0}`);
  });

  (data.history || []).forEach(h => {
    lines.push(`HIST|${h.date}|${h.spent}|${h.limit}|${h.saved}|${h.overspent ? 1 : 0}`);
  });

  if (!await postAction('/import', lines.join('\n'), 'Import rejected')) return;
  calYear = null;
  calMonth = null;
  go('today');
  loadAll();
}

async function loadMockPreset(presetName) {
  const today = getTodayISO();

  if (presetName === 'chill_3goals') {
    await sendImportObject({
      mode: 'chill',
      balance: 8500,
      monthlyIncome: 25000,
      savePct: 60,
      currentDate: today,
      spentToday: 120,
      daysPassed: 4,
      goals: [
        { name: 'Sony WH-1000XM5', price: 8900, deadline: addDaysISO(today, 25), saved: 3400, delayedDays: 0 },
        { name: '27" 4K Monitor', price: 12500, deadline: addDaysISO(today, 50), saved: 0, delayedDays: 0 },
        { name: 'Tokyo Flight Ticket', price: 18000, deadline: addDaysISO(today, 80), saved: 0, delayedDays: 0 }
      ],
      history: [
        { date: addDaysISO(today, -4), spent: 180, limit: 220, saved: 330, overspent: false },
        { date: addDaysISO(today, -3), spent: 200, limit: 220, saved: 330, overspent: false },
        { date: addDaysISO(today, -2), spent: 340, limit: 220, saved: 210, overspent: true },
        { date: addDaysISO(today, -1), spent: 160, limit: 210, saved: 315, overspent: false }
      ]
    });
  } else if (presetName === 'discipline_over') {
    await sendImportObject({
      mode: 'discipline',
      balance: 6000,
      monthlyIncome: 22000,
      savePct: 65,
      currentDate: today,
      spentToday: 380,
      daysPassed: 2,
      goals: [
        { name: 'iPad Air', price: 14500, deadline: addDaysISO(today, 28), saved: 2600, delayedDays: 0 },
        { name: 'Mechanical Keyboard', price: 4200, deadline: addDaysISO(today, 45), saved: 0, delayedDays: 0 }
      ],
      history: [
        { date: addDaysISO(today, -2), spent: 110, limit: 130, saved: 240, overspent: false },
        { date: addDaysISO(today, -1), spent: 120, limit: 130, saved: 240, overspent: false }
      ]
    });
  } else if (presetName === 'pre_payday') {
    await sendImportObject({
      mode: 'chill',
      balance: 1000,
      monthlyIncome: 25000,
      savePct: 60,
      currentDate: today,
      spentToday: 0,
      daysPassed: 3,
      goals: [
        { name: 'Emergency Fund', price: 10000, deadline: addDaysISO(today, 35), saved: 2200, delayedDays: 0 },
        { name: 'Running Shoes', price: 4800, deadline: addDaysISO(today, 55), saved: 0, delayedDays: 0 }
      ],
      history: [
        { date: addDaysISO(today, -2), spent: 40, limit: 45, saved: 68, overspent: false },
        { date: addDaysISO(today, -1), spent: 35, limit: 45, saved: 68, overspent: false }
      ]
    });
  } else {
    await loadMoreMockPresets(presetName, today);
  }
}

// Builds `days` history rows ending yesterday. spentFn(i) gets 0 for the oldest day.
function buildHistory(today, days, limit, spentFn) {
  const rows = [];
  for (let i = 0; i < days; i++) {
    const spent = spentFn(i);
    rows.push({
      date: addDaysISO(today, i - days),
      spent,
      limit,
      saved: Math.max(0, limit * 1.5 - spent),
      overspent: spent > limit
    });
  }
  return rows;
}

async function loadMoreMockPresets(presetName, today) {
  if (presetName === 'spike_anomaly') {
    await sendImportObject({
      mode: 'chill', balance: 9000, monthlyIncome: 0, savePct: 60,
      currentDate: today, spentToday: 600, daysPassed: 14,
      goals: [{ name: 'Mirrorless Camera', price: 4000, deadline: addDaysISO(today, 40), saved: 1500 }],
      history: buildHistory(today, 14, 160, i => 140 + ((14 - i) * 37) % 40)
    });
  } else if (presetName === 'speeding_up') {
    await sendImportObject({
      mode: 'chill', balance: 9000, monthlyIncome: 0, savePct: 60,
      currentDate: today, spentToday: 0, daysPassed: 14,
      goals: [{ name: 'Mirrorless Camera', price: 4000, deadline: addDaysISO(today, 40), saved: 1500 }],
      history: buildHistory(today, 14, 160, i => (i >= 11 ? 400 : 150))
    });
  } else if (presetName === 'monte_carlo_risky') {
    await sendImportObject({
      mode: 'chill', balance: 6000, monthlyIncome: 0, savePct: 60,
      currentDate: today, spentToday: 0, daysPassed: 10,
      goals: [{ name: 'Concert Ticket', price: 3750, deadline: addDaysISO(today, 21), saved: 300 }],
      history: buildHistory(today, 10, 150, i => { const k = 10 - i; return k % 3 === 0 ? 230 : (k % 2 ? 150 : 110); })
    });
  } else if (presetName === 'streak_bonus') {
    await sendImportObject({
      mode: 'chill', balance: 7000, monthlyIncome: 0, savePct: 60,
      currentDate: today, spentToday: 0, daysPassed: 7,
      goals: [{ name: 'Nintendo Switch', price: 3000, deadline: addDaysISO(today, 30), saved: 400 }],
      history: buildHistory(today, 7, 100, i => (i === 6 ? 0 : 60 + i * 5))
    });
  } else if (presetName === 'mid_payback') {
    await sendImportObject({
      mode: 'discipline', balance: 8000, monthlyIncome: 0, savePct: 60,
      currentDate: today, spentToday: 0, daysPassed: 5,
      amortDebt: 600, amortDaysLeft: 4,
      goals: [{ name: 'Gaming Mouse', price: 2500, deadline: addDaysISO(today, 30), saved: 600 }],
      history: buildHistory(today, 5, 110, i => (i === 2 ? 300 : 80))
    });
  } else if (presetName === 'lock_ease') {
    await sendImportObject({
      mode: 'chill', balance: 1900, monthlyIncome: 10000, savePct: 70,
      currentDate: today, spentToday: 0, daysPassed: 0,
      goals: [{ name: 'Katana', price: 12000, deadline: addDaysISO(today, 60), saved: 0 }],
      history: []
    });
  }
}

async function importCustomMockText() {
  const raw = document.getElementById('customMockInput').value.trim();
  if (!raw) {
    alert("Paste JSON or pipe-formatted mock data first.");
    return;
  }
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      await sendImportObject(parsed);
    } catch (err) {
      alert("Invalid JSON format: " + err.message);
    }
  } else {
    if (!await postAction('/import', raw, 'Import rejected')) return;
    calYear = null;
    calMonth = null;
    go('today');
    loadAll();
  }
}

function handleMockFileUpload(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    document.getElementById('customMockInput').value = e.target.result;
  };
  reader.readAsText(file);
}

async function switchActiveMode(mode) {
  if (await postAction('/setmode', mode, 'Could not switch mode')) loadAll();
}

async function applyKeepFundResplit(newSavePct) {
  const body = String(Math.max(MIN_SAVE_PCT, newSavePct));
  if (await postAction('/resplit', body, 'Could not change the split')) loadAll();
}

async function moveGoal(idx, dir) {
  if (await postAction('/movegoal', `${idx}|${dir}`, 'Could not move goal')) loadAll();
}

async function markGoalAsBought(idx) {
  const g = currentGoals[idx];
  if (!g) return;
  const ok = confirm(`Mark "${g.name}" (${formatBaht(g.price)}) as bought?\n\nIt is paid from the goal's own locked fund (your cash on hand does not change), and the goal leaves the queue.`);
  if (!ok) return;

  if (await postAction('/buygoal', String(idx), 'Could not mark goal as bought')) loadAll();
}

async function deleteGoal(idx) {
  const g = currentGoals[idx];
  if (!g) return;
  const lines = [`Cancel "${g.name}"? This cannot be undone.`];
  lines.push(g.saved > 0.005
    ? `Its locked ${formatBaht(g.saved)} goes back into your cash on hand.`
    : `Nothing has been locked for it yet, so your cash does not change.`);
  const next = currentGoals[idx + 1];
  if (idx === 0 && next) lines.push(`"${next.name}" becomes goal #1 and gets all future savings.`);
  if (currentGoals.length === 1) lines.push(`This is your last goal: Next Day pauses until you add a new one.`);
  if (!confirm(lines.join('\n\n'))) return;
  if (await postAction('/delgoal', String(idx), 'Could not remove goal')) loadAll();
}

async function addNewGoalToQueue() {
  const name = document.getElementById('addGoalName').value.trim().replace(/\|/g, ' ');
  const priceStr = document.getElementById('addGoalPrice').value;
  const priceVal = parseFloat(priceStr);
  const dl = document.getElementById('addGoalDeadline').value;
  const minDate = currentPlan ? currentPlan.currentDate : getTodayISO();

  if (!name) {
    alert("Please enter a goal item name.");
    return;
  }
  if (name.length > MAX_GOAL_NAME_CHARS) {
    alert(`Goal name is too long (${name.length} chars). Please keep it within ${MAX_GOAL_NAME_CHARS} characters.`);
    return;
  }
  if (!priceStr || !Number.isFinite(priceVal) || priceVal <= 0) {
    alert("Goal price must be a finite number greater than 0.");
    return;
  }
  if (!dl) {
    alert("Please select a target buy date.");
    return;
  }
  if (dl < minDate) {
    alert(`Target date (${dl}) has already passed! Please choose ${minDate} or a future date.`);
    return;
  }

  if (!await postAction('/addgoal', `${name}|${priceVal}|${dl}`, 'Could not add goal')) return;
  document.getElementById('addGoalName').value = '';
  document.getElementById('addGoalPrice').value = '';
  document.getElementById('addGoalDeadline').value = '';
  loadAll();
}

function changeCalMonth(delta) {
  if (calYear === null || calMonth === null) return;
  calMonth += delta;
  if (calMonth < 0) { calMonth = 11; calYear -= 1; }
  else if (calMonth > 11) { calMonth = 0; calYear += 1; }
  renderCalendar();
}

function renderCalendar() {
  const p = currentPlan;
  if (!p) return;

  document.getElementById('calendarCard').style.display = 'block';
  document.getElementById('calMonthLabel').textContent = `${monthNames[calMonth]} ${calYear}`;

  const grid = document.getElementById('calGrid');
  grid.innerHTML = '';

  const firstWeekday = new Date(calYear, calMonth, 1).getDay();
  const daysInThisMonth = new Date(calYear, calMonth + 1, 0).getDate();

  let maxDeadline = p.currentDate;
  currentGoals.forEach(g => {
    if (g.deadline > maxDeadline) maxDeadline = g.deadline;
  });

  for (let i = 0; i < firstWeekday; i++) {
    const empty = document.createElement('div');
    empty.className = 'cal-cell empty';
    grid.appendChild(empty);
  }

  for (let d = 1; d <= daysInThisMonth; d++) {
    const mm = String(calMonth + 1).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    const dateStr = `${calYear}-${mm}-${dd}`;

    const cell = document.createElement('div');
    cell.className = 'cal-cell';

    const isToday = (dateStr === p.currentDate);
    const matchingGoals = currentGoals.map((g, idx) => ({ ...g, idx })).filter(g => g.deadline === dateStr);
    const isMonthEnd = (d === daysInThisMonth);
    const hasPayday = (p.monthlyIncome > 0 && isMonthEnd && dateStr >= p.currentDate && dateStr < maxDeadline);
    const hist = historyMap[dateStr];

    if (isToday) cell.classList.add('today');
    if (matchingGoals.length > 0) cell.classList.add('deadline-cell');
    if (hasPayday) cell.classList.add('payday-cell');
    if (hist) cell.classList.add(hist.overspent ? 'past-over' : 'past-ok');

    let badgesHtml = '';
    if (hist) {
      const cls = hist.overspent ? 'badge-spend-over' : 'badge-spend-ok';
      badgesHtml += `<div class="${cls}" title="Spent ${formatBaht(hist.spent)} / allowance ${formatBaht(hist.limit)}">${formatShortBaht(hist.spent)}</div>`;
    } else if (isToday) {
      const overToday = p.spentToday > p.effCap + 0.005;
      const cls = overToday ? 'badge-spend-over' : 'badge-spend-ok';
      badgesHtml += `<div class="${cls}">${formatShortBaht(p.spentToday)}</div>`;
    }

    if (hasPayday) {
      badgesHtml += `<div class="badge-salary" title="Month-end salary: +${formatBaht(p.monthlyIncome)}">Payday</div>`;
    }

    matchingGoals.forEach(g => {
      badgesHtml += `<div class="badge-goal" title="Buy date #${g.idx + 1}: ${escapeHtml(g.name)}">#${g.idx + 1} buy</div>`;
    });

    cell.innerHTML = `
      <div class="cal-day-top">
        <span class="cal-day-num">${d}</span>
        ${isToday ? '<span class="cal-today-tag">TODAY</span>' : ''}
      </div>
      <div class="cal-badges">${badgesHtml}</div>
    `;
    grid.appendChild(cell);
  }
}

function showNoPlan() {
  currentPlan = null;
  document.getElementById('dashboard').style.display = 'none';
  document.getElementById('calendarCard').style.display = 'none';
  document.getElementById('topModeBar').style.display = 'none';
  setHasPlan(false);
}

async function loadAll() {
  let texts;
  try {
    const responses = await Promise.all(['/plan', '/goals', '/history', '/insights'].map(u => fetch(u)));
    texts = await Promise.all(responses.map(r => (r.ok ? r.text() : '')));
  } catch (err) {
    alert(backendErrorMessages.ERR_NETWORK);
    return;
  }
  const [planRaw, goalsRaw, histRaw, insRaw] = texts;
  hideWhatif();   /* any earlier what-if answer is about a plan that just changed */

  const planText = planRaw.trim();
  const parts = planText.split('|');
  if (!planText || parts.length < 21) {
    showNoPlan();
    return;
  }

  currentPlan = {
    mode: parts[0],
    balance: parseFloat(parts[1]),
    monthlyIncome: parseFloat(parts[2]),
    savePct: parseFloat(parts[3]),
    currentDate: parts[4],
    spentToday: parseFloat(parts[5]),
    daysPassed: parseInt(parts[6]),
    spendPct: parseFloat(parts[7]),
    daysLeft: parseInt(parts[8]),
    paydaysLeft: parseInt(parts[9]),
    daily100: parseFloat(parts[10]),
    dailySave: parseFloat(parts[11]),
    dailySpend: parseFloat(parts[12]),
    effCap: parseFloat(parts[13]),
    leftToday: parseFloat(parts[14]),
    reqSavePct: parseInt(parts[15]),
    pendingDelay: parseInt(parts[16]),
    previewDiscPct: parseInt(parts[17]),
    spendCushion: parseFloat(parts[18]),
    daysToPayday: parseInt(parts[19]),
    status: parts[20],
    baseSavePct: parseFloat(parts[21] ?? parts[3]),
    amortDebt: parseFloat(parts[22] ?? 0),
    amortDaysLeft: parseInt(parts[23] ?? 0),
    weekdayWeight: parseFloat(parts[24] ?? 1),
    planCap: parseFloat(parts[25] ?? parts[13]),
    bonus: parseFloat(parts[26] ?? 0),
    installment: parseFloat(parts[27] ?? 0),
    previewDebt: parseFloat(parts[28] ?? 0),
    previewAmortDays: parseInt(parts[29] ?? 0),
    todaySavePct: parseFloat(parts[30] ?? parts[3]),
    todaySpends: (parts[31] && parts[31] !== '-') ? parts[31].split(',').map(Number).filter(Number.isFinite) : [],
    previewLateGoals: parseInt(parts[32] ?? 0) || 0
  };
  currentPlan.eased = currentPlan.todaySavePct < currentPlan.savePct - 0.05;
  renderDateBehindBanner();

  currentInsights = {};
  insRaw.trim().split('\n').forEach(line => {
    const eq = line.indexOf('=');
    if (eq > 0) currentInsights[line.slice(0, eq)] = line.slice(eq + 1);
  });

  const goalsText = goalsRaw.trim();
  currentGoals = [];
  if (goalsText) {
    goalsText.split('\n').forEach(line => {
      const gp = line.trim().split('|');
      if (gp.length >= 7) {
        currentGoals.push({
          name: gp[0],
          price: parseFloat(gp[1]),
          deadline: gp[2],
          saved: parseFloat(gp[3]),
          delayedDays: parseInt(gp[4]),
          pendingDelay: parseInt(gp[5]),
          status: gp[6],
          lateDays: parseInt(gp[7] ?? 0) || 0
        });
      }
    });
  }

  const histText = histRaw.trim();
  historyMap = {};
  if (histText) {
    histText.split('\n').forEach(line => {
      const hp = line.trim().split('|');
      if (hp.length === 5) {
        historyMap[hp[0]] = {
          spent: parseFloat(hp[1]),
          limit: parseFloat(hp[2]),
          saved: parseFloat(hp[3]),
          overspent: parseInt(hp[4]) === 1
        };
      }
    });
  }

  const p = currentPlan;
  if (calYear === null || calMonth === null) {
    const [cy, cm] = p.currentDate.split('-').map(Number);
    calYear = cy;
    calMonth = cm - 1;
  }

  document.getElementById('addGoalDeadline').min = p.currentDate;

  document.getElementById('topModeBar').style.display = 'block';
  document.getElementById('pillChill').className = 'mode-pill-btn' + (p.mode === 'chill' ? ' active-chill' : '');
  document.getElementById('pillDiscipline').className = 'mode-pill-btn' + (p.mode === 'discipline' ? ' active-discipline' : '');

  const dashCard = document.getElementById('dashboard');
  dashCard.style.display = 'block';
  dashCard.classList.toggle('impossible-mode', p.status === 'CANT_AFFORD');
  setHasPlan(true);

  const badge = document.getElementById('statusBadge');
  badge.className = `status-pill ${p.status}`;
  badge.textContent = statusLabels[p.status] || p.status;

  const paydayPill = document.getElementById('paydayPill');
  if (p.monthlyIncome > 0) {
    paydayPill.style.display = 'inline-block';
    paydayPill.textContent = p.daysToPayday > 0
      ? `Payday in ${p.daysToPayday}d (+${formatBaht(p.monthlyIncome)}) • ${p.paydaysLeft} total`
      : `${p.paydaysLeft} payday${p.paydaysLeft === 1 ? '' : 's'} left (${formatBaht(p.monthlyIncome)}/mo)`;
  } else {
    paydayPill.style.display = 'none';
  }

  const cushionPill = document.getElementById('cushionPill');
  cushionPill.className = p.spendCushion < -0.005 ? 'cushion-pill danger' : 'cushion-pill';
  cushionPill.textContent = `Spendable Cushion: ${formatBaht(p.spendCushion)}`;

  document.getElementById('simDatePill').textContent = `Sim Date: ${p.currentDate} (${p.daysLeft}d left)`;

  const futurePaydaySum = p.monthlyIncome * p.paydaysLeft;
  const totalGoalsPrice = currentGoals.reduce((acc, g) => acc + g.price, 0);
  const totalGoalsSaved = currentGoals.reduce((acc, g) => acc + g.saved, 0);

  const poolBasisText = (p.daysToPayday > 0)
    ? `Phase 1 Pool (${formatBaht(Math.max(0, p.balance))} ÷ ${p.daysToPayday}d to payday): <strong>${formatBaht(p.daily100)}</strong>`
    : `Today's 100% Pool: <strong>${formatBaht(p.daily100)}</strong>`;

  document.getElementById('walletMeta').innerHTML =
    `<span>Cash On Hand: <strong class="${p.balance < 0 ? 'neg' : ''}">${formatBaht(p.balance)}</strong> <button type="button" class="link-btn" onclick="fixCash()">Fix cash</button></span> • ` +
    (p.monthlyIncome > 0 ? `<span>Upcoming Salaries: <strong>+${formatBaht(futurePaydaySum)}</strong></span> • ` : '') +
    `<span>${poolBasisText}</span> • ` +
    `<span>Total Goals: <strong>${formatBaht(totalGoalsSaved)} / ${formatBaht(totalGoalsPrice)}</strong></span>`;

  document.getElementById('goalCountBadge').textContent = `${currentGoals.length} / 3 Goals`;
  document.getElementById('quickAddGoalBox').style.display = (currentGoals.length < 3) ? 'block' : 'none';

  const queueEl = document.getElementById('goalQueueList');
  queueEl.innerHTML = '';
  if (currentGoals.length === 0) {
    queueEl.innerHTML = `<div class="empty-note">All your goals are done! Add another one below, or start over from <strong>More</strong>.</div>`;
  }

  currentGoals.forEach((g, idx) => {
    const pct = g.price > 0 ? Math.min(100, (g.saved / g.price) * 100) : 100;
    const isBuyNow = g.status === 'BUY_NOW';
    const isBuyableSafe = g.status === 'BUYABLE_SAFE';
    const isWaitDeadline = g.status === 'WAIT_DEADLINE';
    const isActive = g.status === 'ACTIVE' || g.status === 'OVERSPENT' || g.status === 'OVERDUE';

    const itemDiv = document.createElement('div');
    itemDiv.className = 'goal-item-card'
      + (isActive ? ' active-goal' : '')
      + (isWaitDeadline ? ' wait-goal' : '')
      + ((isBuyNow || isBuyableSafe) ? ' funded-goal' : '');

    const tagText = goalTagLabels[g.status] || g.status;
    const bottomRightText = isBuyNow
      ? `<span class="goal-note strong">Its date is here: buy it!</span>`
      : isBuyableSafe
        ? `<span class="goal-note strong">Fully saved, safe to buy now</span>`
        : isWaitDeadline
          ? `<span class="goal-note">Fully saved · buy on ${fmtDate(g.deadline)}</span>`
          : `<span>Buy date <strong>${fmtDate(g.deadline)}</strong></span>`;

    const buyButtonHtml = (isBuyNow || isBuyableSafe)
      ? `<button type="button" class="mini-btn buy" onclick="markGoalAsBought(${idx})" title="Complete & Purchase Goal">✓ Mark as Bought</button>`
      : '';

    itemDiv.innerHTML = `
      <div class="goal-item-top">
        <div class="goal-item-left">
          <span class="priority-badge">Priority #${idx + 1}</span>
          <span class="goal-item-name">${escapeHtml(g.name)}</span>
          <span class="goal-state-tag ${g.status}">${tagText}</span>
          ${g.lateDays > 0 ? `<span class="goal-late-tag" title="It missed its date, so the app moved it to the earliest date it can be funded.">LATE +${g.lateDays}d (new date set for you)</span>` : ''}
          ${g.delayedDays - g.lateDays > 0 ? `<span class="goal-late-tag">+${g.delayedDays - g.lateDays}d delayed</span>` : ''}
        </div>
        <div class="goal-controls">
          ${buyButtonHtml}
          ${idx > 0 ? `<button type="button" class="mini-btn" onclick="moveGoal(${idx}, -1)" title="Move Up">↑</button>` : ''}
          ${idx < currentGoals.length - 1 ? `<button type="button" class="mini-btn" onclick="moveGoal(${idx}, 1)" title="Move Down">↓</button>` : ''}
          <button type="button" class="mini-btn del" onclick="deleteGoal(${idx})" title="Remove Goal">×</button>
        </div>
      </div>
      <div class="goal-progress-track">
        <div class="goal-progress-fill" style="width:${pct}%"></div>
      </div>
      <div class="goal-item-bottom">
        <span>Locked: <strong>${formatBaht(g.saved)}</strong> / ${formatBaht(g.price)} (${pct.toFixed(0)}%)</span>
        ${bottomRightText}
      </div>
    `;
    queueEl.appendChild(itemDiv);
  });

  const activeGoal = currentGoals.find(g => g.saved + 0.005 < g.price);
  document.getElementById('saveLabel').textContent = p.eased
    ? `Save / Day (${p.todaySavePct}% • eased from ${p.savePct}%)`
    : `Save / Day (${p.savePct}%)`;
  document.getElementById('dailySaveDisplay').textContent = formatBaht(p.dailySave);
  document.getElementById('saveSub').textContent = activeGoal ? `Funding #1: ${activeGoal.name}` : (currentGoals.length > 0 ? `All goals 100% locked` : `No active goals`);

  const spendMetricCard = document.getElementById('spendMetricCard');
  spendMetricCard.classList.toggle('zero', p.effCap <= 0.005);
  const todaySpendPct = Math.round((100 - p.todaySavePct) * 10) / 10;
  document.getElementById('spendLabel').textContent = `Spend / Day (${todaySpendPct}%)`;
  document.getElementById('dailySpendDisplay').textContent = formatBaht(p.effCap);
  const capParts = [(p.daysToPayday > 0)
    ? `Phase 1: ${todaySpendPct}% of cash until payday`
    : `${p.spendPct}% of ${formatBaht(p.daily100)}`];
  capParts.push(`${currentInsights.weekday || ''} ×${p.weekdayWeight.toFixed(2)}`);
  if (p.bonus > 0.005) capParts.push(`+${formatBaht(p.bonus)} no-spend bonus`);
  if (p.installment > 0.005) capParts.push(`−${formatBaht(p.installment)} payback`);
  document.getElementById('spendSub').textContent = capParts.join(' • ');

  const isOverToday = p.spentToday > p.effCap + 0.005;
  const spentCard = document.getElementById('spentTodayCard');
  spentCard.classList.toggle('over', isOverToday);
  document.getElementById('spentTodayDisplay').textContent = formatBaht(p.spentToday);
  const leftEl = document.getElementById('leftTodayDisplay');
  leftEl.textContent = p.leftToday >= 0
    ? `Left today: ${formatBaht(p.leftToday)}`
    : `Over limit by ${formatBaht(Math.abs(p.leftToday))}`;
  leftEl.classList.toggle('neg', p.leftToday < 0);

  const spendsRow = document.getElementById('todaySpendsRow');
  spendsRow.style.display = p.todaySpends.length ? 'flex' : 'none';
  if (p.todaySpends.length) {
    document.getElementById('todaySpendsList').textContent =
      `Today's expenses: ${p.todaySpends.map(formatBaht).join(' + ')}`;
    document.getElementById('undoSpendBtn').textContent =
      `↩ Undo last (${formatBaht(p.todaySpends[p.todaySpends.length - 1])})`;
  }

  document.getElementById('goalSavedDisplay').textContent = formatBaht(totalGoalsSaved);
  document.getElementById('goalSavedSub').textContent = `Remaining: ${formatBaht(Math.max(0, totalGoalsPrice - totalGoalsSaved))}`;

  const alertHero = document.getElementById('alertHero');
  const alertTitle = document.getElementById('alertTitle');
  const alertReason = document.getElementById('alertReason');
  const fixSplitBtn = document.getElementById('fixSplitBtn');
  const readyHero = document.getElementById('readyHero');
  const readyTitle = document.getElementById('readyTitle');
  const readyReason = document.getElementById('readyReason');
  const nextDayBtn = document.getElementById('nextDayBtn');

  alertHero.style.display = 'none';
  alertHero.className = 'alert-hero';
  fixSplitBtn.style.display = 'none';
  readyHero.style.display = 'none';
  readyHero.className = 'ready-hero';
  nextDayBtn.className = 'btn btn-nextday';

  nextDayBtn.disabled = (p.daysLeft === 0 || currentGoals.length === 0);
  if (currentGoals.length === 0) {
    nextDayBtn.innerHTML = '<span>Add a goal first (Goals tab)</span>';
  } else if (p.daysLeft === 0) {
    nextDayBtn.innerHTML = '<span>Last goal date reached: mark it as bought in Goals</span>';
  } else if (isOverToday) {
    if (p.mode === 'discipline') {
      nextDayBtn.className = 'btn btn-nextday discipline-warn';
      nextDayBtn.innerHTML = p.pendingDelay > 0
        ? `<span>Next Day (Discipline) → 100% Save + ${p.pendingDelay}d Delay</span>`
        : `<span>Next Day (Discipline) → Pay Back ${formatBaht(p.previewDebt)} Over ${p.previewAmortDays} Days</span>`;
    } else {
      nextDayBtn.className = 'btn btn-nextday delay-warn';
      nextDayBtn.innerHTML = p.pendingDelay > 0
        ? `<span>Next Day (Chill) → Review Delay (+${p.pendingDelay} Day${p.pendingDelay === 1 ? '' : 's'})</span>`
        : `<span>Next Day (Chill) → Review (No Delay Needed)</span>`;
    }
  } else {
    nextDayBtn.innerHTML = '<span>End today → Next day</span>';
  }

  /* Chill delays deadlines, but a delay only helps when a salary is coming:
   * with no income, more days just means more days of spending. */
  const noSalaryChill = p.mode !== 'discipline' && !(p.monthlyIncome > 0);
  const planBroken = p.reqSavePct > Math.ceil(p.savePct);
  const noSalaryNote = `<strong>No salary is coming, so Chill Mode can't push deadlines back</strong> — extra days would just be extra days of spending. ` +
    (p.reqSavePct <= 100
      ? `Raise your Save % to <strong>${p.reqSavePct}%</strong>, or cancel/lower a goal.`
      : `Spend less than the allowance, add money with <strong>Fix cash</strong>, or cancel a goal.`);

  if (p.status === 'CANT_AFFORD') {
    alertHero.style.display = 'block';
    alertTitle.textContent = 'FAIL — Total Projected Cash Below Remaining Goal Price';
    alertReason.innerHTML = `Your Spendable Cushion dropped below <strong>฿0.00</strong> (currently <strong>${formatBaht(p.spendCushion)}</strong>). Even if you spend <strong>฿0.00</strong> every remaining day and collect all upcoming month-end salaries, your remaining funds cannot cover the <strong>${formatBaht(totalGoalsPrice - totalGoalsSaved)}</strong> still needed for your goals.`;
  } else if (isOverToday) {
    alertHero.style.display = 'block';
    if (p.mode === 'discipline') {
      alertHero.className = 'alert-hero info-discipline';
      const newSpendPct = 100 - p.previewDiscPct;
      if (p.pendingDelay > 0) {
        alertTitle.textContent = `Discipline Mode: Tightened to 100% Save / 0% Spend (฿0/day) + ${p.pendingDelay}d Delay`;
        alertReason.innerHTML = `You exceeded today's <strong>${formatBaht(p.effCap)}</strong> limit by <strong>${formatBaht(Math.abs(p.leftToday))}</strong>. Because even <strong>100% Save / 0% Spend (฿0.00/day)</strong> cannot hit the original date, tomorrow sets <strong>฿0.00/day</strong> spend and delays by <strong>+${p.pendingDelay}d</strong>. Your Spendable Cushion is still <strong>${formatBaht(p.spendCushion)}</strong> (not failed).`;
      } else {
        const perDay = p.previewAmortDays > 0 ? p.previewDebt / p.previewAmortDays : 0;
        const splitNote = (p.previewDiscPct !== Math.ceil(p.savePct))
          ? ` Your split also moves to <strong>${p.previewDiscPct}% Save / ${newSpendPct}% Spend</strong> until the payback is done.`
          : ` Your split stays at <strong>${p.savePct}% / ${p.spendPct}%</strong>.`;
        alertTitle.textContent = `Discipline Mode: ${formatBaht(p.previewDebt)} Will Be Paid Back Over ${p.previewAmortDays} Days`;
        alertReason.innerHTML = `You exceeded today's <strong>${formatBaht(p.effCap)}</strong> limit by <strong>${formatBaht(Math.abs(p.leftToday))}</strong>. Instead of cutting tomorrow to ฿0, the overspend is spread over the next <strong>${p.previewAmortDays} days</strong> (about <strong>${formatBaht(perDay)}/day</strong> less, never below half of a normal day). Deadlines stay locked.${splitNote}`;
      }
    } else {
      if (p.pendingDelay > 0) {
        alertTitle.textContent = `Chill Mode: Overspent Today — Deadlines Will Delay by +${p.pendingDelay} Day${p.pendingDelay === 1 ? '' : 's'}`;
        alertReason.innerHTML = `You exceeded today's <strong>${formatBaht(p.effCap)}</strong> limit by <strong>${formatBaht(Math.abs(p.leftToday))}</strong>. Rolling to tomorrow keeps your <strong>${formatBaht(totalGoalsSaved)}</strong> locked fund safe and pushes uncompleted goal deadlines back by <strong>+${p.pendingDelay} day${p.pendingDelay === 1 ? '' : 's'}</strong>.`;
      } else if (noSalaryChill && planBroken) {
        alertTitle.textContent = 'Chill Mode: Overspent Today — No Salary, So Deadlines Can\'t Move';
        alertReason.innerHTML = `You exceeded today's <strong>${formatBaht(p.effCap)}</strong> limit by <strong>${formatBaht(Math.abs(p.leftToday))}</strong>. ${noSalaryNote}`;
      } else {
        alertTitle.textContent = 'Chill Mode: Overspent Today — Plan Still Hits Every Deadline';
        alertReason.innerHTML = `You exceeded today's <strong>${formatBaht(p.effCap)}</strong> limit by <strong>${formatBaht(Math.abs(p.leftToday))}</strong>, but your plan has enough slack, so no deadline needs to move.`;
      }
    }
  } else if (p.status === 'PRE_PAYDAY_DEFICIT') {
    alertHero.style.display = 'block';
    alertHero.className = 'alert-hero recovery-state';
    alertTitle.textContent = 'Pre-Payday Recovery Mode — ฿0.00 Spend Allowance Until Salary Lands';
    alertReason.innerHTML = `Your tracked wallet is in deficit (<strong>${formatBaht(p.balance)}</strong>), so your safe spend allowance is <strong>฿0.00/day</strong> until your month-end salary arrives and clears the deficit. Not a fail — your Spendable Cushion is still <strong>${formatBaht(p.spendCushion)}</strong>.`;
  } else if (p.status === 'ZERO_SPEND_RECOVERY') {
    alertHero.style.display = 'block';
    alertHero.className = 'alert-hero recovery-state';
    alertTitle.textContent = '0-Spend Recovery Mode — ฿0.00 Spend Allowance Today (Not Failed)';
    alertReason.innerHTML = `Your daily spend allowance is currently <strong>฿0.00</strong> (either 100% Save recovery or waiting for month-end salary). Your goals are still achievable as long as your Spendable Cushion (<strong>${formatBaht(p.spendCushion)}</strong>) stays at or above <strong>฿0.00</strong>.`;
  } else if (p.status === 'SPLIT_TOO_LOW') {
    alertHero.style.display = 'block';
    alertHero.className = 'alert-hero warn-split';
    if (p.reqSavePct <= 100) {
      alertTitle.textContent = `Save ${p.savePct}% Won't Hit All Deadlines — Need ${p.reqSavePct}% Save`;
      alertReason.innerHTML = `Your locked goal funds (<strong>${formatBaht(totalGoalsSaved)}</strong>) stay completely safe! Switch to <strong>${p.reqSavePct}% Save / ${100 - p.reqSavePct}% Spend</strong> to fund all priority goals by their target dates.` +
        (noSalaryChill ? ` ${noSalaryNote}` : '');
      fixSplitBtn.style.display = 'inline-block';
      fixSplitBtn.textContent = `Keep Locked Funds & Switch to ${p.reqSavePct}% Save / ${100 - p.reqSavePct}% Spend`;
      fixSplitBtn.onclick = () => applyKeepFundResplit(p.reqSavePct);
    } else {
      alertTitle.textContent = 'Deadlines Impossible Even at 100% Save — Extend Target Dates';
      alertReason.innerHTML = noSalaryChill
        ? `Even saving <strong>100%</strong> of your remaining daily pool cannot reach all goal prices before the current target dates. ${noSalaryNote}`
        : `Even saving <strong>100%</strong> of your remaining daily pool cannot reach all goal prices before the current target dates. Doing nothing is OK: when a goal's date arrives unfunded, the app moves it to the earliest date it can be funded.`;
    }
  } else if (p.status === 'PRE_PAYDAY_SURVIVAL') {
    alertHero.style.display = 'block';
    alertHero.className = 'alert-hero phase1-survival';
    alertTitle.textContent = `Phase 1: Surviving ${p.daysToPayday} Day${p.daysToPayday === 1 ? '' : 's'} Until Month-End Salary`;
    const easeNote = p.eased
      ? ` <strong>Lock eased:</strong> your salary can carry the goals, so until your first payday only <strong>${p.todaySavePct}%</strong> is locked instead of ${p.savePct}% (just what the deadlines need).`
      : '';
    alertReason.innerHTML = `Your daily pool (<strong>${formatBaht(p.daily100)}/day</strong> → <strong>${formatBaht(p.dailySave)}</strong> Save / <strong>${formatBaht(p.effCap)}</strong> Spend) is calculated strictly from your <strong>${formatBaht(p.balance)}</strong> cash on hand so you don't run out before payday.${easeNote} Once your <strong>+${formatBaht(p.monthlyIncome)}</strong> salary arrives at month-end, your daily goal savings automatically ramp up for Phase 2!`;
  } else if (p.status === 'WAITING_DEADLINE') {
    readyHero.style.display = 'block';
    readyHero.className = 'ready-hero waiting-hold';
    readyTitle.textContent = '100% Locked — Waiting Until Deadline Day to Buy';
    readyReason.innerHTML = `All <strong>${formatBaht(totalGoalsSaved)}</strong> is safely locked! Priority #1 holds until its target deadline day (any Priority #2/#3 marked <strong>BUYABLE NOW (SAFE)</strong> can be marked as bought early without affecting #1).`;
  } else if (p.status === 'ALL_GOALS_FUNDED') {
    readyHero.style.display = 'block';
    readyTitle.textContent = 'Deadline Day Reached — All Goals Ready to Buy!';
    readyReason.innerHTML = `Every goal in your priority queue is 100% funded (<strong>${formatBaht(totalGoalsSaved)}</strong> locked) and has reached its buy date! Click <strong>Mark as Bought</strong> on each item to complete it.`;
  }

  renderInsights(p);
  renderHero(p);
  renderFocus(p);
  renderCalendar();
}

function renderInsights(p) {
  const ins = currentInsights;
  const num = k => parseFloat(ins[k] ?? '0');

  // Monte Carlo: a plain chance first, the method second
  const mc = num('mc_success_pct');
  document.getElementById('mcVal').innerHTML =
    `${Math.round(mc)}%<small>chance every goal is ready on its date</small>`;
  const spread = (ins.mc_assumed === '1')
    ? 'Not enough history yet, so it assumes you spend your allowance ± 30% each day.'
    : `Based on your history: you usually spend ${Math.round(num('mc_ratio_mean') * 100)}% of your allowance (± ${Math.round(num('mc_ratio_sd') * 100)}%).`;
  document.getElementById('mcSub').textContent =
    `${Math.round(mc * 10).toLocaleString('en-US')} of 1,000 simulated futures hit every date. ${spread}`;
  renderForecastChart();

  // EMA + z-score: words and baht, the z-score as a footnote
  const an = ins.anomaly || 'LEARNING';
  document.getElementById('anomalyVal').innerHTML =
    `${anomalyLabels[an] || an}<small>${anomalyHints[an] || ''}</small>`;
  document.getElementById('anomalyCard').dataset.state = (an === 'NORMAL' || an === 'LEARNING') ? 'ok' : 'alert';
  const usual = num('ema_slow');
  const sd = Math.max(num('ew_sd'), 0.15 * usual, 5);
  document.getElementById('anomalySub').textContent = (an === 'LEARNING')
    ? `Needs 5 days of history to learn your normal (you have ${ins.history_days || 0}).`
    : `A usual day is about ${formatBaht(usual)} (normal range ${formatBaht(Math.max(0, usual - 2 * sd))}–${formatBaht(usual + 2 * sd)}). ` +
      `Last 3 days: ${formatBaht(num('ema_fast'))}/day, ${num('velocity').toFixed(1)}× your usual. Today's z-score: ${num('z_today').toFixed(1)} (2 or more = unusual).`;
  renderSpendChart(usual, sd, an === 'LEARNING');

  // Weekday + streak
  document.getElementById('streakVal').textContent = `${ins.streak || 0} day${ins.streak === '1' ? '' : 's'}`;
  document.getElementById('streakSub').textContent =
    `within budget in a row (best ${ins.best_streak || 0}). ${ins.weekday || ''} allowance ×${num('weekday_weight').toFixed(2)}: Mon–Thu tighter, Fri–Sun looser.` +
    (num('bonus_today') > 0.005 ? ` +${formatBaht(num('bonus_today'))} no-spend bonus today.` : ' A ฿0 day earns +10% tomorrow.');

  // Amortization
  const debt = num('amort_debt');
  document.getElementById('amortVal').textContent = debt > 0.005 ? formatBaht(debt) : 'None';
  document.getElementById('amortSub').textContent = (p.mode !== 'discipline')
    ? 'Discipline mode only. Chill moves goal dates instead.'
    : (debt > 0.005
      ? `−${formatBaht(num('amort_installment'))} from today's allowance, ${ins.amort_days_left} day(s) left. A day never drops below half its normal size.`
      : 'Nothing to pay back.');

  document.getElementById('insightsNote').textContent =
    'All numbers are computed in C (server.c). The forecast uses a fixed random seed, so it only changes when your plan does.';
}

function openNextDayConfirm() {
  const p = currentPlan;
  if (!p || p.daysLeft === 0) return;

  const isOverspent = p.spentToday > p.effCap + 0.005;
  const lockablePool = Math.min(Math.max(0, p.balance), p.daily100);
  const savedToday = Math.max(0, lockablePool - p.spentToday);
  let newBalance = p.balance - (p.spentToday + savedToday);
  if (!isOverspent && newBalance < 0 && newBalance > -0.005) newBalance = 0;

  const tomorrowDate = addDaysISO(p.currentDate, 1);
  let maxDl = p.currentDate;
  currentGoals.forEach(g => { if (g.deadline > maxDl) maxDl = g.deadline; });
  const tomorrowIsPayday = (p.monthlyIncome > 0 && isLastDayOfMonthISO(tomorrowDate) && tomorrowDate < maxDl);
  if (tomorrowIsPayday) newBalance += p.monthlyIncome;

  const activeGoal = currentGoals.find(g => g.saved + 0.005 < g.price);
  document.getElementById('modalDayTag').textContent = `Day ${p.daysPassed + 1} (${p.mode.toUpperCase()})`;

  const newDiscSpend = 100 - p.previewDiscPct;
  const listEl = document.getElementById('modalSummaryList');
  listEl.innerHTML = `
    <div class="summary-row">
      <span>Today's Spend (Safe Cap: ${formatBaht(p.effCap)})</span>
      <strong>${formatBaht(p.spentToday)}</strong>
    </div>
    <div class="summary-row highlight-blue">
      <span>Adding to Priority Queue Today</span>
      <strong>+${formatBaht(savedToday)} ${activeGoal ? `(→ #1 ${escapeHtml(activeGoal.name)})` : '(Hold til deadline)'}</strong>
    </div>
    ${(isOverspent && p.mode === 'discipline') ? `
    <div class="summary-row highlight-purple">
      <span>Payback Plan (Amortized)</span>
      <strong>${formatBaht(p.previewDebt)} over ${p.previewAmortDays} days • ${p.previewDiscPct}% / ${newDiscSpend}%</strong>
    </div>` : ''}
    ${tomorrowIsPayday ? `
    <div class="summary-row highlight-green">
      <span>Month-End Salary Deposit (${tomorrowDate})</span>
      <strong>+${formatBaht(p.monthlyIncome)}</strong>
    </div>` : ''}
    ${p.previewLateGoals > 0 ? `
    <div class="summary-row highlight-red">
      <span>Missed Target Date</span>
      <strong>${p.previewLateGoals} goal${p.previewLateGoals === 1 ? '' : 's'} → new date set automatically</strong>
    </div>` : ''}
    <div class="summary-row">
      <span>Cash Balance Tomorrow (${tomorrowDate})</span>
      <strong>${formatBaht(newBalance)}</strong>
    </div>
    <div class="summary-row ${p.spendCushion < 0 ? 'highlight-red' : ''}">
      <span>Remaining Spendable Cushion</span>
      <strong>${formatBaht(p.spendCushion)}</strong>
    </div>
  `;

  const noticeEl = document.getElementById('modalNotice');
  const confirmBtn = document.getElementById('confirmAdvanceBtn');

  if (p.status === 'CANT_AFFORD') {
    noticeEl.className = 'modal-notice warn';
    noticeEl.innerHTML = `<strong>Warning — Spendable Cushion Negative (${formatBaht(p.spendCushion)}):</strong> Even with ฿0.00 spend every remaining day and all future salaries, total remaining funds are below your remaining goal prices.`;
    confirmBtn.className = 'btn btn-confirm-danger';
    confirmBtn.innerHTML = `Confirm & Advance Anyway →`;
  } else if (isOverspent) {
    if (p.mode === 'discipline') {
      noticeEl.className = 'modal-notice discipline';
      noticeEl.innerHTML = p.pendingDelay > 0
        ? `<strong>Discipline Mode (100% Save / 0% Spend + Delay):</strong> Overspending by <strong>${formatBaht(Math.abs(p.leftToday))}</strong> made the original deadline impossible even at ฿0.00/day spend. Tomorrow sets <strong>100% Save / 0% Spend</strong> and delays by <strong>+${p.pendingDelay}d</strong>.`
        : `<strong>Discipline Mode Active:</strong> You overspent by <strong>${formatBaht(Math.abs(p.leftToday))}</strong>. The <strong>${formatBaht(p.previewDebt)}</strong> payback is spread over the next <strong>${p.previewAmortDays} days</strong>, so no single day drops to ฿0 and your deadlines stay locked.`;
      confirmBtn.className = 'btn btn-confirm-discipline';
      confirmBtn.innerHTML = `Confirm Payback Plan & Next Day →`;
    } else {
      noticeEl.className = 'modal-notice warn';
      noticeEl.innerHTML = p.pendingDelay > 0
        ? `<strong>Chill Mode Active:</strong> Because you overspent by <strong>${formatBaht(Math.abs(p.leftToday))}</strong>, your Save % stays at <strong>${p.savePct}%</strong> and uncompleted goal deadlines push forward by <strong>+${p.pendingDelay} day${p.pendingDelay === 1 ? '' : 's'}</strong>.`
        : `<strong>Chill Mode Active:</strong> You overspent by <strong>${formatBaht(Math.abs(p.leftToday))}</strong>, but no deadline needs to move.`;
      confirmBtn.className = 'btn btn-confirm-danger';
      confirmBtn.innerHTML = p.pendingDelay > 0 ? `Confirm Delay (+${p.pendingDelay}d) & Next Day →` : `Confirm & Next Day →`;
    }
  } else {
    noticeEl.className = 'modal-notice';
    noticeEl.innerHTML = tomorrowIsPayday
      ? `<strong>Payday Arrives Tomorrow!</strong> Your <strong>+${formatBaht(p.monthlyIncome)}</strong> salary lands tomorrow and transitions you into Phase 2 ramp-up.`
      : `<strong>On Track!</strong> Today's savings lock into your priority queue and stay held until your target deadline day.`;
    confirmBtn.className = 'btn';
    confirmBtn.innerHTML = `Confirm & Next Day →`;
  }

  document.getElementById('confirmModal').classList.add('open');
}

function closeConfirmModal() {
  document.getElementById('confirmModal').classList.remove('open');
}

async function confirmAndAdvance() {
  closeConfirmModal();
  if (!await postAction('/newday', 'next', 'Could not close the day')) return;
  calYear = null;
  calMonth = null;
  loadAll();
}

async function saveSetup() {
  const today = getTodayISO();
  const balStr = document.getElementById('balance').value;
  const incStr = document.getElementById('monthlyIncome').value || '0';
  const balanceVal = parseFloat(balStr);
  const monthlyIncomeVal = parseFloat(incStr);
  let savePct = parseFloat(document.getElementById('savePct').value);

  if (balStr === '' || !Number.isFinite(balanceVal) || balanceVal < 0) {
    alert("Current Cash On Hand must be 0 or a finite positive number (negative values are not allowed).");
    return;
  }
  if (!Number.isFinite(monthlyIncomeVal) || monthlyIncomeVal < 0) {
    alert("Monthly Salary must be a finite non-negative number.");
    return;
  }
  if (!Number.isFinite(savePct) || savePct < MIN_SAVE_PCT || savePct > 100) {
    alert(`Daily Save % must be between ${MIN_SAVE_PCT}% and 100%.`);
    document.getElementById('savePct').value = MIN_SAVE_PCT;
    previewSplit();
    return;
  }

  const rows = Array.from(document.getElementById('setupGoalRows').children);
  const goalTokens = [];
  for (const row of rows) {
    const name = row.querySelector('.sg-name').value.trim().replace(/\|/g, ' ');
    const priceStr = row.querySelector('.sg-price').value;
    const priceVal = parseFloat(priceStr);
    const dl = row.querySelector('.sg-deadline').value;

    if (!name) {
      alert("Please enter a Goal Name for every row.");
      return;
    }
    if (name.length > MAX_GOAL_NAME_CHARS) {
      alert(`Goal name "${name.slice(0, 25)}..." is too long (${name.length} chars). Maximum is ${MAX_GOAL_NAME_CHARS} characters.`);
      return;
    }
    if (!priceStr || !Number.isFinite(priceVal) || priceVal <= 0) {
      alert(`Goal "${name}" must have a finite price greater than 0.`);
      return;
    }
    if (!dl) {
      alert(`Please select a target date for "${name}".`);
      return;
    }
    if (dl < today) {
      alert(`Goal "${name}" has a target date (${dl}) that already passed! Please pick today (${today}) or a future date.`);
      return;
    }
    goalTokens.push(`${name}|${priceVal}|${dl}`);
  }

  const payload = `${selectedSetupMode}|${balanceVal}|${monthlyIncomeVal}|${savePct}|${goalTokens.join('|')}`;
  if (!await postAction('/setup', payload, 'Could not start plan')) return;
  calYear = null;
  calMonth = null;
  go('today');
  loadAll();
}

/* One wrong digit should not wreck the plan: ask before logging an
 * expense bigger than the cash left or 3x today's whole allowance. */
function confirmBigSpend(amount) {
  const p = currentPlan;
  if (!p) return true;
  const cashLeft = p.balance - p.spentToday;
  const reasons = [];
  if (amount > cashLeft + 0.005) reasons.push(`more than the cash you have left (${formatBaht(Math.max(0, cashLeft))})`);
  else if (p.effCap > 0.005 && amount > 3 * p.effCap) reasons.push(`more than 3× today's allowance (${formatBaht(p.effCap)})`);
  if (!reasons.length) return true;
  return confirm(`Log ${formatBaht(amount)}?\n\nThat is ${reasons[0]}.\nIf it's a typo, press Cancel.`);
}

async function logSpend() {
  const valStr = document.getElementById('spendInput').value;
  const valNum = parseFloat(valStr);
  if (!valStr || !Number.isFinite(valNum) || valNum <= 0) {
    alert("Expense amount must be a finite number greater than 0 (negative or zero expenses are not allowed).");
    return;
  }
  if (!confirmBigSpend(valNum)) return;
  if (!await postAction('/spend', String(valNum), 'Could not log expense')) return;
  document.getElementById('spendInput').value = '';
  loadAll();
}

async function quickSpend(amount) {
  if (!Number.isFinite(amount) || amount <= 0) return;
  if (!confirmBigSpend(amount)) return;
  if (await postAction('/spend', String(amount), 'Could not log expense')) loadAll();
}

async function undoLastSpend() {
  if (await postAction('/undospend', '', 'Could not undo expense')) loadAll();
}

/* Reconcile with the real wallet: the user types everything they have,
 * goal jars included; the server keeps the jars locked. */
async function fixCash() {
  const p = currentPlan;
  if (!p) return;
  const locked = currentGoals.reduce((sum, g) => sum + g.saved, 0);
  const appTotal = p.balance - p.spentToday + locked;
  const input = prompt(
    `How much money do you REALLY have right now?\n` +
    `Count everything, including the ${formatBaht(locked)} saved for goals.\n\n` +
    `The app thinks you have ${formatBaht(appTotal)}.\n` +
    `(Use this for gifts, refunds, side income or a forgotten expense.)`,
    appTotal.toFixed(2));
  if (input === null) return;
  const val = parseFloat(input.replace(/[,฿\s]/g, ''));
  if (!Number.isFinite(val) || val < 0) {
    alert(backendErrorMessages.ERR_INVALID_CASH);
    return;
  }
  if (val < locked - 0.005 &&
      !confirm(`${formatBaht(val)} is less than your goal savings (${formatBaht(locked)}).\nThe jars stay locked, so your cash goes negative and spending drops to ฿0 until it recovers. Continue?`)) return;
  if (await postAction('/setcash', String(val), 'Could not update cash')) loadAll();
}

/* ===== Tabs (one page, one view at a time; the hash keeps the tab on refresh) ===== */
const VIEWS = ['today', 'goals', 'insights', 'history', 'more'];

function go(view) {
  if (!VIEWS.includes(view)) view = 'today';
  document.body.dataset.view = view;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === view));
  if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
  window.scrollTo({ top: 0 });
}
window.addEventListener('hashchange', () => go(location.hash.slice(1)));

function setHasPlan(on) {
  document.body.classList.toggle('has-plan', on);
  document.getElementById('tabbar').style.display = on ? 'flex' : 'none';
  document.getElementById('heroPlan').style.display = on ? 'block' : 'none';
  document.getElementById('heroWelcome').style.display = on ? 'none' : 'block';
  document.getElementById('modeChip').style.display = on ? 'inline-flex' : 'none';
}

function fmtDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y || !m || !d) return String(iso);
  return `${d} ${monthNames[m - 1].slice(0, 3)}`;
}

/* ===== Hero: the one number ===== */
function renderHero(p) {
  const over = p.leftToday < -0.005;
  document.getElementById('hero').classList.toggle('over', over);
  document.getElementById('heroLabel').textContent = over ? 'Over today\'s budget by' : 'Left to spend today';
  document.getElementById('heroAmount').textContent = formatBaht(Math.abs(over ? p.leftToday : Math.max(0, p.leftToday)));
  const used = p.effCap > 0.005 ? Math.min(1, p.spentToday / p.effCap) : (p.spentToday > 0 ? 1 : 0);
  document.getElementById('heroBarFill').style.width = `${(used * 100).toFixed(1)}%`;
  document.getElementById('heroSub').textContent = p.effCap > 0.005
    ? `Spent ${formatBaht(p.spentToday)} of ${formatBaht(p.effCap)} today`
    : `Today's allowance is ฿0: ${p.daysToPayday > 0 ? 'recovering until payday' : 'recovering'}. Spent ${formatBaht(p.spentToday)}.`;

  const [label, tone] = heroStatus[p.status] || [p.status, 'ok'];
  const chips = [`<span class="hero-chip tone-${tone}">${tone === 'ok' ? '✓' : '!'} ${label}</span>`];
  if (p.monthlyIncome > 0 && p.daysToPayday > 0) chips.push(`<span class="hero-chip">Payday in ${p.daysToPayday} day${p.daysToPayday === 1 ? '' : 's'}</span>`);
  const streak = parseInt(currentInsights.streak || '0');
  if (streak >= 2) chips.push(`<span class="hero-chip">${streak}-day streak</span>`);
  document.getElementById('heroChips').innerHTML = chips.join('');

  const chip = document.getElementById('modeChip');
  chip.textContent = p.mode === 'discipline' ? 'Discipline' : 'Chill';
  chip.title = 'Overspend mode (change in More)';
}

/* ===== Today: the goal being saved for, with its odds ===== */
function renderFocus(p) {
  const card = document.getElementById('focusCard');
  if (!currentGoals.length) {
    card.innerHTML = `<div class="focus-empty">No goals yet. <strong>Add one in Goals →</strong></div>`;
    return;
  }
  let idx = currentGoals.findIndex(g => g.saved + 0.005 < g.price);
  if (idx < 0) idx = 0;
  const g = currentGoals[idx];
  const pct = g.price > 0 ? Math.min(100, (g.saved / g.price) * 100) : 100;
  const daysTo = daysBetweenISO(p.currentDate, g.deadline);
  const chance = Math.round(parseFloat(currentInsights[`mc_goal${idx + 1}_pct`] ?? '0'));
  const funded = g.saved + 0.005 >= g.price;
  const others = currentGoals.length - 1;
  card.innerHTML = `
    <div class="focus-top">
      <span class="focus-label">${funded ? 'Fully saved' : 'Saving for'} · #${idx + 1}</span>
      <span class="focus-link">${others > 0 ? `+${others} more` : 'Goals'} ›</span>
    </div>
    <div class="focus-name">${escapeHtml(g.name)}</div>
    <div class="focus-money"><strong>${formatBaht(g.saved)}</strong> of ${formatBaht(g.price)}</div>
    <div class="bar"><div class="bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
    <div class="focus-facts">
      <div><span>Buy date</span><strong>${fmtDate(g.deadline)}</strong><em>${daysTo > 0 ? `in ${daysTo} day${daysTo === 1 ? '' : 's'}` : 'today'}</em></div>
      <div><span>Saving today</span><strong>${formatBaht(p.dailySave)}</strong><em>${p.eased ? `${p.todaySavePct}% (eased)` : `${p.savePct}% of your pool`}</em></div>
      <div><span>Ready on time</span><strong class="${chance < 50 ? 'neg' : ''}">${funded ? '100%' : chance + '%'}</strong><em>of 1,000 futures</em></div>
    </div>`;
}

/* ===== Charts (plain SVG, no library) ===== */
const SVGNS = 'http://www.w3.org/2000/svg';
let mcGoalIdx = null;

function svgEl(tag, attrs, text) {
  const el = document.createElementNS(SVGNS, tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  if (text !== undefined) el.textContent = text;
  return el;
}

function addTitle(el, text) {
  el.appendChild(svgEl('title', {}, text));
  return el;
}

/* "Chance the goal is fully saved by each date": a step curve built from the
 * 5%..100% points of the 1,000 timelines (exact, not smoothed). */
function renderForecastChart() {
  const tabs = document.getElementById('mcGoalTabs');
  const box = document.getElementById('mcChart');
  const note = document.getElementById('mcChartNote');
  box.innerHTML = '';
  if (!currentGoals.length || !currentPlan) { tabs.innerHTML = ''; note.textContent = ''; return; }
  if (mcGoalIdx === null || mcGoalIdx >= currentGoals.length) {
    mcGoalIdx = Math.max(0, currentGoals.findIndex(g => g.saved + 0.005 < g.price));
  }
  tabs.innerHTML = currentGoals.map((g, i) =>
    `<button type="button" class="seg-btn${i === mcGoalIdx ? ' active' : ''}" onclick="mcGoalIdx=${i}; renderForecastChart()">#${i + 1} ${escapeHtml(g.name)}</button>`).join('');

  const k = mcGoalIdx + 1;
  const g = currentGoals[mcGoalIdx];
  const dl = parseInt(currentInsights[`mc_goal${k}_deadline_day`]);
  const never = parseInt(currentInsights[`mc_goal${k}_never`] || '0');
  const onTime = parseFloat(currentInsights[`mc_goal${k}_pct`] || '0');
  const cdf = (currentInsights[`mc_goal${k}_cdf`] || '').split(',').map(Number);
  if (g.saved + 0.005 >= g.price) { note.textContent = 'Already fully saved: nothing left to forecast.'; return; }
  if (cdf.length !== 20 || !Number.isFinite(dl)) { note.textContent = 'Forecast data will appear after the next refresh.'; return; }

  /* funded on day d (end of day) = ready to buy on day d + 1 */
  const pts = [];
  cdf.forEach((d, q) => { if (d >= 0) pts.push([d + 1, (q + 1) * 5]); });
  const lastX = Math.max(dl, ...pts.map(pt => pt[0]), 1);
  const W = 340, H = 190, L = 34, R = 12, T = 14, B = 30;
  const x = d => L + (d / lastX) * (W - L - R);
  const y = v => T + (1 - v / 100) * (H - T - B);
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Chance ${g.name} is fully saved by each date` });

  [0, 50, 100].forEach(v => {
    svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }));
    svg.appendChild(svgEl('text', { x: L - 6, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' }, `${v}%`));
  });

  if (pts.length) {
    let d = `M ${x(0)} ${y(0)} L ${x(pts[0][0])} ${y(0)}`;
    pts.forEach(([dx, v], i) => {
      d += ` L ${x(dx)} ${y(v)}`;
      const nx = i + 1 < pts.length ? pts[i + 1][0] : lastX;
      d += ` L ${x(nx)} ${y(v)}`;
    });
    const area = d + ` L ${x(lastX)} ${y(0)} Z`;
    svg.appendChild(svgEl('path', { d: area, class: 'area' }));
    svg.appendChild(svgEl('path', { d, class: 'line' }));
    pts.forEach(([dx, v]) => {
      const date = fmtDate(addDaysISO(currentPlan.currentDate, dx));
      addTitle(svg.appendChild(svgEl('circle', { cx: x(dx), cy: y(v), r: 9, class: 'hit' })),
        `${v}% of futures: ready by ${date}`);
    });
  }

  /* the buy date, and the exact on-time chance at it */
  svg.appendChild(svgEl('line', { x1: x(dl), x2: x(dl), y1: T - 4, y2: H - B, class: 'marker' }));
  const dot = svgEl('circle', { cx: x(dl), cy: y(onTime), r: 5, class: 'mdot' });
  svg.appendChild(addTitle(dot, `${onTime.toFixed(1)}% ready by the buy date`));
  const labelRight = x(dl) < W / 2;
  svg.appendChild(svgEl('text', { x: x(dl) + (labelRight ? 8 : -8), y: Math.max(T + 10, Math.min(H - B - 6, y(onTime) - 8)),
    class: 'callout', 'text-anchor': labelRight ? 'start' : 'end' }, `${Math.round(onTime)}% by ${fmtDate(g.deadline)}`));

  svg.appendChild(svgEl('text', { x: x(0), y: H - 10, class: 'axis', 'text-anchor': 'start' }, 'Today'));
  svg.appendChild(svgEl('text', { x: x(dl), y: H - 10, class: 'axis strong', 'text-anchor': 'middle' }, 'Buy date'));
  if (x(lastX) - x(dl) > 60) {
    svg.appendChild(svgEl('text', { x: x(lastX), y: H - 10, class: 'axis', 'text-anchor': 'end' },
      fmtDate(addDaysISO(currentPlan.currentDate, lastX))));
  }
  box.appendChild(svg);

  const half = pts.find(pt => pt[1] >= 50);
  note.textContent = (half ? `Half of the futures have it fully saved by ${fmtDate(addDaysISO(currentPlan.currentDate, half[0]))}. ` : '') +
    (never > 0 ? `In ${(never / 10).toFixed(1)}% it isn't fully saved by your last goal date. ` : '') +
    'Each step is 50 futures.';
}

/* Daily spending vs allowance, with the "usual range" the z-score is measured against. */
function renderSpendChart(usual, sd, learning) {
  const box = document.getElementById('spendChart');
  const legend = document.getElementById('spendLegend');
  box.innerHTML = '';
  const p = currentPlan;
  if (!p) return;
  const days = Object.keys(historyMap).sort().slice(-20)
    .map(d => ({ date: d, spent: historyMap[d].spent, limit: historyMap[d].limit, today: false }));
  days.push({ date: p.currentDate, spent: p.spentToday, limit: p.effCap, today: true });

  const lo = Math.max(0, usual - 2 * sd), hi = usual + 2 * sd;
  const rawTop = Math.max(1, ...days.map(d => Math.max(d.spent, d.limit)), learning ? 0 : hi);
  const mag = Math.pow(10, Math.floor(Math.log10(rawTop)));
  const top = Math.ceil(rawTop / (mag / 2)) * (mag / 2);   /* round up to a clean 1/2/5-style step */
  const W = 340, H = 180, L = 40, R = 8, T = 10, B = 26;
  const slot = (W - L - R) / Math.max(days.length, 7);
  const bw = Math.max(4, Math.min(18, slot - 3));
  const y = v => T + (1 - v / top) * (H - T - B);
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Daily spending versus allowance' });

  [0, top / 2, top].forEach(v => {
    svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }));
    svg.appendChild(svgEl('text', { x: L - 6, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' }, formatShortBaht(Math.round(v))));
  });
  if (!learning) {
    svg.appendChild(addTitle(svgEl('rect', { x: L, width: W - L - R, y: y(hi), height: Math.max(1, y(lo) - y(hi)), class: 'band' }),
      `Usual range: ${formatBaht(lo)}–${formatBaht(hi)}`));
  }
  days.forEach((d, i) => {
    const cx = L + slot * i + slot / 2;
    const over = d.spent > d.limit + 0.005;
    const h = Math.max(d.spent > 0 ? 2 : 0, y(0) - y(d.spent));
    const bar = svgEl('rect', { x: cx - bw / 2, y: y(0) - h, width: bw, height: h, rx: Math.min(4, bw / 2),
      class: d.today ? 'sbar today' : (over ? 'sbar over' : 'sbar') });
    svg.appendChild(addTitle(bar, `${d.today ? 'Today (so far)' : fmtDate(d.date)}: spent ${formatBaht(d.spent)} · allowance ${formatBaht(d.limit)}${over ? ' · over' : ''}`));
    svg.appendChild(addTitle(svgEl('line', { x1: cx - bw / 2 - 2, x2: cx + bw / 2 + 2, y1: y(d.limit), y2: y(d.limit), class: 'limit' }),
      `Allowance ${formatBaht(d.limit)}`));
    svg.appendChild(addTitle(svgEl('rect', { x: cx - slot / 2, y: T, width: slot, height: H - T - B, class: 'hit' }),
      `${d.today ? 'Today (so far)' : fmtDate(d.date)}: spent ${formatBaht(d.spent)} · allowance ${formatBaht(d.limit)}`));
  });
  const lx = i => L + slot * i + slot / 2;
  svg.appendChild(svgEl('text', { x: lx(0), y: H - 8, class: 'axis', 'text-anchor': 'start' }, fmtDate(days[0].date)));
  svg.appendChild(svgEl('text', { x: lx(days.length - 1), y: H - 8, class: 'axis strong', 'text-anchor': 'end' }, 'Today'));
  box.appendChild(svg);

  legend.innerHTML =
    '<span><i class="key k-ok"></i>Within allowance</span>' +
    '<span><i class="key k-over"></i>Over allowance</span>' +
    '<span><i class="key k-today"></i>Today so far</span>' +
    '<span><i class="key k-limit"></i>Allowance</span>' +
    (learning ? '' : '<span><i class="key k-band"></i>Usual range</span>');
}

/* ===== Ask Before You Buy =====
 * POST /whatif runs the real day-close on copies of the plan in C and
 * saves nothing. The page only words the answer. */
let whatifPrice = null;

function hideWhatif() {
  whatifPrice = null;
  const box = document.getElementById('whatifResult');
  if (box) { box.style.display = 'none'; box.innerHTML = ''; }
}

async function askBeforeBuy() {
  const valStr = document.getElementById('whatifInput').value;
  const price = parseFloat(valStr);
  if (!valStr || !Number.isFinite(price) || price <= 0) {
    alert(backendErrorMessages.ERR_INVALID_PRICE);
    return;
  }
  let res;
  try {
    res = await fetch('/whatif', { method: 'POST', body: String(price) });
  } catch (err) {
    alert(backendErrorMessages.ERR_NETWORK);
    return;
  }
  const text = (await res.text()).trim();
  if (!res.ok) {
    alert(backendErrorMessages[text] || `Could not check this purchase (${text || res.status}).`);
    return;
  }
  const w = {};
  text.split('\n').forEach(line => {
    const eq = line.indexOf('=');
    if (eq > 0) w[line.slice(0, eq)] = line.slice(eq + 1);
  });
  whatifPrice = price;
  renderWhatif(w);
}

function whatifGoalList(w, mode) {
  const n = parseInt(w.goal_count) || 0;
  let html = '<ul class="whatif-goals">';
  for (let i = 1; i <= n; i++) {
    const g = currentGoals[i - 1];
    const name = g ? escapeHtml(g.name) : `Goal #${i}`;
    const shift = parseInt(w[`${mode}_goal${i}_shift`]) || 0;
    const ok = w[`${mode}_goal${i}_ok`] !== '0';
    const date = escapeHtml(w[`${mode}_goal${i}_deadline`] || '');
    let right;
    if (!ok) right = `<span class="late">not ready by ${date}${shift > 0 ? ` (even +${shift} day(s))` : ''}</span>`;
    else if (shift > 0) right = `<span class="late">+${shift} day(s) → ${date}</span>`;
    else right = '<span class="on-time">on time</span>';
    html += `<li><span>#${i} ${name}</span>${right}</li>`;
  }
  return html + '</ul>';
}

function whatifOptionHtml(w, mode) {
  const num = k => parseFloat(w[`${mode}_${k}`]) || 0;
  const int = k => parseInt(w[`${mode}_${k}`]) || 0;
  const isCurrent = (w.mode === mode);
  const title = mode === 'chill' ? 'Chill: move dates' : 'Discipline: keep dates';
  const tag = isCurrent ? 'your mode' : 'if you switch';
  const lines = [];
  const capNow = num('base_tomorrow_cap'), capBuy = num('tomorrow_cap');
  const capLine = Math.abs(capNow - capBuy) > 0.005
    ? `Tomorrow's allowance: ${formatBaht(capNow)} → <strong>${formatBaht(capBuy)}</strong>.`
    : `Tomorrow's allowance stays ${formatBaht(capBuy)}.`;

  if (!int('still_ok')) {
    lines.push('<strong>Your goals can no longer all be fully saved for</strong>, even with this mode\'s recovery. Lower or cancel a goal, or skip this buy.');
  }
  if (mode === 'chill') {
    const d = int('delay');
    if (d > 0) lines.push(`Your split stays the same, so unfinished goals move back <strong>${d} day(s)</strong>.`);
    else if (int('still_ok')) lines.push('No goal date moves: your plan has enough room.');
    lines.push(capLine);
  } else {
    const extra = num('debt') - num('base_debt');
    if (extra > 0.005) {
      const days = int('debt_clear_days'), baseDays = int('base_debt_clear_days');
      const when = days < 0 ? 'takes more than 90 days' : `is done in <strong>${days} day(s)</strong>`;
      const vs = num('base_debt') > 0.005 && baseDays >= 0 ? ` (without this buy: ${baseDays})` : '';
      lines.push(`${formatBaht(extra)} is paid back from the next days' allowances. The payback ${when}${vs}.`);
    }
    if (num('save_pct') > (parseFloat(currentPlan?.savePct) || 0) + 0.05) {
      lines.push(`Your Save split rises to <strong>${num('save_pct').toFixed(0)}%</strong> until it's recovered.`);
    }
    if (int('delay') > 0) lines.push(`Even 100% Save isn't enough, so dates move back <strong>${int('delay')} day(s)</strong>.`);
    lines.push(capLine);
  }
  return `<div class="whatif-option${isCurrent ? ' current' : ''}">
    <h4>${title}<small>${tag}</small></h4>
    ${lines.map(l => `<p>${l}</p>`).join('')}
    ${whatifGoalList(w, mode)}
  </div>`;
}

function renderWhatif(w) {
  const price = parseFloat(w.price);
  const left = parseFloat(w.left_today);
  let cls, head, sub;
  if (w.over_cash === '1') {
    cls = 'bad';
    head = `${formatBaht(price)} is more than the cash you have (${formatBaht(Math.max(0, parseFloat(w.cash_left)))}).`;
    sub = 'Buying it would put your cash below zero.';
  } else if (w.fits_today === '1') {
    cls = 'ok';
    head = `Yes, it fits today. ${formatBaht(Math.max(0, left - price))} left after buying it.`;
    sub = 'Today\'s allowance covers it.';
  } else {
    cls = 'warn';
    head = `That's ${formatBaht(price - Math.max(0, left))} over what's left today (${formatBaht(Math.max(0, left))}).`;
    sub = 'Here is what each mode would do about it:';
  }
  const box = document.getElementById('whatifResult');
  box.innerHTML = `
    <div class="whatif-headline ${cls}">${head}<span>${sub}</span></div>
    <div class="whatif-options">${whatifOptionHtml(w, 'chill')}${whatifOptionHtml(w, 'discipline')}</div>
    <div class="whatif-actions">
      <button type="button" class="chip" onclick="hideWhatif()">Not now</button>
      <button type="button" class="btn" onclick="buyFromWhatif()">Buy it (log ${formatBaht(price)})</button>
    </div>`;
  box.style.display = 'block';
}

async function buyFromWhatif() {
  if (whatifPrice === null) return;
  if (!await postAction('/spend', String(whatifPrice), 'Could not log expense')) return;
  document.getElementById('whatifInput').value = '';
  loadAll();   /* also clears the answer: it no longer matches the plan */
}

addSetupGoalRow();
go(location.hash.slice(1));
loadAll();
