import {
  collection, doc, addDoc, setDoc, updateDoc, deleteDoc, getDoc, getDocs,
  onSnapshot, query, orderBy, writeBatch, serverTimestamp, Bytes,
} from "firebase/firestore";
import { db, HOUSEHOLD_ID } from "./firebase.js";
import { auth } from "./firebase.js";
import {
  monthKey, todayISO, planned, fundBalance, autoTarget, compute, fmt, SEED,
} from "./model.js";

const H = () => doc(db, "households", HOUSEHOLD_ID);
const sub = (...path) => collection(db, "households", HOUSEHOLD_ID, ...path);

/**
 * The single object the UI renders from. It is only ever written by Firestore
 * snapshots — mutations just call Firestore and the listener echoes the change
 * back. Firestore applies writes to its local cache first, so this updates
 * immediately even with no network.
 */
export const state = {
  ready: false,
  base: "ILS",
  fx: "USD",
  month: monthKey(),
  carryBase: 0,
  carryFx: 0,
  me: null,
  members: [],
  invitedEmails: [],
  items: [],
  entries: [],
  income: [],
  ex: [],
  audit: [],
  history: [],
  pendingWrites: false,
  online: navigator.onLine,
};

export const uid = () => auth.currentUser?.uid || null;

/** For the receipt worker, which has no way to know who is asking otherwise. */
export const idToken = () => auth.currentUser?.getIdToken() || null;
export function nameOf(id) {
  if (!id) return "مجهول";
  const m = state.members.find((x) => x.uid === id);
  return m?.name || "عضو";
}
export const meName = () => nameOf(uid());

let notify = () => {};
let monthUnsubs = [];
let rootUnsubs = [];

function detach(list) {
  list.forEach((fn) => { try { fn(); } catch {} });
  list.length = 0;
}

