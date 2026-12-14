#!/usr/bin/env node
/* ==========================================================
   Dover & Bloom: search-friendly pages
   Builds a page of its own for each main offering and every dahlia
   variety, so Google can list them separately:
     dahlia-tubers.html, flower-csa.html, bulk-flower-buckets.html,
     private-events.html, farm-events.html          (from shop.html)
     u-pick-flowers.html, flower-happy-hour.html,
     flower-date-night.html, brunch-and-blooms.html,
     dahlia-tuber-<variety>.html                     (from product.html)
   plus sitemap.xml. Each page gets its own title, description,
   canonical address, social preview and structured data (products,
   prices and event dates), with readable content for crawlers that
   the page's scripts then replace with the full interactive view.

   Run it after changing js/catalog.js, shop.html or product.html:
     node tools/build-seo-pages.js
   It needs no packages and also runs on every Netlify deploy.
   ========================================================== */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SITE = "https://doverandbloom.com";
const { CATALOG, CATALOG_SETTINGS: S, seriesDates, pageFor, sectionPage, offLabel } = require(path.join(ROOT, "js/catalog.js"));
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const today = new Date().toISOString().slice(0, 10);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const text = (html) => String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;|’/g, "’").replace(/\s+/g, " ").trim();
const money = (c) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;
const clip = (s, n = 158) => (s.length <= n ? s : s.slice(0, s.lastIndexOf(" ", n - 1)).replace(/[,;:·–-]\s*$/, "") + "…");
const DEFAULT_IMAGE = `${SITE}/images/andrea-michael.webp`;
const FARM = { "@type": "Place", name: "Dover & Bloom", address: { "@type": "PostalAddress", addressLocality: "Lakewood", addressRegion: "CO", postalCode: "80226", addressCountry: "US" } };
const ORG = { "@type": "Organization", name: "Dover & Bloom", url: `${SITE}/` };
const availability = (p) => `https://schema.org/${!p.soldOut ? "InStock" : offLabel(p) === "Sold out" ? "SoldOut" : "OutOfStock"}`;

const shopHTML = read("shop.html");
const productHTML = read("product.html");

/* ---------- shared head rewriting ---------- */
function withHead(tpl, { file, title, description, image = DEFAULT_IMAGE, ld = [], bodyAttr }) {
  const url = `${SITE}/${file}`;
  let s = tpl
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(description)}">`)
    .replace(/\s*<meta name="robots" content="[^"]*">/, "")
    .replace(/\s*<link rel="canonical"[^>]*>/, "")
    .replace(/\s*<meta property="og:[^"]+" content="[^"]*">/g, "")
    .replace(/\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "");
  const head = [
    `<link rel="canonical" href="${url}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Dover &amp; Bloom">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${image}">`,
    `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": ld }).replace(/</g, "\\u003c")}</script>`,
  ].map((l) => `  ${l}`).join("\n");
  s = s.replace("</head>", `${head}\n</head>`);
  s = s.replace(/<body([^>]*)>/, (m, a) => `<body${a.replace(/\sdata-(page-item|section)="[^"]*"/g, "")} ${bodyAttr}>`);
  return `<!-- Built by tools/build-seo-pages.js from ${tpl === shopHTML ? "shop.html" : "product.html"}. Edit those, not this file. -->\n${s}`;
}

const crumbsLD = (trail) => ({
  "@type": "BreadcrumbList",
  itemListElement: trail.map(([name, file], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE}/${file}` })),
});

/* ---------- the Shop page's cards, for wording ---------- */
function card(id) {
  const m = shopHTML.match(new RegExp(`<article class="product[^"]*"[^>]*data-item="${id}"[\\s\\S]*?</article>`));
  if (!m) throw new Error(`No card for ${id} in shop.html`);
  const pick = (re) => (m[0].match(re) || [])[1] || "";
  return {
    name: text(pick(/<h3[^>]*>([\s\S]*?)<\/h3>/)),
    meta: pick(/<p class="meta"[^>]*>([\s\S]*?)<\/p>/),
    desc: pick(/<p class="desc"[^>]*>([\s\S]*?)<\/p>/),
    features: pick(/(<ul class="features"[\s\S]*?<\/ul>)/),
  };
}

/* ---------- event dates for search results ---------- */
// "8:00 – 10:00 am", "10:30 am – 12:30 pm", "5:30 pm" → ["08:00", "10:00"]
function times(t) {
  const parts = t.split(/[–-]/).map((x) => x.trim());
  const lastAmPm = (parts[parts.length - 1].match(/(am|pm)/i) || [])[1];
  return parts.map((p) => {
    const [, h, mi = "00", ap = lastAmPm] = p.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i) || [];
    if (!h) return null;
    let hh = +h % 12;
    if ((ap || "").toLowerCase() === "pm") hh += 12;
    return `${String(hh).padStart(2, "0")}:${mi}`;
  });
}
const tz = (date) => { const m = +date.slice(5, 7); return m >= 4 && m <= 10 ? "-06:00" : "-07:00"; }; // Mountain time (events run June–October)

