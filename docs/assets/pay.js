// Pay page: shows the current fees from the payments service and sends patients to Stripe Checkout.
(function () {
  var root = document.getElementById("pay");
  if (!root) return;
  var api = (root.getAttribute("data-api") || "").replace(/\/$/, "");
  var err = root.querySelector(".pay-error");
  var buttons = root.querySelectorAll("button[data-item]");
  var maxFee = 5000;

  function off() {
    root.querySelector(".pay-off").hidden = false;
    root.querySelector(".pay-grid").classList.add("pay-disabled");
    buttons.forEach(function (b) { b.disabled = true; });
  }
  function money(cents) {
    var d = cents / 100;
    return "$" + d.toLocaleString("en-US", { minimumFractionDigits: d % 1 ? 2 : 0, maximumFractionDigits: 2 });
  }
  function showError(msg) { err.textContent = msg; err.hidden = !msg; }

  if (!api) return off();

  fetch(api + "/prices").then(function (r) { return r.json(); }).then(function (d) {
    if (!d || !d.prices) return off();
    if (d.maxFee) maxFee = d.maxFee;
    ["consult", "membership"].forEach(function (k) {
      var el = root.querySelector('[data-price="' + k + '"]');
      var btn = root.querySelector('button[data-item="' + k + '"]');
      if (d.prices[k]) el.textContent = money(d.prices[k].cents);
      else { el.textContent = "Call us"; btn.disabled = true; }
    });
    if (d.portal) {
      root.querySelector(".pay-portal").hidden = false;
      document.getElementById("pay-portal").href = d.portal;
    }
  }).catch(function () { /* keep the printed prices; checkout will report problems */ });

  buttons.forEach(function (b) {
    b.addEventListener("click", function () {
      showError("");
      var body = { item: b.getAttribute("data-item") };
      if (body.item === "fees") {
        var amt = parseFloat(document.getElementById("pay-amount").value);
        if (!(amt >= 1 && amt <= maxFee)) {
          showError("Enter an amount between $1 and $" + maxFee.toLocaleString("en-US") + ".");
          document.getElementById("pay-amount").focus();
          return;
        }
        body.amount = Math.round(amt * 100) / 100;
      }
      var label = b.textContent;
      buttons.forEach(function (x) { x.disabled = true; });
      b.textContent = "Opening secure checkout…";
      fetch(api + "/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d && d.url) { location.href = d.url; return; }
          throw new Error((d && d.error) || "");
        })
        .catch(function (e) {
          showError(e.message || "We couldn't open checkout. Please try again or call (865) 740-9361.");
          buttons.forEach(function (x) { x.disabled = false; });
          b.textContent = label;
        });
    });
  });
  // Coming back with the browser's Back button: re-enable the buttons.
  window.addEventListener("pageshow", function () { buttons.forEach(function (x) { x.disabled = false; }); });
})();
