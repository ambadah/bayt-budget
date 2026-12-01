import {
  GROUPS, PERIODS, compute, forecast, spendingMonths, spendingByDay, dayLabel,
  planned, fundBalance, entriesOf, outOf, inOf,
  isDone, leftOf, monthKey, monthName, todayISO, shortDate, fmt, rateText,
} from "./model.js";
import * as store from "./store.js";
import { state, nameOf, meName, uid } from "./store.js";
import { signIn, signOutNow, authErrorText } from "./auth.js";
import * as theme from "./theme.js";
import * as voice from "./voice.js";
import * as receipt from "./receipt.js";

const $ = (id) => document.getElementById(id);

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}
const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Latin digits inside an Arabic sentence reverse order unless isolated.
// U+2066 LRI … U+2069 PDI pins them, and works in textContent as well as HTML.
const iso = (s) => `⁦${s}⁩`;
const B = (n) => iso(`${fmt(n)} ${state.base}`);
const F = (n) => iso(`${fmt(n)} ${state.fx}`);
const N = (n) => iso(fmt(n));

const GROUP = Object.fromEntries(GROUPS.map((g) => [g.type, g]));

export const view = {
  tab: "home",
  itemId: null,
  wallet: false,
  entryKind: "out",
  // Which envelope the month screen's quick form is aimed at. Sticks between
  // visits — the same two or three items get almost all the movements.
  entryItem: null,
  form: null,
  msg: null,
  statsMonth: null,
  statsDays: new Map(),
  // Item settings stay folded away until asked for. null = not decided yet, so
  // a freshly added item can open them by itself to take its name.
  edit: null,
  showAudit: false,
  // A receipt photographed but not filed yet: "working" while it is being
  // compressed and read, then { receiptId, thumb, read }. It lives here rather
  // than inside the form so a sync snapshot that rebuilds the screen mid-shot
  // cannot drop the photo on the floor.
  shot: null,
};

// Uncommitted text being typed, keyed `itemId:field`. Item edits are written on
// blur, so a sync snapshot arriving mid-typing cannot clobber the field.
const drafts = new Map();
const draftKey = (id, f) => `${id}:${f}`;

/** Items with any in-flight drafts applied, so figures track what you type. */
function liveItems() {
  if (!drafts.size) return state.items;
  return state.items.map((it) => {
    const name = drafts.get(draftKey(it.id, "name"));
    const amount = drafts.get(draftKey(it.id, "amount"));
    if (name === undefined && amount === undefined) return it;
    return {
      ...it,
      ...(name !== undefined ? { name } : {}),
      ...(amount !== undefined ? { amount: parseFloat(amount) >= 0 ? parseFloat(amount) : 0 } : {}),
    };
  });
}
const liveState = () => ({ ...state, items: liveItems() });

function editingNow() {
  const a = document.activeElement;
  return a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT");
}

const TABS = [
  { id: "home", label: "الشهر" },
  { id: "due", label: "عليّ" },
  { id: "stats", label: "الوضع" },
  { id: "hist", label: "السجل" },
  { id: "set", label: "إعدادات" },
];

/**
 * Forget a photographed-but-unfiled receipt, and delete the document with it.
 * Leaving the screen means abandoning the photo, and an image no entry points
 * at is dead weight nobody will ever go looking for.
 */
function discardShot() {
  const shot = view.shot;
  view.shot = null;
  if (shot?.receiptId) store.deleteReceipt(shot.receiptId).catch(() => {});
}

export function go(tab, itemId) {
  drafts.clear();
  voice.stop();
  discardShot();
  // render() refuses to rebuild under a focused field, and asking to go
  // somewhere outranks whatever was half-typed — which is already discarded.
  document.activeElement?.blur?.();
  if (view.tab !== tab) {
    view.statsMonth = null;
    view.statsDays.clear();
  }
  view.tab = tab;
  view.itemId = itemId || null;
  view.wallet = false;
  view.entryKind = "out";
  view.form = null;
  view.msg = null;
  view.edit = null;
  view.showAudit = false;
  render();
  window.scrollTo({ top: 0 });
}

function openWallet() {
  drafts.clear();
  voice.stop();
  discardShot();
  document.activeElement?.blur?.();
  view.wallet = true;
  view.itemId = null;
  view.form = null;
  render();
  window.scrollTo({ top: 0 });
}

// ── entry point ────────────────────────────────────────────────────────────
export function render(signInNote) {
  if (!uid()) return renderSignedOut(signInNote);
  $("app").hidden = false;
  $("gate").hidden = true;

  const c = compute(liveState());
  renderTop(c);
  renderStrip(c);
  renderTabs(c);

  // A snapshot landing while a field has focus — or while the mic is open, or
  // a receipt is being read — must not rebuild the DOM out from under it. The
  // reading resolves into the form's own inputs; rebuild underneath it and the
  // amount lands in a detached field and is lost. True on any screen now that
  // the month screen carries a form too.
  if (editingNow() || voice.listening() || view.shot === "working") return;

  const screen = $("screen");
  screen.innerHTML = "";
  if (view.wallet) return screenWallet(screen, c);
  if (view.itemId) return screenDetail(screen);
  if (view.tab === "home") screenHome(screen, c);
  else if (view.tab === "due") screenDue(screen, c);
  else if (view.tab === "stats") screenStats(screen);
  else if (view.tab === "hist") screenHistory(screen);
  else screenSettings(screen);
}

function renderSignedOut(note) {
  view.statsMonth = null;
  view.statsDays.clear();
  $("app").hidden = true;
  const gate = $("gate");
  gate.hidden = false;
  gate.innerHTML = "";
  const box = el("div", "gate-box");
  box.appendChild(el("div", "gate-mark"));
  box.appendChild(el("h1", "gate-title", "ميزانية البيت"));
  box.appendChild(el("p", "gate-lede",
    "سجّل دخولك بحساب Google. السيشن بيضل محفوظ على جوالك، فما بتحتاج تدخل كل مرة."));
  const b = el("button", "btn primary big", "تسجيل الدخول بـ Google");
  b.type = "button";
  const err = el("p", "gate-err");
  if (note) err.textContent = note;
  b.addEventListener("click", async () => {
    b.disabled = true;
    b.textContent = "جاري الدخول…";
    err.textContent = "";
    try {
      await signIn();
    } catch (e) {
      b.disabled = false;
      b.textContent = "تسجيل الدخول بـ Google";
      err.textContent = authErrorText(e);
    }
  });
  box.appendChild(b);
  box.appendChild(err);
  gate.appendChild(box);
}

export function renderError(message) {
  $("app").hidden = true;
  const gate = $("gate");
  gate.hidden = false;
  gate.innerHTML = "";
  const box = el("div", "gate-box");
  box.appendChild(el("h1", "gate-title", "ما قدرنا نكمّل"));
  box.appendChild(el("p", "gate-err", esc(message)));
  const b = el("button", "btn", "تسجيل خروج");
  b.type = "button";
  b.addEventListener("click", () => signOutNow());
  box.appendChild(b);
  gate.appendChild(box);
}

// ── top bar ────────────────────────────────────────────────────────────────
function renderTop(c) {
  $("monthLabel").textContent = monthName(state.month);

  const pill = $("syncPill");
  if (!state.online) { pill.className = "sync off"; pill.textContent = "أوفلاين"; }
  else if (state.pendingWrites) { pill.className = "sync wait"; pill.textContent = "بيزامن…"; }
  else { pill.className = "sync ok"; pill.textContent = "مزامَن"; }

  $("balances").hidden = view.tab === "set" || view.wallet;

  $("vCash").textContent = (c.cash < 0 ? "−" : "") + fmt(Math.abs(c.cash)) + " " + state.base;
  $("balCash").className = "bal" + (c.cash < 0 ? " low" : "");
  $("sCash").textContent = c.funds > 0.004 ? `+ ${fmt(c.funds)} صناديق` : "متاح للصرف";

  $("vFx").textContent = fmt(c.wallet) + " " + state.fx;
  $("sFx").textContent = c.avgRate > 0 ? `معدّلك ${rateText(c.avgRate)}` : "ما صرّفته";
}

function renderStrip(c) {
  const strip = $("strip"), txt = $("stripText"), btn = $("stripBtn");
  // Inside one item the month-wide verdict is just noise above the form.
  strip.hidden = view.tab === "set" || view.wallet || Boolean(view.itemId);
  btn.hidden = true;
  if (strip.hidden) return;

  if (!state.items.length) {
    strip.className = "strip idle"; txt.textContent = "ابدأ بإضافة بنودك"; return;
  }
  if (c.owe < 1) {
    strip.className = "strip clear";
    txt.innerHTML = `كل شي مغطّى هذا الشهر · بالجيب <b>${B(c.cash)}</b>`;
    return;
  }
  if (c.gap <= 0) {
    strip.className = "strip clear";
    txt.innerHTML = `الكاش يكفّي الباقي — ما بدّك تصرّف هلأ · باقي <b>${B(c.owe)}</b>`;
    return;
  }
  const r = c.lastRate || c.avgRate;
  if (r > 0) {
    const need = c.gap / r;
    if (need > c.wallet + 0.004) {
      strip.className = "strip alert";
      txt.innerHTML = `ناقصك <b>${B(c.gap)}</b> ≈ <b>${F(need)}</b> بسعر ${iso(rateText(r))} — ` +
        `وما عندك غير <b>${F(c.wallet)}</b>`;
    } else {
      strip.className = "strip need";
      txt.innerHTML = `لازم تصرّف <b>≈ ${F(need)}</b> بسعر ${iso(rateText(r))} لتغطّي <b>${B(c.gap)}</b>`;
    }
  } else {
    strip.className = "strip need";
    txt.innerHTML = `ناقصك <b>${B(c.gap)}</b> — سجّل أول تصريف ليعرف السعر`;
  }
  btn.hidden = false;
}

function renderTabs(c) {
  const bar = $("tabbar");
  bar.innerHTML = "";
  const unpaid = state.items.filter(
    (it) => it.type === "due" && !isDone(state.entries, it) && planned(it) > 0,
  ).length;

  for (const t of TABS) {
    const b = el("button");
    b.type = "button";
    b.setAttribute("role", "tab");
    const active = !view.wallet && view.tab === t.id;
    b.setAttribute("aria-selected", active ? "true" : "false");
    b.appendChild(document.createTextNode(t.label));
    if (t.id === "due" && unpaid) {
      b.appendChild(el("span", "badge", String(unpaid)));
    }
    if (t.id === "hist" && state.history.length) b.appendChild(el("span", "dot"));
    if (t.id === "home" && state.month !== monthKey() && state.items.length) {
      b.appendChild(el("span", "dot"));
    }
    b.addEventListener("click", () => go(t.id));
    bar.appendChild(b);
  }
}