function eventsLD(id, { description, file }) {
  const p = CATALOG[id];
  if (!p || p.kind !== "series") return [];
  const sched = S.schedules[p.series];
  const [start, end] = times(sched.time);
  return seriesDates(p.series).filter((d) => d >= today).slice(0, 40).map((d) => ({
    "@type": "Event",
    name: `${sched.name} at Dover & Bloom`,
    description,
    startDate: `${d}T${start}:00${tz(d)}`,
    ...(end ? { endDate: `${d}T${end}:00${tz(d)}` } : {}),
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location: FARM,
    image: [DEFAULT_IMAGE],
    organizer: ORG,
    offers: { "@type": "Offer", price: (p.price / 100).toFixed(2), priceCurrency: "USD", availability: availability(p), url: `${SITE}/${file}` },
  }));
}

/* ---------- offering pages built from product.html ---------- */
const PRODUCT_PAGES = {
  "upick-jar": {
    title: "U-Pick Flowers in Lakewood, CO near Denver | Dover & Bloom",
    description: "Pick your own flowers at Dover & Bloom, a regenerative flower farm in Lakewood, Colorado. Fill a mason jar with fresh blooms on select weekend mornings, mid-June to mid-October.",
    heading: "U-Pick Flowers",
  },
  "happyhour-single": {
    title: "Flower Happy Hour on the Farm | Lakewood, CO | Dover & Bloom",
    description: "Thursday evenings in the flower field in Lakewood, Colorado. Cut a jar of flowers and build a bouquet with our florists' help. Light snacks included, all ages welcome.",
    heading: "Flower Happy Hour",
  },
  "datenight-couple": {
    title: "Friday Flower Date Night | Lakewood, CO | Dover & Bloom",
    description: "A golden-hour date on our Lakewood, Colorado flower farm. Stroll the field, cut flowers together and make a bouquet for each other with our florists' help. One ticket covers two.",
    heading: "Friday Flower Date Night",
  },
  "brunch-blooms": {
    title: "Brunch & Blooms: Garden Brunch on a Flower Farm | Dover & Bloom",
    description: "A seasonal brunch at a long table in our Lakewood, Colorado garden, with coffee, tea and juice, then a garden walk and a small bouquet to take home.",
    heading: "Brunch & Blooms",
  },
};

