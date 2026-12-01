import assert from "node:assert/strict";
import test from "node:test";
import {
  planned, fundBalance, isDone, leftOf, autoTarget, compute, forecast,
  spendingMonths, spendingByDay, dayLabel,
  monthKey, monthName, todayISO, shortDate, fmt, WEEKS_PER_MONTH,
} from "../src/model.js";

const item = (over = {}) => ({
  id: "i1", type: "due", name: "كهرباء", amount: 400, period: "monthly", acc: 0, ...over,
});
const entry = (over = {}) => ({
  id: "e" + Math.random(), itemId: "i1", kind: "out", amount: 100,
  note: "", date: "2026-11-10", by: "u1", auto: false, ...over,
});

test("planned() normalises weekly and yearly to a monthly figure", () => {
  assert.equal(planned(item({ amount: 400 })), 400);
  assert.equal(planned(item({ amount: 300, period: "weekly" })), 300 * WEEKS_PER_MONTH);
  assert.equal(planned(item({ amount: 300, period: "weekly" })), 1300);
  assert.equal(planned(item({ amount: 1200, period: "yearly" })), 100);
});

test("a month is 4.333 weeks, not 4", () => {
  // Budgeting on 4 weeks silently under-funds every 5-week month.
  assert.ok(Math.abs(WEEKS_PER_MONTH - 4.3333) < 0.001);
});

test("fund balance = carried in + stashed − withdrawn", () => {
  const f = item({ type: "save", amount: 550, acc: 1200 });
  const entries = [
    entry({ kind: "in", amount: 550 }),
    entry({ kind: "out", amount: 300, note: "كسوة العيد" }),
  ];
  assert.equal(fundBalance(entries, f), 1200 + 550 - 300);
});

test("a fund can go negative when you withdraw more than you put in", () => {
  const f = item({ type: "save", amount: 60, acc: 0 });
  assert.equal(fundBalance([entry({ kind: "out", amount: 150 })], f), -150);
});

test("progress is money in for funds, money out for everything else", () => {
  const bill = item({ amount: 100 });
  assert.equal(isDone([entry({ amount: 100 })], bill), true);
  assert.equal(isDone([entry({ amount: 99 })], bill), false);
  assert.equal(leftOf([entry({ amount: 40 })], bill), 60);

  const fund = item({ type: "save", amount: 550 });
  // withdrawing does not count as funding it
  assert.equal(isDone([entry({ kind: "out", amount: 550 })], fund), false);
  assert.equal(isDone([entry({ kind: "in", amount: 550 })], fund), true);
});

test("leftOf never goes negative when overpaid", () => {
  assert.equal(leftOf([entry({ amount: 150 })], item({ amount: 100 })), 0);
});

test("autoTarget follows the planned amount and ignores manual entries", () => {
  const bill = item({ amount: 400 });
  // nothing manual: the auto entry should cover the whole bill
  assert.equal(autoTarget([], bill), 400);
  // a real 150 payment is on record: auto covers only the remainder
  assert.equal(autoTarget([entry({ amount: 150, note: "دفعة أولى" })], bill), 250);
  // bill lowered below what was already paid manually: drop the auto entry
  assert.equal(autoTarget([entry({ amount: 150 })], item({ amount: 150 })), null);
  assert.equal(autoTarget([entry({ amount: 150 })], item({ amount: 100 })), null);
});

test("autoTarget on a fund looks at deposits, not withdrawals", () => {
  const fund = item({ type: "save", amount: 550 });
  assert.equal(autoTarget([entry({ kind: "out", amount: 300 })], fund), 550);
  assert.equal(autoTarget([entry({ kind: "in", amount: 200 })], fund), 350);
});

