/* ==========================================================
   Stripe webhook — keeps spot counts for U-pick and events accurate,
   saves each booking to the staff attendee list, counts tuber sales,
   and adds buyers who opted in to the Kit newsletter.

   Set up in Stripe Dashboard → Developers → Webhooks → Add endpoint:
     URL:    https://YOURDOMAIN/.netlify/functions/stripe-webhook
     Events: checkout.session.completed
             checkout.session.expired
             charge.refunded
   Then copy the signing secret (whsec_…) into Netlify as
     STRIPE_WEBHOOK_SECRET
   ========================================================== */

const Stripe = require("stripe");
const cap = require("../event-capacity.js");
const sales = require("../tuber-sales.js");
const bookings = require("../bookings.js");
const { addToKit } = require("../kit.js");
const { CATALOG_SETTINGS } = require("../../../js/catalog.js");

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "Method not allowed" };
  const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
  const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  const sig = event.headers["stripe-signature"];

  let evt;
  try {
    // Verifies the request really came from Stripe
    evt = stripe.webhooks.constructEvent(raw, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error("Webhook signature failed:", err.message);
    return { statusCode: 400, body: "Bad signature" };
  }

  try {
    const obj = evt.data.object;
    if (evt.type === "checkout.session.completed" || evt.type === "checkout.session.expired") {
      const wanted = cap.decode(obj.metadata?.spots);
      if (Object.keys(wanted).length) {
        if (evt.type === "checkout.session.completed") await cap.confirm(event, obj.id, wanted);
        else await cap.releaseHolds(event, obj.id, wanted);
      }
    }
    // Count tubers sold, for the "Best selling" sort (never blocks the order)
    if (evt.type === "checkout.session.completed") {
      try { await sales.record(event, stripe, obj); } catch (err) { console.error("Sales count error:", err.message); }
      // Staff attendee list (staff-bookings.html)
      try { await bookings.record(event, obj); } catch (err) { console.error("Attendee list error:", err.message); }
      // Buyer ticked "Send me farm news" in the basket → add them to the Kit newsletter
      if (obj.metadata?.newsletter === "yes" && obj.customer_details?.email) {
        const first = String(obj.customer_details.name || "").trim().split(/\s+/)[0];
        try { await addToKit(obj.customer_details.email, first); } catch (err) { console.error("Newsletter opt-in error:", err.message); }
      }
    }
    // Flower CSA: end the subscription automatically when the season ends
    if (evt.type === "checkout.session.completed" && obj.mode === "subscription" && obj.subscription) {
      const end = Math.floor(Date.parse(CATALOG_SETTINGS.csa.seasonEnd + "T23:59:00-06:00") / 1000);
      if (end > Date.now() / 1000) await stripe.subscriptions.update(obj.subscription, { cancel_at: end, proration_behavior: "none" });
    }
    if (evt.type === "charge.refunded" && obj.refunded && obj.payment_intent) {
      // Full refund → give the spots back
      const sessions = await stripe.checkout.sessions.list({ payment_intent: obj.payment_intent, limit: 1 });
      const s = sessions.data[0];
      const wanted = cap.decode(s?.metadata?.spots);
      if (s && Object.keys(wanted).length) await cap.cancel(event, s.id, wanted);
      if (s) { try { await bookings.refunded(event, s); } catch (err) { console.error("Attendee list error:", err.message); } }
    }
  } catch (err) {
    console.error("Webhook handling error:", err.message);
    return { statusCode: 500, body: "Error" }; // Stripe will retry
  }
  return { statusCode: 200, body: "ok" };
};