// ── month tab: variable spending + funds ───────────────────────────────────
function screenHome(screen, c) {
  if (state.month !== monthKey() && state.items.length) {
    const ban = el("div", "banner");
    ban.appendChild(el("p", null,
      `بدأ شهر جديد (${monthName(monthKey())}) وما زال الشهر المفتوح ${monthName(state.month)}.`));
    const b = el("button", null, "إقفال الشهر");
    b.type = "button";
    b.addEventListener("click", () => doCloseMonth());
    ban.appendChild(b);
    screen.appendChild(ban);
  }

  if (!state.items.length) return emptyState(screen);

  const totals = el("div", "totals");
  totals.appendChild(tot("باقي عليّ", B(c.owe), c.owe > 0 ? "acc" : "ok"));
  totals.appendChild(tot("صرفت هذا الشهر", B(c.duePaid + c.varSpent + c.saveUsed)));
  totals.appendChild(tot("الصناديق", B(c.funds), "acc"));
  screen.appendChild(totals);

  // Almost every movement is the same two or three envelopes, so they get a
  // form right here — no opening an item and no coming back.
  const quick = entryForm(quickTargets(state.items, state.entries), {
    title: "سجّل حركة", pickable: true,
  });
  if (quick) screen.appendChild(quick);

  groupSection(screen, "var", c);
  groupSection(screen, "save", c);

  screen.appendChild(el("p", "foot",
    "اضغط على أي بند لتسجّل حركاته. «أسبوعي» ×4.333 و«سنوي» ÷12."));
}

// ── obligations, now its own tab ───────────────────────────────────────────
function screenDue(screen, c) {
  const head = el("div", "pagehead");
  head.appendChild(el("h2", null, "الالتزامات الشهرية"));
  head.appendChild(el("p", "sub",
    "فواتير وأقساط ومصاريف ثابتة. «دفعت» بتسجّل الدفعة كاملة بضغطة."));
  screen.appendChild(head);

  if (!state.items.length) return emptyState(screen);

  const left = Math.max(0, c.duePlanned - c.duePaid);
  const totals = el("div", "totals");
  totals.appendChild(tot("المطلوب", B(c.duePlanned)));
  totals.appendChild(tot("دفعت", B(c.duePaid), "ok"));
  totals.appendChild(tot("باقي", B(left), left > 0.5 ? "over" : "ok"));
  screen.appendChild(totals);

  groupSection(screen, "due", c, { bare: true });
}

function tot(k, v, cls) {
  const d = el("div", "tot");
  d.appendChild(el("div", "tot-k", k));
  d.appendChild(el("div", "tot-v" + (cls ? " " + cls : ""), v));
  return d;
}

function emptyState(screen) {
  const e = el("div", "empty");
  e.appendChild(el("h3", null, "ما في بنود بعد"));
  e.appendChild(el("p", null, "ابدأ بقائمتك الجاهزة وعدّل عليها، أو ابدأ من الصفر."));
  const acts = el("div", "empty-actions");
  const s1 = el("button", "btn primary", "ابدأ بقائمة جاهزة");
  s1.type = "button";
  s1.addEventListener("click", busy(s1, () => store.seedItems()));
  const s2 = el("button", "btn", "ابدأ من الصفر");
  s2.type = "button";
  s2.addEventListener("click", busy(s2, async () => {
    for (const t of ["due", "var", "save"]) await store.addItem(t);
  }));
  acts.appendChild(s1); acts.appendChild(s2);
  e.appendChild(acts);
  screen.appendChild(e);
}

function groupSection(screen, type, c, { bare = false } = {}) {
  const G = GROUP[type];
  const items = liveItems();
  const rows = items.filter((it) => it.type === type);

  const sec = el("section", "group");
  sec.style.setProperty("--gc", G.color);

  if (!bare) {
    const sum = rows.reduce((a, it) => a + planned(it), 0);
    const right = type === "save"
      ? `صناديق ${B(c.funds)}`
      : iso(`${fmt(rows.reduce((a, it) => a + outOf(state.entries, it), 0))} / ${fmt(sum)} ${state.base}`);
    const head = el("div", "group-head");
    head.appendChild(el("h3", null, G.title));
    head.appendChild(el("span", "gt", right));
    sec.appendChild(head);
  }

  if (!rows.length) sec.appendChild(el("p", "group-hint", G.hint));

  const list = el("div", "items");
  rows.forEach((it) => list.appendChild(itemRow(it, G)));
  sec.appendChild(list);

  const add = el("button", "add", G.add);
  add.type = "button";
  add.addEventListener("click", busy(add, async () => {
    const id = await store.addItem(G.type);
    go(view.tab, id);
  }));
  sec.appendChild(add);
  screen.appendChild(sec);
}

function itemRow(it, G) {
  const row = el("div", "item" + (isDone(state.entries, it) ? " is-done" : ""));
  row.style.setProperty("--gc", G.color);
  const p = planned(it);
  const out = outOf(state.entries, it);
  const name = it.name || "بند بلا اسم";

  const main = el("div", "item-main");
  main.appendChild(el("div", "item-name" + (it.name ? "" : " unnamed"), esc(name)));

  const count = entriesOf(state.entries, it.id).length;
  let sub;
  if (it.type === "save") {
    sub = `<span class="fundb">متراكم ${N(fundBalance(state.entries, it))}</span>`;
    if (out > 0.004) sub += ` · سحبت ${N(out)}`;
  } else if (out > p + 0.004) {
    sub = `<span class="warn">${iso(`${fmt(out)} / ${fmt(p)}`)} · تجاوز</span>`;
  } else {
    sub = iso(`${fmt(out)} / ${fmt(p)}`);
    const left = leftOf(state.entries, it);
    if (left > 0.004) sub += ` · باقي ${N(left)}`;
  }
  if (count) sub += ` · ${N(count)} حركة`;
  main.appendChild(el("div", "item-sub", sub));
  row.appendChild(main);

  const right = el("div", "item-right");
  right.appendChild(el("div", "item-amt", fmt(p) +
    (it.period !== "monthly"
      ? `<small>${fmt(it.amount)} ${it.period === "weekly" ? "أسبوعي" : "سنوي"}</small>`
      : "")));

  if (G.tick) {
    const tick = el("button", "tick", G.tick);
    tick.type = "button";
    tick.setAttribute("aria-pressed", isDone(state.entries, it) ? "true" : "false");
    tick.setAttribute("aria-label", `${G.tick} — ${name}`);
    tick.addEventListener("click", (ev) => {
      ev.stopPropagation();
      busy(tick, () => store.toggleFull(it, G.tick))();
    });
    right.appendChild(tick);
  }

  const chev = el("button", "chev", "‹");
  chev.type = "button";
  chev.setAttribute("aria-label", `تفاصيل ${name}`);
  chev.addEventListener("click", (ev) => { ev.stopPropagation(); go(view.tab, it.id); });
  right.appendChild(chev);
  row.appendChild(right);

  if (it.type !== "save") {
    const bar = el("div", "bar" + (p > 0 && out > p ? " over" : ""), "<span></span>");
    bar.firstChild.style.width = (p > 0 ? Math.min(100, (out / p) * 100) : 0) + "%";
    row.appendChild(bar);
  }

  row.addEventListener("click", () => go(view.tab, it.id));
  return row;
}

// ── item detail ────────────────────────────────────────────────────────────
// One job: record a movement. The name, the budget and the deletion live
// behind «تعديل», and the audit trail behind a fold, so opening an item lands
// you on the form instead of a wall of settings.
function screenDetail(screen) {
  const it = liveItems().find((x) => x.id === view.itemId);
  if (!it) { view.itemId = null; return render(); }
  const stored = state.items.find((x) => x.id === view.itemId);
  const G = GROUP[it.type];
  const editing = view.edit ?? !it.name;

  screen.appendChild(backBar(G.title, () => go(view.tab)));

  const head = el("div", "dhead");
  head.style.setProperty("--gc", G.color);

  const row = el("div", "dtitle-row");
  row.appendChild(el("h2", "dtitle" + (it.name ? "" : " unnamed"), esc(it.name || "بند بلا اسم")));
  const eb = el("button", "dedit", editing ? "تم" : "تعديل");
  eb.type = "button";
  eb.setAttribute("aria-expanded", editing ? "true" : "false");
  eb.addEventListener("click", () => { view.edit = !editing; render(); });
  row.appendChild(eb);
  head.appendChild(row);

  head.appendChild(el("p", "dmeta", it.period === "monthly"
    ? `ميزانية الشهر <b>${B(planned(it))}</b>`
    : `<b>${iso(`${fmt(it.amount)} ${state.base}`)}</b> ` +
      `${it.period === "weekly" ? "أسبوعي" : "سنوي"} · يعني <b>${B(planned(it))}</b> بالشهر`));

  if (editing) head.appendChild(itemSettings(it, stored));
  screen.appendChild(head);

  const p = planned(it);
  const out = outOf(state.entries, it);
  const stats = el("div", "dstats");
  const stat = (k, v, cls) => {
    const d = el("div", "dstat");
    d.appendChild(el("div", "dstat-k", k));
    d.appendChild(el("div", "dstat-v" + (cls ? " " + cls : ""), v));
    stats.appendChild(d);
  };
  if (it.type === "save") {
    stat("الرصيد المتراكم", B(fundBalance(state.entries, it)), "acc");
    stat("حوّشت هذا الشهر", B(inOf(state.entries, it)), "pos");
    if (out > 0.004) stat("سحبت", B(out));
  } else {
    stat("صرفت", B(out), out > p + 0.004 ? "neg" : null);
    stat(out > p ? "تجاوز" : "باقي", B(Math.abs(p - out)), out > p + 0.004 ? "neg" : "pos");
  }
  screen.appendChild(stats);

  screen.appendChild(entryForm([stored]));

  const rows = entriesOf(state.entries, it.id).slice().sort(byNewest);
  const led = el("div", "ledger");
  led.appendChild(el("h3", null, `حركات هذا الشهر <span>${rows.length}</span>`));
  if (!rows.length) {
    led.appendChild(el("div", "empty-ledger", it.type === "save"
      ? "ما في حركات. سجّل كل سحب بملاحظته — «كسوة العيد»، «نقوط زواج»، «تصليح الغسالة»."
      : "ما في حركات بعد. سجّل أول دفعة من فوق."));
  } else {
    // A heading per day, with that day's total, so a busy month reads as a
    // diary instead of one undifferentiated list. `rows` is already newest
    // first, and a Map keeps that order.
    const byDay = new Map();
    for (const e of rows) {
      const d = String(e.date || "").slice(0, 10);
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push(e);
    }
    for (const [day, ofDay] of byDay) {
      led.appendChild(daySep(day, ofDay));
      ofDay.forEach((e) => led.appendChild(entryRow(e, stored)));
    }
  }
  screen.appendChild(led);

  const mine = state.audit.filter((a) => a.itemId === it.id).slice(0, 8);
  if (mine.length) {
    const fold = el("details", "fold");
    fold.open = view.showAudit;
    fold.addEventListener("toggle", () => { view.showAudit = fold.open; });
    fold.appendChild(el("summary", null, `سجل التعديلات <span>${mine.length}</span>`));
    const body = el("div", "fold-body");
    mine.forEach((a) => body.appendChild(auditRow(a)));
    fold.appendChild(body);
    screen.appendChild(fold);
  }
}

