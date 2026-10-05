/* Opportunity Engine page script (oe/oe.js). Every landing page includes it; the page's own design is the agent's.
   It is the only code that talks to the edge: cookieless events, the waitlist signup with CASL consent, the survey,
   and unsubscribe/delete on your-data.html. No cookies, no browser storage, no third parties.

   The page marks its elements with data-oe attributes (see PAGE_CONTRACT in packages/stages/src/landing/page.ts):
     form[data-oe=signup]          input[type=email][name=email], input[type=checkbox][name=consent], a submit button,
                                   and [data-oe=consent-text] in the checkbox's label: this script writes the exact
                                   consent text into it. Sends consent only when the visitor ticked the box.
     [data-oe=message]             status/error text for the signup form (created at the end of the form if missing)
     [data-oe=joined]              hidden; shown after a signup. [data-oe=joined-text] inside gets the thank-you text
     form[data-oe=survey]          hidden; shown after a signup: textarea[name=q1|q2|q3] with their questions
     a[data-oe=manage]             hidden; shown after a signup, links to your-data.html with the visitor's token
     [data-oe=fake-door]           a price button that is not a sale; [data-oe=fake-door-note] (hidden) gets the
                                   disclosure text and is shown on click
     [data-oe-cta=name]            clicks are counted
     [data-oe-variant=a|b]         A/B headline: one variant is shown per page view
   The page can style states with html[data-oe-state=sending|joined|error] and listen to oe:joined, oe:error,
   oe:fake-door and oe:survey-sent events on document. */
