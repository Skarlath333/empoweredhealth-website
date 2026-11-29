# Online payments (Stripe)

Patients pay on **/pay/** on the website. The button opens Stripe's own secure checkout page, with cards,
Apple Pay and Google Pay, and a promo code box. `worker.js` is a small Cloudflare Worker that holds the Stripe
key and creates those checkout pages, because the website itself is public and can't hold secrets.

## What Heath does in Stripe (the "superuser")

**Change a fee.** Stripe Dashboard > Product catalog > open the product > Add another price > enter the new
amount > save. Then on the new price click the ... menu and choose **Set as default price**. The Pay page shows
the new amount within a minute. Products:

| Pay page button | Stripe product | Starting price |
|---|---|---|
| Initial consultation | Initial consultation (`eh_initial_consult`) | $300 one time |
| Monthly membership | Monthly membership (`eh_monthly_membership`) | $150 per month |
| Other fees (patient enters amount) | Supplies and services (`eh_supplies_services`) | any amount |

A membership price change applies to new members. To move an existing member, open their subscription in Stripe
and choose Update subscription.

**Make a promo code.** Product catalog > Coupons > Create coupon. Pick Percentage discount (10% to 100%), and
for memberships pick how long it lasts (once, a few months, or forever). Then on the coupon click **Add promotion
code** and type the code patients will enter, such as WELCOME20. Optional limits: first-time customers only, a
total number of uses, an expiry date, or one specific customer. To stop a code, open it and turn it off.

**Bill a medication or other fee.** Either tell the patient the amount and send them to the Pay page (Other fees),
or in Stripe click Invoices > Create invoice and send it by email. Use a generic line like "Supplies and services"
and never write a medication name, diagnosis or other health detail in Stripe: Stripe does not sign a HIPAA BAA.

**Receipts.** Settings > Customer emails > turn on **Successful payments** and **Refunds** so patients get receipts.

## Patients' membership page

The Pay page links to Stripe's membership page, where patients log in with their email to update their card,
see receipts or cancel (at the end of the month they've paid for). The worker turns this on the first time it runs.

## Setup (one time)

1. **Stripe key.** Stripe Dashboard > Developers > API keys > Create restricted key, named "Website payments", with
   **Write** on: Products, Prices, Checkout Sessions, Customers, Customer portal. Leave everything else None.
   Start with the Test mode key (`rk_test_...`), then make the same key in live mode when ready.
2. **Worker.** Cloudflare dashboard > Workers & Pages > Create > Worker named `empowered-health-pay`, paste
   `worker.js`, deploy. Settings > Variables and secrets: add secret `STRIPE_SECRET_KEY`, and text
   `SITE_URL` = `https://www.empoweredhealthtn.com`. (Or with Wrangler: `npx wrangler deploy` and
   `npx wrangler secret put STRIPE_SECRET_KEY` from this folder.)
3. **Custom address (optional).** Worker > Settings > Domains & Routes > Add custom domain `pay.empoweredhealthtn.com`.
4. Put the worker's address in `PAY_API_URL` in `build.py` and rebuild the site.

## Tests

`node payments/test.mjs` runs the worker against a fake Stripe.