// ── the scenario that actually matters: USD salary, ILS spending ───────────
test("two conversions at different rates give a blended effective rate", () => {
  const s = {
    items: [], entries: [], carryBase: 0, carryFx: 0,
    income: [{ amount: 1200, date: "2026-11-10" }],
    ex: [
      { from: 400, to: 1480, date: "2026-11-10" },   // 3.700
      { from: 120, to: 438, date: "2026-11-18" },    // 3.650
    ],
  };
  const c = compute(s);
  assert.equal(c.exFrom, 520);
  assert.equal(c.exTo, 1918);
  // neither day's rate — the real rate the salary bought
  assert.ok(Math.abs(c.avgRate - 3.6885) < 0.0001);
  assert.ok(Math.abs(c.lastRate - 3.65) < 0.0001);
  assert.equal(c.wallet, 1200 - 520);
  assert.equal(c.cashTotal, 1918);
});

test("stashing into a fund earmarks cash without spending it", () => {
  const fund = { id: "f", type: "save", name: "طوارئ", amount: 550, period: "monthly", acc: 0 };
  const s = {
    items: [fund], carryBase: 1000, carryFx: 0, income: [], ex: [],
    entries: [{ id: "x", itemId: "f", kind: "in", amount: 550, by: "u", auto: true }],
  };
  const c = compute(s);
  assert.equal(c.cashTotal, 1000, "money did not leave the pocket");
  assert.equal(c.fundsPos, 550, "but 550 of it is earmarked");
  assert.equal(c.cash, 450, "so only 450 is free to spend");
});

test("withdrawing from a fund does spend real cash", () => {
  const fund = { id: "f", type: "save", name: "طوارئ", amount: 550, period: "monthly", acc: 550 };
  const s = {
    items: [fund], carryBase: 1000, carryFx: 0, income: [], ex: [],
    entries: [{ id: "x", itemId: "f", kind: "out", amount: 300, note: "تصليح غسالة", by: "u" }],
  };
  const c = compute(s);
  assert.equal(c.cashTotal, 700, "300 actually left the pocket");
  assert.equal(c.funds, 250, "and the fund dropped to 250");
  assert.equal(c.cash, 450);
});

test("an overdrawn fund does not inflate free cash", () => {
  const fund = { id: "f", type: "save", name: "صلة الرحم", amount: 60, period: "monthly", acc: 0 };
  const s = {
    items: [fund], carryBase: 1000, carryFx: 0, income: [], ex: [],
    entries: [{ id: "x", itemId: "f", kind: "out", amount: 150, by: "u" }],
  };
  const c = compute(s);
  assert.equal(c.funds, -150, "the fund is overdrawn");
  assert.equal(c.fundsPos, 0, "a negative balance earmarks nothing");
  assert.equal(c.cash, 850, "free cash is simply what is left");
});

test("gap is what still has to be converted, at the last known rate", () => {
  const s = {
    items: [
      { id: "a", type: "due", name: "كهرباء", amount: 400, period: "monthly", acc: 0 },
      { id: "b", type: "due", name: "روضة", amount: 130, period: "monthly", acc: 0 },
    ],
    entries: [{ id: "e", itemId: "b", kind: "out", amount: 130, by: "u", auto: true }],
    income: [{ amount: 100 }],
    ex: [{ from: 100, to: 370 }],
    carryBase: 0, carryFx: 0,
  };
  const c = compute(s);
  assert.equal(c.owe, 400, "the kindergarten is paid, the electricity is not");
  assert.equal(c.cashTotal, 370 - 130);
  assert.equal(c.cash, 240);
  assert.equal(c.gap, 160, "still 160 ILS short");
  assert.ok(Math.abs(c.gap / c.lastRate - 160 / 3.7) < 0.0001);
});

test("the user's real figures total 3700/month", () => {
  const mk = (type, name, amount, period = "monthly") =>
    ({ id: name, type, name, amount, period, acc: 0 });
  const items = [
    mk("due", "روضة", 130), mk("due", "مساحة عمل", 300), mk("due", "إنترنت", 100),
    mk("due", "كهرباء", 400), mk("due", "مياه", 60), mk("due", "والدين", 200),
    mk("due", "زوجة", 300), mk("due", "شخصي", 300),
    mk("var", "طعام", 300, "weekly"),
    mk("save", "صلة الرحم", 60), mk("save", "طوارئ", 550),
  ];
  const c = compute({ items, entries: [], income: [], ex: [], carryBase: 0, carryFx: 0 });
  assert.equal(c.duePlanned, 1790);
  assert.equal(c.varPlanned, 1300);
  assert.equal(c.savePlanned, 610);
  assert.equal(c.owe, 3700);
});