(function () {
  "use strict";
  var OE = /*OE_CONFIG*/ { test: "", edge: "", consentText: "", consentHash: "", fakeDoorText: "", preview: true };
  var EDGE = (OE.edge || "").replace(/\/+$/, "");
  var PREVIEW = !EDGE || OE.preview;
  var root = document.documentElement;

  function $(sel, scope) { return (scope || document).querySelector(sel); }
  function $all(sel, scope) { return Array.prototype.slice.call((scope || document).querySelectorAll(sel)); }
  function emit(name, detail) {
    try { document.dispatchEvent(new CustomEvent(name, { detail: detail || {} })); } catch (e) {}
  }
  function show(el) { if (el) el.hidden = false; }
  function hide(el) { if (el) el.hidden = true; }
  function state(s) { root.setAttribute("data-oe-state", s); }

  // The exact consent text (CASL), written by this script so it always matches what the edge expects.
  $all("[data-oe=consent-text]").forEach(function (el) { el.textContent = OE.consentText; });

  // A/B headline: one variant per page view (nothing is stored, so a returning visitor may see either).
  var variant = "a";
  if ($('[data-oe-variant="b"]') && Math.random() < 0.5) variant = "b";
  $all("[data-oe-variant]").forEach(function (el) { el.hidden = el.getAttribute("data-oe-variant") !== variant; });

  var utm = {};
  try {
    var params = new URLSearchParams(window.location.search);
    ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].forEach(function (k) {
      var v = params.get(k);
      if (v) utm[k] = v.slice(0, 100);
    });
  } catch (e) {}

  function send(type, value) {
    if (PREVIEW) return;
    var data = JSON.stringify({ t: OE.test, v: variant, p: window.location.pathname, r: document.referrer || "", u: utm, e: type, x: value || "" });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(EDGE + "/e", new Blob([data], { type: "text/plain" }))) return;
    } catch (e) {}
    try { fetch(EDGE + "/e", { method: "POST", body: data, keepalive: true, headers: { "content-type": "text/plain" } }); } catch (e) {}
  }

  function postJson(path, obj) {
    return fetch(EDGE + path, { method: "POST", body: JSON.stringify(obj), headers: { "content-type": "text/plain" } }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "Unexpected response (" + r.status + ")" }; });
    });
  }

  send("pageview");

  var marks = [25, 50, 75, 100];
  var sent = {};
  window.addEventListener("scroll", function () {
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var pct = max <= 0 ? 100 : Math.round((window.scrollY / max) * 100);
    marks.forEach(function (m) {
      if (pct >= m && !sent[m]) { sent[m] = true; send("scroll", String(m)); }
    });
  }, { passive: true });

  $all("[data-oe-cta]").forEach(function (el) {
    el.addEventListener("click", function () { send("cta_click", el.getAttribute("data-oe-cta") || ""); });
  });

  // Fake door (SPEC guardrail 4): disclose immediately on click, then point to the waitlist.
  $all("[data-oe=fake-door]").forEach(function (button) {
    button.addEventListener("click", function () {
      send("fake_door_click", button.getAttribute("data-oe-price") || "");
      $all("[data-oe=fake-door-note]").forEach(function (note) { note.textContent = OE.fakeDoorText; show(note); });
      emit("oe:fake-door");
      var email = $("form[data-oe=signup] input[name=email]");
      if (email) { try { email.focus({ preventScroll: true }); } catch (e) { email.focus(); } }
    });
  });

  function message(form, text, ok) {
    var el = $("[data-oe=message]", form);
    if (!el) {
      el = document.createElement("p");
      el.setAttribute("data-oe", "message");
      el.setAttribute("role", "alert");
      form.appendChild(el);
    }
    el.textContent = text;
    el.setAttribute("data-oe-ok", ok ? "true" : "false");
  }

  function joinedText(text) {
    var target = $("[data-oe=joined-text]");
    if (target) target.textContent = text;
  }

  var surveyToken = "";
  var signup = $("form[data-oe=signup]");
  if (signup) {
    signup.setAttribute("novalidate", "");
    // Honeypot for bots, out of sight and out of the tab order.
    var hp = document.createElement("input");
    hp.type = "text"; hp.name = "website"; hp.tabIndex = -1; hp.autocomplete = "off";
    hp.setAttribute("aria-hidden", "true");
    hp.style.position = "absolute"; hp.style.left = "-10000px"; hp.style.width = "1px"; hp.style.height = "1px"; hp.style.opacity = "0";
    signup.appendChild(hp);

    signup.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var emailInput = $("input[name=email]", signup);
      var box = $("input[type=checkbox][name=consent]", signup);
      var shown = $("[data-oe=consent-text]", signup);
      var email = emailInput ? emailInput.value.trim() : "";
      if (!email || email.indexOf("@") < 1) return message(signup, "Please enter your email address.", false);
      if (!box || !box.checked) return message(signup, "Please tick the box to agree to receive emails. We only email you if you agree.", false);
      // Never send consent for wording the visitor didn't see.
      if (!shown || shown.textContent.replace(/\s+/g, " ").trim() !== OE.consentText) return message(signup, "This page cannot take signups right now.", false);
      var done = function (res) {
        hide(signup);
        state("joined");
        show($("[data-oe=joined]"));
        joinedText(res.duplicate ? "You are already on the list. Thank you!" : "Thank you! You are on the waitlist.");
        if (res.survey_token) { surveyToken = res.survey_token; show($("form[data-oe=survey]")); }
        var manage = $("a[data-oe=manage]");
        if (manage && res.manage_token) { manage.setAttribute("href", "your-data.html#token=" + encodeURIComponent(res.manage_token)); show(manage); }
        emit("oe:joined", { duplicate: !!res.duplicate });
      };
      if (PREVIEW) {
        // Shows what a visitor would see next; nothing leaves the page.
        done({ ok: true, survey_token: "preview", manage_token: "" });
        joinedText("Preview: nothing was sent. A visitor would now be on the waitlist.");
        return;
      }
      var button = $("button[type=submit], button:not([type])", signup);
      if (button) button.disabled = true;
      state("sending");
      postJson("/signup", { t: OE.test, v: variant, email: email, consent: true, hp: hp.value, ch: OE.consentHash, r: document.referrer || "", u: utm })
        .then(function (res) {
          if (!res.ok) {
            if (button) button.disabled = false;
            state("error");
            emit("oe:error", { error: res.error || "" });
            return message(signup, res.error || "Something went wrong. Please try again.", false);
          }
          done(res);
        })
        .catch(function () {
          if (button) button.disabled = false;
          state("error");
          emit("oe:error", { error: "network" });
          message(signup, "Network error. Please try again.", false);
        });
    });
  }

  var survey = $("form[data-oe=survey]");
  if (survey) {
    survey.setAttribute("novalidate", "");
    survey.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var answers = ["q1", "q2", "q3"].map(function (n) { var t = $('[name="' + n + '"]', survey); return t ? t.value.trim() : ""; });
      var finish = function () { hide(survey); joinedText("Thank you for the answers! That helps a lot."); emit("oe:survey-sent"); };
      if (PREVIEW) return finish();
      postJson("/survey", { token: surveyToken, answers: answers })
        .then(function (res) { if (res.ok) finish(); else message(survey, res.error || "Could not send the answers.", false); })
        .catch(function () { message(survey, "Network error. Please try again.", false); });
    });
  }

  // your-data.html (generated by the pipeline): unsubscribe / delete with the token from the link, or delete by email.
  var tokenMatch = /token=([^&]+)/.exec(window.location.hash || "");
  var manageToken = tokenMatch ? decodeURIComponent(tokenMatch[1]) : "";
  if (manageToken) show($("[data-oe=with-token]"));
  function act(path, data, out) {
    if (PREVIEW) return message(out, "Preview: nothing is sent.", true);
    postJson(path, data)
      .then(function (res) { message(out, res.ok ? "Done." : res.error || "Something went wrong.", !!res.ok); })
      .catch(function () { message(out, "Network error. Please try again.", false); });
  }
  var withToken = $("[data-oe=with-token]");
  var unsub = $("[data-oe=unsubscribe]");
  if (unsub) unsub.addEventListener("click", function () { act("/unsubscribe", { token: manageToken }, withToken); });
  var del = $("[data-oe=delete]");
  if (del) del.addEventListener("click", function () { act("/delete", { token: manageToken }, withToken); });
  var byEmail = $("form[data-oe=delete-by-email]");
  if (byEmail) {
    byEmail.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var email = $("input[name=email]", byEmail).value.trim();
      if (!email) return message(byEmail, "Please enter the email address you signed up with.", false);
      act("/delete", { t: OE.test, email: email }, byEmail);
    });
  }
})();