function offeringPage(id, cfg) {
  const file = pageFor(id);
  const p = CATALOG[id];
  const c = card(id);
  const sched = p.kind === "series" ? S.schedules[p.series] : null;
  const isUpick = p.series === "upick";
  const trail = isUpick ? [["Shop", "shop.html"], [cfg.heading, file]] : [["Shop", "shop.html"], ["Events", sectionPage("events")], [cfg.heading, file]];
  const body = `
        <nav class="pp-crumbs" aria-label="Breadcrumb">${trail.map(([n, f], i) => (i === trail.length - 1 ? `<span aria-current="page">${esc(n)}</span>` : `<a href="${f}">${esc(n)}</a><span>›</span>`)).join("")}</nav>
        <div class="pp-static">
          <h1>${esc(cfg.heading)}</h1>
          <p class="tv-price">${money(p.price)}${p.soldOut ? ` · ${offLabel(p)}` : ""}</p>
          ${c.meta ? `<p class="pp-meta">${c.meta}</p>` : ""}
          ${c.desc ? `<p class="tv-desc">${c.desc}</p>` : ""}
          ${c.features}
          ${sched?.details?.length ? `<ul class="pp-list">${sched.details.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : ""}
        </div>`;
  const html = withHead(productHTML, {
    file, title: cfg.title, description: cfg.description,
    ld: [crumbsLD(trail), ...eventsLD(id, { description: cfg.description, file })],
    bodyAttr: `data-page-item="${id}"`,
  }).replace(/<p class="pp-loading">[\s\S]*?<\/p>/, body.trim());
  return [file, html];
}

/* ---------- dahlia variety pages ---------- */
const ADS_SIZE = { AA: "Giant", A: "Large", B: "Medium", BB: "Small", M: "Miniature", BA: "Ball", MB: "Miniature ball", P: "Pompon", MS: "Mignon single" };
function tuberPage(id) {
  const t = CATALOG[id];
  const file = pageFor(id);
  const name = t.name.replace(/^Dahlia tuber:\s*/, "");
  const mystery = t.form === "Mixed";
  const facts = [
    ["Color", t.colorName],
    ["Type", mystery ? "Unidentified varieties" : t.form],
    ["Bloom size", t.size],
    ["Plant height", t.height],
    ["ADS size class", t.ads?.size && (ADS_SIZE[t.ads.size] ? `${ADS_SIZE[t.ads.size]} (${t.ads.size})` : t.ads.size)],
    ["ADS form", t.ads?.form],
  ].filter(([, v]) => v);
  const looks = [t.colorName && t.colorName.toLowerCase(), t.form && !mystery && `${t.form.toLowerCase()} dahlia`].filter(Boolean).join(" ");
  const bits = [t.size && `${t.size} blooms`, t.height && `${t.height.replace(/^~/, "about ")} plants`].filter(Boolean).join(" on ");
  const description = mystery
    ? `Mystery dahlia tuber from Dover & Bloom: an unidentified variety from our no-till beds in Lakewood, Colorado. A budget-friendly surprise. ${money(t.price)}.`
    : clip(`${name} dahlia tuber${looks ? `: ${looks}` : ""}${bits ? ` with ${bits}` : ""}. Grown no-till, hand dug and divided in Lakewood, Colorado. ${money(t.price)}.`);
  const about = mystery
    ? "An unidentified tuber from our beds. We don't know which variety it is, so it's a surprise when it blooms."
    : "Grown in our no-till beds, dug by hand, divided and stored over the winter. Each tuber has at least one visible eye and is labeled by variety.";
  const title = mystery ? "Mystery Dahlia Tuber | Dover & Bloom" : `${name} Dahlia Tuber | Dover & Bloom`;
  const trail = [["Shop", "shop.html"], ["Dahlia Tubers", sectionPage("dahlia-tubers")], [name, file]];
  const image = t.photos?.length ? `${SITE}/${t.photos[0]}` : DEFAULT_IMAGE;
  const product = {
    "@type": "Product",
    name: mystery ? "Mystery Dahlia Tuber" : `${name} Dahlia Tuber`,
    description: `${description.replace(/ \$[\d.]+\.$/, "")} ${about}`,
    sku: id,
    image: [image],
    brand: { "@type": "Brand", name: "Dover & Bloom" },
    category: "Dahlia tubers",
    ...(t.colorName ? { color: t.colorName } : {}),
    offers: { "@type": "Offer", price: (t.price / 100).toFixed(2), priceCurrency: "USD", availability: availability(t), itemCondition: "https://schema.org/NewCondition", url: `${SITE}/${file}`, seller: ORG },
  };
  const body = `
        <nav class="pp-crumbs" aria-label="Breadcrumb"><a href="shop.html">Shop</a><span>›</span><a href="${sectionPage("dahlia-tubers")}">Dahlia Tubers</a><span>›</span><span aria-current="page">${esc(name)}</span></nav>
        <div class="pp-static">
          <p class="eyebrow">Dahlia tuber</p>
          <h1>${esc(name)}</h1>
          <p class="tv-price">${money(t.price)}${t.soldOut ? " · Sold out for now" : ""}</p>
          <ul class="pp-list">${facts.map(([k, v]) => `<li><strong>${esc(k)}:</strong> ${esc(v)}</li>`).join("")}</ul>
          ${t.note ? `<p class="tv-desc">${esc(t.note)}</p>` : ""}
          <p class="tv-desc">${esc(t.desc || about)}</p>
          <p><a href="${sectionPage("dahlia-tubers")}">Browse all dahlia tubers</a></p>
        </div>`;
  const html = withHead(productHTML, { file, title, description, image, ld: [crumbsLD(trail), product], bodyAttr: `data-page-item="${id}"` })
    .replace(/<p class="pp-loading">[\s\S]*?<\/p>/, body.trim());
  return [file, html];
}

/* ---------- category pages built from shop.html ---------- */
const tuberIds = Object.keys(CATALOG).filter((k) => CATALOG[k].group === "tuber" && !CATALOG[k].hidden);
const SECTION_PAGES = {
  "dahlia-tubers": {
    title: "Dahlia Tubers for Sale in Colorado | Dover & Bloom",
    description: `Shop ${tuberIds.length} dahlia tuber varieties grown no-till on our Lakewood, Colorado flower farm, from pompons and balls to dinnerplates. Hand dug, divided and labeled.`,
    heading: "Dahlia Tubers",
    ld: () => [{
      "@type": "ItemList", name: "Dahlia tubers from Dover & Bloom",
      itemListElement: tuberIds.map((id, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE}/${pageFor(id)}`, name: CATALOG[id].name.replace(/^Dahlia tuber:\s*/, "") })),
    }],
    static: () => `<ul class="ts-static">${tuberIds.map((id) => `<li><a href="${pageFor(id)}">${esc(CATALOG[id].name.replace(/^Dahlia tuber:\s*/, ""))}</a> · ${money(CATALOG[id].price)}</li>`).join("")}</ul>`,
  },
  "flower-csa": {
    title: "Flower CSA Subscription in Lakewood, CO | Dover & Bloom",
    description: "A fresh, hand-tied bouquet from our Lakewood, Colorado flower farm, weekly, every two weeks or monthly, June to mid-October. Delivery nearby or farm pickup. $40 per bouquet.",
    heading: "Flower CSA",
    ld: () => ["csa-weekly", "csa-biweekly", "csa-monthly"].map((id) => ({
      "@type": "Product", name: CATALOG[id].name, sku: id, image: [DEFAULT_IMAGE], brand: { "@type": "Brand", name: "Dover & Bloom" },
      description: text(card(id).desc) || "A fresh, hand-tied bouquet of whatever is blooming on the farm.",
      offers: { "@type": "Offer", price: (CATALOG[id].price / 100).toFixed(2), priceCurrency: "USD", availability: availability(CATALOG[id]), url: `${SITE}/flower-csa.html` },
    })),
  },
  "bulk-buckets": {
    title: "Bulk Flower Buckets for DIY Weddings & Events | Dover & Bloom",
    description: "Farm-fresh flowers by the bucket from Lakewood, Colorado for DIY weddings, showers and parties. Seasonal mix, dahlias, and foliage & fillers, cut the morning of pickup.",
    heading: "Bulk Flower Buckets",
    ld: () => ["bulk-seasonal", "bulk-dahlia", "bulk-foliage", "bulk-diy-event"].map((id) => ({
      "@type": "Product", name: CATALOG[id].name, sku: id, image: [DEFAULT_IMAGE], brand: { "@type": "Brand", name: "Dover & Bloom" },
      description: text(card(id).desc) || CATALOG[id].name,
      offers: { "@type": "Offer", price: (CATALOG[id].price / 100).toFixed(2), priceCurrency: "USD", availability: availability(CATALOG[id]), url: `${SITE}/bulk-flower-buckets.html` },
    })),
  },
  "private-events": {
    title: "Private Events & Showers on a Flower Farm | Lakewood, CO",
    description: "Host a birthday, bridal or baby shower, bachelorette brunch or team day among the flowers at Dover & Bloom in Lakewood, Colorado. Up to 50 guests, June to mid-October.",
    heading: "Private Events on the Farm",
    ld: () => [{
      "@type": "Service", name: "Private events on the flower farm", serviceType: "Event venue",
      provider: { "@id": `${SITE}/#farm`, "@type": "LocalBusiness", name: "Dover & Bloom" },
      areaServed: "Lakewood and the Denver metro area, Colorado",
      description: "Private gatherings of up to 50 guests in the garden: birthdays, bridal and baby showers, bachelorette brunches, anniversaries, graduations and team days.",
    }],
  },
  "events": {
    title: "Flower Farm Events near Denver | Dover & Bloom, Lakewood CO",
    description: "Flower happy hours, Friday date nights, Brunch & Blooms and seasonal events on our regenerative flower farm in Lakewood, Colorado. Small groups, all ages.",
    heading: "Events on the Farm",
    ld: () => Object.keys(CATALOG).filter((id) => CATALOG[id].kind === "series" && CATALOG[id].series !== "upick" && !CATALOG[id].hidden && /^event-/.test(id))
      .flatMap((id) => eventsLD(id, { description: text(card(id).desc) || CATALOG[id].name, file: "farm-events.html" })),
  },
};

