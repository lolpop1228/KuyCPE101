/* DreamCatcher page logic. All maths runs in server.c; this file reads the
 * server's numbers and draws them. */
const MIN_SAVE_PCT = 60;
const MAX_GOAL_NAME_CHARS = 80;
let selectedSetupMode = 'chill';
let currentPlan = null;
let currentGoals = [];
let historyMap = {};
let currentInsights = {};
let calYear = null;
let calMonth = null;
let calSelected = null;

const backendErrorMessages = {
  ERR_PAST_DATE: "That date has already passed. Pick today or later.",
  ERR_NEGATIVE_BALANCE: "Cash and salary can't be negative.",
  ERR_NEGATIVE_VALUE: "Mock data can't contain negative amounts.",
  ERR_INVALID_PRICE: "Enter a price above ฿0.",
  ERR_INVALID_SPEND: "Enter an amount above ฿0.",
  ERR_INVALID_SAVE_PCT: "Save % must be between 60% and 100%.",
  ERR_EMPTY_GOAL_NAME: "Give the goal a name.",
  ERR_MALFORMED_GOAL: "Goal data couldn't be read. Keep names under 80 characters.",
  ERR_NO_GOALS: "Add at least one goal.",
  ERR_NOT_READY_TO_BUY: "This goal isn't ready to buy yet.",
  ERR_QUEUE_FULL: "You already have 3 goals.",
  ERR_MALFORMED_PLAN: "Mock data first line must be: mode|balance|income|save%|YYYY-MM-DD|spentToday|daysPassed",
  ERR_NO_PLAN: "No plan yet. Start one or load demo data.",
  ERR_TOO_LARGE: "Too much data. Import fewer history rows.",
  ERR_EMPTY_BODY: "The request was empty.",
  ERR_DEADLINE_TOO_FAR: "Pick a date within 5 years.",
  ERR_DEADLINE_REACHED: "The last goal date is here. Mark it as bought in Goals.",
  ERR_BAD_GOAL_INDEX: "That goal no longer exists. The page has been refreshed.",
  ERR_BAD_REQUEST: "The server couldn't understand that request.",
  ERR_FORBIDDEN: "The server refused the request. Open the app at http://localhost:8080.",
  ERR_WRITE_FAILED: "The server couldn't save. Check that the app folder is writable.",
  ERR_AMOUNT_TOO_LARGE: "That amount is too large (limit ฿1,000,000,000). Check for an extra zero.",
  ERR_NOTHING_TO_UNDO: "Nothing from today to undo.",
  ERR_INVALID_CASH: "Cash must be 0 or more.",
  ERR_NETWORK: "Can't reach the DreamCatcher server. Is app.exe still running?"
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
  LEARNING: "Learning",
  NORMAL: "Normal",
  SPIKE_TODAY: "Unusual today",
  SPIKE_YESTERDAY: "Unusual yesterday",
  SPEEDING_UP: "Speeding up"
};

const VIEW_TITLES = { today: 'Today', goals: 'Goals', forecast: 'Forecast', spending: 'Spending', calendar: 'Calendar', settings: 'Settings' };
const monthNames = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
const weekdayShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/* ===== Formatting & dates ===== */
function formatBaht(num) {
  const n = parseFloat(num) || 0;
  return (n < 0 ? '\u2212' : '') + '฿' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
/* Whole baht for figures that don't need satang. */
function baht(num) {
  const n = Math.round(parseFloat(num) || 0);
  return (n < 0 ? '\u2212' : '') + '฿' + Math.abs(n).toLocaleString('en-US');
}
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
/* Today's date in Thailand (UTC+7 all year), whatever timezone this PC uses. Matches the server. */
function getTodayISO() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}
function daysBetweenISO(fromISO, toISO) {
  return Math.round((Date.parse(toISO + 'T00:00:00Z') - Date.parse(fromISO + 'T00:00:00Z')) / 86400000);
}
function addDaysISO(dateStr, daysToAdd) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + daysToAdd);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}
function isLastDayOfMonthISO(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return d === new Date(y, m, 0).getDate();
}
function weekdayOf(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}
function fmtDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y || !m || !d) return String(iso);
  return `${d} ${monthNames[m - 1].slice(0, 3)}`;
}
function plural(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }
function icon(id) { return `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`; }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }

/* ===== Goal looks: every goal owns a colour and an emoji =====
 * Kept in this browser (localStorage), keyed by goal name, so the server's
 * goal file stays unchanged. The colour follows the goal into every chart. */
const GOAL_HUES = [
  { id: 'violet', c: '#8B7CF6', tint: '#ECE9FF', ink: '#5B4BD6' },
  { id: 'tangerine', c: '#FF9F43', tint: '#FFEBD6', ink: '#B45309' },
  { id: 'leaf', c: '#4FB26B', tint: '#DCF2E1', ink: '#2F7A45' },
  { id: 'pink', c: '#F472B6', tint: '#FDE4F1', ink: '#BE185D' },
  { id: 'cocoa', c: '#B5835A', tint: '#F2E6DB', ink: '#8A5A33' },
  { id: 'sun', c: '#FACC15', tint: '#FEF5C7', ink: '#A16207' }
];
const GOAL_EMOJI = ['🎧', '📱', '💻', '⌚', '📷', '🎮', '✈️', '🏖️', '👟', '👜', '🎸', '🚲', '🛵', '📚', '🎓', '🎤', '🖥️', '⌨️', '🪑', '💍', '🧥', '🏕️', '🎁'];
const EMOJI_WORDS = [
  [/head ?phone|airpod|earbud|wh-1000|buds|beats|\bsony\b/i, '🎧'],
  [/macbook|laptop|notebook/i, '💻'],
  [/ipad|tablet|iphone|phone|galaxy|pixel/i, '📱'],
  [/watch/i, '⌚'],
  [/keyboard|keeb/i, '⌨️'],
  [/camera|lens|fuji|canon|nikon|gopro/i, '📷'],
  [/switch|ps5|playstation|xbox|console|game|steam deck/i, '🎮'],
  [/trip|travel|flight|ticket|japan|chiang|korea|tokyo|holiday|vacation/i, '✈️'],
  [/beach|island|phuket|krabi|samui/i, '🏖️'],
  [/shoe|sneaker|nike|adidas|boots/i, '👟'],
  [/\bbag\b|backpack|wallet/i, '👜'],
  [/guitar|ukulele|bass/i, '🎸'],
  [/bike|bicycle/i, '🚲'],
  [/scooter|motorbike|vespa/i, '🛵'],
  [/book|kindle/i, '📚'],
  [/course|class|tuition|exam/i, '🎓'],
  [/concert|festival|show/i, '🎤'],
  [/monitor|\bpc\b|desktop|gpu/i, '🖥️'],
  [/chair|desk|furniture/i, '🪑'],
  [/ring|necklace|jewel/i, '💍'],
  [/jacket|coat|hoodie|clothes/i, '🧥'],
  [/camp|tent/i, '🏕️']
];
const LOOKS_KEY = 'dreamcatcher.goalLooks';

function readLooks() {
  try { return JSON.parse(localStorage.getItem(LOOKS_KEY) || '{}') || {}; } catch (e) { return {}; }
}
function writeLooks(looks) {
  try { localStorage.setItem(LOOKS_KEY, JSON.stringify(looks)); } catch (e) { /* private mode: looks stay for this visit */ }
}
function guessEmoji(name) {
  const hit = EMOJI_WORDS.find(([re]) => re.test(name));
  return hit ? hit[1] : '🎁';
}
/* Give every current goal a look; new goals take the first colour no other goal uses. */
const HUE_RENAMED = { sky: 'leaf', mint: 'cocoa' };
function assignGoalLooks() {
  const looks = readLooks();
  const used = new Set();
  currentGoals.forEach(g => { if (looks[g.name]) used.add(looks[g.name].hue); });
  currentGoals.forEach(g => {
    if (!looks[g.name]) {
      const hue = (GOAL_HUES.find(h => !used.has(h.id)) || GOAL_HUES[0]).id;
      used.add(hue);
      looks[g.name] = { hue, emoji: guessEmoji(g.name) };
    }
    const look = looks[g.name];
    /* Sky and mint were retired: they read as the app's own blue and cyan. */
    if (HUE_RENAMED[look.hue]) look.hue = HUE_RENAMED[look.hue];
    g.hue = GOAL_HUES.find(h => h.id === look.hue) || GOAL_HUES[0];
    g.emoji = look.emoji || '🎁';
  });
  writeLooks(looks);
}
function setGoalLook(idx, patch) {
  const g = currentGoals[idx];
  if (!g) return;
  const looks = readLooks();
  looks[g.name] = { ...(looks[g.name] || { hue: g.hue.id, emoji: g.emoji }), ...patch };
  writeLooks(looks);
  assignGoalLooks();
  const p = currentPlan;
  renderGoalStrip(p); renderGoals(p); renderTonight(p); renderPool(p); renderCalendar(); renderChartsForView();
}
function goalBadge(g, size = '') {
  return `<span class="g-emoji${size ? ' ' + size : ''}" style="--g:${g.hue.c};--gt:${g.hue.tint}" aria-hidden="true">${g.emoji}</span>`;
}
function goalChance(g, i) {
  if (g.saved + 0.005 >= g.price) return 100;
  return Math.round(parseFloat(currentInsights[`mc_goal${i + 1}_pct`] ?? '0'));
}

/* The app's date only moves on End day. Say so if it falls behind the real (Bangkok) date. */
function renderDateBehindBanner() {
  const el = document.getElementById('dateBehindBanner');
  const behind = currentPlan ? daysBetweenISO(currentPlan.currentDate, getTodayISO()) : 0;
  el.hidden = behind <= 0;
  if (behind > 0) {
    el.textContent = `The app is ${plural(behind, 'day')} behind (on ${fmtDate(currentPlan.currentDate)}, today is ${fmtDate(getTodayISO())}). ` +
      `For each missed day: log what you spent, then End day.`;
  }
}
setInterval(renderDateBehindBanner, 60000);

/* ===== Setup ===== */
function selectSetupMode(mode) {
  selectedSetupMode = mode;
  document.getElementById('optChill').classList.toggle('on', mode === 'chill');
  document.getElementById('optDiscipline').classList.toggle('on', mode === 'discipline');
}

function previewSplit() {
  let s = parseFloat(document.getElementById('savePct').value);
  if (!Number.isFinite(s)) s = MIN_SAVE_PCT;
  s = Math.max(MIN_SAVE_PCT, Math.min(100, s));
  document.getElementById('splitPreviewHint').textContent = `${s}% save · ${100 - s}% spend`;
  document.getElementById('splitSave').style.width = `${s}%`;
}

function addSetupGoalRow(name = '', price = '', deadline = '') {
  const container = document.getElementById('setupGoalRows');
  if (container.children.length >= 3) return;
  const row = document.createElement('div');
  row.className = 'setup-goal-row';
  row.innerHTML = `
    <span class="rank"></span>
    <input type="text" class="sg-name" maxlength="${MAX_GOAL_NAME_CHARS}" placeholder="Item" aria-label="Goal item" value="${escapeHtml(name)}" />
    <input type="number" class="sg-price" min="0.01" step="0.01" placeholder="Price ฿" aria-label="Goal price" value="${price}" />
    <input type="date" class="sg-deadline" min="${getTodayISO()}" aria-label="Buy date" value="${deadline}" />
    <button type="button" class="icon-btn" onclick="removeSetupGoalRow(this)" aria-label="Remove goal">${icon('x')}</button>`;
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
  Array.from(container.children).forEach((row, i) => { row.querySelector('.rank').textContent = i + 1; });
  document.getElementById('setupAddRowBtn').hidden = container.children.length >= 3;
}

function toggleCustomMockBox() {
  const box = document.getElementById('customMockBox');
  box.hidden = !box.hidden;
}

async function resetPlan() {
  if (!confirm("Delete this plan, its goals and all history?")) return;
  if (!await postAction('/reset', 'reset', 'Could not reset the plan')) return;
  currentPlan = null;
  currentGoals = [];
  historyMap = {};
  calYear = calMonth = calSelected = null;
  document.getElementById('balance').value = '';
  document.getElementById('monthlyIncome').value = '0';
  document.getElementById('savePct').value = '60';
  previewSplit();
  selectSetupMode('chill');
  document.getElementById('setupGoalRows').innerHTML = '';
  addSetupGoalRow();
  showNoPlan();
}