// ── dates and formatting ──────────────────────────────────────────────────
test("month keys are zero padded so they sort as strings", () => {
  assert.equal(monthKey(new Date(2026, 0, 5)), "2026-01");
  assert.equal(monthKey(new Date(2026, 10, 10)), "2026-11");
  assert.ok("2026-02" > "2026-01");
  assert.ok("2026-11" > "2026-02", "would fail with unpadded 2026-2");
});

test("month names are Levantine", () => {
  assert.equal(monthName("2026-11"), "تشرين الثاني 2026");
  assert.equal(monthName("2026-01"), "كانون الثاني 2026");
  assert.equal(monthName("2026-1"), "كانون الثاني 2026");
  assert.equal(monthName("junk"), "—");
  assert.equal(monthName("2026-13"), "—");
});

test("dates format predictably", () => {
  assert.equal(todayISO(new Date(2026, 10, 3)), "2026-11-03");
  assert.equal(shortDate("2026-11-03"), "03/11");
  assert.equal(shortDate("2026-11-03 14:22"), "03/11");
  assert.equal(shortDate(""), "");
});

// ── forecast ───────────────────────────────────────────────────────────────
const mkState = (over = {}) => ({
  month: "2026-11",
  items: [], entries: [], income: [], ex: [],
  carryBase: 0, carryFx: 0, ...over,
});
const NOV_10 = new Date(2026, 10, 10);   // 10 Nov 2026 — 30-day month

test("counts the days left in the open month", () => {
  const f = forecast(mkState(), NOV_10);
  assert.equal(f.daysInMonth, 30);
  assert.equal(f.dayOfMonth, 10);
  assert.equal(f.daysLeft, 20);
  assert.equal(+f.monthProgress.toFixed(4), +(10 / 30).toFixed(4));
});

test("a month already behind us counts as fully elapsed", () => {
  const f = forecast(mkState({ month: "2026-09" }), NOV_10);
  assert.equal(f.daysInMonth, 30);
  assert.equal(f.daysLeft, 0, "no days left to plan for");
  assert.equal(f.perDayLeft, 0, "and no daily allowance to compute");
});

test("February is 28 days, and 2028 is a leap year", () => {
  assert.equal(forecast(mkState({ month: "2026-02" }), new Date(2026, 1, 5)).daysInMonth, 28);
  assert.equal(forecast(mkState({ month: "2028-02" }), new Date(2028, 1, 5)).daysInMonth, 29);
});

test("surplus = cash + unconverted salary − what is still owed", () => {
  const s = mkState({
    items: [{ id: "a", type: "due", name: "كهرباء", amount: 400, period: "monthly", acc: 0 }],
    income: [{ amount: 500 }],
    ex: [{ from: 200, to: 740 }],     // rate 3.70, leaves 300 USD unconverted
  });
  const f = forecast(s, NOV_10);
  assert.equal(f.cash, 740, "740 shekels in hand");
  assert.equal(f.wallet, 300, "300 dollars not yet converted");
  assert.ok(Math.abs(f.fxAsBase - 1110) < 0.01, "valued at the last rate: 300 × 3.70");
  assert.ok(Math.abs(f.available - 1850) < 0.01);
  assert.equal(f.owe, 400);
  assert.ok(Math.abs(f.projected - 1450) < 0.01, "surplus");
});

