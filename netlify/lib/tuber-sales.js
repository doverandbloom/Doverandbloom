/* ==========================================================
   Best-selling dahlia tubers, for the "Best selling" sort.

   Stored in Netlify Blobs (store "sales", key "tubers"):
     { counts: { <tuber id>: tubers sold },
       seen:   { <stripe checkout session id>: 1 },   // never count an order twice
       backfill: { done: bool, after: <last session id read> } }

   • The Stripe webhook calls record() for every paid checkout.
   • ranking() is what the website asks for. The first few times it
     runs it also reads older paid orders from Stripe, a page at a
     time, so sales from before this existed are counted too.
   • Only the ORDER of varieties is ever sent to the browser, never
     how many were sold.
   ========================================================== */

const { getStore, connectLambda } = require("@netlify/blobs");
const { CATALOG } = require("../../js/catalog.js");

const TUBER_IDS = Object.keys(CATALOG).filter((id) => CATALOG[id].group === "tuber");
const BY_NAME = Object.fromEntries(TUBER_IDS.map((id) => [CATALOG[id].name, id]));
const BACKFILL_PAGE = 20; // checkout sessions read from Stripe per website request

function store(event) {
  if (event && event.blobs) connectLambda(event);
  return getStore({ name: "sales", consistency: "strong" });
}
const empty = () => ({ counts: {}, seen: {}, backfill: { done: false, after: null } });
const read = async (s) => ({ ...empty(), ...((await s.get("tubers", { type: "json" })) || {}) });

// Which tuber a Stripe line item is: the catalog id saved on the product,
// or (for orders placed before that was saved) the product name.
function tuberOf(item) {
  const prod = item.price && typeof item.price.product === "object" ? item.price.product : null;
  const id = prod && prod.metadata && prod.metadata.catalog_id;
  if (id && CATALOG[id] && CATALOG[id].group === "tuber") return id;
  const name = String(item.description || (prod && prod.name) || "").split(" · ")[0];
  return BY_NAME[name] || null;
}

async function tally(stripe, data, session) {
  if (data.seen[session.id] || session.payment_status !== "paid" || session.mode !== "payment") return false;
  data.seen[session.id] = 1;
  const items = await stripe.checkout.sessions.listLineItems(session.id, { limit: 100, expand: ["data.price.product"] });
  for (const item of items.data) {
    const id = tuberOf(item);
    if (id) data.counts[id] = (data.counts[id] || 0) + (item.quantity || 1);
  }
  return true;
}

// Webhook: a checkout just completed
async function record(event, stripe, session) {
  const s = store(event);
  const data = await read(s);
  if (await tally(stripe, data, session)) await s.setJSON("tubers", data);
}

// Website: tuber ids, best seller first (only varieties that have sold)
async function ranking(event, stripe) {
  const s = store(event);
  const data = await read(s);
  if (!data.backfill.done && stripe) {
    const page = await stripe.checkout.sessions.list({ status: "complete", limit: BACKFILL_PAGE, ...(data.backfill.after && { starting_after: data.backfill.after }) });
    for (const session of page.data) await tally(stripe, data, session);
    if (page.data.length) data.backfill.after = page.data[page.data.length - 1].id;
    data.backfill.done = !page.has_more;
    await s.setJSON("tubers", data);
  }
  return Object.entries(data.counts)
    .filter(([id, n]) => n > 0 && CATALOG[id] && !CATALOG[id].hidden)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => id);
}

module.exports = { record, ranking };