/* ===== Import & demo data ===== */
async function sendImportObject(data) {
  const lines = [];
  const curDate = data.currentDate || getTodayISO();
  const rawSave = parseFloat(data.savePct ?? MIN_SAVE_PCT);
  const clampedSave = Number.isFinite(rawSave) ? Math.max(MIN_SAVE_PCT, Math.min(100, rawSave)) : MIN_SAVE_PCT;
  const bal = parseFloat(data.balance ?? 5000);
  const inc = parseFloat(data.monthlyIncome ?? 0);
  const spent = parseFloat(data.spentToday ?? 0);

  if (!Number.isFinite(bal) || bal < 0 || !Number.isFinite(inc) || inc < 0 || !Number.isFinite(spent) || spent < 0) {
    alert("Import rejected: balance, monthlyIncome and spentToday must be 0 or more.");
    return;
  }
  const goalsList = (data.goals || []).slice(0, 3);
  for (const g of goalsList) {
    const dl = g.deadline || addDaysISO(curDate, 30);
    const priceVal = parseFloat(g.price || 0);
    if (!Number.isFinite(priceVal) || priceVal <= 0) {
      alert(`Can't import "${g.name}": price must be above ฿0.`);
      return;
    }
    if (dl < curDate) {
      alert(`Can't import "${g.name}": its date (${dl}) is before ${curDate}.`);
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
  calYear = calMonth = calSelected = null;
  go('today');
  loadAll();
}

// Builds `days` history rows ending yesterday. spentFn(i) gets 0 for the oldest day.
function buildHistory(today, days, limit, spentFn) {
  const rows = [];
  for (let i = 0; i < days; i++) {
    const spent = spentFn(i);
    rows.push({ date: addDaysISO(today, i - days), spent, limit, saved: Math.max(0, limit * 1.5 - spent), overspent: spent > limit });
  }
  return rows;
}

/* 45 days of realistic history: weekday-weighted allowances, normal wobble,
 * two no-spend days and two clear spikes, so every chart has something to show. */
function buildFullMonthHistory(today) {
  const days = 45, base = 330, rows = [];
  const spikes = { 30: 1180, 41: 860 };
  const zeros = { 19: true, 35: true };
  for (let i = 0; i < days; i++) {
    const date = addDaysISO(today, i - days);
    const wd = weekdayOf(date);
    const weight = (wd === 0 || wd === 5 || wd === 6) ? 1.24 : 0.82;
    const limit = Math.round(base * weight);
    const r = Math.abs(Math.sin((i + 1) * 12.9898) * 43758.5453) % 1;      // fixed wobble
    let spent = Math.round((limit * (0.6 + 0.5 * r)) / 5) * 5;
    if (spikes[i]) spent = spikes[i];
    if (zeros[i]) spent = 0;
    rows.push({ date, spent, limit, saved: Math.max(0, Math.round(limit * 1.5 - spent)), overspent: spent > limit });
  }
  return rows;
}

async function loadMockPreset(presetName) {
  const today = getTodayISO();
  const presets = {
    full_month: () => ({
      mode: 'chill', balance: 7800, monthlyIncome: 18000, savePct: 60,
      currentDate: today, spentToday: 140, daysPassed: 45,
      goals: [
        { name: 'Sony WH-1000XM5', price: 8900, deadline: addDaysISO(today, 18), saved: 6100 },
        { name: 'iPad Air', price: 21900, deadline: addDaysISO(today, 70), saved: 0 },
        { name: 'Chiang Mai trip', price: 6500, deadline: addDaysISO(today, 110), saved: 0 }
      ],
      history: buildFullMonthHistory(today)
    }),
    chill_3goals: () => ({
      mode: 'chill', balance: 8500, monthlyIncome: 25000, savePct: 60,
      currentDate: today, spentToday: 120, daysPassed: 4,
      goals: [
        { name: 'Sony WH-1000XM5', price: 8900, deadline: addDaysISO(today, 25), saved: 3400 },
        { name: '27" 4K Monitor', price: 12500, deadline: addDaysISO(today, 50), saved: 0 },
        { name: 'Tokyo Flight Ticket', price: 18000, deadline: addDaysISO(today, 80), saved: 0 }
      ],
      history: [
        { date: addDaysISO(today, -4), spent: 180, limit: 220, saved: 330, overspent: false },
        { date: addDaysISO(today, -3), spent: 200, limit: 220, saved: 330, overspent: false },
        { date: addDaysISO(today, -2), spent: 340, limit: 220, saved: 210, overspent: true },
        { date: addDaysISO(today, -1), spent: 160, limit: 210, saved: 315, overspent: false }
      ]
    }),
    discipline_over: () => ({
      mode: 'discipline', balance: 6000, monthlyIncome: 22000, savePct: 65,
      currentDate: today, spentToday: 380, daysPassed: 2,
      goals: [
        { name: 'iPad Air', price: 14500, deadline: addDaysISO(today, 28), saved: 2600 },
        { name: 'Mechanical Keyboard', price: 4200, deadline: addDaysISO(today, 45), saved: 0 }
      ],
      history: [
        { date: addDaysISO(today, -2), spent: 110, limit: 130, saved: 240, overspent: false },
        { date: addDaysISO(today, -1), spent: 120, limit: 130, saved: 240, overspent: false }
      ]
    }),
    pre_payday: () => ({
      mode: 'chill', balance: 1000, monthlyIncome: 25000, savePct: 60,
      currentDate: today, spentToday: 0, daysPassed: 3,
      goals: [
        { name: 'Emergency Fund', price: 10000, deadline: addDaysISO(today, 35), saved: 2200 },
        { name: 'Running Shoes', price: 4800, deadline: addDaysISO(today, 55), saved: 0 }
      ],
      history: [
        { date: addDaysISO(today, -2), spent: 40, limit: 45, saved: 68, overspent: false },
        { date: addDaysISO(today, -1), spent: 35, limit: 45, saved: 68, overspent: false }
      ]
    }),
    spike_anomaly: () => ({
      mode: 'chill', balance: 9000, monthlyIncome: 0, savePct: 60,
      currentDate: today, spentToday: 600, daysPassed: 14,
      goals: [{ name: 'Mirrorless Camera', price: 4000, deadline: addDaysISO(today, 40), saved: 1500 }],
      history: buildHistory(today, 14, 160, i => 140 + ((14 - i) * 37) % 40)
    }),
    speeding_up: () => ({
      mode: 'chill', balance: 9000, monthlyIncome: 0, savePct: 60,
      currentDate: today, spentToday: 0, daysPassed: 14,
      goals: [{ name: 'Mirrorless Camera', price: 4000, deadline: addDaysISO(today, 40), saved: 1500 }],
      history: buildHistory(today, 14, 160, i => (i >= 11 ? 400 : 150))
    }),
    monte_carlo_risky: () => ({
      mode: 'chill', balance: 6000, monthlyIncome: 0, savePct: 60,
      currentDate: today, spentToday: 0, daysPassed: 10,
      goals: [{ name: 'Concert Ticket', price: 3750, deadline: addDaysISO(today, 21), saved: 300 }],
      history: buildHistory(today, 10, 150, i => { const k = 10 - i; return k % 3 === 0 ? 230 : (k % 2 ? 150 : 110); })
    }),
    streak_bonus: () => ({
      mode: 'chill', balance: 7000, monthlyIncome: 0, savePct: 60,
      currentDate: today, spentToday: 0, daysPassed: 7,
      goals: [{ name: 'Nintendo Switch', price: 3000, deadline: addDaysISO(today, 30), saved: 400 }],
      history: buildHistory(today, 7, 100, i => (i === 6 ? 0 : 60 + i * 5))
    }),
    mid_payback: () => ({
      mode: 'discipline', balance: 8000, monthlyIncome: 0, savePct: 60,
      currentDate: today, spentToday: 0, daysPassed: 5,
      amortDebt: 600, amortDaysLeft: 4,
      goals: [{ name: 'Gaming Mouse', price: 2500, deadline: addDaysISO(today, 30), saved: 600 }],
      history: buildHistory(today, 5, 110, i => (i === 2 ? 300 : 80))
    }),
    lock_ease: () => ({
      mode: 'chill', balance: 1900, monthlyIncome: 10000, savePct: 70,
      currentDate: today, spentToday: 0, daysPassed: 0,
      goals: [{ name: 'Katana', price: 12000, deadline: addDaysISO(today, 60), saved: 0 }],
      history: []
    })
  };
  if (presets[presetName]) await sendImportObject(presets[presetName]());
}

async function importCustomMockText() {
  const raw = document.getElementById('customMockInput').value.trim();
  if (!raw) { alert("Paste JSON or pipe-format data first."); return; }
  if (raw.startsWith('{')) {
    try {
      await sendImportObject(JSON.parse(raw));
    } catch (err) {
      alert("That JSON couldn't be read: " + err.message);
    }
    return;
  }
  if (!await postAction('/import', raw, 'Import rejected')) return;
  calYear = calMonth = calSelected = null;
  go('today');
  loadAll();
}

function handleMockFileUpload(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => { document.getElementById('customMockInput').value = e.target.result; };
  reader.readAsText(file);
}

/* ===== Plan actions ===== */
async function switchActiveMode(mode) {
  if (currentPlan && currentPlan.mode === mode) return;
  if (await postAction('/setmode', mode, 'Could not switch mode')) loadAll();
}
async function applyKeepFundResplit(newSavePct) {
  if (await postAction('/resplit', String(Math.max(MIN_SAVE_PCT, newSavePct)), 'Could not change the split')) loadAll();
}
async function moveGoal(idx, dir) {
  if (await postAction('/movegoal', `${idx}|${dir}`, 'Could not move goal')) loadAll();
}
async function markGoalAsBought(idx) {
  const g = currentGoals[idx];
  if (!g) return;
  if (!confirm(`Mark "${g.name}" (${formatBaht(g.price)}) as bought?\n\nIt's paid from its own saved money; your cash doesn't change.`)) return;
  if (await postAction('/buygoal', String(idx), 'Could not mark goal as bought')) loadAll();
}
async function deleteGoal(idx) {
  const g = currentGoals[idx];
  if (!g) return;
  const lines = [`Remove "${g.name}"?`];
  if (g.saved > 0.005) lines.push(`Its ${formatBaht(g.saved)} goes back to your cash.`);
  const next = currentGoals[idx + 1];
  if (idx === 0 && next) lines.push(`"${next.name}" becomes #1.`);
  if (currentGoals.length === 1) lines.push(`It's your last goal: End day pauses until you add one.`);
  if (!confirm(lines.join('\n\n'))) return;
  if (await postAction('/delgoal', String(idx), 'Could not remove goal')) loadAll();
}

async function addNewGoalToQueue() {
  const name = document.getElementById('addGoalName').value.trim().replace(/\|/g, ' ');
  const priceStr = document.getElementById('addGoalPrice').value;
  const priceVal = parseFloat(priceStr);
  const dl = document.getElementById('addGoalDeadline').value;
  const minDate = currentPlan ? currentPlan.currentDate : getTodayISO();
  if (!name) { alert("Give the goal a name."); return; }
  if (name.length > MAX_GOAL_NAME_CHARS) { alert(`Keep the name under ${MAX_GOAL_NAME_CHARS} characters.`); return; }
  if (!priceStr || !Number.isFinite(priceVal) || priceVal <= 0) { alert(backendErrorMessages.ERR_INVALID_PRICE); return; }
  if (!dl) { alert("Pick a buy date."); return; }
  if (dl < minDate) { alert(`Pick ${fmtDate(minDate)} or later.`); return; }
  if (!await postAction('/addgoal', `${name}|${priceVal}|${dl}`, 'Could not add goal')) return;
  ['addGoalName', 'addGoalPrice', 'addGoalDeadline'].forEach(id => { document.getElementById(id).value = ''; });
  loadAll();
}

/* ===== Loading ===== */
function setHasPlan(on) {
  document.body.classList.toggle('has-plan', on);
  document.getElementById('hero').hidden = !on;
  document.getElementById('dashboard').hidden = !on;
  document.getElementById('setupCard').hidden = on;
  document.getElementById(on ? 'demoSlotSettings' : 'demoSlotSetup').appendChild(document.getElementById('demoCard'));
  if (!on) document.getElementById('pageTitle').textContent = 'Welcome';
}

function showNoPlan() {
  currentPlan = null;
  destroyCharts();
  setHasPlan(false);
  renderDateBehindBanner();
}

function parseKV(text) {
  const out = {};
  text.trim().split('\n').forEach(line => {
    const eq = line.indexOf('=');
    if (eq > 0) out[line.slice(0, eq)] = line.slice(eq + 1);
  });
  return out;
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

  const parts = planRaw.trim().split('|');
  if (!planRaw.trim() || parts.length < 21) { showNoPlan(); return; }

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
  currentPlan.over = currentPlan.spentToday > currentPlan.effCap + 0.005;

  currentInsights = parseKV(insRaw);

  currentGoals = [];
  goalsRaw.trim().split('\n').forEach(line => {
    const gp = line.trim().split('|');
    if (gp.length >= 7) {
      currentGoals.push({
        name: gp[0], price: parseFloat(gp[1]), deadline: gp[2], saved: parseFloat(gp[3]),
        delayedDays: parseInt(gp[4]), pendingDelay: parseInt(gp[5]), status: gp[6],
        lateDays: parseInt(gp[7] ?? 0) || 0
      });
    }
  });

  assignGoalLooks();

  historyMap = {};
  histRaw.trim().split('\n').forEach(line => {
    const hp = line.trim().split('|');
    if (hp.length === 5) {
      historyMap[hp[0]] = { spent: parseFloat(hp[1]), limit: parseFloat(hp[2]), saved: parseFloat(hp[3]), overspent: parseInt(hp[4]) === 1 };
    }
  });

  const p = currentPlan;
  if (calYear === null || calMonth === null) {
    const [cy, cm] = p.currentDate.split('-').map(Number);
    calYear = cy;
    calMonth = cm - 1;
  }
  if (!calSelected) calSelected = p.currentDate;
  document.getElementById('addGoalDeadline').min = p.currentDate;

  setHasPlan(true);
  renderDateBehindBanner();
  renderChrome(p);
  renderHero(p);
  renderGoalStrip(p);
  renderPool(p);
  renderTonight(p);
  renderSpends(p);
  renderNextDayButton(p);
  renderGoals(p);
  renderSettings(p);
  renderCalendar();
  renderChartsForView();
  go(document.body.dataset.view, true);
}

/* ===== Chrome ===== */
function renderChrome(p) {
  document.getElementById('sideDate').textContent = `${weekdayShort[weekdayOf(p.currentDate)]} ${fmtDate(p.currentDate)}`;
  document.getElementById('pageDate').textContent = `${weekdayShort[weekdayOf(p.currentDate)]}, ${fmtDate(p.currentDate)} ${p.currentDate.slice(0, 4)}`;
  /* Sidebar foot: how far through the month the plan is */
  const [y, m, d] = p.currentDate.split('-').map(Number);
  const monthLen = new Date(y, m, 0).getDate();
  document.getElementById('sideMonthFill').style.width = `${(d / monthLen) * 100}%`;
  document.getElementById('sideMonthText').textContent = p.monthlyIncome > 0 && p.daysToPayday > 0 ? `Payday in ${plural(p.daysToPayday, 'day')}` : `Day ${d} of ${monthLen}`;
  document.querySelectorAll('#modeSwitch button, .view .mode-card').forEach(b => {
    const on = b.dataset.mode === p.mode;
    b.classList.toggle('on', on);
    if (b.getAttribute('role') === 'radio') b.setAttribute('aria-checked', on);
  });
}

/* ===== Hero: the one number =====
 * Never negative: over the allowance it reads "Over by ฿X" in coral. */
function renderHero(p) {
  const over = p.leftToday < -0.005;
  const cap = Math.max(0, p.effCap);
  document.getElementById('hero').classList.toggle('over', over);
  document.getElementById('heroLabel').textContent = over ? 'Over by' : 'Left today';
  document.getElementById('heroAmount').textContent = formatBaht(Math.abs(over ? p.leftToday : Math.max(0, p.leftToday)));
  document.getElementById('heroOf').innerHTML = `<strong>${baht(p.spentToday)}</strong> spent of <strong>${baht(cap)}</strong>`;

  /* Meter: cyan = spent within the allowance, coral stripes = over, white tick = allowance. */
  const scale = Math.max(cap * 1.25, p.spentToday * 1.04, 1);
  document.getElementById('meterFill').style.width = `${(Math.min(p.spentToday, cap) / scale) * 100}%`;
  const overEl = document.getElementById('meterOver');
  overEl.style.left = `${(cap / scale) * 100}%`;
  overEl.style.width = `${(Math.max(0, p.spentToday - cap) / scale) * 100}%`;
  document.getElementById('meterTick').style.left = `${(cap / scale) * 100}%`;
  const tickLabel = document.getElementById('meterTickLabel');
  tickLabel.style.left = `${Math.min(86, Math.max(14, (cap / scale) * 100))}%`;
  tickLabel.textContent = `Allowance ${baht(cap)}`;

  /* Payday countdown, or #1 goal progress when no salary is coming */
  const label = document.getElementById('factPaydayLabel');
  const val = document.getElementById('factPaydayVal');
  const fill = document.getElementById('factPaydayFill');
  if (p.monthlyIncome > 0 && p.daysToPayday > 0) {
    const [y, m] = p.currentDate.split('-').map(Number);
    const monthLen = new Date(y, m, 0).getDate();
    label.textContent = 'Payday';
    val.textContent = plural(p.daysToPayday, 'day');
    fill.style.width = `${clamp01(1 - p.daysToPayday / monthLen) * 100}%`;
  } else {
    const g = currentGoals.find(x => x.saved + 0.005 < x.price) || currentGoals[0];
    label.textContent = g ? `${g.emoji} saved` : 'Goals';
    const pct = g && g.price > 0 ? clamp01(g.saved / g.price) : 0;
    val.textContent = g ? `${Math.round(pct * 100)}%` : '—';
    fill.style.width = `${pct * 100}%`;
  }

  /* Last 7 days: cyan = within, white = no-spend, coral = over */
  const recent = Object.keys(historyMap).sort().slice(-7);
  const dots = [];
  for (let i = 0; i < 7 - recent.length; i++) dots.push('<i></i>');
  recent.forEach(d => {
    const h = historyMap[d];
    const cls = h.overspent ? 'over' : (h.spent <= 0.005 ? 'zero' : 'ok');
    dots.push(`<i class="${cls}" title="${fmtDate(d)}: ${baht(h.spent)} of ${baht(h.limit)}"></i>`);
  });
  document.getElementById('streakDots').innerHTML = dots.join('');
  const within = recent.filter(d => !historyMap[d].overspent).length;
  document.getElementById('factStreakVal').innerHTML = recent.length ? `${within}<small>/${recent.length} within</small>` : '—';

  /* On time: one coloured segment per goal, its length that goal's chance */
  const chance = parseFloat(currentInsights.mc_success_pct || '0');
  document.getElementById('factChanceVal').textContent = currentGoals.length ? `${Math.round(chance)}%` : '—';
  document.getElementById('factChanceGoals').innerHTML = currentGoals.map((g, i) =>
    `<span title="${escapeHtml(g.name)}: ${goalChance(g, i)}%"><i style="width:${goalChance(g, i)}%;background:${g.hue.c}"></i></span>`).join('');
}

/* ===== Today: the goal strip (product cards) ===== */
function goalCardMini(g, i, p) {
  const pct = g.price > 0 ? clamp01(g.saved / g.price) * 100 : 100;
  const chance = goalChance(g, i);
  const funded = g.saved + 0.005 >= g.price;
  const days = daysBetweenISO(p.currentDate, g.deadline);
  return `<button type="button" class="gcard" style="--g:${g.hue.c};--gt:${g.hue.tint};--gi:${g.hue.ink}" onclick="go('goals')">
    <span class="gcard-pic"><span class="gcard-emoji" aria-hidden="true">${g.emoji}</span><span class="gcard-rank">#${i + 1}</span></span>
    <span class="gcard-body">
      <span class="gcard-name">${escapeHtml(g.name)}</span>
      <span class="gcard-money"><strong>${baht(g.saved)}</strong> / ${baht(g.price)}</span>
      <span class="gbar"><i style="width:${pct}%"></i></span>
      <span class="gcard-foot">
        <span>${funded ? 'Saved' : days > 0 ? `${fmtDate(g.deadline)} · ${days}d` : 'Today'}</span>
        <span class="gcard-chance"><strong style="color:${chance >= 80 ? 'var(--good)' : 'var(--over-ink)'}">${chance}%</strong> on time</span>
      </span>
    </span>
  </button>`;
}
function renderGoalStrip(p) {
  const el = document.getElementById('goalStrip');
  const add = currentGoals.length < 3
    ? `<button type="button" class="gcard add" onclick="go('goals'); setTimeout(() => document.getElementById('addGoalName').focus(), 50)">
        <span class="add-plus" aria-hidden="true">+</span><span>Add a goal</span></button>` : '';
  el.innerHTML = currentGoals.map((g, i) => goalCardMini(g, i, p)).join('') + add;
}

/* ===== Today: where today's money goes =====
 * One bar = today's pool (allowance + saving). The spent fill runs from the
 * left; past the allowance tick it turns to stripes and eats into saving. */
function renderPool(p) {
  const allowance = Math.max(0, p.effCap);
  const save = Math.max(0, p.dailySave);
  const pool = allowance + save;
  const scale = Math.max(pool, p.spentToday, 0.01);
  const lockable = Math.min(Math.max(0, p.balance), p.daily100);
  const toGoals = Math.max(0, lockable - p.spentToday);
  const over = p.spentToday > allowance + 0.005;
  const saveGoal = currentGoals.find(g => g.saved + 0.005 < g.price);   /* tonight's saving goes to the first unfunded goal */
  const pc = v => `${(v / scale) * 100}%`;
  document.getElementById('poolTotal').innerHTML = `<span>Pool</span> ${baht(pool)}`;
  const within = Math.min(p.spentToday, allowance);
  const eaten = Math.max(0, p.spentToday - allowance);
  const fillEnd = (p.spentToday / scale) * 100;
  document.getElementById('poolViz').innerHTML = `
    <div class="pool-marker${fillEnd > 70 ? ' end' : ''}" style="${fillEnd > 70 ? '' : `left:${Math.max(6, fillEnd)}%`}"><strong class="${over ? 'neg' : ''}">${baht(p.spentToday)}</strong> spent${p.spentToday > pool + 0.005 ? ` · <b class="neg">${baht(p.spentToday - pool)} past the pool</b>` : ''}</div>
    <div class="pool-bar" role="img" aria-label="Spent ${baht(p.spentToday)} of a ${baht(allowance)} allowance; ${baht(save)} set to save">
      <div class="pool-seg spend" style="width:${pc(allowance)}"></div>
      <div class="pool-seg save" style="width:${pc(save)}${saveGoal ? `;--g:${saveGoal.hue.c}` : ''}">${saveGoal && save / scale > 0.12 && p.spentToday <= allowance + 0.005 ? `<span class="pool-goal">${saveGoal.emoji}</span>` : ''}</div>
      <div class="pool-spent" style="width:${pc(within)}"></div>
      ${eaten > 0 ? `<div class="pool-eaten" style="left:${pc(allowance)};width:${pc(eaten)}"></div>` : ''}
      <div class="pool-tick" style="left:${pc(allowance)}"></div>
    </div>
    <div class="pool-labels">
      <div class="pool-key"><span><i class="dot allow"></i>Allowance</span><strong>${baht(allowance)}</strong></div>
      <div class="pool-key right"><span><i class="dot save"${saveGoal ? ` style="background:${saveGoal.hue.c}"` : ''}></i>${saveGoal ? `To ${escapeHtml(saveGoal.name)}` : 'Saving'}</span><strong>${baht(save)}</strong></div>
    </div>
    <div class="pool-split">
      <div class="pool-key"><span>To goals tonight</span><strong class="${over ? 'bad' : ''}">${baht(toGoals)}</strong></div>
      <div class="pool-key right"><span>Cash</span><strong>${baht(p.balance - p.spentToday)}</strong></div>
    </div>`;
}

/* ===== Today: what closing the day does =====
 * Each goal: a tick at its buy date and a dot at the date half the forecast
 * futures have it saved. Dot past the tick = late. A Chill delay moves the tick. */
function goalTimeline(p) {
  if (!currentGoals.length) return `<div class="empty">No goals yet</div>`;
  const rows = currentGoals.map((g, i) => {
    const funded = g.saved + 0.005 >= g.price;
    const days = Math.max(0, daysBetweenISO(p.currentDate, g.deadline));
    const shift = funded ? 0 : Math.max(0, g.pendingDelay || 0);
    const cdf = nums(`mc_goal${i + 1}_cdf`);
    const ready = funded ? 0 : (cdf.length === 20 && cdf[9] >= 0 ? cdf[9] + 1 : null);
    const chance = funded ? 100 : Math.round(parseFloat(currentInsights[`mc_goal${i + 1}_pct`] ?? '0'));
    return { g, i, days, shift, funded, ready, chance };
  });
  const span = Math.max(7, ...rows.map(r => Math.max(r.days + r.shift, r.ready ?? 0))) * 1.06;
  const x = d => `${(Math.min(d, span) / span) * 100}%`;
  const body = rows.map(r => {
    const late = r.ready === null || r.ready > r.days;
    let marks = `<b class="tl-dl${r.shift ? ' moved' : ''}" style="left:${x(r.days)}"><span>${fmtDate(r.g.deadline)}</span></b>`;
    if (r.shift > 0) {
      marks += `<i class="tl-shift" style="left:${x(r.days)};width:${(r.shift / span) * 100}%"></i>
        <b class="tl-dl late" style="left:${x(r.days + r.shift)}"><span>${fmtDate(addDaysISO(r.g.deadline, r.shift))}</span></b>`;
    }
    if (!r.funded) {
      marks += `<i class="tl-mark${late ? ' late' : ''}" style="left:${x(r.ready ?? span)}" title="${r.ready === null ? 'Not saved by the last goal date' : 'Likely saved ' + fmtDate(addDaysISO(p.currentDate, r.ready))}"></i>`;
    } else {
      marks += `<i class="tl-mark done" style="left:0"></i>`;
    }
    const res = r.shift > 0 ? `<span class="tl-res late">+${r.shift}d</span>`
      : r.funded ? `<span class="tl-res">Saved</span>`
      : `<span class="tl-res" style="color:${r.chance >= 80 ? 'var(--good)' : 'var(--over-ink)'}" title="Chance it's saved by its date">${r.chance}%</span>`;
    const runTo = r.funded ? 0 : (r.ready ?? span);
    return `<div class="tl-row" style="--g:${r.g.hue.c};--gt:${r.g.hue.tint}">
      <div class="tl-name">${goalBadge(r.g, 'sm')}<span>${escapeHtml(r.g.name)}</span></div>
      <div class="tl-track"><i class="tl-run" style="width:${x(runTo)}"></i>${marks}</div>
      ${res}
    </div>`;
  }).join('');
  return `<div class="tl">${body}
    <div class="tl-axis"><span></span><div><span>Today</span><span class="tl-key"><i class="tl-key-dot"></i>Likely saved <b></b>Buy date <i class="tl-key-late"></i>Late</span><span>${fmtDate(addDaysISO(p.currentDate, Math.round(span)))}</span></div><span></span></div>
  </div>`;
}

/* A labelled scale: fill to `value`, ticks at reference points. */
function scaleRow({ label, value, min = 0, max, fill, ticks = [], color = 'var(--ink)', marker = false, ends = false }) {
  const pc = v => `${clamp01((v - min) / (max - min)) * 100}%`;
  return `<div class="scale-row">
    <span class="scale-label">${label}</span>
    <div class="scale${ends ? ' ends' : ''}"${ends ? ` data-min="${min}%" data-max="${max}%"` : ''}>
      ${marker ? `<i class="scale-dot" style="left:${pc(fill)};background:${color}"></i>`
               : `<i class="scale-fill" style="width:${pc(fill)};background:${color}"></i>`}
      ${ticks.map(t => `<b class="scale-tick${t.cls ? ' ' + t.cls : ''}" style="left:${pc(t.at)}"><span>${t.label}</span></b>`).join('')}
    </div>
    <strong class="scale-value">${value}</strong>
  </div>`;
}

/* Negative numbers with a true minus sign. */
function signed(v, digits = 1) {
  const t = Math.abs(v).toFixed(digits);
  return v < 0 ? '−' + t : (v > 0 ? '+' + t : t);
}

function paybackStrip(p) {
  const days = Math.max(1, Math.min(7, p.previewAmortDays || 7));
  const normal = Math.max(p.planCap, 0.01);
  const perDay = Math.min(p.previewDebt / days, normal * 0.5);
  const cols = [];
  for (let d = 1; d <= 7; d++) {
    const date = addDaysISO(p.currentDate, d);
    const cut = d <= days ? perDay : 0;
    const keep = normal - cut;
    cols.push(`<div class="pb-day">
      <div class="pb-col" style="height:100%"><i style="height:${(keep / normal) * 100}%"></i>${cut ? `<span class="pb-cut" style="height:${(cut / normal) * 100}%"></span>` : ''}</div>
      <strong>${baht(keep)}</strong><small class="${cut ? 'back' : ''}">${cut ? `${baht(cut)} back` : 'full'}</small>${weekdayShort[weekdayOf(date)]}
    </div>`);
  }
  return `<div class="payback" role="img" aria-label="Overspend of ${baht(p.previewDebt)} paid back over ${plural(days, 'day')}">${cols.join('')}</div>`;
}

function renderTonight(p) {
  const title = document.getElementById('tonightTitle');
  const fig = document.getElementById('tonightFigure');
  const body = document.getElementById('tonightBody');
  title.textContent = 'If today ends now';
  let top = '';
  let main = goalTimeline(p);
  let figText = '';
  let tone = '';                       /* '', 'bad' or 'good' */
  const maxShift = Math.max(0, ...currentGoals.map(g => (g.saved + 0.005 >= g.price ? 0 : g.pendingDelay || 0)));

  if (p.status === 'CANT_AFFORD') {
    figText = 'Out of reach'; tone = 'bad';
    top = `<div class="callout bad">${icon('flag')}<div>Short by <strong>${baht(Math.abs(p.spendCushion))}</strong> even at ฿0 a day</div></div>`;
  } else if (p.over && p.mode === 'discipline' && p.pendingDelay <= 0) {
    figText = `${baht(p.previewDebt)} back in ${plural(p.previewAmortDays, 'day')}`; tone = 'bad';
    main = paybackStrip(p);
  } else if (maxShift > 0) {
    figText = `+${plural(maxShift, 'day')}`; tone = 'bad';
  } else if (p.status === 'WAITING_DEADLINE' || p.status === 'ALL_GOALS_FUNDED') {
    figText = 'All saved'; tone = 'good';
    top = `<div class="callout good">${icon('check')}<div><strong>Every goal is saved</strong></div><button type="button" class="btn dark" onclick="go('goals')">Open goals</button></div>`;
  } else if (p.status === 'SPLIT_TOO_LOW') {
    figText = 'Behind'; tone = 'bad';
  } else if (currentGoals.length) {
    figText = 'On time'; tone = 'good';
  }
  fig.textContent = figText;
  fig.style.color = tone === 'bad' ? 'var(--over-ink)' : (tone === 'good' ? 'var(--good)' : '');

  /* Split too low: one meter, now vs needed, and the fix */
  if (p.status === 'SPLIT_TOO_LOW' && p.reqSavePct <= 100) {
    top += `<div class="fix-row">
        ${scaleRow({ label: 'Save', value: `${Math.round(p.savePct)}%`, min: MIN_SAVE_PCT, max: 100, fill: p.savePct, color: 'var(--ink)', marker: true, ends: true,
          ticks: [{ at: p.reqSavePct, label: `Need ${p.reqSavePct}%`, cls: 'need' }] })}
        <button type="button" class="btn" onclick="applyKeepFundResplit(${p.reqSavePct})">Save ${p.reqSavePct}%</button>
      </div>`;
  } else if (p.status === 'SPLIT_TOO_LOW') {
    top += `<div class="callout bad">${icon('flag')}<div><strong>Dates out of reach</strong> even at 100% save</div></div>`;
  } else if (p.over && p.mode !== 'discipline' && p.pendingDelay <= 0 && !(p.monthlyIncome > 0) && p.reqSavePct > Math.ceil(p.savePct)) {
    top += `<div class="callout bad">No salary, so dates can't move. Save <strong>${p.reqSavePct <= 100 ? p.reqSavePct + '%' : 'more'}</strong></div>`;
  } else if (p.status === 'PRE_PAYDAY_DEFICIT' || p.status === 'ZERO_SPEND_RECOVERY') {
    top += `<div class="callout yellow">${icon('payday')}<div><strong>฿0 allowance</strong> ${p.daysToPayday > 0 ? `until payday · ${plural(p.daysToPayday, 'day')}` : 'today'}</div></div>`;
  }
  body.innerHTML = (main + top);
}

function renderSpends(p) {
  const el = document.getElementById('todaySpends');
  if (!p.todaySpends.length) { el.innerHTML = ''; return; }
  el.innerHTML = p.todaySpends.map(v => `<span class="spend-token">${formatBaht(v)}</span>`).join('') +
    `<button type="button" class="undo" onclick="undoLastSpend()">${icon('undo')}Undo ${baht(p.todaySpends[p.todaySpends.length - 1])}</button>`;
}

function renderNextDayButton(p) {
  const btn = document.getElementById('nextDayBtn');
  const label = document.getElementById('nextDayLabel');
  btn.disabled = (p.daysLeft === 0 || currentGoals.length === 0);
  btn.classList.toggle('warn', p.over);
  if (!currentGoals.length) label.textContent = 'Add a goal first';
  else if (p.daysLeft === 0) label.textContent = 'Last goal date reached';
  else if (p.over && p.mode === 'discipline') label.textContent = p.pendingDelay > 0 ? `End day · +${p.pendingDelay}d` : `End day · pay back ${baht(p.previewDebt)}`;
  else if (p.over && p.pendingDelay > 0) label.textContent = `End day · dates +${p.pendingDelay}d`;
  else label.textContent = 'End day';
}

/* ===== Goals ===== */
const goalStates = {
  ACTIVE: ['Saving now', '', 'wave'],
  OVERSPENT: ['Saving now', 'late', 'wave'],
  QUEUED: ['In line', '', 'today'],
  WAIT_DEADLINE: ['Saved · wait for date', 'ready', 'lock'],
  BUYABLE_SAFE: ['Ready to buy', 'ready', 'bag'],
  BUY_NOW: ['Buy today', 'ready', 'bag'],
  OVERDUE: ['Late', 'late', 'flag']
};

function chanceColor(pct) {
  return pct >= 80 ? 'var(--good)' : 'var(--over)';
}

let lookEditorFor = null;
function toggleLookEditor(idx) {
  lookEditorFor = lookEditorFor === idx ? null : idx;
  renderGoals(currentPlan);
}

/* Goals tab: one product card per goal. The picture tile is the goal's emoji on
 * its own colour; the bar under it is saved against the price. */
function renderGoals(p) {
  const list = document.getElementById('goalQueueList');
  const totalPrice = currentGoals.reduce((a, g) => a + g.price, 0);
  const totalSaved = currentGoals.reduce((a, g) => a + Math.min(g.saved, g.price), 0);
  document.getElementById('goalsTotal').innerHTML = currentGoals.length
    ? `<span class="stack-bar" title="Saved across all goals">${currentGoals.map(g => `<i style="width:${(Math.min(g.saved, g.price) / Math.max(totalPrice, 1)) * 100}%;background:${g.hue.c}"></i>`).join('')}</span><span><strong>${baht(totalSaved)}</strong> of ${baht(totalPrice)}</span>` : '';
  document.getElementById('quickAddGoalBox').hidden = currentGoals.length >= 3;
  if (lookEditorFor !== null && lookEditorFor >= currentGoals.length) lookEditorFor = null;
  if (!currentGoals.length) {
    list.innerHTML = `<div class="empty">No goals yet</div>`;
    return;
  }
  const activeIdx = currentGoals.findIndex(g => g.saved + 0.005 < g.price);
  list.innerHTML = currentGoals.map((g, idx) => {
    const pct = g.price > 0 ? Math.min(100, (g.saved / g.price) * 100) : 100;
    const [stateText, stateCls, stateIcon] = goalStates[g.status] || [g.status, '', 'today'];
    const daysTo = daysBetweenISO(p.currentDate, g.deadline);
    const chance = goalChance(g, idx);
    const canBuy = g.status === 'BUY_NOW' || g.status === 'BUYABLE_SAFE';
    const editing = lookEditorFor === idx;
    const editor = editing ? `<div class="look-editor" role="group" aria-label="Picture and colour for ${escapeHtml(g.name)}">
        <div class="look-emoji">${GOAL_EMOJI.map(e => `<button type="button" class="${e === g.emoji ? 'on' : ''}" onclick="setGoalLook(${idx}, { emoji: '${e}' })" aria-label="Use ${e}">${e}</button>`).join('')}</div>
        <div class="look-hues">${GOAL_HUES.map(h => `<button type="button" class="${h.id === g.hue.id ? 'on' : ''}" style="--g:${h.c}" onclick="setGoalLook(${idx}, { hue: '${h.id}' })" aria-label="${h.id}"></button>`).join('')}</div>
      </div>` : '';
    return `<article class="goal-card${idx === activeIdx ? ' active' : ''}${editing ? ' editing' : ''}" style="--g:${g.hue.c};--gt:${g.hue.tint};--gi:${g.hue.ink}">
      <div class="goal-pic">
        <span class="goal-emoji" aria-hidden="true">${g.emoji}</span>
        <span class="goal-rank">#${idx + 1}</span>
        <button type="button" class="pic-edit" onclick="toggleLookEditor(${idx})" aria-label="Change picture and colour" title="Change picture and colour">${icon(editing ? 'check' : 'brush')}</button>
      </div>
      ${editor}
      <div class="goal-body">
        <h3>${escapeHtml(g.name)}</h3>
        <div class="goal-price"><strong>${baht(g.saved)}</strong><span>of ${baht(g.price)}</span><em>${Math.round(pct)}% saved</em></div>
        <div class="gbar big"><i style="width:${pct}%"></i></div>
        <div class="goal-facts">
          <div><span>Buy date</span><strong>${fmtDate(g.deadline)}</strong><small class="${g.delayedDays > 0 ? 'late' : ''}">${g.delayedDays > 0 ? `moved +${g.delayedDays}d` : daysTo > 0 ? `in ${plural(daysTo, 'day')}` : 'today'}</small></div>
          <div><span>On time</span><strong style="color:${chance >= 80 ? 'var(--good)' : 'var(--over-ink)'}">${chance}%</strong>
            <span class="tenths" aria-hidden="true">${Array.from({ length: 10 }, (_, k) => `<i class="${k < Math.round(chance / 10) ? 'on' : ''}"></i>`).join('')}</span></div>
        </div>
        ${stateCls === 'late' || stateCls === 'ready' ? `<div class="goal-state ${stateCls}">${icon(stateIcon)}${stateText}</div>` : ''}
        <div class="goal-ctrl">
          ${canBuy ? `<button type="button" class="btn small" onclick="markGoalAsBought(${idx})">${icon('check')}Bought</button>` : ''}
          <span class="ctrl-gap"></span>
          <button type="button" class="icon-btn" onclick="moveGoal(${idx}, -1)" aria-label="Earlier in line" ${idx === 0 ? 'disabled' : ''}>${icon('left')}</button>
          <button type="button" class="icon-btn" onclick="moveGoal(${idx}, 1)" aria-label="Later in line" ${idx === currentGoals.length - 1 ? 'disabled' : ''}>${icon('right')}</button>
          <button type="button" class="icon-btn danger" onclick="deleteGoal(${idx})" aria-label="Remove goal">${icon('x')}</button>
        </div>
      </div>
    </article>`;
  }).join('');
}

function renderSettings(p) {
  document.getElementById('setCash').textContent = formatBaht(p.balance - p.spentToday);
  document.getElementById('setSalary').textContent = p.monthlyIncome > 0 ? formatBaht(p.monthlyIncome) : 'None';
  document.getElementById('setSplit').textContent = `${Math.round(p.savePct)}% save · ${Math.round(100 - p.savePct)}% spend`;
}

/* ===== Calendar ===== */
function changeCalMonth(delta) {
  if (calYear === null || calMonth === null) return;
  calMonth += delta;
  if (calMonth < 0) { calMonth = 11; calYear -= 1; } else if (calMonth > 11) { calMonth = 0; calYear += 1; }
  renderCalendar();
}

function selectCalDay(iso) {
  calSelected = iso;
  renderCalendar();
}

function zSeriesMap() {
  const map = {};
  (currentInsights.z_series || '').split(',').forEach(tok => {
    const i = tok.lastIndexOf(':');
    if (i > 0) map[tok.slice(0, i)] = parseFloat(tok.slice(i + 1));
  });
  return map;
}

function lastDeadline(p) {
  let maxDl = p.currentDate;
  currentGoals.forEach(g => { if (g.deadline > maxDl) maxDl = g.deadline; });
  return maxDl;
}

/* One day's record: history, today (so far), or nothing yet. */
function dayRecord(iso) {
  const p = currentPlan;
  if (historyMap[iso]) return { ...historyMap[iso], kind: 'past' };
  if (iso === p.currentDate) return { spent: p.spentToday, limit: p.effCap, saved: null, overspent: p.over, kind: 'today' };
  return null;
}

function renderCalendar() {
  const p = currentPlan;
  if (!p) return;
  document.getElementById('calMonthLabel').textContent = `${monthNames[calMonth]} ${calYear}`;
  const grid = document.getElementById('calGrid');
  const firstWeekday = new Date(calYear, calMonth, 1).getDay();
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const maxDl = lastDeadline(p);
  const zmap = zSeriesMap();
  const cells = [];
  for (let i = 0; i < firstWeekday; i++) cells.push('<div class="cal-cell blank"></div>');

  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const rec = dayRecord(iso);
    const goals = currentGoals.filter(g => g.deadline === iso);
    const payday = p.monthlyIncome > 0 && d === daysInMonth && iso >= p.currentDate && iso < maxDl;
    const cls = ['cal-cell'];
    if (rec) cls.push(rec.overspent || rec.spent > rec.limit + 0.005 ? 'over' : 'ok');
    else if (iso > p.currentDate) cls.push('future');
    if (iso === p.currentDate) cls.push('today');
    if (iso === calSelected) cls.push('sel');
    const icons = (payday ? `<span class="pay" title="Payday">${icon('payday')}</span>` : '') +
      goals.map(g => `<span class="goal" style="--g:${g.hue.c};--gt:${g.hue.tint}" title="Buy: ${escapeHtml(g.name)}">${g.emoji}</span>`).join('');
    let inner = '';
    if (rec) {
      const pctUsed = rec.limit > 0.005 ? Math.round((rec.spent / rec.limit) * 100) : (rec.spent > 0 ? 999 : 0);
      const scale = Math.max(rec.limit, rec.spent, 0.01);
      inner = `<span class="cal-spent">${baht(rec.spent)}</span>
        <span class="cal-meter"><i style="width:${(Math.min(rec.spent, scale) / scale) * 100}%"></i><b style="left:${(rec.limit / scale) * 100}%"></b></span>
        <span class="cal-pct">${pctUsed > 998 ? '—' : pctUsed + '%'}</span>`;
    }
    const spike = (zmap[iso] ?? -1) >= 2 ? '<i class="cal-spike" title="Unusual day"></i>' : '';
    cells.push(`<button type="button" class="${cls.join(' ')}" onclick="selectCalDay('${iso}')" aria-label="${fmtDate(iso)}">
      <span class="cal-top"><span class="cal-num">${d}</span><span class="cal-icons">${icons}</span></span>${spike}${inner}
    </button>`);
  }
  grid.innerHTML = cells.join('');
  renderDayDetail(calSelected, zmap);
  renderMonthSummary();
}

function renderDayDetail(iso, zmap) {
  const p = currentPlan;
  const el = document.getElementById('dayDetail');
  const rec = dayRecord(iso);
  const maxDl = lastDeadline(p);
  const goals = currentGoals.filter(g => g.deadline === iso);
  const [y, m] = iso.split('-').map(Number);
  const payday = p.monthlyIncome > 0 && isLastDayOfMonthISO(iso) && iso >= p.currentDate && iso < maxDl && m === calMonth + 1 && y === calYear;
  const title = `${weekdayShort[weekdayOf(iso)]} ${fmtDate(iso)}`;
  const marks = (payday ? `<div class="mark pay">${icon('payday')}Payday<strong>+${baht(p.monthlyIncome)}</strong></div>` : '') +
    goals.map(g => `<div class="mark goal">${goalBadge(g, 'sm')}Buy ${escapeHtml(g.name)}<strong>${baht(g.price)}</strong></div>`).join('');

  if (!rec) {
    el.innerHTML = `<div class="detail-date"><h2>${title}</h2><span class="detail-sub">${iso > p.currentDate ? 'Upcoming' : 'No record'}</span></div>
      ${marks ? `<div class="marks">${marks}</div>` : `<div class="empty">Nothing logged</div>`}`;
    return;
  }
  const over = rec.spent > rec.limit + 0.005;
  const scale = Math.max(rec.limit * 1.15, rec.spent, 0.01);
  const pctUsed = rec.limit > 0.005 ? Math.round((rec.spent / rec.limit) * 100) : null;
  const diff = rec.limit - rec.spent;
  const z = rec.kind === 'today' ? parseFloat(currentInsights.z_today || '0') : zmap[iso];
  const tip = Math.min(92, Math.max(8, (rec.spent / scale) * 100));
  const zRow = Number.isFinite(z) && Object.keys(historyMap).length >= 5
    ? scaleRow({ label: 'vs usual', value: signed(z), min: -2, max: 4, fill: z, marker: true, color: z >= 2 ? 'var(--red)' : 'var(--good)',
        ticks: [{ at: 0, label: 'Usual' }, { at: 2, label: 'Unusual', cls: 'need' }] })
    : '';
  const savedRow = rec.saved !== null
    ? `<div class="mark save">${icon('lock')}To goals<strong>${baht(rec.saved)}</strong></div>` : '';
  el.innerHTML = `
    <div class="detail-date"><h2>${title}</h2>${rec.kind === 'today' ? '<span class="detail-sub today">Today</span>' : ''}</div>
    <div class="detail-big"><strong class="${over ? 'neg' : ''}">${formatBaht(rec.spent)}</strong><span>${pctUsed === null ? '' : pctUsed + '% of'} ${baht(rec.limit)}</span></div>
    <div class="detail-meter">
      <i class="${over ? 'over' : ''}" style="width:${(rec.spent / scale) * 100}%"></i><b style="left:${(rec.limit / scale) * 100}%"></b>
      <em class="${over ? 'bad' : 'good'}" style="left:${tip}%">${diff >= 0 ? 'Under' : 'Over'} ${baht(Math.abs(diff))}</em>
    </div>
    ${zRow}
    ${(savedRow || marks) ? `<div class="marks">${savedRow}${marks}</div>` : ''}`;
}

function renderMonthSummary() {
  const el = document.getElementById('monthSummary');
  const prefix = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-`;
  const days = [];
  const dim = new Date(calYear, calMonth + 1, 0).getDate();
  for (let d = 1; d <= dim; d++) {
    const iso = prefix + String(d).padStart(2, '0');
    days.push({ iso, rec: dayRecord(iso) });
  }
  const logged = days.filter(x => x.rec);
  if (!logged.length) {
    el.innerHTML = `<header class="panel-head"><h2>${monthNames[calMonth]}</h2></header><div class="empty">No days logged</div>`;
    return;
  }
  const spent = logged.reduce((a, x) => a + x.rec.spent, 0);
  const allowed = logged.reduce((a, x) => a + x.rec.limit, 0);
  const overDays = logged.filter(x => x.rec.spent > x.rec.limit + 0.005).length;
  const zeroDays = logged.filter(x => x.rec.spent <= 0.005).length;
  const biggest = logged.reduce((a, x) => (x.rec.spent > a.rec.spent ? x : a), logged[0]);
  const pctUsed = allowed > 0.005 ? Math.round((spent / allowed) * 100) : 0;
  const scale = Math.max(spent, allowed, 0.01);
  const tallest = Math.max(...logged.map(x => (x.rec.limit > 0.005 ? x.rec.spent / x.rec.limit : 1)), 1);
  /* One column per day: height = share of that day's allowance, the line = 100% */
  const strip = days.map(x => {
    if (!x.rec) return '<i></i>';
    const r = x.rec.limit > 0.005 ? x.rec.spent / x.rec.limit : 1;
    const c = x.rec.spent <= 0.005 ? 'zero' : (x.rec.spent > x.rec.limit + 0.005 ? 'over' : 'ok');
    const big = x === biggest ? ' big' : '';
    return `<i class="${c}${big}" style="height:${Math.max(8, (r / tallest) * 100)}%" title="${fmtDate(x.iso)}: ${baht(x.rec.spent)} of ${baht(x.rec.limit)}"></i>`;
  }).join('');
  el.innerHTML = `
    <header class="panel-head"><h2>${monthNames[calMonth]}</h2><span class="panel-figure">${pctUsed}% used</span></header>
    <div class="sum-bar">
      <div class="sum-line"><span>Spent <strong>${baht(spent)}</strong></span><span>Allowed <strong>${baht(allowed)}</strong></span></div>
      <div class="bar"><i class="${spent > allowed ? 'over' : ''}" style="width:${(spent / scale) * 100}%"></i><b style="left:${(allowed / scale) * 100}%"></b></div>
    </div>
    <div class="month-cols" style="--full:${(1 / tallest) * 100}%">${strip}</div>
    <div class="month-key">
      <span><i class="dot ok"></i><strong>${logged.length - overDays - zeroDays}</strong> within</span>
      <span><i class="dot over"></i><strong>${overDays}</strong> over</span>
      <span><i class="dot save"></i><strong>${zeroDays}</strong> no-spend</span>
      <span class="month-big">Biggest <strong>${baht(biggest.rec.spent)}</strong> · ${fmtDate(biggest.iso)}</span>
    </div>`;
}

/* ===== Charts (Chart.js, vendored) ===== */
const charts = {};
const C = {
  ink: '#303030', ink2: '#50555C', ink3: '#6A707B', line: '#E1E7EF', canvas: '#ECF0F5',
  accent: '#5CCDDA', accentDeep: '#2AA3B3', blue: '#1269CC', good: '#1269CC', bar: '#6D9AC7', coral: '#FF7A59', coralInk: '#C2410C', red: '#E5484D', violet: '#8B7CF6'
};
const FONT = "'Figtree', system-ui, sans-serif";
function alpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function destroyCharts() {
  Object.keys(charts).forEach(k => { charts[k].destroy(); delete charts[k]; });
}

/* A canvas label: plain bold text with a halo in the card colour, so it reads over lines. */
function canvasLabel(ctx, x, y, text, { color = C.ink, align = 'left', size = 12.5 } = {}) {
  ctx.font = `800 ${size}px ${FONT}`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(255,255,255,.95)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

if (window.Chart) {
  Chart.defaults.font.family = FONT;
  Chart.defaults.font.size = 12;
  Chart.defaults.font.weight = 600;
  Chart.defaults.color = C.ink3;
  Chart.defaults.animation.duration = 650;
  Chart.defaults.animation.easing = 'easeOutQuart';
  /* Grow upward only: positions along x never animate, so a chart is never caught squeezed. */
  Chart.defaults.animations.x = { duration: 0 };
  Chart.defaults.transitions.resize = { animation: { duration: 0 } };
  Chart.defaults.plugins.legend.display = false;
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: C.ink, padding: 12, cornerRadius: 12, caretSize: 6, boxPadding: 5,
    usePointStyle: true, titleFont: { weight: 800, size: 13 }, bodyFont: { weight: 600 }, titleColor: '#fff', bodyColor: '#D9DEE5'
  });

  /* Reference lines, horizontal zones and goal targets.
   *   zones:   [{ y0, y1, color, label }]         drawn behind the data
   *   hLines:  [{ y, label, color, dash }]         drawn behind the data
   *   targets: [{ x, y, color, label, drop }]      drawn over the data */
  Chart.register({
    id: 'dcMarks',
    beforeDatasetsDraw(chart, args, opts) {
      const { ctx, chartArea: a, scales } = chart;
      if (!opts || !scales.x || !scales.y) return;
      ctx.save();
      (opts.zones || []).forEach(z => {
        const y0 = scales.y.getPixelForValue(z.y0), y1 = scales.y.getPixelForValue(z.y1);
        const top = Math.max(a.top, Math.min(y0, y1)), bot = Math.min(a.bottom, Math.max(y0, y1));
        if (bot <= top) return;
        ctx.fillStyle = z.color;
        ctx.fillRect(a.left, top, a.right - a.left, bot - top);
        if (z.label && bot - top > 18) {
          ctx.font = `700 12px ${FONT}`;
          ctx.fillStyle = z.ink || C.ink2; ctx.textBaseline = 'top';
          ctx.textAlign = z.side === 'left' ? 'left' : 'right';
          ctx.fillText(z.label, z.side === 'left' ? a.left + 10 : a.right - 10, top + 6);
        }
      });
      (opts.hLines || []).forEach(h => {
        const py = scales.y.getPixelForValue(h.y);
        if (py < a.top - 1 || py > a.bottom + 1) return;
        ctx.strokeStyle = h.color || C.ink;
        ctx.lineWidth = h.width || 1.5;
        ctx.setLineDash(h.dash || [6, 5]);
        ctx.beginPath(); ctx.moveTo(a.left, py); ctx.lineTo(a.right, py); ctx.stroke();
        ctx.setLineDash([]);
        if (h.label) canvasLabel(ctx, a.left + 8, py - 11, h.label, { color: h.color || C.ink, size: 12 });
      });
      ctx.restore();
    },
    afterDatasetsDraw(chart, args, opts) {
      const { ctx, chartArea: a, scales } = chart;
      if (!opts || !opts.targets || !scales.x || !scales.y) return;
      ctx.save();
      opts.targets.forEach(t => {
        const px = scales.x.getPixelForValue(t.x), py = scales.y.getPixelForValue(t.y);
        if (px < a.left - 2 || px > a.right + 2) return;
        if (t.drop) {
          ctx.strokeStyle = t.color; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
          ctx.beginPath(); ctx.moveTo(px, a.bottom); ctx.lineTo(px, py); ctx.stroke(); ctx.setLineDash([]);
        }
        ctx.fillStyle = '#fff'; ctx.strokeStyle = t.color; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.arc(px, py, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = t.color;
        ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill();
        if (t.label) {
          const right = px > a.right - 170;
          const ly = t.below ? Math.min(a.bottom - 12, py + 22) : Math.max(a.top + 12, py - 22);
          canvasLabel(ctx, px + (right ? -14 : 14), ly, t.label, { color: t.ink || C.ink, align: right ? 'right' : 'left' });
        }
      });
      ctx.restore();
    }
  });
}

/* Charts are drawn two frames after their tab is shown, once the canvas has its real width. */
function renderChartsForView() {
  if (!currentPlan || !window.Chart) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const v = document.body.dataset.view;
    if (v === 'forecast') renderForecast();
    if (v === 'spending') renderSpending();
  }));
}

function nums(key) {
  return (currentInsights[key] || '').split(',').filter(s => s !== '').map(Number);
}

/* ----- Forecast: 1,000 futures, four ways ----- */
function renderForecast() {
  const p = currentPlan;
  const ins = currentInsights;
  const mc = parseFloat(ins.mc_success_pct || '0');
  const days = nums('mc_path_days');
  const bands = { p5: nums('mc_band_p5'), p25: nums('mc_band_p25'), p50: nums('mc_band_p50'), p75: nums('mc_band_p75'), p95: nums('mc_band_p95') };
  const ratio = Math.round(parseFloat(ins.mc_ratio_mean || '1') * 100);
  const ratioSd = Math.round(parseFloat(ins.mc_ratio_sd || '0.3') * 100);
  const ready = days.length && currentGoals.length;

  ['fanChart', 'raceChart'].forEach(id => {
    const box = document.getElementById(id).parentElement;
    box.classList.toggle('is-empty', !ready);
    box.dataset.empty = currentGoals.length ? 'Forecast appears after the first refresh' : 'Add a goal to see the forecast';
  });
  if (charts.fan) { charts.fan.destroy(); delete charts.fan; }
  if (charts.race) { charts.race.destroy(); delete charts.race; }

  /* 1. Every future as one dot: cyan = every goal on time, coral = something late */
  const made = Math.round(mc * 10);
  const dots = [];
  for (let k = 0; k < 1000; k++) dots.push(k < made ? '<i class="y"></i>' : '<i></i>');
  document.getElementById('futuresCard').innerHTML = `
    <div class="futures-read">
      <span class="futures-label">Futures where every goal is on time</span>
      <strong class="futures-big">${made.toLocaleString('en-US')}<small> / 1,000</small></strong>
      <div class="futures-key"><span><i class="y"></i>All on time</span><span><i></i>Something late</span></div>
      <div class="futures-assume">
        <span>${ins.mc_assumed === '1' ? 'Assumed spending' : 'You usually spend'}</span>
        <strong>${ratio}%<small> ± ${ratioSd}%</small></strong><span>of your allowance</span>
      </div>
    </div>
    <div class="waffle" role="img" aria-label="${made} of 1,000 simulated futures have every goal on time">${dots.join('')}</div>`;

  if (!ready) { document.getElementById('goalOdds').innerHTML = ''; return; }

  /* 2. Per goal: 100 dots, each 10 futures */
  const runs = currentGoals.map((g, i) => {
    const cdf = nums(`mc_goal${i + 1}_cdf`);
    const funded = g.saved + 0.005 >= g.price;
    const pct = goalChance(g, i);
    const never = funded ? 0 : parseInt(ins[`mc_goal${i + 1}_never`] || '0', 10);
    const half = cdf.length === 20 ? cdf[9] : -1;
    return { g, i, cdf, funded, pct, never, dl: daysBetweenISO(p.currentDate, g.deadline), half };
  });
  document.getElementById('goalOdds').innerHTML = runs.map(r => {
    const on = r.pct;
    const nv = Math.min(100 - on, Math.round(r.never / 10));
    const late = 100 - on - nv;
    const cells = [];
    for (let k = 0; k < 100; k++) cells.push(`<i class="${k < on ? 'on' : k < on + late ? 'late' : ''}"></i>`);
    const when = r.funded ? 'Already saved' : r.half >= 0 ? `Likely ${fmtDate(addDaysISO(p.currentDate, r.half + 1))}` : 'Likely after the last date';
    return `<article class="odds-card" style="--g:${r.g.hue.c};--gt:${r.g.hue.tint};--gi:${r.g.hue.ink}">
      <header>${goalBadge(r.g)}<div><h3>${escapeHtml(r.g.name)}</h3><span>Buy ${fmtDate(r.g.deadline)} · ${when}</span></div></header>
      <div class="odds-read"><strong>${on}%</strong><span>on time</span></div>
      <div class="tens" role="img" aria-label="${on} in 100 futures on time, ${late} late, ${nv} not by the end">${cells.join('')}</div>
      <div class="odds-key"><span><i class="on"></i>On time ${on}</span>${late ? `<span><i class="late"></i>Late ${late}</span>` : ''}${nv ? `<span><i></i>Not by end ${nv}</span>` : ''}<span class="odds-unit">1 dot = 10 futures</span></div>
    </article>`;
  }).join('');

  /* 3. The race: chance each goal is saved, by date */
  const span = days[days.length - 1];
  const raceSets = runs.map(r => {
    let pts = [];
    if (!r.funded) {
      const first = r.cdf.find(d => d >= 0);
      if (first !== undefined) pts.push({ x: first, y: 0 });
      r.cdf.forEach((d, k) => { if (d >= 0) pts.push({ x: d + 1, y: (k + 1) * 5 }); });
      /* Futures that never get there keep the line short of 100%: carry it flat to the end */
      if (pts.length && pts[pts.length - 1].y < 100) pts.push({ x: span, y: pts[pts.length - 1].y });
    }
    return { label: r.g.name, data: pts, borderColor: r.g.hue.c, fill: false,
      borderWidth: 3.5, pointRadius: 0, pointHoverRadius: 6, pointHoverBackgroundColor: r.g.hue.c, pointHoverBorderColor: '#fff', pointHoverBorderWidth: 2,
      stepped: false, cubicInterpolationMode: 'monotone' };
  });
  charts.race = new Chart(document.getElementById('raceChart'), {
    type: 'line',
    data: { datasets: raceSets },
    options: {
      maintainAspectRatio: false,
      layout: { padding: { top: 30, right: 8 } },
      interaction: { mode: 'nearest', intersect: false, axis: 'x' },
      scales: {
        x: { type: 'linear', min: 0, max: span, grid: { display: false }, border: { color: C.line },
          ticks: { maxTicksLimit: 8, callback: v => fmtDate(addDaysISO(p.currentDate, Math.round(v))) } },
        y: { min: 0, max: 100, grid: { color: C.line }, border: { display: false }, ticks: { stepSize: 25, callback: v => v + '%' } }
      },
      plugins: {
        dcMarks: { targets: runs.filter(r => !r.funded).map(r => ({ x: r.dl, y: r.pct, color: r.g.hue.c, drop: true, label: `${r.g.emoji} ${r.pct}% by ${fmtDate(r.g.deadline)}`, ink: r.g.hue.ink, below: true })) },
        tooltip: { callbacks: {
          title: items => fmtDate(addDaysISO(p.currentDate, Math.round(items[0].parsed.x))),
          label: item => ` ${runs[item.datasetIndex].g.emoji} ${item.dataset.label}: ${Math.round(item.parsed.y)}% ready`
        } }
      }
    }
  });

  /* 4. Savings across the futures: goal zones, sample paths, the fan */
  const pts = arr => arr.map((v, i) => ({ x: days[i], y: v }));
  let cum = 0;
  const levels = currentGoals.map(g => { const lo = cum; cum += g.price; return { lo, hi: cum, g }; });
  const totalPrice = cum;
  /* Zone labels sit at the left once the savings line starts below them, else at the right */
  const start = bands.p50[0] || 0;
  const zones = levels.map(l => ({ y0: l.lo, y1: l.hi, color: alpha(l.g.hue.c, 0.13), ink: l.g.hue.ink, label: `${l.g.emoji} ${l.g.name}`, side: l.lo > start ? 'left' : 'right' }));
  const targets = levels.map((l, i) => ({ x: runs[i].dl, y: l.hi, color: l.g.hue.c, ink: l.g.hue.ink, below: true, label: `${l.g.emoji} ${baht(l.hi)} by ${fmtDate(l.g.deadline)}` }));
  /* A sample future "makes it" when it is above every goal's line by that goal's date */
  const valueAt = (path, day) => {
    let k = days.findIndex(d => d >= day);
    if (k < 0) return path[path.length - 1];
    if (k === 0) return path[0];
    const t = (day - days[k - 1]) / (days[k] - days[k - 1]);
    return path[k - 1] + t * (path[k] - path[k - 1]);
  };
  const samples = (ins.mc_sample_paths || '').split(';').map(sp => sp.split(',').filter(x => x !== '').map(Number)).filter(a => a.length === days.length);
  const sampleSets = samples.map(path => {
    const ok = levels.every((l, i) => runs[i].funded || valueAt(path, runs[i].dl) >= l.hi - 0.5);
    return { label: 'sample', data: pts(path), borderColor: ok ? alpha(C.accentDeep, 0.75) : alpha(C.coral, 0.6), borderWidth: 1.25,
      pointRadius: 0, pointHoverRadius: 0, fill: false, order: 5, tension: 0.25 };
  });
  charts.fan = new Chart(document.getElementById('fanChart'), {
    type: 'line',
    data: {
      datasets: [
        ...sampleSets,
        { label: '5%', data: pts(bands.p5), borderWidth: 0, pointRadius: 0, fill: false, order: 4 },
        { label: '9 in 10 futures', data: pts(bands.p95), borderWidth: 0, pointRadius: 0, fill: '-1', backgroundColor: alpha(C.blue, 0.13), order: 4 },
        { label: '25%', data: pts(bands.p25), borderWidth: 0, pointRadius: 0, fill: false, order: 3 },
        { label: 'Half of futures', data: pts(bands.p75), borderWidth: 0, pointRadius: 0, fill: '-1', backgroundColor: alpha(C.blue, 0.3), order: 3 },
        { label: 'Most likely', data: pts(bands.p50), borderColor: C.ink, borderWidth: 3, pointRadius: 0, pointHoverRadius: 6,
          pointHoverBackgroundColor: C.accent, pointHoverBorderColor: C.ink, pointHoverBorderWidth: 2, fill: false, order: 1, tension: 0.2 }
      ]
    },
    options: {
      maintainAspectRatio: false,
      layout: { padding: { top: 26, right: 8 } },
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { type: 'linear', min: 0, max: span, grid: { display: false }, border: { color: C.line },
          ticks: { maxTicksLimit: 8, callback: v => fmtDate(addDaysISO(p.currentDate, Math.round(v))) } },
        y: { beginAtZero: true, max: Math.ceil((Math.max(totalPrice, ...bands.p95) * 1.06) / 1000) * 1000, grid: { color: C.line }, border: { display: false },
          ticks: { callback: v => baht(v), maxTicksLimit: 6 } }
      },
      plugins: {
        dcMarks: { zones, targets },
        tooltip: {
          filter: item => ['Most likely', 'Half of futures', '9 in 10 futures'].includes(item.dataset.label),
          callbacks: {
            title: items => fmtDate(addDaysISO(p.currentDate, Math.round(items[0].parsed.x))),
            label: item => {
              const k = item.dataIndex;
              if (item.dataset.label === 'Most likely') return ` Most likely ${baht(bands.p50[k])}`;
              if (item.dataset.label === 'Half of futures') return ` Half: ${baht(bands.p25[k])} – ${baht(bands.p75[k])}`;
              return ` 9 in 10: ${baht(bands.p5[k])} – ${baht(bands.p95[k])}`;
            }
          }
        }
      }
    }
  });
}

/* ----- Spending: actual vs recommended, with the z-score baseline ----- */
function renderSpending() {
  const p = currentPlan;
  const ins = currentInsights;
  const zmap = zSeriesMap();
  const zDates = Object.keys(zmap);
  const baseArr = nums('base_series');
  const sdArr = nums('sd_series');
  const learning = (ins.anomaly || 'LEARNING') === 'LEARNING';

  const rows = Object.keys(historyMap).sort().slice(-30).map(d => {
    const k = zDates.indexOf(d);
    return { date: d, spent: historyMap[d].spent, limit: historyMap[d].limit, z: k >= 0 ? zmap[d] : null,
      base: k >= 0 ? baseArr[k] : null, sd: k >= 0 ? sdArr[k] : null, today: false };
  });
  rows.push({ date: p.currentDate, spent: p.spentToday, limit: p.effCap, z: parseFloat(ins.z_today || '0'),
    base: parseFloat(ins.ema_slow || '0'), sd: parseFloat(ins.sd_today || '0'), today: true });
  const usable = rows.map((r, i) => i >= 1 && Object.keys(historyMap).length >= 5 && r.base !== null);

  /* KPIs */
  const zToday = parseFloat(ins.z_today || '0');
  const usual = parseFloat(ins.ema_slow || '0');
  const velocity = parseFloat(ins.velocity || '0');
  const recent = rows.slice(-15, -1);
  const overCount = recent.filter(r => r.spent > r.limit + 0.005).length;
  const an = ins.anomaly || 'LEARNING';
  const alert = an === 'SPIKE_TODAY' || an === 'SPIKE_YESTERDAY' || an === 'SPEEDING_UP';
  const avgLimit = recent.length ? recent.reduce((a, r) => a + r.limit, 0) / recent.length : p.effCap;
  const usualMax = Math.max(usual, avgLimit, 1) * 1.4;
  document.getElementById('spendKpis').innerHTML = learning
    ? `<article class="panel scales"><div class="empty">Needs 5 days of history (you have ${ins.history_days || 0})</div></article>`
    : `<article class="panel scales${alert ? ' alert' : ''}">
    ${scaleRow({ label: 'Today vs usual', value: `${signed(zToday)}<small> ${anomalyLabels[an] || an}</small>`, min: -2, max: 4, fill: zToday, marker: true,
      color: zToday >= 2 ? 'var(--red)' : 'var(--good)', ticks: [{ at: 0, label: 'Usual' }, { at: 2, label: 'Unusual', cls: 'need' }] })}
    ${scaleRow({ label: 'Usual day', value: baht(usual), max: usualMax, fill: usual, color: usual > avgLimit ? 'var(--over)' : 'var(--good)',
      ticks: [{ at: avgLimit, label: `Recommended ${baht(avgLimit)}` }] })}
    ${scaleRow({ label: 'Last 3 days', value: `${velocity.toFixed(1)}×<small> ${baht(parseFloat(ins.ema_fast || '0'))}/day</small>`, max: 2.5, fill: velocity, marker: true,
      color: velocity >= 1.5 ? 'var(--over)' : 'var(--good)', ticks: [{ at: 1, label: 'Usual' }, { at: 1.5, label: 'Speeding', cls: 'need' }] })}
    <div class="scale-row">
      <span class="scale-label">Last ${recent.length} days</span>
      <div class="day-cols">${recent.map(r => `<i class="${r.spent > r.limit + 0.005 ? 'over' : (r.spent <= 0.005 ? 'zero' : 'ok')}" style="height:${Math.max(10, clamp01(r.spent / Math.max(r.limit, 1) / 2) * 100)}%" title="${fmtDate(r.date)}: ${baht(r.spent)} of ${baht(r.limit)}"></i>`).join('')}<b></b></div>
      <strong class="scale-value">${overCount}<small> over</small></strong>
    </div>
  </article>`;

  const labels = rows.map(r => (r.today ? 'Today' : fmtDate(r.date)));
  const colorFor = r => {
    if (r.today) return C.accent;
    if (r.z !== null && r.z >= 2 && !learning) return C.red;
    if (r.spent > r.limit + 0.005) return C.coral;
    return C.bar;
  };
  const bandHi = rows.map((r, i) => (usable[i] ? r.base + 2 * r.sd : null));
  const bandLo = rows.map((r, i) => (usable[i] ? Math.max(0, r.base - 2 * r.sd) : null));

  if (charts.spend) { charts.spend.destroy(); delete charts.spend; }
  charts.spend = new Chart(document.getElementById('spendChart'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { type: 'bar', label: 'Spent', data: rows.map(r => r.spent), order: 3,
          backgroundColor: rows.map(colorFor), hoverBackgroundColor: rows.map(r => (r.today ? C.accent : alpha(colorFor(r), 0.8))),
          borderColor: rows.map(r => (r.today ? C.ink : 'transparent')), borderWidth: rows.map(r => (r.today ? 1.5 : 0)),
          borderRadius: 99, borderSkipped: false, maxBarThickness: 12, categoryPercentage: 0.75, barPercentage: 0.9 },
        { type: 'line', label: 'Recommended', data: rows.map(r => r.limit), order: 1, borderColor: C.ink, borderWidth: 2.5,
          stepped: 'middle', pointRadius: 0, pointHoverRadius: 5, pointHoverBackgroundColor: C.ink, pointHoverBorderColor: '#fff', pointHoverBorderWidth: 2, fill: false },
        { type: 'line', label: 'Usual low', data: bandLo, order: 4, borderWidth: 0, pointRadius: 0, fill: false, spanGaps: false, tension: 0.35 },
        { type: 'line', label: 'Usual range', data: bandHi, order: 4, borderWidth: 0, pointRadius: 0, fill: '-1',
          backgroundColor: alpha(C.ink, 0.06), tension: 0.35, spanGaps: false }
      ]
    },
    options: {
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { grid: { display: false }, border: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 16 } },
        y: { beginAtZero: true, grid: { color: C.line }, border: { display: false }, ticks: { callback: v => baht(v), maxTicksLimit: 6 } }
      },
      plugins: {
        tooltip: {
          filter: item => item.dataset.label !== 'Usual low',
          callbacks: {
            labelColor: item => {
              const c = item.dataset.label === 'Spent' ? colorFor(rows[item.dataIndex]) : item.dataset.label === 'Recommended' ? C.ink : alpha(C.ink, 0.2);
              return { borderColor: c, backgroundColor: c, borderRadius: 4 };
            },
            label: item => {
              const r = rows[item.dataIndex];
              if (item.dataset.label === 'Spent') return ` Spent ${baht(r.spent)} (${r.limit > 0.005 ? Math.round((r.spent / r.limit) * 100) + '%' : '—'})`;
              if (item.dataset.label === 'Recommended') return ` Recommended ${baht(r.limit)}`;
              return ` Usual ${baht(bandLo[item.dataIndex])} – ${baht(bandHi[item.dataIndex])}`;
            },
            afterBody: items => {
              const r = rows[items[0].dataIndex];
              return r.z !== null && usable[items[0].dataIndex] ? `z-score ${signed(r.z)}${r.z >= 2 ? ' · unusual' : ''}` : '';
            }
          }
        }
      }
    }
  });

  /* z-score as lollipops: a thin stick and a dot per day; red past the line at 2 */
  if (charts.z) { charts.z.destroy(); delete charts.z; }
  const zVals = rows.map((r, i) => (usable[i] ? r.z : null));
  const zCol = z => (z === null ? 'transparent' : z >= 2 ? C.red : z >= 0 ? C.ink : '#A9BCD0');
  const zMax = Math.max(3, ...zVals.filter(v => v !== null)) + 0.6;
  charts.z = new Chart(document.getElementById('zChart'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { type: 'line', label: 'z dot', data: zVals, showLine: false, pointRadius: zVals.map(z => (z === null ? 0 : z >= 2 ? 6 : 4)),
          pointHoverRadius: 7, pointBackgroundColor: zVals.map(zCol), pointBorderColor: '#fff', pointBorderWidth: 1.5, order: 1 },
        { label: 'z', data: zVals, backgroundColor: zVals.map(zCol), borderRadius: 2, borderSkipped: false,
          maxBarThickness: 3, categoryPercentage: 1, barPercentage: 0.12, order: 2 }
      ]
    },
    options: {
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { grid: { display: false }, border: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 16 } },
        y: { suggestedMin: -2, max: Math.ceil(zMax), grid: { color: C.line }, border: { display: false }, ticks: { stepSize: 2, callback: v => (v < 0 ? '−' + Math.abs(v) : v) } }
      },
      plugins: {
        dcMarks: {
          zones: [{ y0: 2, y1: 99, color: alpha(C.red, 0.07) }],
          hLines: [{ y: 0, color: alpha(C.ink, 0.35), dash: [], width: 1 }, { y: 2, label: 'Unusual', color: C.red, dash: [5, 4] }]
        },
        tooltip: { filter: item => item.dataset.label === 'z', callbacks: { label: item => ` z-score ${item.parsed.y === null ? '—' : signed(item.parsed.y, 2)}` } }
      }
    }
  });
}

/* ===== End of day ===== */
function openNextDayConfirm() {
  const p = currentPlan;
  if (!p || p.daysLeft === 0) return;
  const lockablePool = Math.min(Math.max(0, p.balance), p.daily100);
  const savedToday = Math.max(0, lockablePool - p.spentToday);
  let newBalance = p.balance - (p.spentToday + savedToday);
  if (!p.over && newBalance < 0 && newBalance > -0.005) newBalance = 0;
  const tomorrowDate = addDaysISO(p.currentDate, 1);
  const tomorrowIsPayday = p.monthlyIncome > 0 && isLastDayOfMonthISO(tomorrowDate) && tomorrowDate < lastDeadline(p);
  if (tomorrowIsPayday) newBalance += p.monthlyIncome;
  const activeGoal = currentGoals.find(g => g.saved + 0.005 < g.price);

  document.getElementById('modalDayTag').textContent = `${weekdayShort[weekdayOf(p.currentDate)]} ${fmtDate(p.currentDate)} → ${fmtDate(tomorrowDate)}`;
  const rows = [
    `<div class="flow-row${p.over ? ' bad' : ''}">${icon('bag')}Spent of ${baht(p.effCap)}<strong>${formatBaht(p.spentToday)}</strong></div>`,
    `<div class="flow-row save">${icon('lock')}To ${activeGoal ? '#' + (currentGoals.indexOf(activeGoal) + 1) + ' ' + escapeHtml(activeGoal.name) : 'goals'}<strong>+${formatBaht(savedToday)}</strong></div>`
  ];
  if (p.over && p.mode === 'discipline' && p.pendingDelay <= 0) {
    rows.push(`<div class="flow-row bad">${icon('undo')}Pay back over ${plural(p.previewAmortDays, 'day')}<strong>${formatBaht(p.previewDebt)}</strong></div>`);
  }
  if (p.pendingDelay > 0 && p.over) rows.push(`<div class="flow-row bad">${icon('flag')}Goal dates move<strong>+${plural(p.pendingDelay, 'day')}</strong></div>`);
  if (tomorrowIsPayday) rows.push(`<div class="flow-row pay">${icon('payday')}Payday<strong>+${formatBaht(p.monthlyIncome)}</strong></div>`);
  if (p.previewLateGoals > 0) rows.push(`<div class="flow-row bad">${icon('flag')}Missed date, new date set<strong>${plural(p.previewLateGoals, 'goal')}</strong></div>`);
  rows.push(`<div class="flow-row">${icon('payday')}Cash tomorrow<strong>${formatBaht(newBalance)}</strong></div>`);
  document.getElementById('modalSummaryList').innerHTML = rows.join('');

  const notice = document.getElementById('modalNotice');
  const btn = document.getElementById('confirmAdvanceBtn');
  notice.innerHTML = '';
  btn.textContent = 'Next day';
  if (p.status === 'CANT_AFFORD') {
    notice.innerHTML = `Goals are out of reach: short by <b>${formatBaht(Math.abs(p.spendCushion))}</b>.`;
    btn.textContent = 'Next day anyway';
  } else if (p.over && p.mode === 'discipline' && p.pendingDelay > 0) {
    notice.innerHTML = `Even ฿0 a day can't keep the dates: tomorrow saves <b>100%</b>.`;
  }
  document.getElementById('confirmModal').classList.add('open');
  btn.focus();
}