/** Name, budget, repeat and delete — folded away behind «تعديل». */
function itemSettings(it, stored) {
  const box = el("div", "dsettings");

  const fName = el("div", "field grow");
  fName.appendChild(el("label", null, "الاسم"));
  const iName = document.createElement("input");
  iName.type = "text";
  iName.className = "wide";
  iName.value = it.name;
  iName.placeholder = "اسم البند";
  iName.maxLength = 60;
  iName.setAttribute("aria-label", "اسم البند");
  bindField(iName, stored, "name", (v) => v.slice(0, 60), "الاسم");
  fName.appendChild(withMic(iName));
  box.appendChild(fName);

  const fields = el("div", "dfields");

  const fAmt = el("div", "field");
  fAmt.appendChild(el("label", null, `القيمة (${state.base})`));
  const iAmt = document.createElement("input");
  iAmt.type = "number";
  iAmt.min = "0"; iAmt.step = "any"; iAmt.dir = "ltr";
  iAmt.inputMode = "decimal";
  iAmt.value = it.amount || "";
  iAmt.placeholder = "0";
  iAmt.setAttribute("aria-label", "القيمة");
  bindField(iAmt, stored, "amount", (v) => (parseFloat(v) >= 0 ? parseFloat(v) : 0), "القيمة");
  fAmt.appendChild(iAmt);
  fields.appendChild(fAmt);

  const fPer = el("div", "field");
  fPer.appendChild(el("label", null, "التكرار"));
  const sPer = document.createElement("select");
  sPer.setAttribute("aria-label", "التكرار");
  for (const p of PERIODS) {
    const o = el("option"); o.value = p.v; o.textContent = p.label; sPer.appendChild(o);
  }
  sPer.value = it.period;
  sPer.addEventListener("change", () => {
    const was = PERIODS.find((p) => p.v === stored.period)?.label;
    const now = PERIODS.find((p) => p.v === sPer.value)?.label;
    store.updateItem(stored, { period: sPer.value }, {
      what: `${it.name || "بند"} — التكرار`, field: "تعديل", from: was, to: now,
    }).catch(alertErr);
  });
  fPer.appendChild(sPer);
  fields.appendChild(fPer);
  box.appendChild(fields);

  const del = el("button", "btn danger small", "احذف هذا البند");
  del.type = "button";
  del.addEventListener("click", async () => {
    const n = entriesOf(state.entries, it.id).length;
    if (n && !confirm(`فيه ${n} حركة. متأكد بدك تحذفه؟`)) return;
    del.disabled = true;
    try { await store.deleteItem(stored); go(view.tab); }
    catch (err) { del.disabled = false; alertErr(err); }
  });
  const acts = el("div", "panel-actions");
  acts.appendChild(del);
  box.appendChild(acts);

  if (!it.name) setTimeout(() => iName.focus(), 0);
  return box;
}

/** A back control you can actually find — arrow points start-ward in RTL. */
function backBar(context, onClick) {
  const b = el("button", "back");
  b.type = "button";
  b.appendChild(el("span", "back-ico", "→"));
  b.appendChild(el("span", "back-txt", "رجوع"));
  if (context) b.appendChild(el("span", "back-ctx", esc(context)));
  b.setAttribute("aria-label", context ? `رجوع إلى ${context}` : "رجوع");
  b.addEventListener("click", onClick);
  const bar = el("div", "backbar");
  bar.appendChild(b);
  return bar;
}

/**
 * Hold edits in a draft while the field has focus, write once on blur. Keeps
 * figures live without a Firestore round-trip per keystroke, and means an
 * incoming sync snapshot cannot overwrite what is half-typed.
 */
function bindField(input, item, field, coerce, label) {
  const key = draftKey(item.id, field);
  input.addEventListener("input", () => {
    drafts.set(key, input.value);
    const c = compute(liveState());
    renderTop(c);
    renderStrip(c);
  });
  input.addEventListener("blur", async () => {
    const raw = drafts.get(key);
    drafts.delete(key);
    if (raw === undefined) return;
    const next = coerce(raw);
    const prev = item[field];
    const same = typeof next === "number"
      ? Math.abs((prev || 0) - (next || 0)) < 0.004
      : String(prev || "") === String(next || "");
    // Nothing changed — put the stored text back and refresh the figures, but
    // do not rebuild the screen. Blur fires between mousedown and click, and a
    // rebuild here would swap out the button being pressed and eat the tap.
    if (same) {
      input.value = prev || "";
      const c = compute(liveState());
      renderTop(c);
      renderStrip(c);
      return;
    }
    try {
      await store.updateItem(item, { [field]: next }, {
        what: `${item.name || "بند"} — ${label}`,
        field: "تعديل",
        from: typeof next === "number" ? fmt(prev || 0) : (prev || "—"),
        to: typeof next === "number" ? fmt(next || 0) : (next || "—"),
      });
    } catch (err) { alertErr(err); }
  });
}

/**
 * The one movement form, used in both places it is needed.
 *
 * `targets` is a single item on that item's own screen, and the handful worth a
 * tap on the month screen — where they show as chips, so the everyday purchase
 * costs no trip into a detail screen and back out again.
 */
function entryForm(targets, { title, pickable = false } = {}) {
  const list = targets.filter(Boolean);
  if (!list.length) return null;

  let item = (pickable && list.find((x) => x.id === view.entryItem)) || list[0];
  if (pickable) view.entryItem = item.id;

  const f = el("div", "card entry" + (pickable ? " quick" : ""));
  f.appendChild(el("h3", null,
    title || (item.type === "save" ? "حركة على الصندوق" : "سجّل حركة")));

  // Funds take money both ways, so they get a direction. Everything else only
  // ever goes out, and the picker stays out of the way.
  const kinds = el("div", "kindpick");
  for (const [k, lbl] of [["out", "− سحبت"], ["in", "+ حوّشت"]]) {
    const b = el("button", null, lbl);
    b.type = "button";
    b.dataset.kind = k;
    b.addEventListener("click", () => {
      view.entryKind = k;
      syncTarget();
    });
    kinds.appendChild(b);
  }

  if (pickable) {
    const row = el("div", "pickrow");
    for (const it of list) {
      const b = el("button", "pick", esc(it.name));
      b.type = "button";
      b.style.setProperty("--gc", GROUP[it.type].color);
      b.addEventListener("click", () => {
        item = it;
        view.entryItem = it.id;
        syncTarget();
      });
      row.appendChild(b);
    }
    f.appendChild(row);
  }
  f.appendChild(kinds);

  const fl = el("div", "entry-fields");

  // Amount on the start edge, note after it — the figure lands where the eye
  // does in RTL, which is where it sat before.
  const fa = el("div", "field amt");
  fa.appendChild(el("label", null, `المبلغ (${state.base})`));
  const iAmt = document.createElement("input");
  iAmt.type = "number"; iAmt.min = "0"; iAmt.step = "any"; iAmt.dir = "ltr";
  iAmt.inputMode = "decimal"; iAmt.placeholder = "0";
  iAmt.setAttribute("aria-label", "المبلغ");
  fa.appendChild(iAmt);
  fl.appendChild(fa);

  const fn = el("div", "field grow");
  const noteLabel = el("label", null, "على شو");
  fn.appendChild(noteLabel);
  const iNote = document.createElement("input");
  iNote.type = "text"; iNote.className = "wide"; iNote.maxLength = 80;
  // Dictating «خضرة من السوق بخمسين شيكل» fills both boxes at once, and a
  // second «ستين شيكل» corrects the figure without disturbing the note.
  fn.appendChild(withMic(iNote, {
    onFinal: (text, base) => {
      const { note, amount } = voice.mergeDictation(base, text);
      setValue(iNote, note);
      if (amount != null) setValue(iAmt, String(amount));
    },
  }));
  fl.appendChild(fn);
  f.appendChild(fl);

  // The date is today nine times out of ten, so it hides behind its own label.
  const iDate = document.createElement("input");
  iDate.type = "date"; iDate.value = todayISO(); iDate.hidden = true;
  iDate.setAttribute("aria-label", "التاريخ");
  const when = el("div", "entry-when");
  const chip = el("button", "chip");
  chip.type = "button";
  const dateLabel = () => {
    const v = iDate.value || todayISO();
    chip.textContent = v === todayISO() ? "اليوم" : shortDate(v);
    chip.classList.toggle("set", v !== todayISO());
  };
  chip.addEventListener("click", () => {
    iDate.hidden = !iDate.hidden;
    chip.setAttribute("aria-expanded", iDate.hidden ? "false" : "true");
    if (!iDate.hidden) iDate.focus();
  });
  iDate.addEventListener("change", dateLabel);
  dateLabel();
  when.appendChild(el("span", "entry-when-k", "التاريخ"));
  when.appendChild(chip);
  when.appendChild(iDate);

  // A read receipt fills all three boxes at once. The note is only filled when
  // it is still empty — anything already typed there is more specific than the
  // shop's name. The figure is checked against the currency of record: a dollar
  // receipt dropped into a shekel envelope would quietly misstate the month.
  const shotEl = receiptShot((read) => {
    if (read.amount != null) setValue(iAmt, String(read.amount));
    if (read.merchant && !iNote.value.trim()) setValue(iNote, read.merchant);
    if (read.date) { iDate.value = read.date; dateLabel(); }
    if (read.currency && read.currency !== state.base) {
      showToast(`الفاتورة بـ ${read.currency} مش ${state.base} — تأكّد من المبلغ.`);
    }
  });

  const sb = el("button", "btn primary", "سجّل");
  sb.type = "button";
  const commit = async () => {
    const v = parseFloat(iAmt.value);
    if (!(isFinite(v) && v > 0)) {
      // Empty amount used to be a dead end. The whole sentence may have been
      // dictated into the note with the phone keyboard's own mic key, which
      // knows nothing about our two boxes — so split it the same way the mic
      // button does. Fill and let them confirm; «قسط رقم ٢» must not quietly
      // become a 2 shekel entry.
      const split = voice.parseSpoken(iNote.value);
      if (split.amount != null) {
        setValue(iNote, split.note);
        setValue(iAmt, String(split.amount));
        iAmt.focus();
        iAmt.select?.();
        return;
      }
      return iAmt.focus();
    }
    sb.disabled = true;
    try {
      const shot = view.shot && view.shot !== "working" ? view.shot : null;
      await store.addEntry(item, {
        kind: item.type === "save" ? view.entryKind : "out",
        amount: v,
        note: iNote.value.slice(0, 80),
        date: iDate.value || todayISO(),
        receiptId: shot?.receiptId || null,
        thumb: shot?.thumb || null,
      });
      iNote.value = ""; iAmt.value = "";
      // Cleared, not discarded — the photo now belongs to the entry.
      view.shot = null;
      shotEl.repaint();
      iDate.value = todayISO(); iDate.hidden = true; dateLabel();
      // Off the item's own screen there is nothing on show to confirm where the
      // money went, so say it.
      if (pickable) showToast(`${fmt(v)} ${state.base} على «${item.name}»`);
    } catch (err) { alertErr(err); }
    sb.disabled = false;
  };
  sb.addEventListener("click", commit);
  iAmt.addEventListener("keydown", (e) => { if (e.key === "Enter") commit(); });
  iNote.addEventListener("keydown", (e) => { if (e.key === "Enter") commit(); });

  const acts = el("div", "entry-actions");
  acts.appendChild(shotEl);
  acts.appendChild(when);
  acts.appendChild(sb);
  f.appendChild(acts);

  /** Everything that depends on which item the movement is landing in. */
  function syncTarget() {
    const isSave = item.type === "save";
    if (!isSave) view.entryKind = "out";
    kinds.hidden = !isSave;
    kinds.querySelectorAll("button").forEach((x) =>
      x.setAttribute("aria-pressed", x.dataset.kind === view.entryKind ? "true" : "false"));
    f.querySelectorAll(".pick").forEach((x, i) =>
      x.setAttribute("aria-pressed", list[i].id === item.id ? "true" : "false"));
    noteLabel.textContent = isSave ? "شو / لمين" : "على شو";
    iNote.setAttribute("aria-label", noteLabel.textContent);
    iNote.placeholder = isSave ? "كسوة العيد" : "خضرة من السوق";
  }
  syncTarget();
  return f;
}

