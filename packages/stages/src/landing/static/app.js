/* Opportunity Engine landing page script. Cookieless: no cookies, no localStorage, no third parties.
   Sends anonymous events (pageview, scroll depth, button clicks) and the waitlist form to the edge Worker. */
(function () {
  "use strict";
  var body = document.body;
  var TEST = body.getAttribute("data-test") || "";
  var EDGE = (body.getAttribute("data-edge") || "").replace(/\/+$/, "");
  var CONSENT_HASH = body.getAttribute("data-consent-hash") || "";
  var PREVIEW = !EDGE;
  var FAKE_DOOR_TEXT = "Not available yet. Join the waitlist and get launch pricing.";

  // A/B headline: both are in the page (escaped by the template); one is chosen per page view (nothing is stored, so
  // a returning visitor may see either).
  var variant = "a";
  var headlineB = document.querySelector('#headline [data-variant="b"]');
  if (headlineB && Math.random() < 0.5) {
    variant = "b";
    var headlineA = document.querySelector('#headline [data-variant="a"]');
    if (headlineA) headlineA.hidden = true;
    headlineB.hidden = false;
  }

  var utm = {};
  try {
    var params = new URLSearchParams(window.location.search);
    ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].forEach(function (k) {
      var v = params.get(k);
      if (v) utm[k] = v.slice(0, 100);
    });
  } catch (e) {}

  function payload(extra) {
    var p = { t: TEST, v: variant, p: window.location.pathname, r: document.referrer || "", u: utm };
    for (var k in extra) p[k] = extra[k];
    return JSON.stringify(p);
  }

  function send(type, value) {
    if (PREVIEW) return;
    var data = payload({ e: type, x: value || "" });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(EDGE + "/e", new Blob([data], { type: "text/plain" }))) return;
    } catch (e) {}
    try {
      fetch(EDGE + "/e", { method: "POST", body: data, keepalive: true, headers: { "content-type": "text/plain" } });
    } catch (e) {}
  }

  function postJson(path, obj) {
    return fetch(EDGE + path, { method: "POST", body: JSON.stringify(obj), headers: { "content-type": "text/plain" } }).then(function (r) {
      return r.json().catch(function () {
        return { ok: false, error: "Unexpected response (" + r.status + ")" };
      });
    });
  }

  send("pageview");

  // Scroll depth, each threshold once.
  var marks = [25, 50, 75, 100];
  var sent = {};
  function onScroll() {
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var pct = max <= 0 ? 100 : Math.round((window.scrollY / max) * 100);
    marks.forEach(function (m) {
      if (pct >= m && !sent[m]) {
        sent[m] = true;
        send("scroll", String(m));
      }
    });
  }
  window.addEventListener("scroll", onScroll, { passive: true });

  document.querySelectorAll("[data-cta]").forEach(function (el) {
    el.addEventListener("click", function () {
      send("cta_click", el.getAttribute("data-cta") || "");
    });
  });

  // Fake door: disclose immediately on click (SPEC guardrail 4), then point to the waitlist.
  var fakeDoor = document.getElementById("fake-door");
  if (fakeDoor) {
    fakeDoor.addEventListener("click", function () {
      send("fake_door_click", fakeDoor.getAttribute("data-price") || "");
      // Shown next to the button and at the waitlist, so it is on screen wherever the page ends up.
      ["fake-door-note", "fake-door-note-2"].forEach(function (id) {
        var note = document.getElementById(id);
        if (note) {
          note.textContent = FAKE_DOOR_TEXT;
          note.hidden = false;
        }
      });
      var email = document.querySelector("#signup input[name=email]");
      if (email) email.focus();
    });
  }

  var signup = document.getElementById("signup");
  var survey = document.getElementById("survey");
  var surveyToken = "";
  function msg(id, text, ok) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.className = "msg " + (ok ? "ok" : "err");
  }

  if (signup) {
    signup.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var email = signup.querySelector("input[name=email]").value.trim();
      var consent = signup.querySelector("input[name=consent]").checked;
      var hp = signup.querySelector("input[name=website]").value;
      if (!email || email.indexOf("@") < 1) return msg("signup-msg", "Please enter your email address.", false);
      if (!consent) return msg("signup-msg", "Please tick the box to agree to receive emails. We only email you if you agree.", false);
      if (PREVIEW) return msg("signup-msg", "Preview: nothing is sent.", true);
      var button = signup.querySelector("button[type=submit]");
      button.disabled = true;
      postJson("/signup", { t: TEST, v: variant, email: email, consent: true, hp: hp, ch: CONSENT_HASH, r: document.referrer || "", u: utm })
        .then(function (res) {
          if (!res.ok) {
            button.disabled = false;
            return msg("signup-msg", res.error || "Something went wrong. Please try again.", false);
          }
          signup.hidden = true;
          msg("joined", res.duplicate ? "You are already on the list. Thank you!" : "Thank you! You are on the waitlist.", true);
          var joined = document.getElementById("joined");
          if (joined) joined.hidden = false;
          if (res.survey_token && survey) {
            surveyToken = res.survey_token;
            survey.hidden = false;
          }
          if (res.manage_token) {
            var link = document.getElementById("manage-link");
            if (link) link.setAttribute("href", "your-data.html#token=" + encodeURIComponent(res.manage_token));
            var manage = document.getElementById("manage");
            if (manage) manage.hidden = false;
          }
        })
        .catch(function () {
          button.disabled = false;
          msg("signup-msg", "Network error. Please try again.", false);
        });
    });
  }

  if (survey) {
    survey.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var answers = Array.prototype.map.call(survey.querySelectorAll("textarea"), function (t) {
        return t.value.trim();
      });
      postJson("/survey", { token: surveyToken, answers: answers })
        .then(function (res) {
          if (res.ok) {
            survey.hidden = true;
            msg("joined", "Thank you for the answers! That helps a lot.", true);
          } else msg("survey-msg", res.error || "Could not send the answers.", false);
        })
        .catch(function () {
          msg("survey-msg", "Network error. Please try again.", false);
        });
    });
  }

  // your-data.html: unsubscribe / delete with the token from the link, or delete by email.
  var tokenMatch = /token=([^&]+)/.exec(window.location.hash || "");
  var manageToken = tokenMatch ? decodeURIComponent(tokenMatch[1]) : "";
  var withToken = document.getElementById("with-token");
  if (withToken && manageToken) withToken.hidden = false;
  function act(path, data, outId) {
    if (PREVIEW) return msg(outId, "Preview: nothing is sent.", true);
    postJson(path, data)
      .then(function (res) {
        msg(outId, res.ok ? "Done." : res.error || "Something went wrong.", !!res.ok);
      })
      .catch(function () {
        msg(outId, "Network error. Please try again.", false);
      });
  }
  var unsub = document.getElementById("unsubscribe-btn");
  if (unsub) unsub.addEventListener("click", function () { act("/unsubscribe", { token: manageToken }, "token-msg"); });
  var del = document.getElementById("delete-btn");
  if (del) del.addEventListener("click", function () { act("/delete", { token: manageToken }, "token-msg"); });
  var byEmail = document.getElementById("delete-by-email");
  if (byEmail) {
    byEmail.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var email = byEmail.querySelector("input[name=email]").value.trim();
      if (!email) return msg("email-msg", "Please enter the email address you signed up with.", false);
      act("/delete", { t: TEST, email: email }, "email-msg");
    });
  }
})();