function sectionBlock(html, id) {
  const start = html.indexOf(`<section class="shop-section" id="${id}"`);
  if (start < 0) throw new Error(`No section ${id} in shop.html`);
  const end = html.indexOf("</section>", start) + "</section>".length;
  return [start, end];
}

function categoryPage(secId, cfg) {
  const file = sectionPage(secId);
  let s = shopHTML;
  // keep only this category
  const ids = [...s.matchAll(/<section class="shop-section" id="([^"]+)"/g)].map((m) => m[1]).filter((x) => x !== secId);
  for (const other of ids) { const [a, b] = sectionBlock(s, other); s = s.slice(0, a).replace(/\s*$/, "\n") + s.slice(b).replace(/^\s*\n/, ""); }
  // its heading becomes the page heading
  const [a, b] = sectionBlock(s, secId);
  let sec = s.slice(a, b)
    .replace(/<p class="eyebrow">Shop<\/p>/, `<p class="eyebrow">Lakewood, Colorado</p>`)
    .replace(/<h2>([\s\S]*?)<\/h2>/, `<h1>${esc(cfg.heading)}</h1>`);
  if (cfg.static) sec = sec.replace(/(<div[^>]*id="tuber-shop"[^>]*>)/, `$1\n${cfg.static()}`);
  s = s.slice(0, a) + sec + s.slice(b);
  s = s.replace('<section class="page-head">', '<section class="page-head" hidden>')
    .replace(/<nav class="pp-crumbs shop-crumbs" aria-label="Breadcrumb" hidden><\/nav>/, `<nav class="pp-crumbs shop-crumbs" aria-label="Breadcrumb"><a href="shop.html">Shop</a><span>›</span><span aria-current="page">${esc(cfg.heading)}</span></nav>`);
  const trail = [["Shop", "shop.html"], [cfg.heading, file]];
  return [file, withHead(s, { file, title: cfg.title, description: cfg.description, ld: [crumbsLD(trail), ...(cfg.ld ? cfg.ld() : [])], bodyAttr: `data-section="${secId}"` })];
}