/**
 * The items worth a single tap on the month screen, most-used first. A ticked
 * «دفعت» row is generated rather than typed, so it says nothing about which
 * envelopes actually get reached for — only real entries count.
 */
function quickTargets(items, entries, max = 4) {
  const used = new Map();
  for (const e of entries) {
    if (e.auto) continue;
    used.set(e.itemId, (used.get(e.itemId) || 0) + 1);
  }
  // Before there is any history, lead with the kinds that see day-to-day
  // movements: the variable spending, then the funds, then the bills.
  const rank = { var: 0, save: 1, due: 2 };
  const ranked = items
    .filter((it) => it.name)
    .sort((a, b) =>
      (used.get(b.id) || 0) - (used.get(a.id) || 0) ||
      rank[a.type] - rank[b.type] ||
      (a.order ?? 0) - (b.order ?? 0));

  const top = ranked.slice(0, max);
  // Whatever is picked stays reachable even once it drops out of the top.
  const sel = ranked.find((it) => it.id === view.entryItem);
  if (sel && !top.includes(sel)) top.push(sel);
  return top;
}

// ── dictation ──────────────────────────────────────────────────────────────
// The glyph while idle; the bars take over while recording, so the button
// itself shows that sound is being picked up.
const MIC_SVG =
  '<svg class="mic-ico" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" ' +
  'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">' +
  '<rect x="9" y="2.5" width="6" height="10.5" rx="3" fill="currentColor" stroke="none"/>' +
  '<path d="M5.2 11.2a6.8 6.8 0 0 0 13.6 0"/><path d="M12 18.2v3"/></svg>' +
  '<span class="mic-wave" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';

/** Set a value and let the draft/live-figure listeners know. */
function setValue(input, v) {
  input.value = v;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
const joinText = (a, b) => [a, b].filter(Boolean).join(" ").trim();

/**
 * Wrap a text input so it can be filled by talking. `onFinal` gets the whole
 * utterance plus whatever was already in the box; without it the text is just
 * appended.
 */
function withMic(input, { onFinal } = {}) {
  const wrap = el("div", "withmic");
  wrap.appendChild(input);
  if (!voice.supported()) return wrap;

  const btn = el("button", "mic", MIC_SVG);
  btn.type = "button";
  btn.setAttribute("aria-label", "اكتب بالصوت");
  btn.title = "اكتب بالصوت";

  // Read at each start, not once: the label and placeholder follow which
  // envelope the form is aimed at, so a value captured here would go stale.
  let placeholder = input.placeholder;
  let base = "";
  let on = false;
  const setState = (s) => {
    on = s === "listening";
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.classList.toggle("on", on);
    wrap.classList.toggle("listening", on);
    input.placeholder = on ? "اتكلّم…" : placeholder;
  };

  btn.addEventListener("click", () => {
    // Tapping a lit mic means "I'm done talking", not "forget what I said".
    if (on) return voice.finish();
    placeholder = input.placeholder;
    base = input.value.trim();
    voice.start({
      onState: setState,
      onPartial: (t) => { input.value = joinText(base, t); },
      onFinal: (t) => {
        if (!t) return setValue(input, base);
        if (onFinal) onFinal(t, base);
        else setValue(input, joinText(base, t));
      },
      onError: (m) => { input.value = base; showToast(m); },
    });
  });

  wrap.appendChild(btn);
  return wrap;
}

// ── receipts ───────────────────────────────────────────────────────────────
const CAM_SVG =
  '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" ' +
  'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M3 8.5h3.2l1.3-2h8l1.3 2H20a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1Z"/>' +
  '<circle cx="12" cy="13.2" r="3.1"/></svg>';

/**
 * Photograph a receipt and let it fill the form.
 *
 * The photo is attached either way. A reading that fails — no signal, a creased
 * total, a picture of something that isn't a receipt — still leaves you the
 * picture and the keyboard, which is the whole reason the two steps are
 * separate: the record is the point, the autofill is a convenience.
 *
 * `fill` receives the cleaned reading and writes it into the form's own fields.
 */
function receiptShot(fill) {
  const wrap = el("div", "shot");

  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  // On a phone this opens the camera; on a laptop it is a file picker, which is
  // the right thing for a photo that was already taken.
  input.capture = "environment";
  input.hidden = true;
  input.setAttribute("aria-hidden", "true");

  const btn = el("button", "shotbtn");
  btn.type = "button";

  const drop = el("button", "shotdrop", "&times;");
  drop.type = "button";
  drop.setAttribute("aria-label", "شيل الصورة");

  /** The button follows `view.shot`, so a rebuild restores the same state. */
  const paint = () => {
    const shot = view.shot;
    const working = shot === "working";
    wrap.classList.toggle("working", working);
    wrap.classList.toggle("has", Boolean(shot) && !working);
    drop.hidden = !shot || working;
    btn.disabled = working;

    // All three states are the same size. A control that grew into a labelled
    // pill pushed «سجّل» onto a second line on a 375px screen, and the row
    // reflowed twice during a single reading.
    if (working) {
      const lbl = receipt.canRead() ? "نقرأ الفاتورة…" : "نحفظ الصورة…";
      btn.innerHTML = '<span class="shotspin" aria-hidden="true"></span>';
      btn.setAttribute("aria-label", lbl);
      btn.title = lbl;
      return;
    }
    if (shot) {
      // The thumbnail itself says a photo is attached — better than the words
      // «الفاتورة مرفقة» did, and in a quarter of the width.
      btn.innerHTML = "";
      const img = document.createElement("img");
      img.src = shot.thumb;
      img.alt = "";
      btn.appendChild(img);
      btn.setAttribute("aria-label", "الفاتورة مرفقة — اضغط لتبديل الصورة");
      btn.title = "الفاتورة مرفقة";
      return;
    }
    btn.innerHTML = CAM_SVG;
    btn.setAttribute("aria-label", "صوّر الفاتورة");
    btn.title = "صوّر الفاتورة";
  };

  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";          // same photo twice in a row must still fire
    if (!file) return;

    // Replacing an attached photo: the old document goes, or it is orphaned.
    discardShot();
    view.shot = "working";
    paint();

    let read = null;
    let shown = null;
    try {
      const shot = await receipt.prepare(file);
      // With no worker configured the photo still attaches — it just attaches
      // without a reading, silently. Saying "reading is off" on every single
      // photo would be noise about a thing he already knows.
      if (receipt.canRead()) {
        try {
          read = await receipt.read(shot.blob, await store.idToken());
        } catch (err) {
          // The photo survives a failed reading — say so and carry on.
          shown = err instanceof receipt.ReceiptError
            ? err.message
            : "ما زبطت قراءة الفاتورة. الصورة محفوظة — اكتب المبلغ.";
        }
      }
      // Written once, after the reading settles, so the document carries what
      // was read with it — receipts are create-only by rule.
      const receiptId = await store.addReceipt({ ...shot, read });
      view.shot = { receiptId, thumb: shot.thumb, read };
    } catch (err) {
      // Every path out of here has to reach paint() below. Returning early —
      // which alertErr() invited — left the button a disabled spinner with
      // nothing in flight behind it, and nothing to kick it out of that state.
      view.shot = null;
      if (err instanceof receipt.ReceiptError) {
        shown = err.message;
      } else {
        console.error(err);
        shown = err?.code === "permission-denied"
          ? "ما عندك صلاحية ترفع صور."
          : "ما قدرنا نحفظ الصورة — جرّب كمان مرة.";
      }
    }

    paint();
    if (read) fill(read);
    if (shown) showToast(shown);
  });

  btn.addEventListener("click", () => { if (!btn.disabled) input.click(); });
  drop.addEventListener("click", () => { discardShot(); paint(); });

  wrap.appendChild(input);
  wrap.appendChild(btn);
  wrap.appendChild(drop);
  paint();
  // The form repaints this after filing an entry — `view.shot` changed, but
  // nothing else about the screen did, so a full render would be wasteful.
  wrap.repaint = paint;
  return wrap;
}

/** The thumbnail on a ledger row — tap it for the photo itself. */
function receiptPeek(entry) {
  const b = el("button", "rthumb");
  b.type = "button";
  b.setAttribute("aria-label", "شوف صورة الفاتورة");
  const img = document.createElement("img");
  img.src = entry.thumb;
  img.alt = "";
  b.appendChild(img);
  b.addEventListener("click", () => openReceipt(entry));
  return b;
}

