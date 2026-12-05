/* Staff attendee list (staff-bookings.html): who is coming on each date.
   Data comes from netlify/functions/list-bookings.mjs. Uses the same staff
   password as the waiver page, kept only for this browser tab. */
(() => {
  const login = document.querySelector(".staff-login");
  if (!login) return;
  const view = document.querySelector(".staff-view");
  const list = view.querySelector(".staff-list");
  const count = view.querySelector(".staff-count");
  const f = view.querySelector(".staff-tools");
  const viewSel = f.querySelector('[name="view"]'), dateIn = f.querySelector('[name="date"]'), qIn = f.querySelector('[name="q"]');
  const dayLabel = f.querySelector(".bk-day");
  const S = CATALOG_SETTINGS;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const longDate = (iso) => new Date(iso + "T12:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  let key = "", rows = [];
  try { key = sessionStorage.getItem("db-staff-key") || ""; } catch {}

  // What a booking is for: "Flower Happy Hour · 5:30 – 7:30 pm", "Bulk bucket pickup · …"
  function eventOf(it) {
    const p = CATALOG[it.id] || {};
    if (it.series && S.schedules[it.series]) return { key: it.series, name: S.schedules[it.series].name, time: S.schedules[it.series].time };
    if (it.kind === "pickup") return { key: "pickup", name: "Bulk bucket pickup", time: S.bulk?.time || "" };
    return { key: it.id, name: (p.name || it.name).replace(/\s*\(.*\)$/, ""), time: p.time || "" };
  }
  const ticket = (it) => `${esc(it.name.replace(/^Bulk Bucket: /, ""))} × ${it.qty}${it.colors ? ` · ${esc(it.colors)}` : ""}`;

  async function load() {
    const params = new URLSearchParams();
    const q = qIn.value.trim();
    if (q) params.set("q", q);
    else if (viewSel.value === "day") params.set("date", dateIn.value || today());
    else if (viewSel.value === "upcoming") params.set("from", today());
    count.textContent = "Loading…";
    const res = await fetch(`/.netlify/functions/list-bookings?${params}`, { headers: { "x-admin-key": key }, cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't load bookings.");
    rows = data.bookings || [];
    if (!q && viewSel.value === "past") rows = rows.filter((r) => r.date < today()).reverse();
    draw(q, data.complete);
  }

  function draw(q, complete) {
    // date → event → bookings
    const days = new Map();
    for (const r of rows) {
      for (const it of r.items) {
        const ev = eventOf(it);
        if (!days.has(r.date)) days.set(r.date, new Map());
        const evs = days.get(r.date);
        if (!evs.has(ev.key)) evs.set(ev.key, { ...ev, people: 0, lines: [] });
        const g = evs.get(ev.key);
        if (r.status !== "refunded") g.people += it.people;
        g.lines.push({ r, it });
      }
    }
    const paid = rows.filter((r) => r.status !== "refunded").length;
    const label = q ? `matching “${q}”` : viewSel.value === "day" ? `on ${longDate(dateIn.value || today())}` : viewSel.value === "past" ? "on past dates" : "from today on";
    count.textContent = `${paid} booking${paid === 1 ? "" : "s"} ${label}${complete === false ? " (still bringing in older orders from Stripe: press Show again in a moment)" : ""}`;
    list.innerHTML = [...days].map(([date, evs]) => `
      <section class="bk-day-block">
        <h2 class="bk-date">${esc(longDate(date))}</h2>
        ${[...evs.values()].map((g) => `
          <div class="bk-event">
            <h3>${esc(g.name)}${g.time ? ` <small>${esc(g.time)}</small>` : ""}<span class="bk-total">${g.key === "pickup" ? `${g.lines.length} order${g.lines.length === 1 ? "" : "s"}` : `${g.people} ${g.people === 1 ? "guest" : "guests"}`}</span></h3>
            <table class="bk-table">
              <thead><tr><th>Name</th><th>Contact</th><th>Booked</th><th>Waiver</th><th class="bk-in">Here</th></tr></thead>
              <tbody>${g.lines.map(({ r, it }) => `
                <tr class="${r.status === "refunded" ? "bk-refunded" : ""}">
                  <td><strong>${esc(r.name || it.signer || "—")}</strong>${r.status === "refunded" ? ' <span class="bk-flag">Refunded</span>' : ""}${r.newsletter ? ' <span class="bk-news" title="Opted in to the newsletter">✉</span>' : ""}</td>
                  <td>${[r.email && `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>`, r.phone && `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>`].filter(Boolean).join("<br>") || "—"}</td>
                  <td>${ticket(it)}</td>
                  <td>${it.signer ? `${esc(it.signer)}${it.minors ? "<br><em>with children</em>" : ""}` : "—"}</td>
                  <td class="bk-in"><span class="bk-box"></span></td>
                </tr>`).join("")}</tbody>
            </table>
          </div>`).join("")}
      </section>`).join("") || `<p class="hint">No bookings ${q ? "match that search" : "yet"}.</p>`;
  }

  const show = () => load().catch((x) => { count.textContent = x.message; });
  function open() {
    login.hidden = true; view.hidden = false;
    dateIn.value = dateIn.value || today();
    return load();
  }
  login.addEventListener("submit", async (e) => {
    e.preventDefault();
    key = login.elements.pw.value;
    try { await open(); try { sessionStorage.setItem("db-staff-key", key); } catch {} }
    catch (x) { view.hidden = true; login.hidden = false; login.querySelector(".form-error").textContent = x.message; }
  });
  viewSel.addEventListener("change", () => { dayLabel.hidden = viewSel.value !== "day"; qIn.value = ""; show(); });
  dateIn.addEventListener("change", () => { qIn.value = ""; show(); });
  qIn.addEventListener("keydown", (e) => { if (e.key === "Enter") show(); });
  f.querySelector(".staff-load").addEventListener("click", show);
  f.querySelector(".staff-print").addEventListener("click", () => window.print());
  f.querySelector(".staff-logout").addEventListener("click", () => {
    try { sessionStorage.removeItem("db-staff-key"); } catch {}
    key = ""; rows = []; list.innerHTML = ""; view.hidden = true; login.hidden = false; login.reset();
  });
  f.querySelector(".staff-csv").addEventListener("click", () => {
    const cols = ["Date", "Event", "Time", "Name", "Email", "Phone", "Ticket", "Qty", "Guests", "Waiver signed by", "Children", "Colors", "Status", "Newsletter", "Booked on", "Stripe session"];
    const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const out = [cols.join(",")];
    for (const r of rows) for (const it of r.items) {
      const ev = eventOf(it);
      out.push([r.date, ev.name, ev.time, r.name, r.email, r.phone, it.name, it.qty, it.people, it.signer, it.minors ? "yes" : "", it.colors, r.status, r.newsletter ? "yes" : "", r.created.slice(0, 10), r.session].map(cell).join(","));
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([out.join("\n")], { type: "text/csv" }));
    a.download = `attendees-${qIn.value.trim() ? "search" : viewSel.value === "day" ? dateIn.value : viewSel.value}.csv`;
    a.click();
  });

  if (key) open().catch(() => { key = ""; view.hidden = true; login.hidden = false; });
})();