function closeConfirmModal() {
  document.getElementById('confirmModal').classList.remove('open');
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeConfirmModal(); });

async function confirmAndAdvance() {
  closeConfirmModal();
  if (!await postAction('/newday', 'next', 'Could not close the day')) return;
  calYear = calMonth = calSelected = null;
  loadAll();
}

async function saveSetup() {
  const today = getTodayISO();
  const balStr = document.getElementById('balance').value;
  const balanceVal = parseFloat(balStr);
  const monthlyIncomeVal = parseFloat(document.getElementById('monthlyIncome').value || '0');
  const savePct = parseFloat(document.getElementById('savePct').value);
  if (balStr === '' || !Number.isFinite(balanceVal) || balanceVal < 0) { alert("Enter your cash on hand (0 or more)."); return; }
  if (!Number.isFinite(monthlyIncomeVal) || monthlyIncomeVal < 0) { alert("Salary must be 0 or more."); return; }
  if (!Number.isFinite(savePct) || savePct < MIN_SAVE_PCT || savePct > 100) { alert(backendErrorMessages.ERR_INVALID_SAVE_PCT); return; }

  const goalTokens = [];
  for (const row of document.getElementById('setupGoalRows').children) {
    const name = row.querySelector('.sg-name').value.trim().replace(/\|/g, ' ');
    const priceStr = row.querySelector('.sg-price').value;
    const priceVal = parseFloat(priceStr);
    const dl = row.querySelector('.sg-deadline').value;
    if (!name) { alert("Give every goal a name."); return; }
    if (name.length > MAX_GOAL_NAME_CHARS) { alert(`Keep "${name.slice(0, 25)}…" under ${MAX_GOAL_NAME_CHARS} characters.`); return; }
    if (!priceStr || !Number.isFinite(priceVal) || priceVal <= 0) { alert(`"${name}" needs a price above ฿0.`); return; }
    if (!dl) { alert(`Pick a buy date for "${name}".`); return; }
    if (dl < today) { alert(`"${name}": pick ${fmtDate(today)} or later.`); return; }
    goalTokens.push(`${name}|${priceVal}|${dl}`);
  }
  const payload = `${selectedSetupMode}|${balanceVal}|${monthlyIncomeVal}|${savePct}|${goalTokens.join('|')}`;
  if (!await postAction('/setup', payload, 'Could not start plan')) return;
  calYear = calMonth = calSelected = null;
  go('today');
  loadAll();
}

