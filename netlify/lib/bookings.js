/* ==========================================================
   Attendee list: who is coming on each date, for the staff page
   staff-bookings.html.

   Every paid Stripe checkout that includes a dated booking (U-pick,
   happy hours, events, classes) or a bulk-bucket pickup is saved in
   Netlify Blobs (store "bookings"), one record per date:
     key  "<YYYY-MM-DD>/<stripe checkout session id>"
     { session, created, name, email, phone, status: "paid" | "refunded",
       newsletter, items: [{ id, name, kind, series, qty, people, date,
                             signer, minors, colors }] }

   • The Stripe webhook calls record() after payment, and refunded()
     after a full refund (the booking stays on the list, marked refunded).
   • backfill() reads older paid orders from Stripe, so bookings made
     before this list existed show up too. The staff page runs it.
   The details come from the order's metadata, written by
   create-checkout.js:  item_N   = "<id> x<qty> | <date> | signed: … | minors: …"
                        pickup_N = "<id> x<qty> | <date> | colors: …"
   ========================================================== */

const { getStore, connectLambda } = require("@netlify/blobs");
const { CATALOG } = require("../../js/catalog.js");

function store(event) {
  if (event && event.blobs) connectLambda(event);
  return getStore({ name: "bookings", consistency: "strong" });
}

const field = (parts, label) => (parts.find((p) => p.startsWith(label + ":")) || "").slice(label.length + 1).trim();

// Stripe checkout session → { "<date>": record }
function parse(session) {
  const md = session.metadata || {};
  const items = [];
  for (const [k, v] of Object.entries(md)) {
    if (!/^(item|pickup)_\d+$/.test(k)) continue;
    const parts = String(v).split(" | ");
    const m = parts[0].match(/^(\S+) x(\d+)$/);
    const date = (parts[1] || "").trim();
    if (!m || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const p = CATALOG[m[1]] || {};
    const qty = Number(m[2]);
    items.push({
      id: m[1], name: p.name || m[1], kind: p.kind || "", series: p.series || "",
      qty, people: p.kind === "pickup" ? 0 : qty * (p.spots || 1), date,
      signer: field(parts, "signed"), minors: /^yes/i.test(field(parts, "minors")), colors: field(parts, "colors"),
    });
  }
  if (!items.length) return {};
  const c = session.customer_details || {};
  const base = {
    session: session.id,
    created: new Date((session.created || Date.now() / 1000) * 1000).toISOString(),
    name: c.name || "", email: c.email || session.customer_email || "", phone: c.phone || "",
    status: "paid", newsletter: md.newsletter === "yes",
  };
  const byDate = {};
  for (const it of items) (byDate[it.date] = byDate[it.date] || { ...base, items: [] }).items.push(it);
  return byDate;
}

async function record(event, session, status = "paid") {
  if (session.payment_status !== "paid") return 0;
  const s = store(event);
  const byDate = parse(session);
  for (const [date, rec] of Object.entries(byDate)) await s.setJSON(`${date}/${session.id}`, { ...rec, status });
  return Object.keys(byDate).length;
}

async function refunded(event, session) {
  const s = store(event);
  for (const date of Object.keys(parse(session))) {
    const key = `${date}/${session.id}`;
    const rec = await s.get(key, { type: "json" });
    if (rec) await s.setJSON(key, { ...rec, status: "refunded" });
  }
}

// Read older paid orders from Stripe (a few pages per call) until all are in
async function backfill(event, stripe, maxPages = 8) {
  const s = store(event);
  const state = (await s.get("_state/backfill", { type: "json" })) || { done: false, after: null };
  for (let n = 0; !state.done && n < maxPages; n++) {
    const page = await stripe.checkout.sessions.list({
      status: "complete", limit: 100, expand: ["data.payment_intent.latest_charge"],
      ...(state.after && { starting_after: state.after }),
    });
    for (const session of page.data) {
      if (session.mode !== "payment") continue;
      const key = Object.keys(parse(session))[0];
      if (!key || (await s.get(`${key}/${session.id}`, { type: "json" }))) continue; // webhook already saved it
      const ch = session.payment_intent && session.payment_intent.latest_charge;
      await record(event, session, ch && ch.refunded ? "refunded" : "paid");
    }
    if (page.data.length) state.after = page.data[page.data.length - 1].id;
    state.done = !page.has_more;
  }
  await s.setJSON("_state/backfill", state);
  return state.done;
}

// Records for one date, a month ("2027-06"), or every date from `from` on
async function list(event, { date, from }) {
  const s = store(event);
  const { blobs } = await s.list(date ? { prefix: date } : {});
  const keys = blobs.map((b) => b.key).filter((k) => /^\d{4}-\d{2}-\d{2}\//.test(k) && (!from || k.slice(0, 10) >= from)).sort();
  const out = [];
  for (const k of keys.slice(0, 1500)) {
    const rec = await s.get(k, { type: "json" });
    if (rec) out.push({ date: k.slice(0, 10), ...rec });
  }
  return out;
}

module.exports = { parse, record, refunded, backfill, list };