test("deficit when what is owed outruns everything available", () => {
  const s = mkState({
    items: [{ id: "a", type: "due", name: "إيجار", amount: 2000, period: "monthly", acc: 0 }],
    income: [{ amount: 100 }],
    ex: [{ from: 100, to: 370 }],
  });
  const f = forecast(s, NOV_10);
  assert.equal(f.wallet, 0);
  assert.ok(f.projected < 0, "projects a shortfall");
  assert.ok(Math.abs(f.projected - (370 - 2000)) < 0.01);
});

test("without a recorded exchange there is no rate to value dollars at", () => {
  const f = forecast(mkState({ income: [{ amount: 1000 }] }), NOV_10);
  assert.equal(f.rateKnown, false);
  assert.equal(f.fxAsBase, 0, "not guessed at some made-up rate");
  assert.equal(f.wallet, 1000, "the dollars are still reported, just not converted");
});

test("variable spending is extrapolated from the pace so far", () => {
  const s = mkState({
    items: [{ id: "f", type: "var", name: "طعام", amount: 300, period: "weekly", acc: 0 }],
    entries: [{ id: "x", itemId: "f", kind: "out", amount: 500, by: "u" }],
  });
  const f = forecast(s, NOV_10);
  assert.equal(f.varPlanned, 1300);
  assert.equal(f.varSpent, 500);
  assert.equal(f.varPerDay, 50, "500 over 10 days");
  assert.equal(f.varProjected, 1500, "50 × 30 days");
  assert.equal(f.varOver, 200, "which overruns the 1,300 budget by 200");
  assert.equal(f.perDayLeft, 40, "800 left over the remaining 20 days");
});

test("a pace inside budget reports no overrun", () => {
  const s = mkState({
    items: [{ id: "f", type: "var", name: "طعام", amount: 300, period: "weekly", acc: 0 }],
    entries: [{ id: "x", itemId: "f", kind: "out", amount: 300, by: "u" }],
  });
  const f = forecast(s, NOV_10);
  assert.equal(f.varProjected, 900);
  assert.ok(f.varOver < 0, "under budget");
});

// ── daily spending ─────────────────────────────────────────────────────────
const out = (date, amount, itemId = "f", note = "") =>
  ({ id: date + amount, itemId, kind: "out", amount, note, date, by: "u" });

test("sums several entries landing on the same day", () => {
  const s = mkState({ entries: [
    out("2026-11-09", 120, "f", "خضرة"),
    out("2026-11-09", 80, "g", "هدية لأختي"),
    out("2026-11-07", 55),
  ]});
  const r = spendingByDay(s, NOV_10);
  const d9 = r.days.find((d) => d.date === "2026-11-09");
  assert.equal(d9.total, 200, "120 + 80 on the same day");
  assert.equal(d9.entries.length, 2);
  assert.equal(r.total, 255);
  assert.equal(r.max, 200);
});

test("stashing into a fund is not spending", () => {
  const s = mkState({ entries: [
    out("2026-11-09", 100),
    { id: "in1", itemId: "k", kind: "in", amount: 550, date: "2026-11-09", by: "u" },
  ]});
  const r = spendingByDay(s, NOV_10);
  assert.equal(r.total, 100, "the 550 set aside is earmarked, not spent");
});

test("the series covers every day up to today, including empty ones", () => {
  const s = mkState({ entries: [out("2026-11-03", 90)] });
  const r = spendingByDay(s, NOV_10);
  assert.equal(r.series.length, 10, "1st through the 10th");
  assert.equal(r.series[0].day, 1);
  assert.equal(r.series[0].total, 0, "a quiet day is still a day");
  assert.equal(r.series[2].total, 90);
  assert.equal(r.series[9].isToday, true);
  assert.equal(r.spentDays, 1);
});

test("a finished month charts all of its days", () => {
  const s = mkState({ month: "2026-09", entries: [out("2026-09-05", 40)] });
  const r = spendingByDay(s, NOV_10);
  assert.equal(r.series.length, 30, "September, in full");
  assert.ok(r.series.every((d) => !d.isToday));
});