/* One wrong digit shouldn't wreck the plan: ask before logging more than the
 * cash left or 3x today's allowance. */
function confirmBigSpend(amount) {
  const p = currentPlan;
  if (!p) return true;
  const cashLeft = p.balance - p.spentToday;
  let reason = '';
  if (amount > cashLeft + 0.005) reason = `more than your cash (${formatBaht(Math.max(0, cashLeft))})`;
  else if (p.effCap > 0.005 && amount > 3 * p.effCap) reason = `over 3× today's allowance (${formatBaht(p.effCap)})`;
  if (!reason) return true;
  return confirm(`Log ${formatBaht(amount)}?\n\nThat's ${reason}. Cancel if it's a typo.`);
}

async function logSpend() {
  const input = document.getElementById('spendInput');
  const valNum = parseFloat(input.value);
  if (!input.value || !Number.isFinite(valNum) || valNum <= 0) { alert(backendErrorMessages.ERR_INVALID_SPEND); return; }
  if (!confirmBigSpend(valNum)) return;
  if (!await postAction('/spend', String(valNum), 'Could not log expense')) return;
  input.value = '';
  loadAll();
}

async function quickSpend(amount) {
  if (!Number.isFinite(amount) || amount <= 0 || !confirmBigSpend(amount)) return;
  if (await postAction('/spend', String(amount), 'Could not log expense')) loadAll();
}