/** Full-screen look at a stored receipt. Esc, the backdrop, or «إغلاق» close it. */
async function openReceipt(entry) {
  const box = el("div", "lightbox");
  const sheet = el("div", "lb-sheet");
  const body = el("div", "lb-body");
  body.appendChild(el("p", "lb-wait", "نجيب الصورة…"));

  const bar = el("div", "lb-bar");
  const close = el("button", "back");
  close.type = "button";
  close.appendChild(el("span", "back-txt", "إغلاق"));
  bar.appendChild(close);
  bar.appendChild(el("span", "lb-note", esc(entry.note || "فاتورة")));

  sheet.appendChild(bar);
  sheet.appendChild(body);
  box.appendChild(sheet);

  let url = null;
  const shut = () => {
    document.removeEventListener("keydown", onKey);
    if (url) URL.revokeObjectURL(url);   // the blob stays in memory otherwise
    box.remove();
  };
  const onKey = (e) => { if (e.key === "Escape") shut(); };

  close.addEventListener("click", shut);
  box.addEventListener("click", (e) => { if (e.target === box) shut(); });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(box);

  try {
    const rec = await store.getReceipt(entry.receiptId);
    if (!box.isConnected) return;        // closed while it was loading
    body.innerHTML = "";
    if (!rec) {
      body.appendChild(el("p", "lb-wait", "الصورة مش موجودة."));
      return;
    }
    url = rec.url;
    const img = document.createElement("img");
    img.src = url;
    img.alt = `صورة فاتورة ${entry.note || ""}`.trim();
    body.appendChild(img);
    const r = rec.read;
    if (r?.amount != null) {
      body.appendChild(el("p", "lb-read", `قرأناها: <b>${B(r.amount)}</b>`
        + (r.merchant ? ` · ${esc(r.merchant)}` : "")
        + (r.date ? ` · ${iso(shortDate(r.date))}` : "")));
    }
  } catch (err) {
    if (!box.isConnected) return;
    body.innerHTML = "";
    body.appendChild(el("p", "lb-wait", "ما قدرنا نجيب الصورة."));
    console.error(err);
  }
}

// Firestore stamps `ts` on the server, so a row that has not been acked yet
// carries none — and that row is the newest thing in the list, by definition.
const tsOf = (e) =>
  typeof e.ts?.toMillis === "function" ? e.ts.toMillis() : Number.MAX_SAFE_INTEGER;

/** Newest day first and, inside a day, whatever was written last. */
const byNewest = (a, b) =>
  String(b.date || "").localeCompare(String(a.date || "")) || tsOf(b) - tsOf(a);

/** A day's heading in the ledger: which day it was, and what it came to. */
function daySep(day, ofDay) {
  const out = ofDay.reduce((t, e) => (e.kind === "in" ? t : t + e.amount), 0);
  const inn = ofDay.reduce((t, e) => (e.kind === "in" ? t + e.amount : t), 0);
  const sep = el("div", "dsep");
  sep.appendChild(el("span", "dsep-d", esc(dayLabel(day))));
  const sums = [];
  if (out > 0.004) sums.push(`− ${fmt(out)}`);
  if (inn > 0.004) sums.push(`+ ${fmt(inn)}`);
  sep.appendChild(el("span", "dsep-t", iso(sums.join("   "))));
  return sep;
}

function entryRow(e, item) {
  const pic = e.receiptId && e.thumb;
  const row = el("div", "erow " + e.kind + (pic ? " haspic" : ""));
  if (pic) row.appendChild(receiptPeek(e));
  row.appendChild(el("div", "enote" + (e.auto ? " auto" : ""), esc(e.note)));
  row.appendChild(el("div", "eamt", (e.kind === "in" ? "+ " : "− ") + fmt(e.amount)));
  const del = el("button", "del", "&times;");
  del.type = "button";
  del.setAttribute("aria-label", "احذف الحركة");
  del.addEventListener("click", busy(del, async () => {
    await store.deleteEntry(e, item);
    // The undo has to restore the photo too — deleteEntry leaves the receipt
    // document in place for exactly this.
    showToast(`تم حذف «${e.note || "حركة"}»`, () =>
      store.addEntry(item, {
        kind: e.kind, amount: e.amount, note: e.note, date: e.date,
        receiptId: e.receiptId || null, thumb: e.thumb || null,
      }));
  }));
  row.appendChild(del);
  // The day heading above carries the date now, so only the name is left here.
  row.appendChild(el("div", "eby", esc(nameOf(e.by))));
  return row;
}

function auditRow(a) {
  const row = el("div", "arow");
  row.appendChild(el("span", "aw", esc(a.field)));
  row.appendChild(el("span", "av", `${esc(a.from || "—")} → ${esc(a.to || "—")}`));
  row.appendChild(el("span", "am", `${esc(nameOf(a.by))} · ${esc(a.at)}`));
  return row;
}

// ── wallet (reached from the balances) ─────────────────────────────────────
function screenWallet(screen, c) {
  screen.appendChild(backBar(TABS.find((t) => t.id === view.tab)?.label, () => go(view.tab)));

  const head = el("div", "pagehead");
  head.appendChild(el("h2", null, "المحفظة"));
  head.appendChild(el("p", "sub",
    `الراتب بينزل بـ ${state.fx} ويضل مخزون. سجّل كل تصريفة بكم دفعت وكم أخذت — ` +
    "السعر بيتحسب لحاله."));
  screen.appendChild(head);

  const totals = el("div", "totals");
  totals.appendChild(tot("بالجيب", B(c.cash), c.cash < 0 ? "over" : "ok"));
  totals.appendChild(tot("محجوز بالصناديق", B(c.funds), "acc"));
  totals.appendChild(tot(`ما صرّفته`, F(c.wallet)));
  totals.appendChild(tot("معدّل الشهر", c.avgRate ? iso(rateText(c.avgRate)) : "—"));
  screen.appendChild(totals);

  const q = el("div", "quick");
  const b1 = el("button", "qbtn", "+ استلمت دخل");
  b1.type = "button";
  b1.addEventListener("click", () => { view.form = view.form === "income" ? null : "income"; render(); });
  const b2 = el("button", "qbtn primary", `+ صرّفت ${state.fx}`);
  b2.type = "button";
  b2.addEventListener("click", () => { view.form = view.form === "fx" ? null : "fx"; render(); });
  q.appendChild(b1); q.appendChild(b2);
  screen.appendChild(q);

  if (view.form === "income") screen.appendChild(incomeForm());
  if (view.form === "fx") screen.appendChild(fxForm());

  const led = el("div", "ledger");
  led.appendChild(el("h3", null,
    `حركات ${monthName(state.month)} <span>${state.income.length + state.ex.length}</span>`));

  if (!state.income.length && !state.ex.length) {
    led.appendChild(el("p", "fxempty",
      "ما في حركات بعد. سجّل الراتب أول ما يوصل، وبعدها كل تصريفة بتاريخها."));
  } else {
    for (const r of state.income) {
      const row = el("div", "fxrow",
        `<span class="flow">+ ${fmt(r.amount)} ${state.fx}</span>` +
        `<span class="at">دخل</span><span class="by">${esc(nameOf(r.by))}</span>` +
        `<span class="when">${shortDate(r.date)}</span>`);
      const d = el("button", "del", "&times;");
      d.type = "button";
      d.setAttribute("aria-label", "احذف الدخل");
      d.addEventListener("click", busy(d, () => store.deleteIncome(r)));
      row.appendChild(d);
      led.appendChild(row);
    }
    for (const r of state.ex) {
      const rr = r.from > 0 ? r.to / r.from : 0;
      const row = el("div", "fxrow",
        `<span class="flow">${fmt(r.from)} ${state.fx} → ${fmt(r.to)} ${state.base}</span>` +
        `<span class="at">@ ${rateText(rr)}</span><span class="by">${esc(nameOf(r.by))}</span>` +
        `<span class="when">${shortDate(r.date)}</span>`);
      const d = el("button", "del", "&times;");
      d.type = "button";
      d.setAttribute("aria-label", "احذف التصريف");
      d.addEventListener("click", busy(d, () => store.deleteExchange(r)));
      row.appendChild(d);
      led.appendChild(row);
    }
  }
  screen.appendChild(led);

  if (state.carryBase || state.carryFx) {
    screen.appendChild(el("p", "secnote",
      `منقول من الشهر الماضي: ${B(state.carryBase)} كاش و ${F(state.carryFx)} ما صرّفته.`));
  }
}

function numField(parent, label) {
  const fd = el("div", "field");
  fd.appendChild(el("label", null, label));
  const i = document.createElement("input");
  i.type = "number"; i.min = "0"; i.step = "any"; i.dir = "ltr";
  i.inputMode = "decimal"; i.placeholder = "0";
  i.setAttribute("aria-label", label);
  fd.appendChild(i); parent.appendChild(fd);
  return i;
}

function dateField(parent) {
  const fd = el("div", "field");
  fd.appendChild(el("label", null, "التاريخ"));
  const i = document.createElement("input");
  i.type = "date"; i.value = todayISO();
  i.setAttribute("aria-label", "التاريخ");
  fd.appendChild(i); parent.appendChild(fd);
  return i;
}

function incomeForm() {
  const f = el("div", "card");
  f.appendChild(el("h3", null, "استلمت دخل"));
  f.appendChild(el("p", "note", "بعملة الراتب. بيزيد «ما صرّفته» ولا بيلمس الكاش لحد ما تصرّف."));
  const fl = el("div", "fields");
  const iA = numField(fl, `المبلغ (${state.fx})`);
  const iD = dateField(fl);
  f.appendChild(fl);

  const acts = el("div", "form-actions");
  const sb = el("button", "btn primary", "سجّل");
  sb.type = "button";
  const commit = async () => {
    const v = parseFloat(iA.value);
    if (!(isFinite(v) && v > 0)) return iA.focus();
    sb.disabled = true;
    try { await store.addIncome(v, iD.value); view.form = null; render(); }
    catch (err) { sb.disabled = false; alertErr(err); }
  };
  sb.addEventListener("click", commit);
  iA.addEventListener("keydown", (e) => { if (e.key === "Enter") commit(); });
  const cb = el("button", "btn", "إلغاء");
  cb.type = "button";
  cb.addEventListener("click", () => { view.form = null; render(); });
  acts.appendChild(sb); acts.appendChild(cb);
  f.appendChild(acts);
  setTimeout(() => iA.focus(), 0);
  return f;
}

function fxForm() {
  const f = el("div", "card");
  f.appendChild(el("h3", null, "صرّفت عند الصرّاف"));
  f.appendChild(el("p", "note", "سجّل اللي صار فعلاً: كم دفعت وكم أخذت. السعر بيتحسب لحاله."));
  const fl = el("div", "fields");
  const iF = numField(fl, `دفعت (${state.fx})`);
  const iT = numField(fl, `أخذت (${state.base})`);
  const iD = dateField(fl);
  const out = el("span", "rate-out", "السعر —");
  fl.appendChild(out);
  f.appendChild(fl);

  const live = () => {
    const a = parseFloat(iF.value), b = parseFloat(iT.value);
    out.textContent = isFinite(a) && a > 0 && isFinite(b) && b > 0
      ? `السعر ${(b / a).toFixed(3)}` : "السعر —";
  };
  iF.addEventListener("input", live);
  iT.addEventListener("input", live);

  const acts = el("div", "form-actions");
  const sb = el("button", "btn primary", "سجّل");
  sb.type = "button";
  const commit = async () => {
    const a = parseFloat(iF.value), b = parseFloat(iT.value);
    if (!(isFinite(a) && a > 0)) return iF.focus();
    if (!(isFinite(b) && b > 0)) return iT.focus();
    sb.disabled = true;
    try { await store.addExchange(a, b, iD.value); view.form = null; render(); }
    catch (err) { sb.disabled = false; alertErr(err); }
  };
  sb.addEventListener("click", commit);
  iT.addEventListener("keydown", (e) => { if (e.key === "Enter") commit(); });
  const cb = el("button", "btn", "إلغاء");
  cb.type = "button";
  cb.addEventListener("click", () => { view.form = null; render(); });
  acts.appendChild(sb); acts.appendChild(cb);
  f.appendChild(acts);
  setTimeout(() => iF.focus(), 0);
  return f;
}