test("averages distinguish per-day from per-spending-day", () => {
  const s = mkState({ entries: [out("2026-11-02", 100), out("2026-11-04", 300)] });
  const r = spendingByDay(s, NOV_10);
  assert.equal(r.total, 400);
  assert.equal(r.avg, 40, "400 over 10 elapsed days");
  assert.equal(r.avgOnSpentDays, 200, "400 over the 2 days you actually spent");
});

test("days are listed most recent first", () => {
  const s = mkState({ entries: [
    out("2026-11-02", 10), out("2026-11-09", 10), out("2026-11-05", 10),
  ]});
  const r = spendingByDay(s, NOV_10);
  assert.deepEqual(r.days.map((d) => d.date),
    ["2026-11-09", "2026-11-05", "2026-11-02"]);
});

test("an entry dated outside the open month still counts in the totals", () => {
  const s = mkState({ entries: [out("2026-11-04", 50), out("2026-10-28", 70)] });
  const r = spendingByDay(s, NOV_10);
  assert.equal(r.total, 120, "not silently dropped");
  assert.equal(r.series.length, 10, "but it gets no bar in this month's chart");
  assert.ok(r.days.some((d) => d.date === "2026-10-28"), "still listed");
});

test("calendar spending combines live and archived records by transaction date", () => {
  const months = spendingMonths(mkState({
    base: "ILS", month: "2026-10",
    items: [{ id: "f", name: "طعام وشراب", type: "var" }],
    entries: [out("2026-11-09", 80), out("2026-10-28", 50), out("2026-11-11", 90)],
    history: [{ month: "2026-09", base: "ILS", items: [
      { name: "صلة الرحم وهدايا", type: "save", entries: [
        { ...out("2026-11-09 14:00", 70), by: "أحمد" },
        { ...out("2026-11-09", 550), kind: "in" },
      ] },
      { name: "صندوق طوارئ", type: "save", entries: [out("2026-11-09", 60)] },
    ] }],
  }), NOV_10);

  const entries = months.get("2026-11").currencies.get("ILS");
  const current = spendingByDay({ month: "2026-11", entries }, NOV_10);
  assert.equal(current.series.length, 10);
  assert.equal(current.total, 210);
  assert.equal(current.series[8].total, 210);
  assert.deepEqual(entries.map((e) => e.category), ["صلة الرحم وهدايا", "صندوق طوارئ", "طعام وشراب"]);
  assert.equal(entries[0].recordedBy, "أحمد");
  assert.equal(months.get("2026-10").currencies.get("ILS")[0].amount, 50);
  assert.ok(months.has("2026-09"));
});

test("archived currencies and overlapping close-month snapshots keep separate totals", () => {
  const previous = { ...out("2026-11-06", 20), ts: { toMillis: () => 1 } };
  const current = { ...out("2026-11-09", 90), ts: { toMillis: () => 3 } };
  const months = spendingMonths(mkState({
    base: "ILS", entries: [previous, current],
    history: [{ month: "2026-11", base: "USD", closedAt: { toMillis: () => 2 },
      items: [{ name: "طعام", entries: [out("2026-11-06", 20)] }],
    }],
  }), NOV_10);
  const { currencies } = months.get("2026-11");
  assert.deepEqual(currencies.get("USD").map((e) => e.amount), [20]);
  assert.deepEqual(currencies.get("ILS").map((e) => e.amount), [90]);
});

test("day labels read as relative where that helps", () => {
  assert.equal(dayLabel("2026-11-10", NOV_10), "اليوم");
  assert.equal(dayLabel("2026-11-09", NOV_10), "أمس");
  assert.equal(dayLabel("2026-11-08", NOV_10), "أول أمس");
  assert.equal(dayLabel("2026-11-07", NOV_10), "السبت 7/11");
  assert.equal(dayLabel("nonsense", NOV_10), "nonsense");
});

test("fmt shows cents only on small fractional amounts", () => {
  assert.equal(fmt(58.333), "58.33");
  assert.equal(fmt(400), "400");
  assert.equal(fmt(3700.5), "3,701");
  assert.equal(fmt(-150), "-150");
});
