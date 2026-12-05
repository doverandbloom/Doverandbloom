/* ==========================================================
   Add an email to the Dover & Bloom newsletter on Kit (kit.com).
   Used by the newsletter form (functions/subscribe.js) and by the
   Stripe webhook when a buyer ticks "Send me farm news" at checkout.

   Environment variables (Netlify → Site configuration → Env vars):
     KIT_API_KEY = your Kit API key (Kit → Settings → Developer).
                   A v4 key (starts with "kit_") or the older v3 API Key
                   both work; the v3 key uses Kit's v3 form-subscribe call.
     KIT_FORM_ID = optional. Defaults to 10191112, the Dover & Bloom
                   landing page on Kit. Set it only to use a different form.
   If the form has "Send incentive email" on (Kit's double opt-in),
   Kit emails a confirm button first.
   ========================================================== */

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const validEmail = (email) => EMAIL.test(email) && email.length <= 254;

class KitError extends Error {
  constructor(message, kind) { super(message); this.kind = kind; } // kind: "config" | "invalid" | "failed"
}

async function addToKit(rawEmail, firstName) {
  const email = String(rawEmail || "").trim().toLowerCase();
  if (!validEmail(email)) throw new KitError("invalid email", "invalid");
  const KEY = process.env.KIT_API_KEY;
  const FORM = process.env.KIT_FORM_ID || "10191112"; // Dover & Bloom landing page on Kit
  if (!KEY || !/^\d+$/.test(FORM)) throw new KitError("KIT_API_KEY or KIT_FORM_ID is not set", "config");
  const name = firstName ? String(firstName).trim().slice(0, 60) : "";

  if (!KEY.startsWith("kit_")) {
    // older v3 API Key: one public form-subscribe call
    const v3 = await fetch(`https://api.convertkit.com/v3/forms/${FORM}/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ api_key: KEY, email, ...(name && { first_name: name }) }),
    });
    if (v3.status === 422) throw new KitError("invalid email", "invalid");
    if (!v3.ok) throw new KitError(`v3 form ${v3.status}: ${(await v3.text()).slice(0, 300)}`, "failed");
    return;
  }
  const headers = { "Content-Type": "application/json", Accept: "application/json", "X-Kit-Api-Key": KEY };
  const toForm = () => fetch(`https://api.kit.com/v4/forms/${FORM}/subscribers`, { method: "POST", headers, body: JSON.stringify({ email_address: email }) });
  let res = await toForm();
  if (res.status === 404) {
    // first-time subscriber: create them, then add them to the form
    const created = await fetch("https://api.kit.com/v4/subscribers", {
      method: "POST", headers, body: JSON.stringify({ email_address: email, ...(name && { first_name: name }) }),
    });
    if (!created.ok) throw new KitError(`create ${created.status}: ${(await created.text()).slice(0, 300)}`, "failed");
    res = await toForm();
  }
  if (res.status === 422) throw new KitError("invalid email", "invalid");
  if (!res.ok) throw new KitError(`form ${res.status}: ${(await res.text()).slice(0, 300)}`, "failed");
}

module.exports = { addToKit, validEmail, KitError };
