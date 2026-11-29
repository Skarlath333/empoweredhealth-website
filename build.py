"""Builds the static Empowered Health site into ./docs (served by GitHub Pages) from the page bodies in ./src.

Run: python3 build.py
Each src/*.html file starts with three lines:
  title: <page title>
  description: <meta description>
  path: <output path, e.g. index.html or hormone-replacement-therapy/index.html>
followed by a blank line and the page body HTML.
"""
import re
from pathlib import Path

ROOT = Path(__file__).parent
SRC = ROOT / "src"
OUT = ROOT / "docs"
SITE_URL = "https://www.empoweredhealthtn.com"
# Online booking runs on Ledgerline's scheduling calendar, shown on our own /book/ page. VISIT_TOKEN is the public
# page token from Ledgerline (Patients & intake > Scheduling > Settings); this site must be listed there under
# "Show it on your website". Empty: Book buttons go to Setmore as before and /book/ is not built.
VISIT_TOKEN = "-wUtQDkTzZNWxeGXCDSbBALK"
SETMORE_URL = "https://empoweredhealth.setmore.com"
BOOKING_URL = SITE_URL + "/book/" if VISIT_TOKEN else SETMORE_URL
# Course sign-ups go to Ledgerline (Heath's CRM). This form key is public by design: it can only add sign-ups.
LEDGERLINE_FORM_KEY = "f_jnxnsCe7Qtzt8V_noksidw"
# New patient forms (patient-forms/) send intake, consents and license photos to Ledgerline's private,
# write-only intake endpoint. Leave PATIENT_INTAKE_URL empty until Ledgerline has a signed BAA and the endpoint
# is live: the pages then let patients fill in and print the forms but send nothing.
PATIENT_INTAKE_URL = "https://app.tnledgerline.com/api/intake"
PATIENT_INTAKE_KEY = "ik_J59P1iG_NNoJOEEcWx2pSkMK"
# Online payments: the address of the Cloudflare Worker in payments/ (see payments/README.md). Empty until it is
# deployed; the Pay page then tells patients to call.
PAY_API_URL = "https://empowered-health-pay.heath-tunnell.workers.dev"
TURNSTILE_SITE_KEY = "0x4AAAAAAGX3CqMQEDN-msOl"
# Bump when the wording of any consent form in src/consents/ changes.
FORMS_VERSION = "2026-11-28"
# Course pages under learn/ need a sign-up first, except these open pages.
OPEN_LEARN_PAGES = {"learn/index.html", "learn/join/index.html"}
GATE = """<script>try{{if(localStorage.getItem("ehCourseAccess")!=="1"){{location.replace("{base}learn/join/?next="+encodeURIComponent(location.pathname+location.hash))}}}}catch(e){{}}</script>
"""

HEAD = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{description}">
{robots}<link rel="canonical" href="{canonical}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{description}">
<meta property="og:url" content="{canonical}">
<meta property="og:type" content="website">
<meta property="og:image" content="{site}/assets/logo.webp">
<link rel="icon" href="{base}assets/logo-mark.webp" type="image/webp">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Sora:wght@600;700;800&family=Manrope:wght@500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="{base}assets/styles.css?v={css_v}">
{gate}<script type="application/ld+json">
{{"@context":"https://schema.org","@type":"MedicalBusiness","name":"Empowered Health","url":"{site}/","email":"info@empoweredhealthtn.com","telephone":"+1-865-740-9361","description":"A telehealth-only medical practice serving patients across Tennessee.","areaServed":"Tennessee","sameAs":["https://www.facebook.com/EmpoweredHealthTN/"]}}
</script>
</head>
<body>
<header class="site-header">
  <div class="wrap">
    <a class="brand" href="{base}"><img src="{base}assets/logo-mark.webp" alt="" width="40" height="40">Empowered Health</a>
    <button class="menu-toggle" aria-label="Open menu" aria-expanded="false" onclick="var n=document.querySelector('.nav');n.classList.toggle('open');this.setAttribute('aria-expanded',n.classList.contains('open'))"><span></span><span></span><span></span></button>
    <nav class="nav">
      <a href="{base}#services">Services</a>
      <a class="nav-learn" href="{base}learn/">For providers</a>
      <a href="{base}hormone-replacement-therapy/">HRT</a>
      <a href="{base}#about">About</a>
      <a href="{base}#team">Team</a>
      <a href="{base}#order">Shop</a>
      <a href="{base}patient-forms/">Patient forms</a>
      <a href="{base}pay/">Pay</a>
      <a class="btn" href="{booking}" target="_blank" rel="noopener">Book now</a>
    </nav>
  </div>
