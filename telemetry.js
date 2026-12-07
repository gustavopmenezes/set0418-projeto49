(function () {
  "use strict";

  var POSTHOG_KEY = "phc_xPmqtuLp8ZXagVPWBHpxBJXMrbCw4cWDUxFwSRNZTVzc";
  var POSTHOG_HOST = "https://us.i.posthog.com";
  var CLARITY_ID = "wjxtr970qr";
  var GA4_ID = "G-QM9B78X42B";
  var NTFY_TOPIC = "gpm-set0418-p49-b853e789bdf6";
  var NTFY_URL = "https://ntfy.sh/" + NTFY_TOPIC;
  var OWNER_EMAIL = "gustavopmenezes@usp.br";

  var host = String(location.hostname || "");
  var isProdHost = host === "gustavopmenezes.github.io";
  var params = new URLSearchParams(location.search || "");
  var testNotifyOverride = params.get("test_notify") === "1";

  // Owner opt-out (?eu=1 / ?owner=1 / ?eu=0)
  var euParam = params.get("eu") || params.get("owner");
  if (euParam === "1") {
    try { localStorage.setItem("p49_is_owner", "1"); } catch (e) {}
    showOwnerToast("Modo dono ativado neste navegador: seus acessos não disparam notificações.");
  } else if (euParam === "0") {
    try { localStorage.removeItem("p49_is_owner"); } catch (e) {}
    showOwnerToast("Modo dono desativado: notificações normais restauradas.");
  }

  var isOwner = false;
  try { isOwner = localStorage.getItem("p49_is_owner") === "1"; } catch (e) {}
  if (isOwner && typeof console !== "undefined") {
    console.info("Telemetry: modo dono ativo (sem notificações de teste)");
  }

  var ua = String(navigator.userAgent || "");
  var isBot = /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|telegrambot|preview|headless|lighthouse/i.test(ua);

  function showOwnerToast(msg) {
    var inject = function () {
      var d = document.createElement("div");
      d.textContent = msg;
      d.style.cssText =
        "position:fixed;bottom:14px;right:14px;z-index:99999;background:#065f46;color:#ecfdf5;" +
        "border:1px solid #34d399;border-radius:10px;padding:8px 14px;font:600 12px/1.35 system-ui,sans-serif;" +
        "box-shadow:0 8px 24px rgba(0,0,0,.35);max-width:340px;";
      document.body.appendChild(d);
      setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 5000);
    };
    if (document.body) inject();
    else document.addEventListener("DOMContentLoaded", inject, { once: true });
  }

  function getDistinctId() {
    try {
      var id = localStorage.getItem("p49_uid");
      if (!id) {
        id = "p49_" + (crypto.randomUUID ? crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)));
        localStorage.setItem("p49_uid", id);
      }
      return id;
    } catch (e) {
      return "p49_" + Date.now().toString(36);
    }
  }

  function detectDevice() {
    if (/iPhone/i.test(ua)) return "iPhone (iOS)";
    if (/iPad/i.test(ua)) return "iPad (iPadOS)";
    if (/Android/i.test(ua)) return "Android";
    if (/Windows/i.test(ua)) return "Windows PC";
    if (/Macintosh|Mac OS/i.test(ua)) return "Mac";
    if (/Linux/i.test(ua)) return "Linux";
    return "Outro dispositivo";
  }

  function classifyVisit() {
    var p = String(location.pathname || "/");
    var entryPage = "Portal BIM 3D";
    if (p.indexOf("/pdf") >= 0) entryPage = "PDF Completo TCC (/pdf)";
    else if (p.indexOf("/deck") >= 0) entryPage = "Slides (/deck)";
    else if (p.indexOf("/3d") >= 0) entryPage = "Visualizador 3D (/3d)";

    var ref = String(document.referrer || "");
    var refHost = "";
    if (ref) {
      try { refHost = new URL(ref).hostname.toLowerCase(); } catch (e) { refHost = ref.toLowerCase(); }
    }
    var utm = params.get("utm_source") || "";
    var src = params.get("src") || "";
    var isMob = /Mobi|Android|iPhone|iPad|iPod/i.test(ua);

    var originLabel = "Acesso Direto";
    if (src === "qr" || (!ref && isMob)) {
      originLabel = "📱 Provável QR Code / Acesso Direto Mobile";
    } else if (!ref) {
      originLabel = "💻 Acesso Direto (Desktop / Link digitado ou PDF)";
    } else if (/whatsapp|wa\.me/i.test(refHost)) {
      originLabel = "💬 WhatsApp (" + refHost + ")";
    } else if (/t\.co|twitter|x\.com/i.test(refHost)) {
      originLabel = "𝕏 X / Twitter (" + refHost + ")";
    } else if (/linkedin/i.test(refHost)) {
      originLabel = "💼 LinkedIn (" + refHost + ")";
    } else if (/telegram|t\.me/i.test(refHost)) {
      originLabel = "✈ Telegram (" + refHost + ")";
    } else if (/github/i.test(refHost)) {
      originLabel = "🐙 GitHub (" + refHost + ")";
    } else if (/google/i.test(refHost)) {
      originLabel = "🔍 Google (" + refHost + ")";
    } else if (/usp\.br|edisciplinas|jupiter/i.test(refHost)) {
      originLabel = "🎓 USP / e-Disciplinas (" + refHost + ")";
    } else if (/mail\.|outlook|gmail/i.test(refHost)) {
      originLabel = "✉️ E-mail (" + refHost + ")";
    } else {
      originLabel = "🌐 Referência (" + refHost + ")";
    }

    var tz = "";
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) {}

    return {
      entry_page: entryPage,
      path: p + (location.search || "") + (location.hash || ""),
      origin_label: originLabel,
      referrer: ref || "(direto)",
      referrer_host: refHost || "(direto)",
      utm_source: utm || "",
      src_param: src || "",
      device: detectDevice(),
      is_mobile: isMob,
      language: String(navigator.language || ""),
      timezone: tz,
      screen: (window.screen ? screen.width + "x" + screen.height : ""),
      viewport: window.innerWidth + "x" + window.innerHeight
    };
  }

  var ctx = classifyVisit();
  var distinctId = getDistinctId();

  // Direct fast capture beacon (critical for /pdf fast redirect)
  function sendFastCaptureBeacon(eventName, props) {
    if (!isProdHost) return;
    var payload = JSON.stringify({
      api_key: POSTHOG_KEY,
      event: eventName,
      distinct_id: distinctId,
      properties: Object.assign({
        $current_url: location.href,
        $referrer: document.referrer || "",
        project: "set0418-projeto49",
        course: "SET0418-EESC-USP",
        is_owner: isOwner
      }, ctx, props || {})
    });
    try {
      if (navigator.sendBeacon) {
        var blob = new Blob([payload], { type: "text/plain" });
        if (navigator.sendBeacon(POSTHOG_HOST + "/capture/", blob)) return;
      }
    } catch (e) {}
    try {
      fetch(POSTHOG_HOST + "/capture/", {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: payload,
        keepalive: true
      }).catch(function () {});
    } catch (e) {}
  }

  // Send ASCII-safe headers & UTF-8 body to ntfy.sh
  function sendNtfy(titleAscii, tagsAscii, messageBody) {
    if (isBot || isOwner) return;
    if (!isProdHost && !testNotifyOverride) return;
    try {
      fetch(NTFY_URL, {
        method: "POST",
        headers: {
          "Title": titleAscii,
          "Tags": tagsAscii,
          "Priority": "default",
          "Click": "https://us.posthog.com"
        },
        body: messageBody,
        keepalive: true
      }).catch(function () {});
    } catch (e) {}
  }

  // Initial visit push notification (once per browser session)
  function notifyVisit() {
    var notified = false;
    try { notified = sessionStorage.getItem("p49_notified_open") === "1"; } catch (e) {}
    if (notified) return;
    try { sessionStorage.setItem("p49_notified_open", "1"); } catch (e) {}

    var body = [
      "Página: " + ctx.entry_page,
      "Origem: " + ctx.origin_label,
      "Dispositivo: " + ctx.device + " (" + ctx.viewport + ")",
      "Idioma / Fuso: " + (ctx.language || "-") + " · " + (ctx.timezone || "-"),
      "URL: " + location.href
    ].join("\n");

    sendNtfy("Projeto 49 - Novo acesso", "building_construction,eyes", body);
  }

  window.__p49NotifyMilestone = function (kind, detail) {
    var key = "p49_notified_" + kind;
    try { if (sessionStorage.getItem(key) === "1") return; } catch (e) {}
    try { sessionStorage.setItem(key, "1"); } catch (e) {}

    var titleMap = {
      tour_completed: "Projeto 49 - Visitante concluiu o tour!",
      contact_clicked: "Projeto 49 - Contato clicado!"
    };
    var tagMap = {
      tour_completed: "checkered_flag,star",
      contact_clicked: "envelope,bell"
    };
    var body = [
      "Marco: " + (detail || kind),
      "Origem: " + ctx.origin_label,
      "Dispositivo: " + ctx.device,
      "Página: " + ctx.entry_page
    ].join("\n");
    sendNtfy(titleMap[kind] || "Projeto 49 - Evento", tagMap[kind] || "bell", body);
  };

  window.__p49Track = function (eventName, props) {
    if (!isProdHost) return;
    var enriched = Object.assign({}, props || {}, {
      entry_page: ctx.entry_page,
      origin_label: ctx.origin_label,
      is_owner: isOwner
    });
    if (window.posthog && typeof window.posthog.capture === "function" && window.posthog.__loaded) {
      try { window.posthog.capture(eventName, enriched); } catch (e) {}
    } else {
      sendFastCaptureBeacon(eventName, enriched);
    }
    if (typeof window.gtag === "function") {
      try { window.gtag("event", eventName, enriched); } catch (e) {}
    }
  };

  // Helper exposed for copy-email buttons cleanly
  window.__p49CopyEmail = function (btnEl, sourceLabel) {
    var done = function () {
      if (btnEl) {
        var orig = btnEl.dataset.origTxt || btnEl.textContent;
        btnEl.dataset.origTxt = orig;
        btnEl.textContent = "✓ Copiado!";
        setTimeout(function () { btnEl.textContent = orig; }, 2400);
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(OWNER_EMAIL).then(done).catch(done);
    } else {
      try {
        var ta = document.createElement("textarea");
        ta.value = OWNER_EMAIL;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      } catch (e) {}
      done();
    }
    window.__p49Track("projeto49_contact_clicked", { method: "copy_email", source: sourceLabel || "ui" });
    window.__p49NotifyMilestone("contact_clicked", "Copiou " + OWNER_EMAIL + " (" + (sourceLabel || "UI") + ")");
  };

  // Initialize PostHog, Clarity & GA4 only on live GitHub Pages host
  if (isProdHost && !isBot) {
    // 1. Immediate lightweight beacon on /pdf (since /pdf redirects quickly)
    if (ctx.path.indexOf("/pdf") >= 0) {
      sendFastCaptureBeacon("projeto49_visit_started", { immediate_beacon: true });
      sendFastCaptureBeacon("projeto49_pdf_opened", { target: "SET0418-Projeto49-Memorial-Completo-TCC.pdf" });
    } else {
      // 2. Official PostHog JS SDK snippet
      !function (t, e) {
        var o, n, p, r;
        e.__SV || (window.posthog = e, e._i = [], e.init = function (i, s, a) {
          function g(t, e) {
            var o = e.split(".");
            2 == o.length && (t = t[o[0]], e = o[1]),
            t[e] = function () { t.push([e].concat(Array.prototype.slice.call(arguments, 0))); };
          }
          (p = t.createElement("script")).type = "text/javascript";
          p.crossOrigin = "anonymous";
          p.async = !0;
          p.src = s.api_host.replace(".i.posthog.com", "-assets.i.posthog.com") + "/static/array.js";
          (r = t.getElementsByTagName("script")[0]).parentNode.insertBefore(p, r);
          var u = e;
          for (void 0 !== a ? u = e[a] = [] : a = "posthog", u.people = u.people || [], u.toString = function (t) {
            var e = "posthog";
            return "posthog" !== a && (e += "." + a), t || (e += " (stub)"), e;
          }, u.people.toString = function () { return u.toString(1) + ".people (stub)"; },
          o = "init capture register register_once unregister identify alias people.set people.set_once startSessionRecording stopSessionRecording".split(" "),
          n = 0; n < o.length; n++) g(u, o[n]);
          e._i.push([i, s, a]);
        }, e.__SV = 1);
      }(document, window.posthog || []);

      window.posthog.init(POSTHOG_KEY, {
        api_host: POSTHOG_HOST,
        person_profiles: "always",
        persistence: "localStorage+cookie",
        autocapture: true,
        capture_pageview: true,
        capture_pageleave: true,
        disable_session_recording: false,
        session_recording: { maskAllInputs: false, recordCrossOriginIframes: true }
      });

      window.posthog.register({
        project: "set0418-projeto49",
        course: "SET0418-EESC-USP",
        origin_label: ctx.origin_label,
        is_owner: isOwner,
        entry_page: ctx.entry_page
      });
      window.posthog.capture("projeto49_visit_started", ctx);
    }

    // 3. Microsoft Clarity
    if (ctx.path.indexOf("/pdf") < 0) {
      (function (c, l, a, r, i, t, y) {
        c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
        t = l.createElement(r); t.async = 1; t.src = "https://www.clarity.ms/tag/" + i;
        y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y);
      })(window, document, "clarity", "script", CLARITY_ID);
    }

    // 4. Google Analytics 4
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", GA4_ID, {
      page_title: document.title,
      custom_map: { dimension1: "origin_label" }
    });
    if (ctx.path.indexOf("/pdf") < 0) {
      var gs = document.createElement("script");
      gs.async = true;
      gs.src = "https://www.googletagmanager.com/gtag/js?id=" + GA4_ID;
      document.head.appendChild(gs);
    }
  }

  // Trigger real-time arrival notification
  notifyVisit();

  // Engagement tracking & automatic UI telemetry hooks
  var startTimeMs = Date.now();
  var activeMs = 0;
  var visibleSinceMs = document.visibilityState === "hidden" ? null : Date.now();
  var vistasSet = {};
  var pdfsSet = {};
  var tabsSet = {};
  var maxSlide = 0;
  var summarySent = false;

  function flushActiveTime() {
    if (visibleSinceMs !== null) {
      activeMs += Date.now() - visibleSinceMs;
      visibleSinceMs = document.visibilityState === "hidden" ? null : Date.now();
    }
  }

  function sendSummary() {
    if (summarySent || ctx.path.indexOf("/pdf") >= 0) return;
    summarySent = true;
    flushActiveTime();
    var sec = Math.max(1, Math.round(activeMs / 1000));
    var totalSec = Math.max(1, Math.round((Date.now() - startTimeMs) / 1000));
    window.__p49Track("projeto49_session_summary", {
      active_seconds: sec,
      total_seconds: totalSec,
      vistas_count: Object.keys(vistasSet).length,
      vistas_list: Object.keys(vistasSet),
      max_slide_reached: maxSlide,
      tabs_opened: Object.keys(tabsSet),
      pdfs_viewed: Object.keys(pdfsSet)
    });
  }

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      flushActiveTime();
      sendSummary();
    } else {
      visibleSinceMs = Date.now();
      summarySent = false;
    }
  });
  window.addEventListener("pagehide", sendSummary);

  // Track Slidev deck hash changes when viewing /deck/ directly
  if (ctx.path.indexOf("/deck") >= 0) {
    window.addEventListener("hashchange", function () {
      var m = String(location.hash || "").match(/\/(\d+)/);
      if (m) {
        var snum = Number(m[1]);
        if (snum > maxSlide) maxSlide = snum;
        window.__p49Track("projeto49_slide_changed", { slide: snum, standalone_deck: true });
      }
    });
  }

  // Track Slidev postMessage events in main portal
  window.addEventListener("message", function (ev) {
    var d = ev && ev.data;
    if (!d || typeof d !== "object") return;
    if (d.tipo === "deck-state") {
      var p = Number(d.page || 1);
      var tot = Number(d.total || 44);
      if (p > maxSlide) maxSlide = p;
      var endBanner = document.getElementById("deck-end-contact");
      if (endBanner) {
        var dismiss = endBanner.dataset.dismissed === "1";
        endBanner.hidden = !(p >= tot && !dismiss);
      }
      if (p >= tot) {
        try {
          if (sessionStorage.getItem("p49_slides_end") !== "1") {
            sessionStorage.setItem("p49_slides_end", "1");
            window.__p49Track("projeto49_slides_completed", { total_slides: tot });
          }
        } catch (e) {}
      }
    } else if (d.tipo === "deck-finished") {
      window.__p49Track("projeto49_deck_finished", {});
    }
  });

  // Delegated UI interaction hooks
  document.addEventListener("click", function (ev) {
    var t = ev.target;
    if (!t || !t.closest) return;

    var copyBtn = t.closest("[data-p49-copy-email]");
    if (copyBtn) {
      window.__p49CopyEmail(copyBtn, copyBtn.dataset.p49Source || "button");
      return;
    }

    var mailLink = t.closest('a[href^="mailto:"]');
    if (mailLink) {
      var src = mailLink.dataset.p49Source || "mailto_link";
      window.__p49Track("projeto49_contact_clicked", { method: "mailto", source: src });
      window.__p49NotifyMilestone("contact_clicked", "Abriu e-mail " + OWNER_EMAIL + " (" + src + ")");
      return;
    }

    var welBtn = t.closest("#cw-play, #cw-manual, #cw-direct-3d");
    if (welBtn) {
      window.__p49Track("projeto49_welcome_choice", { choice_id: welBtn.id });
      return;
    }

    var tabBtn = t.closest(".ap-tab[data-mtab]");
    if (tabBtn) {
      var tk = tabBtn.getAttribute("data-mtab");
      tabsSet[tk] = 1;
      window.__p49Track("projeto49_modal_tab", { tab: tk, label: (tabBtn.textContent || "").trim() });
      return;
    }

    var pdfBtn = t.closest("[data-pdfkey]");
    if (pdfBtn) {
      var pk = pdfBtn.getAttribute("data-pdfkey");
      pdfsSet[pk] = 1;
      window.__p49Track("projeto49_pdf_viewed", { doc_key: pk });
      return;
    }

    var prBtn = t.closest(".pr-btn");
    if (prBtn) {
      var pr = (prBtn.textContent || "").trim();
      pdfsSet[pr] = 1;
      window.__p49Track("projeto49_prancha_popup", { prancha: pr });
      return;
    }

    var dlLink = t.closest("a[download], a[href*='SET0418-Projeto49-Memorial']");
    if (dlLink) {
      window.__p49Track("projeto49_download_clicked", { href: dlLink.getAttribute("href") || "" });
      return;
    }

    if (t.closest("#btn-mont4d, #h4-play, #h4-next")) {
      window.__p49Track("projeto49_4d_interaction", { button_id: t.closest("#btn-mont4d, #h4-play, #h4-next").id });
      return;
    }

    var wcPick = t.closest("#wc-pick-1p, #wc-pick-3p");
    if (wcPick) {
      window.__p49Track("projeto49_walk_started", { mode: wcPick.id === "wc-pick-1p" ? "1P" : "3P" });
      return;
    }

    var vistaBtn = t.closest("#vistas button, #vistas-elem button, #vistas-lig button, .vdot, .vl-pill");
    if (vistaBtn) {
      var vk = vistaBtn.dataset.k || vistaBtn.dataset.cat || (vistaBtn.textContent || vistaBtn.dataset.tip || "").trim();
      if (vk) vistasSet[vk] = 1;
      window.__p49Track("projeto49_vista_selected", { vista: vk });
    }
  }, true);

  // Observe end-of-tour modal visibility (#walk-choice-modal)
  var attachWalkObserver = function () {
    var wc = document.getElementById("walk-choice-modal");
    if (!wc || typeof MutationObserver === "undefined") return;
    var wasHidden = wc.hidden;
    var obs = new MutationObserver(function () {
      if (wasHidden && !wc.hidden) {
        window.__p49Track("projeto49_tour_completed", { vistas_count: Object.keys(vistasSet).length });
        window.__p49NotifyMilestone("tour_completed", "Chegou ao encerramento / escolha de caminhada 3D");
      }
      wasHidden = wc.hidden;
    });
    obs.observe(wc, { attributes: true, attributeFilter: ["hidden"] });
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", attachWalkObserver, { once: true });
  } else {
    attachWalkObserver();
  }
})();
