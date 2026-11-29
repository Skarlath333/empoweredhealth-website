// Empowered Health payments service (Cloudflare Worker).
//
// The website is static, so this small service holds the Stripe secret key and creates Stripe Checkout
// pages. Heath manages everything else in the Stripe Dashboard:
//   - Fees: each fee is a Stripe product with a fixed id (below). To change a fee, open the product,
//     add a new price and click "Set as default price". The website shows and charges the new price at once.
//   - Promo codes: Products > Coupons > New (10% to 100% off), then add a customer-facing promotion code.
//     Every checkout has a promo code box.
//
// Privacy: Stripe does not sign a BAA, so nothing health-related goes to Stripe. Product names are generic,
// and this service never accepts free text from the patient (no notes, no medication names).
//
// Secrets and settings (Cloudflare > Workers > this worker > Settings > Variables):
//   STRIPE_SECRET_KEY  (secret)  a Stripe restricted key, see payments/README.md
//   SITE_URL           (text)    https://www.empoweredhealthtn.com
//   MAX_FEE_DOLLARS    (text)    optional cap for "other fees" amounts, default 5000

export const ITEMS = {
  consult: {
    id: "eh_initial_consult",
    name: "Initial consultation",
    description: "Empowered Health initial visit",
    mode: "payment",
    defaultCents: 30000,
  },
  membership: {
    id: "eh_monthly_membership",
    name: "Monthly membership",
    description: "Empowered Health monthly care membership",
    mode: "subscription",
    defaultCents: 15000,
  },
  fees: {
    id: "eh_supplies_services",
    name: "Supplies and services",
    description: "Empowered Health practice fee",
    mode: "payment",
    custom: true,
  },
};

const STRIPE = "https://api.stripe.com/v1/";
const ORIGINS = [
  "https://www.empoweredhealthtn.com",
  "https://empoweredhealthtn.com",
  "https://skarlath333.github.io",
];

