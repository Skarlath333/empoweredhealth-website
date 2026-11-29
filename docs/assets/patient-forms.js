/* Empowered Health patient forms: step-by-step intake, license and insurance card photos and e-signed consents.
   Nothing is stored in the browser. On "Send", everything goes once to Ledgerline's private intake endpoint. */
(function () {
  "use strict";
  var form = document.getElementById("pf");
  if (!form) return;
  var mode = form.dataset.mode; // "new" or "peptide"
  var endpoint = form.dataset.endpoint, intakeKey = form.dataset.key, turnstileKey = form.dataset.turnstile;
  var steps = Array.prototype.slice.call(form.querySelectorAll(".pf-step"));
  var tabs = form.querySelector(".pf-steps");
  var err = document.getElementById("pf-err");
  var btnBack = document.getElementById("pf-back"), btnNext = document.getElementById("pf-next"), btnSend = document.getElementById("pf-send");
  var photos = {}; // "front"/"back" (license) and "ins_front"/"ins_back" (insurance card) -> data URL (JPEG)
  var CAM_TITLE = { front: "Front of license", back: "Back of license", ins_front: "Front of insurance card", ins_back: "Back of insurance card" };
  function insuranceGiven() { return !!(photos.ins_front || photos.ins_back || val("ins_payer") || val("ins_member") || val("ins_group") || val("ins_holder")); }
  var cur = 0, dirty = false, sent = false;
  var $ = function (id) { return document.getElementById(id); };

  steps.forEach(function (s, i) {
    var li = document.createElement("li");
    li.textContent = s.querySelector("legend").textContent;
    tabs.appendChild(li);
  });

  function val(name) {
    var el = form.elements[name];
    return el ? String(el.value || "").trim() : "";
  }
  function patientName() { return (val("first") + " " + val("last")).trim(); }
  function isRep() { return $("is-rep").checked; }
  function pathway() {
    if (mode === "peptide") return "peptide";
    var r = form.querySelector('input[name="pathway"]:checked');
    return r ? r.value : "";
  }
  function activeForm() { return form.querySelector('[data-pathway-form="' + pathway() + '"] .consent-form'); }
  function visible(el) { return !el.closest("[hidden]"); }
  function fmtDate(iso) {
    if (!iso) return "";
    var p = iso.split("-");
    return p.length === 3 ? p[1] + "/" + p[2] + "/" + p[0] : iso;
  }
  function stamp(d) {
    return d.toLocaleDateString("en-US") + " " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  function fail(msg, el) {
    err.textContent = msg; err.hidden = false;
    if (el) { el.focus(); if (el.scrollIntoView) el.scrollIntoView({ block: "center" }); }
    return false;
  }

  function show(i, noScroll) {
    cur = i;
    steps.forEach(function (s, j) { s.hidden = j !== i; });
    Array.prototype.forEach.call(tabs.children, function (li, j) {
      li.className = j === i ? "on" : j < i ? "done" : "";
    });
    btnBack.hidden = i === 0;
    var last = i === steps.length - 1;
    btnNext.hidden = last;
    btnSend.hidden = !last;
    if (steps[i].querySelector(".consent-form")) prepareConsent();
    if (last) prepareReview();
    err.hidden = true;
    if (!noScroll) form.scrollIntoView({ block: "start" });
  }

  /* ---------- validation per step ---------- */
  function checkStep(s) {
    err.hidden = true;
    if (s.querySelector("#first")) {
      if (mode === "new") {
        if (!form.querySelector('input[name="service"]:checked')) return fail("Please choose at least one service.", form.querySelector('input[name="service"]'));
        if (!pathway()) return fail("Please choose which consent form fits you.", form.querySelector('input[name="pathway"]'));
      }
      var req = s.querySelectorAll("input[required], select[required]");
      for (var i = 0; i < req.length; i++) {
        if (req[i].type !== "radio" && !String(req[i].value).trim()) return fail("Please fill in every field.", req[i]);
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val("email"))) return fail("Please enter a valid email address.", $("email"));
      if (val("phone").replace(/\D/g, "").length < 10) return fail("Please enter a phone number with area code.", $("phone"));
      var dob = val("dob");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || new Date(dob) > new Date() || +dob.slice(0, 4) < 1900) return fail("Please enter a valid date of birth.", $("dob"));
      if ($("zip") && !/^\d{5}(-?\d{4})?$/.test(val("zip"))) return fail("Please enter a valid ZIP code.", $("zip"));
      if ($("state") && !/^[A-Za-z]{2}$/.test(val("state"))) return fail("Please enter the two-letter state.", $("state"));
      return true;
    }
    if (s.hasAttribute("data-insurance")) {
      if (!insuranceGiven()) return true; // optional
      if (!val("ins_payer")) return fail("Please enter your insurance company, or leave this step empty.", $("ins-payer"));
      if (!val("ins_member") && !photos.ins_front) return fail("Please enter your member ID or add a photo of the front of your card.", $("ins-member"));
      if (photos.ins_back && !photos.ins_front) return fail("Please add a photo of the front of your card too.", s.querySelector('[data-cam="ins_front"]'));
      return true;
    }
    if (s.querySelector('[data-id-side="front"]')) {
      if (!photos.front) return fail("Please add a photo of the front of your license.", s.querySelector('[data-cam="front"]'));
      if (!photos.back) return fail("Please add a photo of the back of your license.", s.querySelector('[data-cam="back"]'));
      return true;
    }
    if (s.querySelector("#sig-name")) {
      if (isRep()) {
        if (!$("rep-name").value.trim()) return fail("Please enter your printed name.", $("rep-name"));
        if (!$("rep-rel").value.trim()) return fail("Please enter your relationship or authority.", $("rep-rel"));
      }
      if ($("sig-name").value.trim().length < 3) return fail("Please type your full legal name.", $("sig-name"));
      if (!$("esign-ok").checked) return fail("Please agree to sign electronically, or call us for paper forms.", $("esign-ok"));
      return true;
    }
    var cf = s.querySelector(".consent-form") && activeForm();
    if (cf) {
      var seenRadio = {};
      var fields = cf.querySelectorAll("input[required], textarea[required]");
      for (var k = 0; k < fields.length; k++) {
        var f = fields[k];
        if (!visible(f)) continue;
        if (f.type === "radio") {
          if (seenRadio[f.name]) continue;
          seenRadio[f.name] = true;
          if (!cf.querySelector('input[name="' + f.name + '"]:checked')) return fail("Please choose one of the hormone therapy options.", f);
        } else if (f.type === "checkbox") {
          if (!f.checked) return fail("Please tick each required box.", f);
        } else if (!f.value.trim()) return fail("Please fill in each part of the treatment plan.", f);
      }
      var card = cf.querySelector('[data-optional="card"]');
      if (card && card.checked) {
        var ch = cf.querySelector('[name$="__cardholder"]'), l4 = cf.querySelector('[name$="__card_last4"]');
        if (!ch.value.trim()) return fail("Please enter the cardholder name.", ch);
        if (!/^\d{4}$/.test(l4.value.trim())) return fail("Please enter the last four digits of the card.", l4);
      }
      var sigs = cf.querySelectorAll(".cf-sign");
      for (var m = 0; m < sigs.length; m++) {
        if (!visible(sigs[m])) continue;
        if (!sigs[m].dataset.signedAt) return fail("Please press Sign at each signature line.", sigs[m].querySelector("button"));
      }
      return true;
    }
    return true;
  }

  /* ---------- license photos ---------- */
  function shrink(file, cb) {
    var img = new Image(), url = URL.createObjectURL(file);
    img.onload = function () {
      var max = 1600, w = img.naturalWidth, h = img.naturalHeight, r = Math.min(1, max / Math.max(w, h));
      var c = document.createElement("canvas");
      c.width = Math.round(w * r); c.height = Math.round(h * r);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      cb(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = function () { URL.revokeObjectURL(url); cb(null); };
    img.src = url;
  }
  function setPhoto(side, data) {
    photos[side] = data;
    var shot = form.querySelector('[data-shot="' + side + '"]'), im = shot.querySelector("img");
    im.src = data; im.hidden = false;
    shot.querySelector("span").hidden = true;
    shot.classList.add("has");
    form.querySelector('[data-cam="' + side + '"]').textContent = "Retake photo";
    err.hidden = true; dirty = true;
  }
  Array.prototype.forEach.call(form.querySelectorAll("[data-id-side]"), function (inp) {
    inp.addEventListener("change", function () {
      var file = inp.files && inp.files[0], shot = form.querySelector('[data-shot="' + inp.dataset.idSide + '"]');
      if (!file) return;
      if (file.type && !/^image\//.test(file.type)) { fail("Please choose a photo (JPG, PNG or HEIC)."); return; }
      shot.classList.add("busy");
      shrink(file, function (data) {
        shot.classList.remove("busy");
        inp.value = ""; // keep the original file out of the form
        if (!data) { fail("We couldn't read that photo. Try taking it again, or choose a JPG or PNG."); return; }
        setPhoto(inp.dataset.idSide, data);
      });
    });
  });

  /* Live camera: the back camera on phones and tablets, the webcam on computers. If the browser has no
     camera access, phones fall back to their own camera app through the capture file input. */
  var cam = $("pf-cam"), camSide = "", stream = null, facing = "environment", shotData = "";
  var video = cam ? cam.querySelector("video") : null, still = cam ? cam.querySelector(".pf-cam-view img") : null;
  function stopStream() {
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null;
    if (video) video.srcObject = null;
  }
  function camMode(taken) {
    video.hidden = taken; still.hidden = !taken;
    $("pf-cam-snap").hidden = taken; $("pf-cam-retake").hidden = !taken; $("pf-cam-use").hidden = !taken;
  }
  function startStream() {
    stopStream();
    camMode(false);
    $("pf-cam-snap").disabled = true;
    $("pf-cam-tip").textContent = "Starting the camera…";
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } }
    }).then(function (s) {
      stream = s;
      video.srcObject = s;
      return video.play().catch(function () {});
    }).then(function () {
      $("pf-cam-snap").disabled = false;
      $("pf-cam-tip").textContent = "Hold the card flat inside the frame, in good light, with no glare.";
      return navigator.mediaDevices.enumerateDevices ? navigator.mediaDevices.enumerateDevices() : [];
    }).then(function (list) {
      var n = (list || []).filter(function (d) { return d.kind === "videoinput"; }).length;
      $("pf-cam-flip").hidden = n < 2;
    });
  }
  function closeCam() {
    stopStream();
    cam.hidden = true;
    document.body.classList.remove("pf-cam-open");
    var b = form.querySelector('[data-cam="' + camSide + '"]');
    if (b) b.focus();
  }
  function useCaptureInput(side) {
    var c = form.querySelector('[data-capture][data-id-side="' + side + '"]');
    if (c) c.click();
  }
  function openCam(side) {
    camSide = side;
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) || !window.isSecureContext) {
      useCaptureInput(side);
      return;
    }
    $("pf-cam-title").textContent = CAM_TITLE[side] || "Photo";
    cam.hidden = false;
    document.body.classList.add("pf-cam-open");
    startStream().catch(function (e) {
      stopStream();
      var blocked = e && (e.name === "NotAllowedError" || e.name === "SecurityError");
      cam.hidden = true;
      document.body.classList.remove("pf-cam-open");
      if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform))) {
        useCaptureInput(side); // let the phone's own camera app take it
        return;
      }
      fail(blocked
        ? "Camera access was blocked. Allow the camera for this site in your browser settings and try again, or use Upload a photo."
        : "We couldn't find a camera on this device. Use Upload a photo instead.");
    });
    $("pf-cam-cancel").focus();
  }
  if (cam) {
    Array.prototype.forEach.call(form.querySelectorAll("[data-cam]"), function (b) {
      b.addEventListener("click", function () { openCam(b.dataset.cam); });
    });
    $("pf-cam-snap").addEventListener("click", function () {
      var w = video.videoWidth, h = video.videoHeight;
      if (!w || !h) return;
      var r = Math.min(1, 1600 / Math.max(w, h)), c = document.createElement("canvas");
      c.width = Math.round(w * r); c.height = Math.round(h * r);
      c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
      shotData = c.toDataURL("image/jpeg", 0.85);
      still.src = shotData;
      camMode(true);
      $("pf-cam-tip").textContent = "Check that all four corners show and the text is sharp.";
      $("pf-cam-use").focus();
    });
    $("pf-cam-retake").addEventListener("click", function () {
      shotData = "";
      camMode(false);
      $("pf-cam-tip").textContent = "Hold the card flat inside the frame, in good light, with no glare.";
    });
    $("pf-cam-use").addEventListener("click", function () {
      if (shotData) setPhoto(camSide, shotData);
      shotData = "";
      closeCam();
    });
    $("pf-cam-cancel").addEventListener("click", closeCam);
    $("pf-cam-flip").addEventListener("click", function () {
      facing = facing === "environment" ? "user" : "environment";
      startStream().catch(function () { fail("We couldn't switch cameras."); });
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !cam.hidden) closeCam(); });
    window.addEventListener("pagehide", stopStream);
  }

  /* ---------- signature ---------- */
  function syncRep() {
    $("rep-fields").hidden = !isRep();
    $("sig-preview").textContent = $("sig-name").value.trim();
  }
  $("is-rep").addEventListener("change", syncRep);
  $("sig-name").addEventListener("input", syncRep);

  function signerLine() {
    var who = $("sig-name").value.trim();
    return isRep() ? who + " for " + patientName() + " (" + $("rep-rel").value.trim() + ")" : who;
  }
  function drawSign(box) {
    box.innerHTML = "";
    var lab = document.createElement("div");
    lab.className = "cf-sign-label";
    lab.textContent = box.dataset.sigLabel;
    box.appendChild(lab);
    if (box.dataset.signedAt) {
      var s = document.createElement("div");
      s.className = "cf-sign-ink";
      s.textContent = box.dataset.signedName;
      var m = document.createElement("div");
      m.className = "cf-sign-meta";
      m.textContent = "Signed electronically by " + box.dataset.signedLine + " on " + stamp(new Date(box.dataset.signedAt));
      var undo = document.createElement("button");
      undo.type = "button"; undo.className = "cf-sign-undo"; undo.textContent = "Undo";
      undo.onclick = function () { delete box.dataset.signedAt; drawSign(box); };
      box.appendChild(s); box.appendChild(m); box.appendChild(undo);
    } else {
      var b = document.createElement("button");
      b.type = "button"; b.className = "btn dk cf-sign-btn"; b.textContent = "Sign";
      b.onclick = function () {
        box.dataset.signedAt = new Date().toISOString();
        box.dataset.signedName = $("sig-name").value.trim();
        box.dataset.signedLine = signerLine();
        dirty = true;
        drawSign(box);
      };
      box.appendChild(b);
    }
  }

  function prepareConsent() {
    var p = pathway();
    Array.prototype.forEach.call(form.querySelectorAll("[data-pathway-form]"), function (d) { d.hidden = d.dataset.pathwayForm !== p; });
    var cf = activeForm();
    if (!cf) return;
    var fill = {
      name: patientName(), dob: fmtDate(val("dob")), contact: val("phone") + " / " + val("email"),
      today: new Date().toLocaleDateString("en-US"), provider: val("provider")
    };
    Array.prototype.forEach.call(cf.querySelectorAll("[data-fill]"), function (dd) { dd.textContent = fill[dd.dataset.fill] || ""; });
    Array.prototype.forEach.call(cf.querySelectorAll("[data-rep]"), function (r) {
      r.hidden = !isRep();
      r.querySelector("[data-rep-name]").value = $("rep-name").value.trim();
      r.querySelector("[data-rep-rel]").value = $("rep-rel").value.trim();
    });
    Array.prototype.forEach.call(cf.querySelectorAll(".cf-sign"), function (box) {
      // A changed name or representative choice means earlier signatures no longer match: sign again.
      if (box.dataset.signedAt && box.dataset.signedLine !== signerLine()) delete box.dataset.signedAt;
      drawSign(box);
    });
  }
  form.addEventListener("change", function (e) {
    var t = e.target;
    if (t.dataset && t.dataset.optional === "card" && t.type === "checkbox") {
      var c = t.closest(".consent-form").querySelector("[data-card-fields]");
      c.hidden = !t.checked;
    }
    dirty = true;
  });

  /* ---------- review ---------- */
  function prepareReview() {
    var cf = activeForm(), sum = $("pf-summary");
    var rows = [["Patient", patientName()], ["Date of birth", fmtDate(val("dob"))], ["Phone", val("phone")], ["Email", val("email")]];
    if (mode === "new") {
      var svc = Array.prototype.map.call(form.querySelectorAll('input[name="service"]:checked'), function (c) { return c.nextElementSibling.textContent; });
      rows.push(["Address", [val("line1"), val("line2"), val("city") + ", " + val("state").toUpperCase() + " " + val("zip")].filter(Boolean).join(", ")]);
      rows.push(["Services", svc.join(", ")]);
      rows.push(["Driver's license", "Front and back photos added"]);
      if (insuranceGiven()) {
        var cards = (photos.ins_front ? 1 : 0) + (photos.ins_back ? 1 : 0);
        rows.push(["Insurance", [val("ins_payer"), cards ? cards + " card photo" + (cards === 1 ? "" : "s") : ""].filter(Boolean).join(", ")]);
      } else rows.push(["Insurance", "None added"]);
    }
    if (isRep()) rows.push(["Signed by", $("rep-name").value.trim() + " (" + $("rep-rel").value.trim() + ")"]);
    if (cf) {
      var n = Array.prototype.filter.call(cf.querySelectorAll(".cf-sign"), function (b) { return b.dataset.signedAt; }).length;
      rows.push(["Consent form", cf.querySelector(".cf-title").textContent + " (" + n + " signature" + (n === 1 ? "" : "s") + ")"]);
    }
    sum.innerHTML = "";
    var dl = document.createElement("dl");
    rows.forEach(function (r) {
      var d = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = r[0]; dd.textContent = r[1];
      d.appendChild(dt); d.appendChild(dd); dl.appendChild(d);
    });
    sum.appendChild(dl);
    if (!endpoint) { $("pf-closed").hidden = false; btnSend.disabled = true; }
    else if (turnstileKey && !window.__pfTs) loadTurnstile();
  }

  function loadTurnstile() {
    window.__pfTs = true;
    window.pfTurnstileReady = function () { window.turnstile.render("#pf-turnstile", { sitekey: turnstileKey }); };
    var sc = document.createElement("script");
    sc.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=pfTurnstileReady&render=explicit";
    sc.async = true;
    document.head.appendChild(sc);
  }

  $("pf-print").addEventListener("click", function () {
    var cf = activeForm();
    if (cf) cf.closest(".pf-step").classList.add("pf-print");
    window.print();
    if (cf) cf.closest(".pf-step").classList.remove("pf-print");
  });

  /* ---------- send ---------- */
  function consentText(cf) {
    var c = cf.cloneNode(true);
    Array.prototype.forEach.call(c.querySelectorAll(".cf-fill, .cf-sign, .cf-rep, .cf-card, input, textarea"), function (x) { x.remove(); });
    return c.textContent.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
  }
  function sha256(text) {
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
    });
  }
  function buildConsent(cf) {
    var text = consentText(cf);
    return sha256(text).then(function (hash) {
      var o = {
        key: cf.dataset.form, version: form.dataset.version, title: cf.querySelector(".cf-title").textContent,
        text: text, text_sha256: hash, checks: [], choices: {}, plan: {}, signatures: []
      };
      Array.prototype.forEach.call(cf.querySelectorAll('input[type="checkbox"][data-label]'), function (c) {
        o.checks.push({ label: c.dataset.label, checked: c.checked });
      });
      Array.prototype.forEach.call(cf.querySelectorAll('input[type="radio"]:checked'), function (r) {
        o.choices[r.name.split("__")[1]] = { value: r.value, label: r.dataset.label };
      });
      Array.prototype.forEach.call(cf.querySelectorAll("textarea[data-label]"), function (t) {
        o.plan[t.name.split("__")[1]] = { label: t.dataset.label, value: t.value.trim() };
      });
      var card = cf.querySelector('[data-optional="card"]');
      if (card && card.checked) {
        o.card_on_file = { cardholder: cf.querySelector('[name$="__cardholder"]').value.trim(), last4: cf.querySelector('[name$="__card_last4"]').value.trim() };
      }
      Array.prototype.forEach.call(cf.querySelectorAll(".cf-sign"), function (b) {
        var h = b, sec = "";
        while ((h = h.previousElementSibling || (h.parentElement !== cf ? h.parentElement : null))) { if (h.tagName === "H3") { sec = h.textContent; break; } }
        if (b.dataset.signedAt) o.signatures.push({ label: b.dataset.sigLabel, section: sec, typed_name: b.dataset.signedName, signed_at: b.dataset.signedAt });
      });
      return o;
    });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!endpoint || sent) return;
    for (var i = 0; i < steps.length - 1; i++) {
      if (!checkStep(steps[i])) { var bad = i; show(bad); checkStep(steps[bad]); return; }
    }
    var tsInput = form.querySelector('[name="cf-turnstile-response"]');
    if (turnstileKey && !(tsInput && tsInput.value)) return fail("Please complete the check above the Send button.");
    btnSend.disabled = true; btnSend.textContent = "Sending…";
    buildConsent(activeForm()).then(function (consent) {
      var payload = {
        intake_key: intakeKey, turnstile_token: tsInput ? tsInput.value : "", hp: val("website"),
        kind: mode === "peptide" ? "peptide_consent" : "new_patient",
        services: Array.prototype.map.call(form.querySelectorAll('input[name="service"]:checked'), function (c) { return c.value; }),
        form_version: form.dataset.version,
        patient: {
          first_name: val("first"), last_name: val("last"), date_of_birth: val("dob"),
          phone: val("phone"), email: val("email"), provider: val("provider"),
          address: mode === "new" ? { line1: val("line1"), line2: val("line2"), city: val("city"), state: val("state").toUpperCase(), zip: val("zip") } : null
        },
        signer: { typed_name: $("sig-name").value.trim(), is_representative: isRep(),
                  representative_name: isRep() ? $("rep-name").value.trim() : "", representative_relationship: isRep() ? $("rep-rel").value.trim() : "",
                  esign_agreed: $("esign-ok").checked },
        id_documents: mode === "new" ? ["front", "back"].map(function (s) {
          return { side: s, content_type: "image/jpeg", data_base64: photos[s].split(",")[1] };
        }) : [],
        consents: [consent]
      };
      if (mode === "new" && insuranceGiven()) {
        payload.insurance_cards = ["ins_front", "ins_back"].filter(function (s) { return photos[s]; }).map(function (s) {
          return { side: s.slice(4), content_type: "image/jpeg", data_base64: photos[s].split(",")[1] };
        });
        payload.insurance = { payer: val("ins_payer"), member_id: val("ins_member"), group_number: val("ins_group"), holder_name: val("ins_holder"), relationship: val("ins_rel") };
      }
      return fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; });
    }).then(function (res) {
      if (!res.ok || !res.j.ok) throw new Error("send");
      sent = true;
      photos = {};
      steps.forEach(function (s) { s.hidden = true; });
      tabs.hidden = true;
      form.querySelector(".pf-nav").hidden = true;
      $("pf-ref").textContent = res.j.reference || "";
      $("pf-done").hidden = false;
      form.scrollIntoView({ block: "start" });
    }).catch(function () {
      btnSend.disabled = false; btnSend.textContent = "Send my forms";
      if (window.turnstile) try { window.turnstile.reset("#pf-turnstile"); } catch (x) {}
      fail("We couldn't send your forms. Check your connection and try again, or call (865) 740-9361.");
    });
  });

  btnNext.addEventListener("click", function () { if (checkStep(steps[cur])) show(cur + 1); });
  btnBack.addEventListener("click", function () { show(cur - 1); });
  window.addEventListener("beforeunload", function (e) { if (dirty && !sent) { e.preventDefault(); e.returnValue = ""; } });
  show(0, true);
})();
