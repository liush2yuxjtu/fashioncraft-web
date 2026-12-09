/* fashioncraft.design progressive enhancement. The page is complete without this file:
 * every package, checksum and link is already in the HTML. This script adds the system
 * switcher, copy buttons, the capability tabs, the support amount picker and an optional
 * check for a newer stable release. External text is only ever set with textContent. */
(function () {
  "use strict";
  var doc = document;
  var root = doc.documentElement;
  root.classList.add("js");

  var PACKAGES = {
    windows: ["windows-x64.msi", "windows-x64-portable.zip"],
    macos: ["macos-universal.dmg"],
    linux: ["linux-x86_64.AppImage", "linux-x86_64.tar.gz"]
  };
  var OS_LABEL = { windows: "Windows", macos: "macOS", linux: "Linux" };
  var ALL = PACKAGES.windows.concat(PACKAGES.macos, PACKAGES.linux);
  var SUMS = "SHA256SUMS.txt";
  var STABLE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
  var HEX = /^[0-9a-f]{64}$/;

  function $(sel, ctx) { return (ctx || doc).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel)); }
  function attrSel(name, value) { return "[" + name + '="' + value.replace(/"/g, '\\"') + '"]'; }
  function setText(sel, value) { $$(sel).forEach(function (el) { el.textContent = value; }); }

  var i18n = $(".i18n") || doc.createElement("div");
  var variantLabels = {};
  try { variantLabels = JSON.parse(i18n.getAttribute("data-variants") || "{}"); } catch (e) { variantLabels = {}; }
  function msg(name) { return i18n.getAttribute("data-" + name) || ""; }

  // ------------------------------------------------------------ release state from the HTML
  function readRelease() {
    var assets = {};
    ALL.concat([SUMS]).forEach(function (key) {
      var link = $(".os-card " + attrSel("data-asset", key)) || $(attrSel("data-asset", key));
      var name = $(attrSel("data-asset-name", key));
      var size = $(attrSel("data-asset-size", key));
      var sha = $(attrSel("data-asset-sha", key));
      assets[key] = {
        url: link ? link.getAttribute("href") : "",
        name: name ? name.textContent : key,
        size: size ? size.textContent : "",
        sha: sha ? sha.textContent : ""
      };
    });
    var tag = $("[data-release-tag]");
    return { tag: tag ? tag.textContent.trim() : "", assets: assets };
  }
  var release = readRelease();

  function verifyCommand(os, name) {
    if (os === "windows") return "Get-FileHash -Algorithm SHA256 -LiteralPath '.\\" + name + "'";
    if (os === "macos") return 'shasum -a 256 "' + name + '"';
    return 'sha256sum "' + name + '"';
  }

  // ------------------------------------------------------------ system detection
  function detectOS() {
    var nav = window.navigator || {};
    var p = ((nav.userAgentData && nav.userAgentData.platform) || nav.platform || "") + " " + (nav.userAgent || "");
    p = p.toLowerCase();
    if (/iphone|ipad|ipod/.test(p)) return "macos";
    if (/mac/.test(p)) return "macos";
    if (/win/.test(p)) return "windows";
    if (/linux|x11|cros|bsd/.test(p) && !/android/.test(p)) return "linux";
    return null;
  }
  var detected = detectOS();
  var state = { os: detected || "windows", variant: { windows: 0, macos: 0, linux: 0 } };
  try {
    var q = new URLSearchParams(window.location.search).get("os");
    if (q && PACKAGES[q]) state.os = q;
  } catch (e) { /* old browser: keep detection */ }

  // ------------------------------------------------------------ quick download
  var quick = $("[data-quick]");
  function currentKey() {
    var list = PACKAGES[state.os];
    return list[Math.min(state.variant[state.os], list.length - 1)];
  }
  function renderQuick() {
    if (!quick) return;
    var key = currentKey();
    var a = release.assets[key];
    $$("[data-os]", quick).forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-os") === state.os));
    });
    var link = $("[data-quick-link]", quick);
    link.setAttribute("href", a.url);
    link.setAttribute("data-asset", key);
    setText("[data-quick-title]", msg("download-for").replace("{os}", OS_LABEL[state.os]));
    setText("[data-quick-size]", a.size);
    setText("[data-quick-name]", a.name);
    setText("[data-quick-sha]", a.sha);
    setText("[data-quick-cmd]", verifyCommand(state.os, a.name));
    $("[data-quick-sha]", quick).setAttribute("title", a.sha);
    var vars = $("[data-quick-vars]", quick);
    while (vars.firstChild) vars.removeChild(vars.firstChild);
    var list = PACKAGES[state.os];
    if (list.length > 1) {
      list.forEach(function (k, i) {
        var b = doc.createElement("button");
        b.type = "button";
        b.setAttribute("data-variant", String(i));
        b.setAttribute("aria-pressed", String(k === key));
        b.textContent = variantLabels[k] || k;
        vars.appendChild(b);
      });
    }
    vars.hidden = list.length < 2;
    $$(".os-card").forEach(function (card) {
      card.setAttribute("data-recommended", String(card.getAttribute("data-os-card") === state.os));
    });
    resetCopyButtons(quick);
  }
  if (quick) {
    quick.hidden = false;
    setText("[data-quick-detected]", detected ? OS_LABEL[detected] : "—");
    quick.addEventListener("click", function (ev) {
      var b = ev.target.closest("button");
      if (!b) return;
      if (b.hasAttribute("data-os")) { state.os = b.getAttribute("data-os"); renderQuick(); }
      else if (b.hasAttribute("data-variant")) {
        state.variant[state.os] = Number(b.getAttribute("data-variant"));
        renderQuick();
        var again = $('[data-variant="' + state.variant[state.os] + '"]', quick);
        if (again) again.focus();
      }
    });
    renderQuick();
  }

  // ------------------------------------------------------------ copy buttons
  function resetCopyButtons(scope) {
    $$(".copy", scope).forEach(function (b) { b.removeAttribute("data-state"); b.textContent = msg("copy"); });
  }
  function selectText(el) {
    try {
      var range = doc.createRange();
      range.selectNodeContents(el);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (e) { /* nothing else to do */ }
  }
  $$(".copy").forEach(function (b) { b.hidden = false; });
  doc.addEventListener("click", function (ev) {
    var b = ev.target.closest(".copy");
    if (!b) return;
    var target = doc.getElementById(b.getAttribute("data-copy-target"));
    if (!target) return;
    var text = target.textContent.trim();
    function done(ok) {
      b.setAttribute("data-state", ok ? "done" : "fail");
      b.textContent = msg(ok ? "copied" : "copy-failed");
      if (!ok) selectText(target);
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    } else {
      done(false);
    }
  });

  // ------------------------------------------------------------ capability tabs
  var tabsBox = $("[data-tabs]");
  if (tabsBox) {
    var tablist = $("[role=tablist]", tabsBox);
    var tabs = $$("[role=tab]", tabsBox);
    var panels = $$("[data-panel]", tabsBox);
    var select = function (id, focus) {
      tabs.forEach(function (t) {
        var on = t.getAttribute("data-tab") === id;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        if (on && focus) t.focus();
      });
      panels.forEach(function (p) { p.hidden = p.getAttribute("data-panel") !== id; });
    };
    panels.forEach(function (p) {
      p.setAttribute("role", "tabpanel");
      p.setAttribute("aria-labelledby", "tab-" + p.getAttribute("data-panel"));
      p.tabIndex = 0;
    });
    tablist.hidden = false;
    var start = (window.location.hash.match(/^#panel-(\w+)$/) || [])[1];
    select(start && $('[data-tab="' + start + '"]', tabsBox) ? start : tabs[0].getAttribute("data-tab"), false);
    tablist.addEventListener("click", function (ev) {
      var t = ev.target.closest("[role=tab]");
      if (t) select(t.getAttribute("data-tab"), false);
    });
    tablist.addEventListener("keydown", function (ev) {
      var ids = tabs.map(function (t) { return t.getAttribute("data-tab"); });
      var i = ids.indexOf((tabs.filter(function (t) { return t.getAttribute("aria-selected") === "true"; })[0] || tabs[0]).getAttribute("data-tab"));
      if (ev.key === "ArrowRight") i = (i + 1) % ids.length;
      else if (ev.key === "ArrowLeft") i = (i + ids.length - 1) % ids.length;
      else if (ev.key === "Home") i = 0;
      else if (ev.key === "End") i = ids.length - 1;
      else return;
      ev.preventDefault();
      select(ids[i], true);
    });
  }

  // ------------------------------------------------------------ keep the section when switching language
  var KEEP = /^#(download|support|capabilities|demo|verify|first-launch|os-(windows|macos|linux))$/;
  $$("[data-lang-link]").forEach(function (a) {
    a.addEventListener("click", function () {
      var hash = window.location.hash;
      if (KEEP.test(hash)) a.setAttribute("href", a.getAttribute("href").split("#")[0] + hash);
    });
  });

  // ------------------------------------------------------------ support amount picker
  var fuel = $("[data-fuel]");
  if (fuel && fuel.getAttribute("data-active") === "true") {
    var cta = $("[data-fuel-cta]", fuel);
    var custom = $("[data-custom]", fuel);
    var base = ($("[data-sponsor-base]") || cta).getAttribute("href").split("?")[0];
    var f = { freq: "monthly", amt: 15 };
    var amount = function () { return f.amt === "custom" ? Number(custom.value) : f.amt; };
    var valid = function () { var a = amount(); return isFinite(a) && a >= 1 && a <= 10000 && Math.round(a) === a; };
    var renderFuel = function () {
      $$("[data-freq]", fuel).forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-freq") === f.freq)); });
      $$("[data-amt]", fuel).forEach(function (b) { b.setAttribute("aria-pressed", String(Number(b.getAttribute("data-amt")) === f.amt)); });
      var box = custom.parentNode;
      box.classList.toggle("on", f.amt === "custom");
      box.classList.toggle("err", f.amt === "custom" && custom.value !== "" && !valid());
      var ok = valid();
      cta.setAttribute("aria-disabled", String(!ok));
      if (ok) {
        var a = "$" + amount();
        cta.textContent = cta.getAttribute(f.freq === "monthly" ? "data-cta-monthly" : "data-cta-once").replace("{amount}", a);
        cta.setAttribute("href", base + "?frequency=" + (f.freq === "monthly" ? "recurring" : "one-time") + "&amount=" + amount());
      } else {
        cta.textContent = cta.getAttribute("data-cta-invalid");
        cta.setAttribute("href", base);
      }
    };
    fuel.addEventListener("click", function (ev) {
      var b = ev.target.closest("button");
      if (!b) return;
      if (b.hasAttribute("data-freq")) f.freq = b.getAttribute("data-freq");
      if (b.hasAttribute("data-amt")) { f.amt = Number(b.getAttribute("data-amt")); custom.value = ""; }
      renderFuel();
    });
    custom.addEventListener("focus", function () { f.amt = "custom"; renderFuel(); });
    custom.addEventListener("input", function () { f.amt = "custom"; renderFuel(); });
    fuel.hidden = false;
    renderFuel();
  }

  // ------------------------------------------------------------ optional newer-release check
  // Uses the public REST API for metadata only. Any error, timeout, older tag or incomplete
  // release keeps the release already rendered in the HTML.
  function newer(next, current) {
    for (var i = 1; i <= 3; i++) {
      var d = Number(next[i]) - Number(current[i]);
      if (d !== 0) return d > 0;
    }
    return false;
  }
  function mb(bytes) { return (bytes / 1048576).toFixed(1) + " MB"; }

  function candidate(data) {
    var repo = "https://github.com/" + root.getAttribute("data-repo");
    var next = data && STABLE.exec(data.tag_name);
    var current = STABLE.exec(release.tag);
    if (!next || !current || data.draft !== false || data.prerelease !== false || !newer(next, current)) return null;
    if (!Array.isArray(data.assets)) return null;
    var version = next[0].slice(1);
    var maj = Number(next[1]), min = Number(next[2]), pat = Number(next[3]);
    var needsManifest = maj > 0 || min > 2 || (min === 2 && pat >= 7);
    if (needsManifest) {
      var uUrl = repo + "/releases/download/" + next[0] + "/update.json";
      var uMatches = data.assets.filter(function (a) { return a && a.name === "update.json"; });
      var ua = uMatches[0];
      if (uMatches.length !== 1 || ua.state !== "uploaded" || !(typeof ua.size === "number" && ua.size > 0) ||
          ua.browser_download_url !== uUrl) return null;
    }
    var out = { tag: next[0], notes: repo + "/releases/tag/" + next[0], date: (data.published_at || "").slice(0, 10), assets: {} };
    var keys = ALL.concat([SUMS]);
    var allDigests = true;
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      var name = key === SUMS ? key : "fashioncraft-" + version + "-" + key;
      var url = repo + "/releases/download/" + next[0] + "/" + name;
      var matches = data.assets.filter(function (a) { return a && a.name === name; });
      var a = matches[0];
      if (matches.length !== 1 || a.state !== "uploaded" || !(typeof a.size === "number" && a.size > 0) ||
          a.browser_download_url !== url) return null;
      var sha = typeof a.digest === "string" && a.digest.indexOf("sha256:") === 0 ? a.digest.slice(7) : "";
      if (a.digest != null && !HEX.test(sha)) return null;
      if (key !== SUMS && !sha) allDigests = false;
      out.assets[key] = { url: url, name: name, size: mb(a.size), sha: sha };
    }
    out.allDigests = allDigests;
    return out;
  }

  function apply(next) {
    var seeSums = msg("see-sums");
    Object.keys(next.assets).forEach(function (key) {
      var a = next.assets[key];
      $$(attrSel("data-asset", key)).forEach(function (el) { el.setAttribute("href", a.url); });
      setText(attrSel("data-asset-name", key), a.name);
      setText(attrSel("data-asset-size", key), a.size);
      setText(attrSel("data-asset-sha", key), next.allDigests ? a.sha : seeSums);
      release.assets[key] = { url: a.url, name: a.name, size: a.size, sha: next.allDigests ? a.sha : seeSums };
    });
    if (!next.allDigests) $$(".copy").forEach(function (b) { b.hidden = true; });
    setText("[data-release-tag]", next.tag);
    $$("[data-release-notes]").forEach(function (el) { el.setAttribute("href", next.notes); });
    $$("[data-release-date]").forEach(function (el) {
      if (next.date) { el.textContent = next.date; el.setAttribute("datetime", next.date); }
    });
    release.tag = next.tag;
    renderQuick();
  }

  function refresh() {
    if (root.getAttribute("data-live-release") !== "on" || !window.fetch || !window.JSON) return;
    var api = "https://api.github.com/repos/" + root.getAttribute("data-repo") + "/releases/latest";
    var cacheKey = "fc-latest-release";
    try {
      var cached = JSON.parse(window.sessionStorage.getItem(cacheKey) || "null");
      if (cached && Date.now() - cached.at < 600000) {
        var c = candidate(cached.data);
        if (c) apply(c);
        return;
      }
    } catch (e) { /* storage unavailable */ }
    var opts = { credentials: "omit" };
    var timer = null;
    if (window.AbortController) {
      var ctl = new AbortController();
      opts.signal = ctl.signal;
      timer = setTimeout(function () { ctl.abort(); }, 3000);
    }
    fetch(api, opts).then(function (r) { return r.ok ? r.json() : null; }).then(function (data) {
      if (timer) clearTimeout(timer);
      if (!data) return;
      var slim = { tag_name: data.tag_name, draft: data.draft, prerelease: data.prerelease, published_at: data.published_at,
        assets: (data.assets || []).map(function (a) {
          return a && { name: a.name, state: a.state, size: a.size, digest: a.digest, browser_download_url: a.browser_download_url };
        }) };
      try { window.sessionStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), data: slim })); } catch (e) { /* ignore */ }
      var c = candidate(slim);
      if (c) apply(c);
    }).catch(function () { /* keep the HTML release */ });
  }
  refresh();
})();
