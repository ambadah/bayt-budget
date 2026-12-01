// Pure budget math. No DOM, no Firebase — so it can be unit tested directly.

export const WEEKS_PER_MONTH = 52 / 12;

export const MONTH_NAMES = [
  "كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران",
  "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول",
];

export const GROUPS = [
  {
    type: "due", title: "عليّ", color: "var(--c-due)", tick: "دفعت", add: "+ زيد التزام",
    hint: "فواتير وأقساط ومصاريف ثابتة. «دفعت» بتسجّل الدفعة كاملة، أو افتح البند وسجّل دفعة جزئية.",
  },
  {
    type: "var", title: "مصروف متغير", color: "var(--c-var)", add: "+ زيد مصروف",
    hint: "طعام ومستلزمات ومواصلات. افتح البند وسجّل كل مَشترى لحاله.",
  },
  {
    type: "save", title: "بحوّش", color: "var(--c-save)", tick: "حوّشت", add: "+ زيد صندوق",
    hint: "الصندوق العام. افتح الصندوق وسجّل كل سحب بملاحظته — كسوة، مناسبة، صيانة.",
  },
];

export const PERIODS = [
  { v: "monthly", label: "شهري" },
  { v: "weekly", label: "أسبوعي" },
  { v: "yearly", label: "سنوي" },
];

// Starting list — the user's real figures.
export const SEED = {
  due: [
    { name: "رسوم الروضة", amount: 130 },
    { name: "إيجار مساحة العمل", amount: 300 },
    { name: "إنترنت", amount: 100 },
    { name: "كهرباء", amount: 400 },
    { name: "مياه", amount: 60 },
    { name: "مصروف الوالدين", amount: 200 },
    { name: "مصروف الزوجة", amount: 300 },
    { name: "مصروفي الشخصي", amount: 300 },
  ],
  var: [{ name: "طعام وشراب", amount: 300, period: "weekly" }],
  save: [
    { name: "صلة الرحم وهدايا", amount: 60 },
    { name: "صندوق طوارئ", amount: 550 },
  ],
};