// ── forecast ───────────────────────────────────────────────────────────────
function screenStats(screen) {
  const head = el("div", "pagehead");
  head.appendChild(el("h2", null, "وضع الشهر"));
  screen.appendChild(head);
  screen.appendChild(dailySection());

  if (!state.items.length) {
    screen.appendChild(el("p", "secnote", "زيد بنودك أول، وبعدها بتشوف التوقّع هون."));
    return;
  }

  const f = forecast(liveState());

  // ── days left ──
  const days = el("div", "card");
  const dRow = el("div", "daysrow");
  dRow.appendChild(el("div", "days-big",
    f.daysLeft > 0 ? `${N(f.daysLeft)} يوم` : "آخر يوم"));
  dRow.appendChild(el("div", "days-sub",
    `باقي من ${monthName(state.month)} · مرّ ${iso(`${f.dayOfMonth}/${f.daysInMonth}`)}`));
  days.appendChild(dRow);
  const track = el("div", "progress", "<span></span>");
  track.firstChild.style.width = (f.monthProgress * 100).toFixed(1) + "%";
  days.appendChild(track);
  screen.appendChild(days);

  // ── the verdict ──
  const over = f.projected < -0.5;
  const tight = !over && f.projected < f.owe * 0.05;
  const verdict = el("div", "verdict " + (over ? "bad" : tight ? "tight" : "good"));
  verdict.appendChild(el("div", "verdict-k",
    over ? "متوقّع عجز" : tight ? "مضبوطة بالظبط" : "متوقّع فائض"));
  verdict.appendChild(el("div", "verdict-v", B(Math.abs(f.projected))));
  verdict.appendChild(el("p", "verdict-s",
    over
      ? "اللي عندك ما بيكفّي الباقي عليك هذا الشهر. قلّل من بند، أو أجّل تحويش، أو زيد دخل."
      : tight
        ? "اللي عندك بيغطّي الباقي عليك بالظبط — بلا هامش."
        : "بعد ما تغطّي كل الباقي عليك هذا الشهر."));
  screen.appendChild(verdict);

  // ── the arithmetic, shown openly ──
  const calc = el("div", "card");
  calc.appendChild(el("h3", null, "كيف طلع الرقم"));
  const rows = el("div", "calc");
  const row = (k, v, cls) => {
    const r = el("div", "calc-row" + (cls ? " " + cls : ""));
    r.appendChild(el("span", null, k));
    r.appendChild(el("span", "calc-v", v));
    rows.appendChild(r);
  };
  row("رصيدي بالجيب", B(f.cash));
  row(f.rateKnown
    ? `الدولار اللي ما صرّفته · بسعر ${iso(rateText(f.rate))}`
    : "الدولار اللي ما صرّفته",
    f.rateKnown ? iso(`+ ${fmt(f.fxAsBase, 0)} ${state.base}`) : "—");
  row("باقي عليّ هذا الشهر", `− ${B(f.owe)}`);
  row(over ? "العجز المتوقّع" : "الفائض المتوقّع",
    (f.projected < 0 ? "− " : "") + B(Math.abs(f.projected)),
    "total " + (over ? "bad" : "good"));
  calc.appendChild(rows);

  if (!f.rateKnown && f.wallet > 0.5) {
    calc.appendChild(el("p", "note",
      `عندك ${F(f.wallet)} ما صرّفتهم، بس ما في سعر صرف مسجّل بعد — ` +
      "فما حسبناهم. سجّل أول تصريفة وبيدخلوا بالحساب."));
  }
  screen.appendChild(calc);

  // ── variable-spending pace ──
  if (f.varPlanned > 0) {
    const pace = el("div", "card");
    pace.appendChild(el("h3", null, "وتيرة المصروف المتغير"));
    pace.appendChild(el("p", "note",
      `صرفت ${B(f.varSpent)} من ${B(f.varPlanned)} خلال ${N(f.daysElapsed)} يوم ` +
      `— يعني ${iso(fmt(f.varPerDay, 0) + " " + state.base)} باليوم.`));

    const bar = el("div", "progress" + (f.varSpent > f.varPlanned ? " over" : ""), "<span></span>");
    bar.firstChild.style.width =
      Math.min(100, (f.varSpent / f.varPlanned) * 100).toFixed(1) + "%";
    pace.appendChild(bar);

    const willOver = f.varOver > 0.5;
    const v = el("div", "pace-verdict " + (willOver ? "bad" : "good"));
    v.textContent = willOver
      ? `بهالوتيرة رح توصل ${fmt(f.varProjected, 0)} آخر الشهر — تجاوز ${fmt(f.varOver, 0)} ${state.base}`
      : `بهالوتيرة رح توصل ${fmt(f.varProjected, 0)} آخر الشهر — ضمن الميزانية`;
    pace.appendChild(v);

    if (f.daysLeft > 0) {
      pace.appendChild(el("p", "note",
        f.varLeft > 0.5
          ? `عشان تضل ضمن الميزانية: ${iso(fmt(f.perDayLeft, 0) + " " + state.base)} باليوم للـ ${N(f.daysLeft)} يوم الباقية.`
          : "خلصت ميزانية المصروف المتغير لهذا الشهر."));
    }
    screen.appendChild(pace);
  }

  // ── what is still unpaid ──
  const pending = liveItems()
    .filter((it) => leftOf(state.entries, it) > 0.5)
    .sort((a, b) => leftOf(state.entries, b) - leftOf(state.entries, a))
    .slice(0, 6);
  if (pending.length) {
    const led = el("div", "ledger");
    led.appendChild(el("h3", null, `أكبر اللي باقي عليك <span>${pending.length}</span>`));
    for (const it of pending) {
      const G = GROUP[it.type];
      const r = el("div", "fxrow");
      r.appendChild(el("span", "flow", fmt(leftOf(state.entries, it)) + " " + state.base));
      r.appendChild(el("span", null, esc(it.name || "بند بلا اسم")));
      r.appendChild(el("span", "by", G.title));
      led.appendChild(r);
    }
    screen.appendChild(led);
  }

  screen.appendChild(el("p", "foot",
    "التوقّع بيحسب الدولار اللي ما صرّفته بسعر آخر تصريفة — فإذا تغيّر السعر بيتغيّر الرقم. " +
    "ووتيرة المصروف مبنية على متوسط اللي صرفته لليوم."));
}

const spendingNumber = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function spendingAmount(value, base) {
  const number = spendingNumber.format(value);
  return base === "ILS" ? `${iso(number)} شيكل` : iso(`${number} ${base}`);
}

function dailySection() {
  const now = new Date();
  const current = monthKey(now);
  const months = spendingMonths(state, now);
  const section = el("section", "card spending");
  const header = el("div", "spending-header");
  header.appendChild(el("h3", null, "المصروف اليومي"));

  const picker = el("select", "spending-month");
  picker.setAttribute("aria-label", "شهر المصروف");
  for (const month of Array.from(months.keys()).sort().reverse()) {
    const option = el("option");
    option.value = month;
    option.textContent = monthName(month);
    picker.appendChild(option);
  }
  picker.value = months.has(view.statsMonth) ? view.statsMonth : current;
  header.appendChild(picker);
  section.appendChild(header);

  const body = el("div");
  section.appendChild(body);
  const showMonth = () => {
    const month = picker.value;
    const { base, currencies } = months.get(month);
    const reports = currencies.size ? Array.from(currencies) : [[base, []]];
    body.replaceChildren(...reports.map(([currency, entries], index) =>
      dailyChart(month, currency, entries, now, index)));
  };
  picker.addEventListener("change", () => {
    view.statsMonth = picker.value;
    view.statsDays.clear();
    showMonth();
  });
  showMonth();
  return section;
}

function dailyChart(month, base, entries, now, index) {
  const report = spendingByDay({ month, entries }, now);
  const amount = (value) => spendingAmount(value, base);
  const part = el("div", "spending-report");
  const totals = el("div", "spending-totals");
  const total = el("div");
  total.append(el("span", "spending-label", "مجموع المصروف"),
    el("strong", "spending-total", esc(amount(report.total))));
  const avg = el("div");
  avg.append(el("span", "spending-label", "متوسط اليوم"),
    el("strong", null, esc(amount(report.avg))));
  totals.append(total, avg);
  part.appendChild(totals);

  const chart = el("div", "spending-chart");
  const axis = el("div", "spending-axis");
  axis.setAttribute("aria-hidden", "true");
  for (const tick of [report.max, report.max / 2, 0]) {
    axis.appendChild(el("span", null, report.max ? spendingNumber.format(tick) : ""));
  }
  const scroller = el("div", "spending-scroll");
  const bars = el("div", "spending-bars");
  bars.style.setProperty("--day-count", report.series.length);
  bars.setAttribute("role", "group");
  bars.setAttribute("aria-label", `أيام ${monthName(month)}`);
  const details = el("div", "spending-details");
  details.id = `spending-details-${index}`;
  details.setAttribute("aria-live", "polite");

  const selectedDay = report.series.find((day) => day.date === view.statsDays.get(base))
    || report.days[0] || report.series.at(-1);
  let selectedButton;
  for (const day of report.series) {
    const button = el("button", "spending-day");
    button.type = "button";
    button.title = `${dayLabel(day.date, now)} · ${amount(day.total)}`;
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-controls", details.id);
    button.setAttribute("aria-pressed", String(day === selectedDay));
    if (day.isToday) button.setAttribute("aria-current", "date");
    if (day === selectedDay) selectedButton = button;

    const plot = el("span", "spending-plot");
    const bar = el("span", "spending-bar" + (day.total ? "" : " zero"));
    bar.style.height = `${report.max > 0 ? (day.total / report.max) * 100 : 0}%`;
    plot.appendChild(bar);
    button.append(plot, el("span", "spending-date", String(day.day)));
    button.addEventListener("click", () => {
      selectedButton?.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-pressed", "true");
      selectedButton = button;
      view.statsDays.set(base, day.date);
      showDay(details, day, amount, now);
    });
    bars.appendChild(button);
  }
  scroller.appendChild(bars);
  chart.append(axis, scroller);
  part.append(chart, details);
  showDay(details, selectedDay, amount, now);
  requestAnimationFrame(() => {
    if (!selectedButton?.isConnected) return;
    const right = selectedButton.offsetLeft + selectedButton.offsetWidth;
    if (right > scroller.clientWidth) scroller.scrollLeft = right - scroller.clientWidth;
  });
  return part;
}