</header>
<main>
"""

FOOT = """</main>
<footer class="site-footer">
  <div class="wrap">
    <div class="footer-grid">
      <div>
        <div class="footer-brand"><img src="{base}assets/logo-mark.webp" alt="" width="40" height="40">Empowered Health</div>
        <p>A telehealth-only medical practice serving patients across Tennessee, and free clinical education for providers.</p>
      </div>
      <div>
        <h4>Patients</h4>
        <ul>
          <li><a href="{base}#about">About</a></li>
          <li><a href="{base}#services">Services</a></li>
          <li><a href="{base}hormone-replacement-therapy/">Hormone Replacement Therapy</a></li>
          <li><a href="{base}functional-medicine/">Functional Medicine</a></li>
          <li><a href="{base}wellness/">Wellness</a></li>
          <li><a href="{base}holistic-health-plans/">Holistic Health Plans</a></li>
          <li><a href="{base}#team">Team</a></li>
          <li><a href="{base}#order">Supplements &amp; Labs</a></li>
        </ul>
      </div>
      <div>
        <h4>Providers</h4>
        <ul>
          <li><a href="{base}learn/">All free courses</a></li>
          <li><a href="{base}learn/functional-medicine/">Root Cause Clinical Course</a></li>
          <li><a href="{base}learn/wound-care/">Wound and Foot Care Course</a></li>
        </ul>
      </div>
      <div>
        <h4>Contact</h4>
        <ul>
          <li><a href="{booking}" target="_blank" rel="noopener">Book an appointment</a></li>
          <li><a href="{base}patient-forms/">New patient forms</a></li>
          <li><a href="{base}pay/">Pay online</a></li>
          <li><a href="tel:+18657409361">(865) 740-9361</a></li>
          <li><a href="mailto:info@empoweredhealthtn.com">info@empoweredhealthtn.com</a></li>
          <li><a href="https://www.facebook.com/EmpoweredHealthTN/" target="_blank" rel="noopener">Facebook</a></li>
        </ul>
      </div>
    </div>
    <div class="legal">
      <span>&copy; <span id="yr">2026</span> Empowered Health. All rights reserved.</span>
      <a href="{base}privacy-policy/">Privacy Policy</a>
      <a href="{base}notice-of-privacy-practices/">Notice of Privacy Practices</a>
      <a href="{base}cookie-policy/">Cookie Policy</a>
      <a href="{base}tracker/" rel="nofollow">Staff</a>
    </div>
  </div>
</footer>
<script>document.getElementById('yr').textContent=new Date().getFullYear();
document.querySelectorAll('.nav a').forEach(function(a){{a.addEventListener('click',function(){{document.querySelector('.nav').classList.remove('open')}})}});</script>
</body>
</html>
"""


REDIRECT = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title} | Empowered Health</title>
<link rel="canonical" href="{canonical}">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url={target}">
<script>location.replace("{target}" + location.hash)</script>
</head>
<body><p>This page moved to <a href="{target}">{target}</a>.</p></body>
</html>
"""


def build():
    import hashlib
    css_v = hashlib.sha1((OUT / "assets" / "styles.css").read_bytes()).hexdigest()[:8]
    js_v = hashlib.sha1((OUT / "assets" / "patient-forms.js").read_bytes()).hexdigest()[:8]
    pay_v = hashlib.sha1((OUT / "assets" / "pay.js").read_bytes()).hexdigest()[:8]
    fills = {"{pay_api}": PAY_API_URL, "{pay_v}": pay_v,
             "{intake_url}": PATIENT_INTAKE_URL, "{intake_key}": PATIENT_INTAKE_KEY,
             "{turnstile_key}": TURNSTILE_SITE_KEY, "{visit_token}": VISIT_TOKEN, "{forms_version}": FORMS_VERSION, "{js_v}": js_v}
    for src in sorted(SRC.glob("*.html")):
        text = src.read_text()
        header, body = text.split("\n\n", 1)
        meta = dict(line.split(": ", 1) for line in header.splitlines())
        path = meta["path"]
        if path == "book/index.html" and not VISIT_TOKEN:
            continue
        if "redirect" in meta:
            out = OUT / path
            out.parent.mkdir(parents=True, exist_ok=True)
            target = meta["redirect"]
            out.write_text(REDIRECT.format(target=target, title=meta["title"], canonical=SITE_URL + target))
            print("wrote", out.relative_to(ROOT), "(redirect)")
            continue
        depth = path.count("/")
        base = meta.get("base") or ("../" * depth if depth else "./")
        canonical = SITE_URL + "/" + (path[: -len("index.html")] if path.endswith("index.html") else path)
        gated = path.startswith("learn/") and path not in OPEN_LEARN_PAGES
        ctx = dict(title=meta["title"], description=meta["description"], canonical=canonical,
                   site=SITE_URL, base=base, booking=BOOKING_URL, css_v=css_v,
                   gate=GATE.format(base=base) if gated else "",
                   robots=f'<meta name="robots" content="{meta["robots"]}">\n' if "robots" in meta else "")
        body = re.sub(r"\{include:([\w\-/]+\.html)\}", lambda m: (SRC / m.group(1)).read_text(), body)
        for k, v in fills.items():
            body = body.replace(k, v)
        html = HEAD.format(**ctx) + body.replace("{base}", base).replace("{booking}", BOOKING_URL).replace("{ledgerline_key}", LEDGERLINE_FORM_KEY) + FOOT.format(**ctx)
        if VISIT_TOKEN:
            # Booking is on our own site now: open it in the same tab.
            html = html.replace(f'href="{BOOKING_URL}" target="_blank" rel="noopener"', f'href="{BOOKING_URL}"')
        out = OUT / path
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(html)
        print("wrote", out.relative_to(ROOT))


if __name__ == "__main__":
    build()