async function undoLastSpend() {
  if (await postAction('/undospend', '', 'Could not undo expense')) loadAll();
}

/* Reconcile with the real wallet: the user types everything they have,
 * goal savings included; the server keeps those locked. */
async function fixCash() {
  const p = currentPlan;
  if (!p) return;
  const locked = currentGoals.reduce((sum, g) => sum + g.saved, 0);
  const appTotal = p.balance - p.spentToday + locked;
  const input = prompt(
    `How much money do you really have right now?\nInclude the ${formatBaht(locked)} saved for goals.\n\nThe app thinks: ${formatBaht(appTotal)}`,
    appTotal.toFixed(2));
  if (input === null) return;
  const val = parseFloat(input.replace(/[,฿\s]/g, ''));
  if (!Number.isFinite(val) || val < 0) { alert(backendErrorMessages.ERR_INVALID_CASH); return; }
  if (val < locked - 0.005 &&
      !confirm(`${formatBaht(val)} is less than your goal savings (${formatBaht(locked)}).\nYour cash goes negative and spending drops to ฿0 until it recovers. Continue?`)) return;
  if (await postAction('/setcash', String(val), 'Could not update cash')) loadAll();
}

/* ===== Tabs (one view at a time; the hash keeps the tab on refresh) ===== */
const VIEWS = Object.keys(VIEW_TITLES);