function showDay(details, day, amount, now) {
  const heading = el("div", "spending-details-heading");
  heading.append(el("h4", null, `تفاصيل ${esc(dayLabel(day.date, now))}`),
    el("strong", null, esc(amount(day.total))));
  details.replaceChildren(heading);
  if (!day.entries.length) {
    details.appendChild(el("p", "note", "ما في مصروف مسجّل بهاليوم."));
    return;
  }

  const categories = new Map();
  for (const entry of day.entries) {
    const key = `${entry.categoryType}:${entry.category}`;
    if (!categories.has(key)) categories.set(key, { name: entry.category, total: 0, entries: [] });
    const category = categories.get(key);
    category.total += entry.amount;
    category.entries.push(entry);
  }
  for (const category of Array.from(categories.values()).sort((a, b) => b.total - a.total)) {
    const group = el("div", "spending-category");
    const title = el("div", "spending-category-heading");
    title.append(el("h5", null, esc(category.name)), el("strong", null, esc(amount(category.total))));
    const list = el("ul", "spending-entries");
    for (const entry of category.entries) {
      const row = el("li", "spending-entry");
      const text = el("div");
      text.appendChild(el("span", null, esc(entry.note || "مصروف")));
      const by = entry.recordedBy ?? (entry.by ? nameOf(entry.by) : "");
      if (by) text.appendChild(el("small", null, esc(by)));
      row.append(text, el("span", null, esc(amount(entry.amount))));
      list.appendChild(row);
    }
    group.append(title, list);
    details.appendChild(group);
  }
}

// ── history ────────────────────────────────────────────────────────────────
function screenHistory(screen) {
  const head = el("div", "pagehead");
  head.appendChild(el("h2", null, "السجل"));
  screen.appendChild(head);

  if (!state.history.length) {
    screen.appendChild(el("p", "secnote",
      "ما في أشهر مؤرشفة بعد. آخر الشهر اقفله من تاب الإعدادات — وبيتخزّن هون بكل " +
      "حركاته وتفاصيله ومين سجّل كل شي."));
  } else {
    let tf = 0, tb = 0;
    for (const h of state.history) { tf += h.exFrom || 0; tb += h.exTo || 0; }
    if (tf > 0) {
      screen.appendChild(el("p", "secnote",
        `معدّلك الفعلي على ${N(state.history.length)} شهر: ${iso(rateText(tb / tf))} · ` +
        `صرّفت ${F(tf)} وأخذت ${B(tb)}.`));
    }
    state.history.forEach((h) => screen.appendChild(histCard(h)));
  }

  if (state.audit.length) {
    const at = el("div", "ledger");
    at.appendChild(el("h3", null,
      `تعديلات ${monthName(state.month)} <span>${state.audit.length}</span>`));
    state.audit.slice(0, 40).forEach((a) => {
      const r = auditRow(a);
      r.insertBefore(el("span", "aw", esc(a.what) + " ·"), r.firstChild);
      at.appendChild(r);
    });
    screen.appendChild(at);
  }
}

function histCard(h) {
  const bs = h.base || state.base, fs = h.fx || state.fx;
  const d = el("details", "hcard");
  d.appendChild(el("summary", null, monthName(h.month) +
    `<span class="hsum">${fmt(h.duePaid + h.varSpent)} ${bs}` +
    (h.avgRate ? ` · @${rateText(h.avgRate)}` : "") + "</span>"));

  const body = el("div", "hbody");
  const line = (k, v, cls) =>
    body.appendChild(el("div", "hline" + (cls ? " " + cls : ""),
      `<span>${k}</span><span class="hval">${v}</span>`));

  line("الدخل", iso(`${fmt(h.incomeFx)} ${fs}`));
  line("صرّفت", iso(`${fmt(h.exFrom)} ${fs} → ${fmt(h.exTo)} ${bs}`));
  if (h.avgRate) line("معدّل الصرف", iso(rateText(h.avgRate)));
  line("التزامات دفعتها", iso(`${fmt(h.duePaid)} / ${fmt(h.duePlanned)} ${bs}`),
    h.duePaid + 0.5 < h.duePlanned ? "bad" : "good");
  line("مصروف متغير", iso(`${fmt(h.varSpent)} / ${fmt(h.varPlanned)} ${bs}`),
    h.varSpent > h.varPlanned ? "bad" : "good");
  line("حوّشت", iso(`${fmt(h.saveStashed)} ${bs}`), "good");
  if (h.saveUsed > 0.5) line("سحبت من الصناديق", iso(`${fmt(h.saveUsed)} ${bs}`));
  line("رصيد الصناديق", iso(`${fmt(h.funds)} ${bs}`));
  line("كاش انتقل", iso(`${fmt(h.cash)} ${bs}`), h.cash < 0 ? "bad" : "good");
  line("ما صرّفته وانتقل", iso(`${fmt(h.wallet)} ${fs}`));

  for (const s of h.items || []) {
    if (!s.entries?.length) continue;
    const sub = el("div", "hsub");
    sub.appendChild(el("h4", null, `${esc(s.name || "بند بلا اسم")} — ` +
      (s.type === "save"
        ? `رصيد ${iso(`${fmt(s.bal)} ${bs}`)}`
        : iso(`${fmt(s.out)} / ${fmt(s.planned)} ${bs}`))));
    s.entries.slice()
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .forEach((e) => {
        sub.appendChild(el("div", "hent " + e.kind,
          `<span class="t">${esc(e.note)}</span>` +
          `<span class="m">${esc(e.by || "")} · ${shortDate(e.date)}</span>` +
          `<span class="a">${e.kind === "in" ? "+ " : "− "}${fmt(e.amount)}</span>`));
      });
    body.appendChild(sub);
  }

  if (h.audit?.length) {
    const sub = el("div", "hsub");
    sub.appendChild(el("h4", null, `سجل التعديلات (${h.audit.length})`));
    h.audit.slice(0, 30).forEach((a) => {
      sub.appendChild(el("div", "hent",
        `<span class="t">${esc(a.what)} · ${esc(a.field)}</span>` +
        `<span class="m">${esc(a.by)} · ${esc(a.at)}</span>` +
        `<span class="a">${esc(a.from || "—")} → ${esc(a.to || "—")}</span>`));
    });
    body.appendChild(sub);
  }

  d.appendChild(body);
  return d;
}

// ── settings ───────────────────────────────────────────────────────────────
function screenSettings(screen) {
  const head = el("div", "pagehead");
  head.appendChild(el("h2", null, "الإعدادات"));
  screen.appendChild(head);

  // appearance
  const pa = el("div", "panel");
  pa.appendChild(el("h3", null, "المظهر"));
  pa.appendChild(el("p", null, "«تلقائي» بيتبع إعداد جوالك بين الفاتح والداكن."));
  const seg = el("div", "seg");
  const current = theme.stored();
  for (const [mode, label] of [["system", "تلقائي"], ["light", "فاتح"], ["dark", "داكن"]]) {
    const b = el("button", null, label);
    b.type = "button";
    b.setAttribute("aria-pressed", current === mode ? "true" : "false");
    b.addEventListener("click", () => {
      theme.set(mode);
      render();
    });
    seg.appendChild(b);
  }
  pa.appendChild(seg);
  screen.appendChild(pa);

  // account
  const pm = el("div", "panel");
  pm.appendChild(el("h3", null, "حسابك"));
  pm.appendChild(el("p", null,
    "كل حركة وكل تعديل بينتسب لحسابك تلقائياً — ما حد يقدر يسجّل باسمك، " +
    "وسجل التعديلات ما بينمحي ولا بينعدّل."));
  const mrow = el("div", "mrow");
  const iMe = document.createElement("input");
  iMe.type = "text"; iMe.maxLength = 24; iMe.value = meName();
  iMe.setAttribute("aria-label", "اسمك الظاهر");
  iMe.addEventListener("blur", () => {
    if (iMe.value.trim() && iMe.value !== meName()) store.renameMe(iMe.value).catch(alertErr);
  });
  mrow.appendChild(iMe);
  pm.appendChild(mrow);
  const so = el("button", "btn", "تسجيل خروج");
  so.type = "button";
  so.addEventListener("click", () => signOutNow());
  const acts0 = el("div", "panel-actions");
  acts0.appendChild(so);
  pm.appendChild(acts0);
  screen.appendChild(pm);

  screen.appendChild(membersPanel());

  const vp = voicePanel();
  if (vp) screen.appendChild(vp);

  // currencies
  const pc = el("div", "panel");
  pc.appendChild(el("h3", null, "العملات"));
  pc.appendChild(el("p", null,
    "عملة المصاريف هي اللي بتصرف فيها كل شي وفيها بتظهر كل المجاميع. " +
    "عملة الراتب هي اللي بتستلم فيها وبتصرّفها على دفعات."));
  const fl = el("div", "fields");
  for (const [label, key, fallback] of [
    ["عملة المصاريف", "base", "ILS"],
    ["عملة الراتب", "fx", "USD"],
  ]) {
    const fd = el("div", "field");
    fd.appendChild(el("label", null, label));
    const i = document.createElement("input");
    i.type = "text"; i.maxLength = 5; i.className = "ltr"; i.value = state[key];
    i.setAttribute("aria-label", label);
    i.addEventListener("blur", () => {
      const v = i.value.toUpperCase().replace(/\s/g, "").slice(0, 5) || fallback;
      if (v !== state[key]) store.setCurrency(key, v).catch(alertErr);
      else i.value = state[key];
    });
    fd.appendChild(i); fl.appendChild(fd);
  }
  pc.appendChild(fl);
  screen.appendChild(pc);

  // legacy import
  const pb = el("div", "panel");
  pb.appendChild(el("h3", null, "استيراد من النسخة القديمة"));
  pb.appendChild(el("p", null,
    "إذا عندك بيانات من النسخة اللي كانت تخزّن على المتصفح، الصق ناتج «نسخ البيانات» " +
    "هون لتنقل الأسماء والقيم. الحركات والسجل ما بتنتقل — بتبدأ شهر نضيف."));
  const ta = document.createElement("textarea");
  ta.className = "paste"; ta.rows = 4; ta.placeholder = "الصق البيانات هون…";
  ta.setAttribute("aria-label", "الصق البيانات");
  pb.appendChild(ta);
  const msg = el("p", "msg" + (view.msg ? " " + view.msg.cls : ""), view.msg?.text || "");
  const ia = el("div", "panel-actions");
  const ib = el("button", "btn", "استورد البنود");
  ib.type = "button";
  ib.addEventListener("click", async () => {
    if (!ta.value.trim()) {
      msg.className = "msg bad"; msg.textContent = "الصق البيانات بالمربّع أول."; return;
    }
    if (state.items.length && !confirm("بتستبدل بنودك الحالية. متأكد؟")) return;
    ib.disabled = true;
    try {
      const n = await store.importLegacy(ta.value);
      view.msg = { cls: "good", text: `تم استيراد ${n} بند.` };
      go("home");
    } catch (err) {
      ib.disabled = false;
      msg.className = "msg bad";
      msg.textContent = err?.message || "النص مش صالح.";
    }
  });
  ia.appendChild(ib);
  pb.appendChild(ia);
  pb.appendChild(msg);
  screen.appendChild(pb);

  // month
  const pmo = el("div", "panel");
  pmo.appendChild(el("h3", null, "الشهر"));
  pmo.appendChild(el("p", null,
    `الشهر المفتوح: ${monthName(state.month)}. الإقفال بيأرشف كل حركة وتعديل بالسجل، ` +
    "وبينقل للشهر الجديد الكاش الباقي والدولار اللي ما صرّفته وأرصدة الصناديق المتراكمة. " +
    "أسماء البنود وقيمها بتبقى زي ما هي."));
  const acts = el("div", "panel-actions");
  const cm = el("button", "btn primary", "إقفال الشهر وبدء الجديد");
  cm.type = "button";
  cm.addEventListener("click", () => doCloseMonth(cm));
  acts.appendChild(cm);
  pmo.appendChild(acts);
  screen.appendChild(pmo);

  screen.appendChild(el("p", "foot",
    "البيانات محفوظة بحسابك ومتزامنة بينك وبين زوجتك. بتشتغل أوفلاين كمان — " +
    "اللي تسجّله بدون نت بينبعت لحاله أول ما يرجع."));
}