/* ---------- build ---------- */
const pages = [
  ...Object.entries(SECTION_PAGES).map(([id, cfg]) => categoryPage(id, cfg)),
  ...Object.entries(PRODUCT_PAGES).map(([id, cfg]) => offeringPage(id, cfg)),
  ...tuberIds.map(tuberPage),
];

// remove variety pages for tubers that were deleted or hidden
const keep = new Set(pages.map(([f]) => f));
for (const f of fs.readdirSync(ROOT)) if (/^dahlia-tuber-.+\.html$/.test(f) && !keep.has(f)) fs.unlinkSync(path.join(ROOT, f));

let changed = 0;
for (const [file, html] of pages) {
  const dest = path.join(ROOT, file);
  if (fs.existsSync(dest) && fs.readFileSync(dest, "utf8") === html) continue;
  fs.writeFileSync(dest, html);
  changed++;
}

// sitemap
const fixed = ["", "shop.html", "story.html", "contact.html", "terms.html"];
const urls = [...fixed, ...pages.map(([f]) => f)];
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${SITE}/${u}</loc></url>`).join("\n")}
</urlset>
`;
fs.writeFileSync(path.join(ROOT, "sitemap.xml"), sitemap);
console.log(`SEO pages: ${pages.length} pages (${changed} updated), sitemap with ${urls.length} addresses.`);