function stamp() {
  const d = new Date();
  const p = (x) => String(x).padStart(2, "0");
  return `${todayISO(d)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ── subscriptions ──────────────────────────────────────────────────────────
function attachMonth(month) {
  detach(monthUnsubs);
  state.entries = [];
  state.income = [];
  state.ex = [];
  state.audit = [];
  const defs = [
    ["entries", "entries"],
    ["income", "income"],
    ["exchanges", "ex"],
  ];
  for (const [coll, key] of defs) {
    monthUnsubs.push(
      onSnapshot(sub("months", month, coll), (snap) => {
        state[key] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        state.pendingWrites = snap.metadata.hasPendingWrites;
        notify();
      }, reportError(coll)),
    );
  }
  monthUnsubs.push(
    onSnapshot(query(sub("months", month, "audit"), orderBy("at", "desc")), (snap) => {
      state.audit = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      notify();
    }, reportError("audit")),
  );
}

function reportError(label) {
  return (err) => {
    console.error(`فشل الاستماع لـ ${label}`, err);
    notify();
  };
}

export function start(onChange) {
  notify = onChange;
  state.me = uid();
  detach(rootUnsubs);

  window.addEventListener("online", () => { state.online = true; notify(); });
  window.addEventListener("offline", () => { state.online = false; notify(); });

  rootUnsubs.push(
    onSnapshot(H(), async (snap) => {
      const d = snap.data() || {};
      state.base = d.base || "ILS";
      state.fx = d.fx || "USD";
      state.carryBase = d.carryBase || 0;
      state.carryFx = d.carryFx || 0;
      state.invitedEmails = Array.isArray(d.invitedEmails) ? d.invitedEmails : [];

      // First run, or a month that was never initialised.
      if (!d.month) {
        await updateDoc(H(), { month: monthKey() }).catch(() => {});
        return;
      }
      if (d.month !== state.month || monthUnsubs.length === 0) {
        state.month = d.month;
        attachMonth(d.month);
      }
      state.ready = true;
      notify();
    }, reportError("household")),
  );

  rootUnsubs.push(
    onSnapshot(sub("members"), (snap) => {
      state.members = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
      notify();
    }, reportError("members")),
  );

  rootUnsubs.push(
    onSnapshot(sub("items"), (snap) => {
      state.items = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      notify();
    }, reportError("items")),
  );

  rootUnsubs.push(
    onSnapshot(query(sub("history"), orderBy("month", "desc")), (snap) => {
      state.history = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      notify();
    }, reportError("history")),
  );
}

export function stop() {
  detach(monthUnsubs);
  detach(rootUnsubs);
  state.ready = false;
}

// ── audit ──────────────────────────────────────────────────────────────────
export function logAudit(what, field, from, to, itemId = "") {
  return addDoc(sub("months", state.month, "audit"), {
    at: stamp(),
    ts: serverTimestamp(),
    by: uid(),
    what: String(what ?? ""),
    field: String(field ?? ""),
    from: String(from ?? ""),
    to: String(to ?? ""),
    itemId,
  });
}

// ── items ──────────────────────────────────────────────────────────────────
export async function addItem(type) {
  const order = state.items.reduce((m, i) => Math.max(m, i.order ?? 0), 0) + 1;
  const ref = await addDoc(sub("items"), {
    type, name: "", amount: 0, period: "monthly", acc: 0, order,
    updatedBy: uid(), updatedAt: serverTimestamp(),
  });
  await logAudit("بند جديد", "إضافة", "", type, ref.id);
  return ref.id;
}

export async function seedItems() {
  const batch = writeBatch(db);
  let order = 0;
  for (const type of ["due", "var", "save"]) {
    for (const s of SEED[type]) {
      batch.set(doc(sub("items")), {
        type, name: s.name, amount: s.amount, period: s.period || "monthly",
        acc: 0, order: order++, updatedBy: uid(), updatedAt: serverTimestamp(),
      });
    }
  }
  await batch.commit();
  await logAudit("قائمة جاهزة", "إضافة", "", `${order} بند`);
}

/** Patch an item and keep its `auto` entry in step with the new planned amount. */
export async function updateItem(item, patch, auditLabel) {
  const before = { ...item };
  await updateDoc(doc(sub("items"), item.id), {
    ...patch, updatedBy: uid(), updatedAt: serverTimestamp(),
  });

  const after = { ...item, ...patch };
  const autoEntry = state.entries.find(
    (e) => e.itemId === item.id && e.auto &&
      e.kind === (after.type === "save" ? "in" : "out"),
  );
  if (autoEntry) {
    const target = autoTarget(state.entries, after);
    if (target == null) {
      await deleteDoc(doc(sub("months", state.month, "entries"), autoEntry.id));
    } else if (Math.abs(autoEntry.amount - target) > 0.004) {
      await updateDoc(doc(sub("months", state.month, "entries"), autoEntry.id), {
        amount: target, by: autoEntry.by,
      });
    }
  }

  if (auditLabel) {
    await logAudit(auditLabel.what, auditLabel.field, auditLabel.from, auditLabel.to, item.id);
  }
  return before;
}

export async function deleteItem(item) {
  const batch = writeBatch(db);
  batch.delete(doc(sub("items"), item.id));
  for (const e of state.entries.filter((x) => x.itemId === item.id)) {
    batch.delete(doc(sub("months", state.month, "entries"), e.id));
  }
  await batch.commit();
  await logAudit(item.name || "بند", "حذف البند", "", "", item.id);
}

// ── receipt photos ─────────────────────────────────────────────────────────
// A photo gets its own document, outside `months/` and outside the entry.
//
// Outside the entry because `attachMonth` keeps a live onSnapshot on `entries`:
// an image stored in there would be re-downloaded on every unrelated change in
// the month. Outside `months/` because closeMonth() clears the month's rows,
// and the picture of the receipt has to outlive the month it was spent in.
//
// Firestore caps a document at 1MB, so src/receipt.js compresses to ~150-400KB
// first. Stored as `Bytes` rather than a base64 string — same picture, a third
// less space, and it syncs offline like any other write, which Firebase Storage
// would not.
export async function addReceipt({ blob, w, h, read }) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const ref = await addDoc(sub("receipts"), {
    image: Bytes.fromUint8Array(bytes),
    mime: blob.type || "image/jpeg",
    size: bytes.length,
    w, h,
    // What the model read, kept so you can tell a figure that was read off the
    // paper from one that was typed in.
    read: read || null,
    by: uid(), at: stamp(), ts: serverTimestamp(),
  });
  return ref.id;
}

/**
 * Fetch one photo, on demand only — never through a listener. Returns a blob
 * URL the caller is responsible for revoking.
 */
export async function getReceipt(id) {
  const snap = await getDoc(doc(sub("receipts"), id));
  if (!snap.exists()) return null;
  const d = snap.data();
  const bytes = d.image?.toUint8Array?.();
  if (!bytes) return null;
  return {
    id,
    read: d.read || null,
    by: d.by || "",
    at: d.at || "",
    url: URL.createObjectURL(new Blob([bytes], { type: d.mime || "image/jpeg" })),
  };
}

export const deleteReceipt = (id) => deleteDoc(doc(sub("receipts"), id));

// ── entries ────────────────────────────────────────────────────────────────
export async function addEntry(
  item,
  { kind, amount, note, date, auto = false, receiptId = null, thumb = null },
) {
  const ref = await addDoc(sub("months", state.month, "entries"), {
    itemId: item.id, kind, amount, note: note || (kind === "in" ? "تحويش" : "حركة"),
    date: date || todayISO(), by: uid(), auto, ts: serverTimestamp(),
    // Only written when there is a photo, so the shape of an ordinary entry —
    // and the size of the month's snapshot — is unchanged.
    ...(receiptId ? { receiptId, thumb: thumb || null } : {}),
  });
  await logAudit(
    `${item.name || "بند"} — حركة`,
    kind === "in" ? "تحويش" : "سحب/دفعة",
    "",
    `${fmt(amount)} ${state.base}${note ? " · " + note : ""}${receiptId ? " · مع صورة" : ""}`,
    item.id,
  );
  return ref.id;
}

/**
 * Delete the row. The receipt document is left alone on purpose: the toast
 * offers an undo, and an undo that silently loses the photo is worse than a
 * stray 200KB document.
 */
export async function deleteEntry(entry, item) {
  await deleteDoc(doc(sub("months", state.month, "entries"), entry.id));
  await logAudit(
    `${item?.name || "بند"} — حركة`, "حذف",
    `${fmt(entry.amount)} ${state.base}${entry.note ? " · " + entry.note : ""}`,
    "", entry.itemId,
  );
}

/** One tap: record the whole remaining planned amount, or undo that. */
export async function toggleFull(item, tickLabel) {
  const kind = item.type === "save" ? "in" : "out";
  const existing = state.entries.find(
    (e) => e.itemId === item.id && e.auto && e.kind === kind,
  );
  if (existing) {
    await deleteDoc(doc(sub("months", state.month, "entries"), existing.id));
    return logAudit(item.name || "بند", tickLabel, fmt(existing.amount), "تم التراجع", item.id);
  }
  const target = autoTarget(state.entries, item);
  if (target == null) return;
  await addDoc(sub("months", state.month, "entries"), {
    itemId: item.id, kind, amount: target,
    note: kind === "in" ? "تحويش الشهر" : "دفعة كاملة",
    date: todayISO(), by: uid(), auto: true, ts: serverTimestamp(),
  });
  return logAudit(item.name || "بند", tickLabel, "", `${fmt(target)} ${state.base}`, item.id);
}

// ── income + exchanges ─────────────────────────────────────────────────────
export async function addIncome(amount, date) {
  await addDoc(sub("months", state.month, "income"), {
    amount, date: date || todayISO(), by: uid(), ts: serverTimestamp(),
  });
  return logAudit("دخل", "إضافة", "", `${fmt(amount)} ${state.fx}`);
}
export async function deleteIncome(rec) {
  await deleteDoc(doc(sub("months", state.month, "income"), rec.id));
  return logAudit("دخل", "حذف", `${fmt(rec.amount)} ${state.fx}`, "");
}

export async function addExchange(from, to, date) {
  await addDoc(sub("months", state.month, "exchanges"), {
    from, to, date: date || todayISO(), by: uid(), ts: serverTimestamp(),
  });
  return logAudit(
    "تصريف", "إضافة", "",
    `${fmt(from)} ${state.fx} ← ${fmt(to)} ${state.base} @${(to / from).toFixed(3)}`,
  );
}
export async function deleteExchange(rec) {
  await deleteDoc(doc(sub("months", state.month, "exchanges"), rec.id));
  return logAudit(
    "تصريف", "حذف",
    `${fmt(rec.from)} ${state.fx} ← ${fmt(rec.to)} ${state.base}`, "",
  );
}

// ── settings ───────────────────────────────────────────────────────────────
export async function setCurrency(key, code) {
  const clean = String(code || "").toUpperCase().replace(/\s/g, "").slice(0, 5);
  if (!clean) return;
  await updateDoc(H(), { [key]: clean });
}

export async function renameMe(name) {
  const clean = String(name || "").slice(0, 24);
  if (!clean) return;
  await updateDoc(doc(sub("members"), uid()), { name: clean });
}

// ── who may use this household ─────────────────────────────────────────────
export class InviteError extends Error {}

export async function inviteEmail(raw) {
  const email = String(raw || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new InviteError("هذا مش إيميل صالح.");
  }
  if (state.invitedEmails.includes(email)) {
    throw new InviteError("هذا الإيميل مدعو أصلاً.");
  }
  await updateDoc(H(), { invitedEmails: [...state.invitedEmails, email] });
  await logAudit("دعوة", "إضافة", "", email);
}

/**
 * Revoking has to remove the membership *and* the invite. Deleting only the
 * membership is pointless — the app re-creates it on their next load, because
 * their email is still on the list.
 */
export async function revokeEmail(email) {
  const target = String(email || "").toLowerCase();
  const remaining = state.invitedEmails.filter((e) => e !== target);
  if (!remaining.length) {
    throw new InviteError("ما بتقدر تشيل آخر إيميل — البيت بيصير بلا أحد.");
  }
  await updateDoc(H(), { invitedEmails: remaining });

  const member = state.members.find((m) => (m.email || "").toLowerCase() === target);
  if (member) await deleteDoc(doc(sub("members"), member.uid));
  await logAudit("دعوة", "إزالة", target, "");
}

// ── closing the month ──────────────────────────────────────────────────────
/**
 * Archive the month, then roll balances forward: leftover cash, unconverted
 * salary, and each fund's accumulated balance. Names and planned amounts stay.
 */
export async function closeMonth() {
  const c = compute(state);
  const closing = state.month;
  const next = monthKey();

  const snapshotItems = state.items.map((it) => ({
    name: it.name || "",
    type: it.type,
    planned: planned(it),
    out: state.entries.filter((e) => e.itemId === it.id && e.kind === "out")
      .reduce((t, e) => t + e.amount, 0),
    inn: state.entries.filter((e) => e.itemId === it.id && e.kind === "in")
      .reduce((t, e) => t + e.amount, 0),
    bal: fundBalance(state.entries, it),
    entries: state.entries
      .filter((e) => e.itemId === it.id)
      .map((e) => ({
        kind: e.kind, amount: e.amount, note: e.note || "",
        date: e.date || "", by: nameOf(e.by),
        // Carried forward so a closed month's receipts stay reachable — the
        // entries themselves are deleted a few lines down.
        receiptId: e.receiptId || "", thumb: e.thumb || "",
      })),
  }));

  await setDoc(doc(sub("history"), closing), {
    month: closing, base: state.base, fx: state.fx,
    incomeFx: c.incomeFx, exFrom: c.exFrom, exTo: c.exTo, avgRate: c.avgRate,
    duePaid: c.duePaid, duePlanned: c.duePlanned,
    varSpent: c.varSpent, varPlanned: c.varPlanned,
    saveStashed: c.saveStashed, saveUsed: c.saveUsed,
    funds: c.funds, cash: c.cashTotal, free: c.cash, wallet: c.wallet, owe: c.owe,
    items: snapshotItems,
    income: state.income.map((r) => ({ amount: r.amount, date: r.date, by: nameOf(r.by) })),
    ex: state.ex.map((r) => ({ from: r.from, to: r.to, date: r.date, by: nameOf(r.by) })),
    audit: state.audit.slice(0, 150).map((a) => ({
      at: a.at, by: nameOf(a.by), what: a.what, field: a.field, from: a.from, to: a.to,
    })),
    closedAt: serverTimestamp(),
    closedBy: uid(),
  });

  // Carry fund balances onto the items themselves.
  await commitChunked(
    state.items
      .filter((it) => it.type === "save")
      .map((it) => ({ type: "update", ref: doc(sub("items"), it.id),
                      data: { acc: fundBalance(state.entries, it),
                              updatedBy: uid(), updatedAt: serverTimestamp() } })),
  );

  // Clear the month's movements. Audit docs are immutable by rule, so they are
  // left in place under the closed month and already copied into history.
  await commitChunked([
    ...state.entries.map((e) => ({ type: "delete", ref: doc(sub("months", closing, "entries"), e.id) })),
    ...state.income.map((r) => ({ type: "delete", ref: doc(sub("months", closing, "income"), r.id) })),
    ...state.ex.map((r) => ({ type: "delete", ref: doc(sub("months", closing, "exchanges"), r.id) })),
  ]);

  // Log before switching months, or the entry lands under the new month's audit.
  await logAudit("الشهر", "إقفال", closing, next);

  await updateDoc(H(), {
    month: next,
    carryBase: c.cashTotal,
    carryFx: c.wallet,
  });
}

/** Firestore caps a batch at 500 writes; chunk so a busy month cannot fail. */
async function commitChunked(ops, size = 400) {
  for (let i = 0; i < ops.length; i += size) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + size)) {
      if (op.type === "delete") batch.delete(op.ref);
      else batch.update(op.ref, op.data);
    }
    await batch.commit();
  }
}

// ── one-time import from the localStorage prototype ────────────────────────
export async function importLegacy(raw) {
  const d = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!d || !Array.isArray(d.items) || !d.items.length) {
    throw new Error("ما لقيت بنود بهذا النص.");
  }
  const existing = await getDocs(sub("items"));
  const batch = writeBatch(db);
  existing.docs.forEach((x) => batch.delete(x.ref));
  let order = 0;
  for (const it of d.items) {
    batch.set(doc(sub("items")), {
      type: ["due", "var", "save"].includes(it.type) ? it.type : "due",
      name: String(it.name || "").slice(0, 60),
      amount: Number(it.amount) >= 0 ? Number(it.amount) : 0,
      period: ["weekly", "yearly"].includes(it.period) ? it.period : "monthly",
      acc: 0, order: order++, updatedBy: uid(), updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
  if (d.base) await setCurrency("base", d.base);
  if (d.fx) await setCurrency("fx", d.fx);
  await logAudit("استيراد من النسخة القديمة", "البنود فقط", "", `${order} بند`);
  return order;
}
