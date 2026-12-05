/* ==========================================================
   Newsletter sign-up → Kit (kit.com)

   POST /.netlify/functions/subscribe   { email }
   Adds the email to your Kit form, so it shows up in Kit under
   Subscribers. The Kit calls and the KIT_API_KEY / KIT_FORM_ID
   settings are explained in netlify/lib/kit.js.
   The key stays on the server and is never sent to the browser.
   ========================================================== */

const { addToKit } = require("../lib/kit.js");

const json = (status, body) => ({
  statusCode: status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  let body = {};
  try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Please enter a valid email address." }); }

  // bots fill in the hidden "company" field; people never see it
  if (body.company) return json(200, { ok: true });

  try {
    await addToKit(body.email);
    return json(200, { ok: true });
  } catch (err) {
    if (err.kind === "invalid") return json(400, { error: "Please enter a valid email address." });
    console.error("subscribe:", err.message);
    if (err.kind === "config") return json(500, { error: "Sign-ups aren't connected yet. Please email andrea@doverandbloom.com to join the list." });
    return json(502, { error: "Something went wrong. Please try again, or email andrea@doverandbloom.com." });
  }
};
