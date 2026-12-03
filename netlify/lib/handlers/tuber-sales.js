/* GET /.netlify/functions/tuber-sales
   → { ranking: ["tuber-…", …] }  best-selling dahlia tubers first (order only, no counts) */
const Stripe = require("stripe");
const { ranking } = require("../tuber-sales.js");

exports.handler = async (event) => {
  try {
    const stripe = process.env.STRIPE_SECRET_KEY ? Stripe(process.env.STRIPE_SECRET_KEY) : null;
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
      body: JSON.stringify({ ranking: await ranking(event, stripe) }),
    };
  } catch (err) {
    console.error("tuber-sales error:", err.message);
    return { statusCode: 500, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: "Unavailable" }) };
  }
};