// Stripe wants form encoding with bracketed keys: line_items[0][price]=...
export function form(obj, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

async function stripe(env, method, path, body) {
  const res = await fetch(STRIPE + path, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Stripe-Version": "2024-06-20",
    },
    body: body ? form(body).toString() : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Stripe ${res.status}`);
    err.status = res.status;
    err.code = data?.error?.code;
    throw err;
  }
  return data;
}

// Each fee is a product with a fixed id, made on first use with the starting price. After that the
// Stripe Dashboard is the source of truth: whatever price is the product's default is what patients pay.
async function product(env, item) {
  const path = `products/${item.id}?expand[]=default_price`;
  try {
    return await stripe(env, "GET", path);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  const body = { id: item.id, name: item.name, description: item.description, metadata: { site: "empoweredhealthtn" } };
  if (item.defaultCents) {
    body.default_price_data = { currency: "usd", unit_amount: item.defaultCents };
    if (item.mode === "subscription") body.default_price_data.recurring = { interval: "month" };
  }
  try {
    await stripe(env, "POST", "products", body);
  } catch (e) {
    if (e.code !== "resource_already_exists") throw e; // two first visits at once
  }
  return stripe(env, "GET", path);
}

function priceInfo(p) {
  const price = p.default_price;
  if (!p.active || !price || typeof price !== "object" || !price.active) return null;
  return { cents: price.unit_amount, interval: price.recurring?.interval || null, id: price.id };
}

// The membership portal: Stripe's hosted page where patients log in by email to update their card,
// see receipts or cancel. Turned on automatically the first time, with sensible settings.
async function portalUrl(env) {
  const list = await stripe(env, "GET", "billing_portal/configurations?is_default=true&limit=1");
  let config = list.data[0];
  const site = env.SITE_URL || ORIGINS[0];
  if (!config) {
    config = await stripe(env, "POST", "billing_portal/configurations", {
      business_profile: { headline: "Empowered Health: manage your membership", privacy_policy_url: `${site}/privacy-policy/` },
      default_return_url: `${site}/pay/`,
      login_page: { enabled: true },
      features: {
        customer_update: { enabled: true, allowed_updates: { 0: "email", 1: "phone", 2: "address" } },
        payment_method_update: { enabled: true },
        invoice_history: { enabled: true },
        subscription_cancel: { enabled: true, mode: "at_period_end" },
      },
    });
  } else if (!config.login_page?.enabled) {
    config = await stripe(env, "POST", `billing_portal/configurations/${config.id}`, { login_page: { enabled: true } });
  }
  return config.login_page?.url || null;
}

function cors(req) {
  const origin = req.headers.get("Origin") || "";
  const ok = ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : ORIGINS[0],
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(req, data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...cors(req), ...extra },
  });
}

// GET /prices: the current fees, so the Pay page always shows what's set in Stripe.
async function prices(req, env) {
  const out = {};
  for (const [key, item] of Object.entries(ITEMS)) {
    if (item.custom) continue;
    out[key] = priceInfo(await product(env, item));
  }
  let portal = null;
  try {
    portal = await portalUrl(env);
  } catch (e) {
    console.log("portal", e.message);
  }
  return json(req, { prices: out, portal, maxFee: Number(env.MAX_FEE_DOLLARS || 5000) }, 200, { "Cache-Control": "public, max-age=60" });
}

// POST /checkout {item, amount?}: makes a Stripe Checkout page and returns its address.
async function checkout(req, env) {
  let input;
  try {
    input = await req.json();
  } catch {
    return json(req, { error: "Bad request." }, 400);
  }
  const item = ITEMS[input?.item];
  if (!item) return json(req, { error: "Unknown payment type." }, 400);
  const site = env.SITE_URL || ORIGINS[0];
  const p = await product(env, item);

  let line;
  if (item.custom) {
    const dollars = Number(input.amount);
    const max = Number(env.MAX_FEE_DOLLARS || 5000);
    if (!Number.isFinite(dollars) || dollars < 1 || dollars > max) {
      return json(req, { error: `Enter an amount between $1 and $${max.toLocaleString("en-US")}.` }, 400);
    }
    line = { price_data: { currency: "usd", product: p.id, unit_amount: Math.round(dollars * 100) }, quantity: 1 };
  } else {
    const info = priceInfo(p);
    if (!info) return json(req, { error: "This payment isn't available online right now. Please call (865) 740-9361." }, 409);
    line = { price: info.id, quantity: 1 };
  }

  const session = {
    mode: item.mode,
    line_items: { 0: line },
    allow_promotion_codes: true,
    billing_address_collection: "auto",
    phone_number_collection: { enabled: true },
    success_url: `${site}/pay/thanks/?for=${input.item}`,
    cancel_url: `${site}/pay/`,
    metadata: { item: input.item },
  };
  if (item.mode === "payment") {
    session.customer_creation = "always";
    session.submit_type = "pay";
    session.payment_intent_data = { description: item.name };
  } else {
    // A 100% off promo code makes a free membership with no card needed.
    session.payment_method_collection = "if_required";
    session.subscription_data = { description: item.name, metadata: { item: input.item } };
  }
  const s = await stripe(env, "POST", "checkout/sessions", session);
  return json(req, { url: s.url });
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
    if (!env.STRIPE_SECRET_KEY) return json(req, { error: "Payments are not set up yet." }, 503);
    const { pathname } = new URL(req.url);
    try {
      if (req.method === "GET" && pathname === "/prices") return await prices(req, env);
      if (req.method === "POST" && pathname === "/checkout") return await checkout(req, env);
      if (req.method === "GET" && pathname === "/") return json(req, { ok: true });
      return json(req, { error: "Not found." }, 404);
    } catch (e) {
      console.log("error", e.status, e.code, e.message);
      return json(req, { error: "Something went wrong starting your payment. Please try again or call (865) 740-9361." }, 502);
    }
  },
};
