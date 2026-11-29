// Offline tests for worker.js with a fake Stripe. Run: node payments/test.mjs
import assert from "node:assert/strict";
import worker, { form } from "./worker.js";

const db = { products: {}, sessions: [], portal: null };
let n = 0;
globalThis.fetch = async (url, opts) => {
  const u = new URL(url);
  const path = u.pathname.replace("/v1/", "");
  const body = Object.fromEntries(new URLSearchParams(opts.body || ""));
  const ok = (d) => new Response(JSON.stringify(d), { status: 200 });
  const bad = (status, code, message) => new Response(JSON.stringify({ error: { code, message } }), { status });
  assert.equal(opts.headers.Authorization, "Bearer rk_test_x");
  let m;
  if ((m = path.match(/^products\/(.+)$/)) && opts.method === "GET") {
    const p = db.products[m[1]];
    return p ? ok(p) : bad(404, "resource_missing", "No such product");
  }
  if (path === "products" && opts.method === "POST") {
    if (db.products[body.id]) return bad(400, "resource_already_exists", "exists");
    const price = body["default_price_data[unit_amount]"]
      ? { id: "price_" + ++n, active: true, unit_amount: Number(body["default_price_data[unit_amount]"]),
          recurring: body["default_price_data[recurring][interval]"] ? { interval: body["default_price_data[recurring][interval]"] } : null }
      : null;
    db.products[body.id] = { id: body.id, name: body.name, active: true, default_price: price };
    return ok(db.products[body.id]);
  }
  if (path === "billing_portal/configurations" && opts.method === "GET") return ok({ data: db.portal ? [db.portal] : [] });
  if (path === "billing_portal/configurations" && opts.method === "POST") {
    db.portal = { id: "bpc_1", login_page: { enabled: true, url: "https://billing.stripe.com/p/login/x" }, body };
    return ok(db.portal);
  }
  if (path === "checkout/sessions" && opts.method === "POST") {
    db.sessions.push(body);
    return ok({ url: "https://checkout.stripe.com/c/pay/cs_" + db.sessions.length });
  }
  return bad(404, "unknown", path);
};

const env = { STRIPE_SECRET_KEY: "rk_test_x", SITE_URL: "https://www.empoweredhealthtn.com" };
const call = async (method, path, body) => {
  const res = await worker.fetch(new Request("https://pay.example" + path, {
    method, headers: { Origin: "https://www.empoweredhealthtn.com", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined }), env);
  return { status: res.status, data: await res.json(), cors: res.headers.get("Access-Control-Allow-Origin") };
};

assert.equal(form({ a: { 0: { b: 1 } }, c: true, d: undefined }).toString(), "a%5B0%5D%5Bb%5D=1&c=true");

// First visit makes the products with starting prices and the portal.
let r = await call("GET", "/prices");
assert.equal(r.status, 200);
assert.equal(r.cors, "https://www.empoweredhealthtn.com");
assert.deepEqual([r.data.prices.consult.cents, r.data.prices.membership.cents, r.data.prices.membership.interval], [30000, 15000, "month"]);
assert.equal(r.data.portal, "https://billing.stripe.com/p/login/x");
assert.equal(db.portal.body["features[subscription_cancel][mode]"], "at_period_end");
assert.equal(Object.keys(db.products).length, 2);

// Heath changes the consult fee in the Dashboard: the site follows.
db.products.eh_initial_consult.default_price = { id: "price_new", active: true, unit_amount: 25000, recurring: null };
r = await call("GET", "/prices");
assert.equal(r.data.prices.consult.cents, 25000);

// Consult checkout uses the current default price and allows promo codes.
r = await call("POST", "/checkout", { item: "consult" });
assert.equal(r.status, 200);
let s = db.sessions.at(-1);
assert.equal(s.mode, "payment");
assert.equal(s["line_items[0][price]"], "price_new");
assert.equal(s.allow_promotion_codes, "true");
assert.equal(s.success_url, "https://www.empoweredhealthtn.com/pay/thanks/?for=consult");

// Membership is a subscription; 100% off needs no card.
r = await call("POST", "/checkout", { item: "membership" });
s = db.sessions.at(-1);
assert.equal(s.mode, "subscription");
assert.equal(s.payment_method_collection, "if_required");

// Other fees: amount checked, generic product, no free text sent to Stripe.
r = await call("POST", "/checkout", { item: "fees", amount: "85.50", note: "testosterone cypionate" });
assert.equal(r.status, 200);
s = db.sessions.at(-1);
assert.equal(s["line_items[0][price_data][unit_amount]"], "8550");
assert.equal(s["line_items[0][price_data][product]"], "eh_supplies_services");
assert.ok(!JSON.stringify(db.sessions).includes("testosterone"));
assert.equal(db.products.eh_supplies_services.name, "Supplies and services");
for (const bad of [0, 0.5, 6000, "abc", undefined]) {
  r = await call("POST", "/checkout", { item: "fees", amount: bad });
  assert.equal(r.status, 400, String(bad));
}

// Bad input and archived prices.
assert.equal((await call("POST", "/checkout", { item: "nope" })).status, 400);
db.products.eh_monthly_membership.default_price.active = false;
assert.equal((await call("POST", "/checkout", { item: "membership" })).status, 409);
assert.equal((await call("GET", "/nope")).status, 404);

// Not set up yet.
const res = await worker.fetch(new Request("https://pay.example/prices"), {});
assert.equal(res.status, 503);

console.log("all payment tests passed");