function go(view, quiet) {
  if (!VIEWS.includes(view)) view = 'today';
  const changed = document.body.dataset.view !== view;
  document.body.dataset.view = view;
  document.querySelectorAll('.nav-item').forEach(t => {
    const on = t.dataset.tab === view;
    t.classList.toggle('active', on);
    if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  if (currentPlan) document.getElementById('pageTitle').textContent = VIEW_TITLES[view];
  if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
  if (!quiet) {
    window.scrollTo({ top: 0 });
    if (changed) renderChartsForView();
  }
}
window.addEventListener('hashchange', () => go(location.hash.slice(1)));

/* ===== Ask before you buy =====
 * POST /whatif runs the real day-close on copies of the plan in C and saves nothing. */
let whatifPrice = null;

function hideWhatif() {
  whatifPrice = null;
  const box = document.getElementById('whatifResult');
  box.hidden = true;
  box.innerHTML = '';
}

async function askBeforeBuy() {
  const valStr = document.getElementById('whatifInput').value;
  const price = parseFloat(valStr);
  if (!valStr || !Number.isFinite(price) || price <= 0) { alert(backendErrorMessages.ERR_INVALID_PRICE); return; }
  let res;
  try {
    res = await fetch('/whatif', { method: 'POST', body: String(price) });
  } catch (err) {
    alert(backendErrorMessages.ERR_NETWORK);
    return;
  }
  const text = (await res.text()).trim();
  if (!res.ok) { alert(backendErrorMessages[text] || `Could not check this purchase (${text || res.status}).`); return; }
  whatifPrice = price;
  renderWhatif(parseKV(text));
}

function whatifMode(w, mode) {
  const num = k => parseFloat(w[`${mode}_${k}`]) || 0;
  const int = k => parseInt(w[`${mode}_${k}`]) || 0;
  const rows = [];
  const capNow = num('base_tomorrow_cap'), capBuy = num('tomorrow_cap');
  rows.push(`<div class="wi-row"><span>Tomorrow</span><b class="${capBuy < capNow - 0.005 ? 'late' : ''}">${baht(capBuy)}${Math.abs(capNow - capBuy) > 0.005 ? ` <s>${baht(capNow)}</s>` : ''}</b></div>`);
  if (mode === 'discipline') {
    const extra = num('debt') - num('base_debt');
    if (extra > 0.005) {
      const days = int('debt_clear_days');
      rows.push(`<div class="wi-row"><span>Pay back</span><b class="late">${baht(extra)} · ${days < 0 ? '90+ days' : plural(days, 'day')}</b></div>`);
    }
    if (num('save_pct') > (parseFloat(currentPlan?.savePct) || 0) + 0.05) {
      rows.push(`<div class="wi-row"><span>Save split</span><b class="late">${num('save_pct').toFixed(0)}%</b></div>`);
    }
  }
  const n = parseInt(w.goal_count) || 0;
  for (let i = 1; i <= n; i++) {
    const g = currentGoals[i - 1];
    const shift = parseInt(w[`${mode}_goal${i}_shift`]) || 0;
    const ok = w[`${mode}_goal${i}_ok`] !== '0';
    const res = !ok ? `<b class="late">Not ready</b>` : (shift > 0 ? `<b class="late">+${shift}d</b>` : `<b class="ok">On time</b>`);
    rows.push(`<div class="wi-row"><span>#${i} ${g ? escapeHtml(g.name) : ''}</span>${res}</div>`);
  }
  const current = w.mode === mode;
  return `<div class="wi-mode${current ? ' current' : ''}">
    <h4>${icon(mode === 'chill' ? 'wave' : 'lock')}${mode === 'chill' ? 'Chill' : 'Discipline'}</h4>${rows.join('')}</div>`;
}

function renderWhatif(w) {
  const price = parseFloat(w.price);
  const left = Math.max(0, parseFloat(w.left_today));
  let cls, head;
  if (w.over_cash === '1') {
    cls = 'bad';
    head = `<strong>Not enough cash</strong><span>${baht(Math.max(0, parseFloat(w.cash_left)))} left</span>`;
  } else if (w.fits_today === '1') {
    cls = 'ok';
    head = `<strong>Fits today</strong><span>${baht(left - price)} left after</span>`;
  } else {
    cls = 'warn';
    head = `<strong>${baht(price - left)} over</strong><span>today's ${baht(left)}</span>`;
  }
  const box = document.getElementById('whatifResult');
  box.innerHTML = `
    <div class="wi-head ${cls}">${head}</div>
    ${w.fits_today === '1' ? '' : `<div class="wi-modes">${whatifMode(w, 'chill')}${whatifMode(w, 'discipline')}</div>`}
    <div class="wi-actions">
      <button type="button" class="btn ghost" onclick="hideWhatif()">Not now</button>
      <button type="button" class="btn" onclick="buyFromWhatif()">Buy · log ${baht(price)}</button>
    </div>`;
  box.hidden = false;
}

async function buyFromWhatif() {
  if (whatifPrice === null) return;
  if (!await postAction('/spend', String(whatifPrice), 'Could not log expense')) return;
  document.getElementById('whatifInput').value = '';
  loadAll();   /* also clears the answer: it no longer matches the plan */
}

/* ===== Start ===== */
addSetupGoalRow();
selectSetupMode('chill');
previewSplit();
go(location.hash.slice(1), true);
loadAll();
