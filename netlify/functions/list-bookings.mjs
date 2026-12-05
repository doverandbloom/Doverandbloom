/* ==========================================================
   GET /.netlify/functions/list-bookings?from=2027-06-01   (upcoming)
   GET /.netlify/functions/list-bookings?date=2027-06-19   (one day)
   GET /.netlify/functions/list-bookings?q=smith           (search all)
   Staff only, for staff-bookings.html. Uses the same staff password
   as the waiver page: WAIVER_ADMIN_PASSWORD, sent in "x-admin-key".
   The records are kept by netlify/lib/bookings.js.
   ========================================================== */
import "@netlify/blobs"; // listed here so Netlify packages it with this function
import Stripe from "stripe";
import { timingSafeEqual, createHash } from "node:crypto";
import bookings from "../lib/bookings.js";

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const same = (a, b) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
const DAY = /^\d{4}-\d{2}(-\d{2})?$/;

export default async (req) => {
  const secret = process.env.WAIVER_ADMIN_PASSWORD || "";
  if (secret.length < 8) return json(503, { error: "The staff password isn't set up yet. Add WAIVER_ADMIN_PASSWORD in Netlify." });
  const key = req.headers.get("x-admin-key") || "";
  if (!key || !same(key, secret)) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return json(401, { error: "Wrong password." });
  }

  const url = new URL(req.url);
  const date = url.searchParams.get("date") || "";
  const from = url.searchParams.get("from") || "";
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  if ((date && !DAY.test(date)) || (from && !DAY.test(from))) return json(400, { error: "Bad date." });

  // bring in bookings made before the list existed (a few Stripe pages per visit until done)
  let complete = true;
  if (process.env.STRIPE_SECRET_KEY) {
    try { complete = await bookings.backfill({}, Stripe(process.env.STRIPE_SECRET_KEY), 5); }
    catch (err) { console.error("bookings backfill:", err.message); complete = false; }
  }

  let rows = await bookings.list({}, q ? {} : { date, from });
  if (q) rows = rows.filter((r) => [r.name, r.email, r.phone, ...r.items.map((i) => `${i.name} ${i.signer}`)].join(" ").toLowerCase().includes(q));
  return json(200, { count: rows.length, complete, bookings: rows });
};