/**
 * Offline dictation. Only shown when the browser can actually do it — on
 * anything else the audio has to reach a server and there is nothing to offer.
 */
function voicePanel() {
  if (!voice.supported()) return null;
  if (!voice.offlineReady() && !voice.offlineInstallable()) return null;

  const p = el("div", "panel");
  p.appendChild(el("h3", null, "الكتابة بالصوت بدون إنترنت"));

  if (voice.offlineReady()) {
    p.appendChild(el("p", null,
      "العربي محمّل على الجهاز. التسجيل بيشتغل بدون نت، وصوتك ما بيطلع من الجوال."));
    return p;
  }

  p.appendChild(el("p", null,
    "عادةً صوتك بينبعت لسيرفرات المتصفح عشان يتحوّل لنص — يعني بدّه إنترنت. " +
    "حمّل العربي مرة وحدة وبيصير التحويل على الجوال نفسه: بيشتغل أوفلاين، وأسرع، " +
    "وما بيطلع صوتك من الجهاز."));

  const msg = el("p", "msg");
  const acts = el("div", "panel-actions");
  const b = el("button", "btn primary", "حمّل العربي على الجهاز");
  b.type = "button";
  b.addEventListener("click", async () => {
    b.disabled = true;
    b.textContent = "جاري التحميل…";
    msg.className = "msg";
    msg.textContent = "ممكن تاخد شوي حسب سرعة النت.";
    try {
      // Must run inside the tap: the browser rejects the download otherwise.
      const ok = await voice.installOffline();
      if (ok) { showToast("تم — الكتابة بالصوت صارت تشتغل بدون نت."); return render(); }
      b.disabled = false;
      b.textContent = "حمّل العربي على الجهاز";
      msg.className = "msg bad";
      msg.textContent = "ما زبط التحميل. تأكد من النت وجرّب كمان مرة.";
    } catch (err) {
      b.disabled = false;
      b.textContent = "حمّل العربي على الجهاز";
      msg.className = "msg bad";
      msg.textContent = err?.name === "NotAllowedError"
        ? "المتصفح رفض التحميل. جرّب من تبويب عادي مش من نافذة خاصة."
        : "ما زبط التحميل — جرّب كمان مرة.";
    }
  });
  acts.appendChild(b);
  p.appendChild(acts);
  p.appendChild(msg);
  return p;
}

/** Invite list — the household's own invitedEmails, not a build constant. */
function membersPanel() {
  const p = el("div", "panel");
  p.appendChild(el("h3", null, "مين يقدر يستخدم الميزانية"));
  p.appendChild(el("p", null,
    "ادعُ أي حساب Google بإيميله. أول ما يسجّل دخوله بيصير عضو، وبيقدر يشوف ويعدّل " +
    "كل شي — وكل حركة بتنتسب لاسمه."));

  const myEmail = state.members.find((m) => m.uid === uid())?.email || "";

  for (const email of state.invitedEmails) {
    const member = state.members.find((m) => (m.email || "").toLowerCase() === email);
    const row = el("div", "mrow invite");
    const info = el("div", "invite-info");
    info.appendChild(el("div", "invite-mail", esc(email)));
    info.appendChild(el("div", "invite-state" + (member ? " joined" : ""),
      member
        ? `انضم باسم ${esc(member.name)}${email === myEmail ? " — أنت" : ""}`
        : "مدعو · لسا ما سجّل دخول"));
    row.appendChild(info);

    if (state.invitedEmails.length > 1) {
      const rm = el("button", "del", "&times;");
      rm.type = "button";
      rm.setAttribute("aria-label", `اشطب الدعوة عن ${email}`);
      rm.addEventListener("click", busy(rm, async () => {
        const self = email === myEmail;
        if (!confirm(self
          ? "هذا إيميلك أنت. بتشيل نفسك من البيت ورح تنطرد فوراً. متأكد؟"
          : `تشيل ${email} من البيت؟ رح يفقد الوصول مباشرة.`)) return;
        await store.revokeEmail(email);
        showToast(self ? "شلت نفسك من البيت" : `تمت إزالة ${email}`);
      }));
      row.appendChild(rm);
    }
    p.appendChild(row);
  }

  const fl = el("div", "fields");
  const fd = el("div", "field grow");
  fd.appendChild(el("label", null, "ادعُ إيميل"));
  const iEmail = document.createElement("input");
  iEmail.type = "email";
  iEmail.className = "wide ltr";
  iEmail.placeholder = "name@gmail.com";
  iEmail.setAttribute("aria-label", "إيميل الدعوة");
  fd.appendChild(iEmail);
  fl.appendChild(fd);
  p.appendChild(fl);

  const msg = el("p", "msg");
  const acts = el("div", "panel-actions");
  const add = el("button", "btn primary", "ادعُ");
  add.type = "button";
  const invite = async () => {
    add.disabled = true;
    try {
      await store.inviteEmail(iEmail.value);
      iEmail.value = "";
      msg.className = "msg good";
      msg.textContent = "تمت الدعوة. خلّيه يفتح الرابط ويسجّل دخول بـ Google.";
    } catch (err) {
      msg.className = "msg bad";
      msg.textContent = err?.code === "permission-denied"
        ? "ما عندك صلاحية تعدّل قائمة الدعوات."
        : err?.message || "ما زبطت الدعوة.";
    }
    add.disabled = false;
  };
  add.addEventListener("click", invite);
  iEmail.addEventListener("keydown", (e) => { if (e.key === "Enter") invite(); });
  acts.appendChild(add);
  p.appendChild(acts);
  p.appendChild(msg);
  return p;
}

async function doCloseMonth(btn) {
  const c = compute(state);
  const msg = `إقفال ${monthName(state.month)}؟\n\n` +
    `دخل: ${fmt(c.incomeFx)} ${state.fx}\n` +
    `صرّفت: ${fmt(c.exFrom)} ${state.fx} → ${fmt(c.exTo)} ${state.base}` +
    (c.avgRate ? `  (معدّل ${rateText(c.avgRate)})` : "") + "\n" +
    `صرفت: ${fmt(c.duePaid + c.varSpent + c.saveUsed)} ${state.base}\n` +
    `حوّشت: ${fmt(c.saveStashed)} ${state.base}\n\n` +
    `بينتقل للشهر الجديد: ${fmt(c.cashTotal)} ${state.base} كاش، ` +
    `${fmt(c.wallet)} ${state.fx} ما صرّفته، وأرصدة الصناديق ${fmt(c.funds)} ${state.base}.`;
  if (!confirm(msg)) return;
  if (btn) { btn.disabled = true; btn.textContent = "جاري الإقفال…"; }
  try { await store.closeMonth(); go("hist"); }
  catch (err) {
    if (btn) { btn.disabled = false; btn.textContent = "إقفال الشهر وبدء الجديد"; }
    alertErr(err);
  }
}

// ── small helpers ──────────────────────────────────────────────────────────
/** Disable a button while its async action runs, so a double tap can't double-write. */
function busy(btn, fn) {
  return async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try { await fn(); } catch (err) { alertErr(err); }
    btn.disabled = false;
  };
}

let toastTimer = null;

/** @param undo optional async fn; when given, an undo button is offered. */
function showToast(message, undo) {
  const t = $("toast");
  $("toastText").textContent = message;
  const btn = $("undoBtn");
  btn.hidden = !undo;
  btn.onclick = undo
    ? async () => {
        t.hidden = true;
        clearTimeout(toastTimer);
        try { await undo(); } catch (err) { alertErr(err); }
      }
    : null;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 7000 : 5000);
}

function alertErr(err) {
  console.error(err);
  showToast(
    err?.code === "permission-denied"
      ? "ما عندك صلاحية لهذا التعديل."
      : err?.message || "صار خطأ — جرّب كمان مرة.",
  );
}

export function init() {
  theme.apply();
  theme.watch(() => render());

  // Probe once for an on-device language pack, then repaint if settings is
  // already open so its offline card appears without a manual refresh.
  voice.prepare().then(() => { if (view.tab === "set" && uid()) render(); });

  // The back bar sticks just below the header, whose height changes when the
  // balances show or hide — so publish the live height instead of guessing.
  const topbar = document.querySelector(".topbar");
  if (topbar) {
    const publish = () => document.documentElement.style
      .setProperty("--topbar-h", `${Math.round(topbar.offsetHeight)}px`);
    if (typeof ResizeObserver === "function") new ResizeObserver(publish).observe(topbar);
    else window.addEventListener("resize", publish);
    publish();
  }

  $("stripBtn").addEventListener("click", () => { openWallet(); view.form = "fx"; render(); });
  $("balCash").addEventListener("click", openWallet);
  $("balFx").addEventListener("click", openWallet);

  $("themeBtn").addEventListener("click", () => {
    // Cycle through the three modes from whatever is set now.
    const order = ["system", "light", "dark"];
    const next = order[(order.indexOf(theme.stored()) + 1) % order.length];
    theme.set(next);
    showToast(`المظهر: ${{ system: "تلقائي", light: "فاتح", dark: "داكن" }[next]}`);
    render();
  });
}