// ── dates ──────────────────────────────────────────────────────────────────
export function monthKey(d = new Date()) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
}
export function monthName(key) {
  const [y, m] = String(key || "").split("-");
  const i = parseInt(m, 10);
  return y && i >= 1 && i <= 12 ? `${MONTH_NAMES[i - 1]} ${y}` : "—";
}
export function todayISO(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function shortDate(iso) {
  const p = String(iso || "").split(" ")[0].split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}` : "";
}

// ── per-item figures ───────────────────────────────────────────────────────
/** Monthly cost of an item, normalising weekly and yearly amounts. */
export function planned(item) {
  if (item.period === "weekly") return item.amount * WEEKS_PER_MONTH;
  if (item.period === "yearly") return item.amount / 12;
  return item.amount;
}

export function entriesOf(entries, itemId) {
  return entries.filter((e) => e.itemId === itemId);
}
export function sumKind(entries, itemId, kind) {
  return entries.reduce(
    (t, e) => (e.itemId === itemId && e.kind === kind ? t + e.amount : t),
    0,
  );
}
export const outOf = (entries, item) => sumKind(entries, item.id, "out");
export const inOf = (entries, item) => sumKind(entries, item.id, "in");

/** Fund balance: carried-in, plus what was stashed, minus what was withdrawn. */
export function fundBalance(entries, item) {
  return (item.acc || 0) + inOf(entries, item) - outOf(entries, item);
}

/** For a fund, "progress" is money put in; for everything else, money paid out. */
export function progressOf(entries, item) {
  return item.type === "save" ? inOf(entries, item) : outOf(entries, item);
}

export function isDone(entries, item) {
  const p = planned(item);
  return p > 0 && progressOf(entries, item) >= p - 0.004;
}

export function leftOf(entries, item) {
  return Math.max(0, planned(item) - progressOf(entries, item));
}

/**
 * An `auto` entry represents "paid the full planned amount", so it has to follow
 * later edits to that amount. Manually typed figures are real records and are
 * never rewritten. Returns the new auto amount, or null to drop the entry.
 */
export function autoTarget(entries, item) {
  const kind = item.type === "save" ? "in" : "out";
  let manual = 0;
  for (const e of entries) {
    if (e.itemId === item.id && e.kind === kind && !e.auto) manual += e.amount;
  }
  const target = planned(item) - manual;
  return target <= 0.004 ? null : target;
}

// ── whole-month figures ────────────────────────────────────────────────────
/**
 * @param state {{items, entries, income, ex, carryBase, carryFx}}
 * Money only leaves the pocket when it is actually spent. Stashing into a fund
 * earmarks cash, it does not remove it — so `cash` is what is free to spend and
 * `cashTotal` is everything physically on hand.
 */
export function compute(state) {
  const { items = [], entries = [], income = [], ex = [] } = state;
  const c = {
    incomeFx: 0, exFrom: 0, exTo: 0,
    duePlanned: 0, duePaid: 0,
    varPlanned: 0, varSpent: 0,
    savePlanned: 0, saveStashed: 0, saveUsed: 0,
    funds: 0, fundsPos: 0, owe: 0,
  };

  for (const r of income) c.incomeFx += r.amount;
  for (const r of ex) { c.exFrom += r.from; c.exTo += r.to; }

  for (const it of items) {
    const p = planned(it);
    if (it.type === "due") {
      c.duePlanned += p;
      c.duePaid += outOf(entries, it);
    } else if (it.type === "var") {
      c.varPlanned += p;
      c.varSpent += outOf(entries, it);
    } else {
      c.savePlanned += p;
      c.saveStashed += inOf(entries, it);
      c.saveUsed += outOf(entries, it);
      const bal = fundBalance(entries, it);
      c.funds += bal;                      // signed, for display
      c.fundsPos += Math.max(0, bal);      // only funded envelopes hold real cash
    }
    c.owe += leftOf(entries, it);
  }

  c.cashTotal = (state.carryBase || 0) + c.exTo - c.duePaid - c.varSpent - c.saveUsed;
  c.cash = c.cashTotal - c.fundsPos;
  c.wallet = (state.carryFx || 0) + c.incomeFx - c.exFrom;
  c.gap = Math.max(0, c.owe - c.cash);
  c.avgRate = c.exFrom > 0 ? c.exTo / c.exFrom : 0;
  const last = ex[ex.length - 1];
  c.lastRate = last && last.from > 0 ? last.to / last.from : 0;
  return c;
}

/**
 * Where the month is heading.
 *
 * `available` counts the unconverted salary too — it is money you have, just
 * not in shekels yet — valued at the last rate you actually got. When no
 * exchange has been recorded there is no honest rate to use, so it is left out
 * and `rateKnown` says so rather than quietly assuming one.
 *
 * @param state {{items, entries, income, ex, carryBase, carryFx, month}}
 * @param now   Date — injected so this stays testable.
 */
export function forecast(state, now = new Date()) {
  const c = compute(state);
  const [y, m] = String(state.month || monthKey(now)).split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();

  // If the open month is already behind us, treat it as fully elapsed.
  const isCurrent = now.getFullYear() === y && now.getMonth() + 1 === m;
  const isFuture = new Date(y, m - 1, 1) > now;
  const dayOfMonth = isFuture ? 0 : isCurrent ? now.getDate() : daysInMonth;
  const daysElapsed = Math.max(1, dayOfMonth);
  const daysLeft = Math.max(0, daysInMonth - dayOfMonth);

  const rate = c.lastRate || c.avgRate || 0;
  const rateKnown = rate > 0;
  const fxAsBase = rateKnown ? c.wallet * rate : 0;
  const available = c.cash + fxAsBase;
  const projected = available - c.owe;

  // Variable spending is the only line that runs at a daily pace, so it is the
  // only one worth extrapolating. Bills and funds are fixed amounts.
  const varPerDay = c.varSpent / daysElapsed;
  const varProjected = varPerDay * daysInMonth;
  const varOver = varProjected - c.varPlanned;
  const varLeft = Math.max(0, c.varPlanned - c.varSpent);
  const perDayLeft = daysLeft > 0 ? varLeft / daysLeft : 0;

  return {
    ...c,
    daysInMonth, dayOfMonth, daysElapsed, daysLeft,
    monthProgress: Math.min(1, dayOfMonth / daysInMonth),
    rate, rateKnown, fxAsBase, available, projected,
    varPerDay, varProjected, varOver, varLeft, perDayLeft,
  };
}

/** Combine live and archived expenses by the date of each transaction. */
export function spendingMonths(state, now = new Date()) {
  const current = monthKey(now);
  const today = todayISO(now);
  const months = new Map();
  const history = state.history || [];

  function includeMonth(month, base) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > current) return;
    if (!months.has(month)) months.set(month, { base, currencies: new Map() });
    return months.get(month);
  }

  function record(entry, base, item, recordedBy) {
    if (entry.kind !== "out" || !Number.isFinite(entry.amount)) return;
    const date = String(entry.date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return;
    const [year, month, day] = date.split("-").map(Number);
    if (day < 1 || day > new Date(year, month, 0).getDate()) return;
    const period = includeMonth(date.slice(0, 7), base);
    if (!period) return;
    if (!period.currencies.has(base)) period.currencies.set(base, []);
    period.currencies.get(base).push({
      ...entry, date, recordedBy,
      category: item?.name || (item ? "بند بلا اسم" : "بند محذوف"),
      categoryType: item?.type,
    });
  }

  includeMonth(current, state.base);
  includeMonth(state.month, state.base);
  for (const archive of history) {
    const base = archive.base || state.base;
    includeMonth(archive.month, base);
    for (const item of archive.items || []) {
      for (const entry of item.entries || []) record(entry, base, item, entry.by);
    }
  }

  const items = new Map((state.items || []).map((item) => [item.id, item]));
  const closedAt = history.find((archive) => archive.month === state.month)?.closedAt?.toMillis();
  for (const entry of state.entries || []) {
    // Archived entries can still appear in the live listener while closing the month.
    if (closedAt != null && entry.ts?.toMillis() <= closedAt) continue;
    record(entry, state.base, items.get(entry.itemId));
  }

  return months;
}

/**
 * Spending per calendar day of the open month.
 *
 * Only `out` entries count: an `in` on a fund is money being earmarked, not
 * spent, so counting it would double every shekel the day it is set aside and
 * again the day it is actually used.
 *
 * `series` covers every day up to today (or the whole month if it has passed)
 * including the empty ones — a bar chart with the quiet days missing lies about
 * the pace. `days` is the same data filtered and reversed, for a recent-first list.
 */
export function spendingByDay(state, now = new Date()) {
  const [y, m] = String(state.month || monthKey(now)).split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const isCurrent = now.getFullYear() === y && now.getMonth() + 1 === m;
  const isFuture = new Date(y, m - 1, 1) > now;
  const upto = isFuture ? 0 : isCurrent ? Math.min(now.getDate(), daysInMonth) : daysInMonth;

  const buckets = new Map();
  for (const e of state.entries || []) {
    if (e.kind !== "out") continue;
    const d = String(e.date || "").slice(0, 10);
    if (!d) continue;
    if (!buckets.has(d)) buckets.set(d, []);
    buckets.get(d).push(e);
  }

  const pad = (n) => String(n).padStart(2, "0");
  const series = [];
  for (let day = 1; day <= upto; day++) {
    const date = `${y}-${pad(m)}-${pad(day)}`;
    const entries = buckets.get(date) || [];
    series.push({
      day, date, entries,
      total: entries.reduce((t, e) => t + e.amount, 0),
      isToday: isCurrent && day === now.getDate(),
    });
  }

  // Anything dated outside the open month (a back-dated entry, say) still has
  // to show up somewhere, so fold it into the totals even if it has no bar.
  const stray = [];
  for (const [date, entries] of buckets) {
    if (!series.some((s) => s.date === date)) {
      stray.push({
        day: null, date, entries,
        total: entries.reduce((t, e) => t + e.amount, 0),
        isToday: false,
      });
    }
  }

  const all = [...series, ...stray];
  const total = all.reduce((t, d) => t + d.total, 0);
  const max = all.reduce((mx, d) => Math.max(mx, d.total), 0);
  const spentDays = all.filter((d) => d.total > 0).length;

  return {
    series, total, max, upto, daysInMonth, spentDays,
    avg: upto > 0 ? total / upto : 0,
    avgOnSpentDays: spentDays > 0 ? total / spentDays : 0,
    days: all.filter((d) => d.entries.length)
             .sort((a, b) => b.date.localeCompare(a.date)),
  };
}

/** "اليوم" / "أمس" / "السبت 8/11" for a date inside the open month. */
export function dayLabel(dateStr, now = new Date()) {
  const [y, m, d] = String(dateStr).split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  const date = new Date(y, m - 1, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((today - date) / 86400000);
  if (diff === 0) return "اليوم";
  if (diff === 1) return "أمس";
  if (diff === 2) return "أول أمس";
  const names = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  return `${names[date.getDay()]} ${d}/${m}`;
}

// ── formatting ─────────────────────────────────────────────────────────────
export function fmt(n, dec) {
  if (dec == null) {
    const abs = Math.abs(n);
    dec = abs < 1000 && Math.abs(n - Math.round(n)) > 0.004 ? 2 : 0;
  }
  return n.toLocaleString("en-US", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}
export const rateText = (r) => (r > 0 ? r.toFixed(2) : "—");
