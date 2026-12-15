(function () {
  "use strict";

  const STORAGE_KEYS = {
    VISITOR_ID: "spt_visitor_id_v1",
    VISIT_COUNT: "spt_visit_count_v1",
    CONSENT: "spt_privacy_consent_v1",
    SESSION: "spt_session_v1",
    SEEN_MARKERS: "spt_seen_markers_v1",
    APPROX_LOCATION: "spt_approx_location_v1",
    RETRY_QUEUE: "spt_retry_queue_v1"
  };

  const DEFAULT_CONFIG = {
    endpointUrl: "",
    siteName: "Portfolio",
    sessionTimeoutMinutes: 30,
    flushIntervalMs: 2500,
    heartbeatIntervalMs: 30000,
    enableApproxLocation: true,
    locationProviders: ["https://ipapi.co/json/", "https://ipwho.is/"],
    debug: false
  };

  const cfg = Object.assign({}, DEFAULT_CONFIG, window.PORTFOLIO_TRACKER_CONFIG || {});
  const SECTION_TARGETS = [
    { selector: "#home", id: "home", name: "Home" },
    { selector: "#about", id: "about", name: "About Me" },
    { selector: "#educationTimeline", id: "education", name: "Education" },
    { selector: "#skills", id: "skills", name: "Skills" },
    { selector: "#projects", id: "projects", name: "Projects" },
    { selector: "#certificates", id: "certificates", name: "Certificates" },
    { selector: "#contact", id: "contact", name: "Contact" }
  ];

  const SCROLL_MILESTONES = [25, 50, 75, 100];

  const state = {
    initializedTracking: false,
    consent: loadConsent(),
    visitorId: null,
    visitorStatus: "New",
    session: null,
    approxLocation: "Not shared",
    eventQueue: [],
    flushTimer: null,
    heartbeatTimer: null,
    observers: [],
    listenersBound: false,
    maxScrollDepth: 0,
    seenMarkers: loadSessionJson(STORAGE_KEYS.SEEN_MARKERS, {}),
    ui: {}
  };

  function logDebug() {
    if (!cfg.debug) return;
    console.log.apply(console, ["[PortfolioTracker]"].concat(Array.prototype.slice.call(arguments)));
  }

  function safeStorageGet(store, key) {
    try {
      return store.getItem(key);
    } catch (_err) {
      return null;
    }
  }

  function safeStorageSet(store, key, value) {
    try {
      store.setItem(key, value);
      return true;
    } catch (_err) {
      return false;
    }
  }

  function safeStorageRemove(store, key) {
    try {
      store.removeItem(key);
    } catch (_err) {
      // Ignore storage failures
    }
  }

  function loadSessionJson(key, fallback) {
    const raw = safeStorageGet(window.sessionStorage, key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch (_err) {
      return fallback;
    }
  }

  function saveSessionJson(key, val) {
    safeStorageSet(window.sessionStorage, key, JSON.stringify(val));
  }

  function generateId(prefix) {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return `${prefix}_${window.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    }
    const rand = Math.random().toString(36).slice(2, 10);
    const ts = Date.now().toString(36);
    return `${prefix}_${ts}${rand}`;
  }

  function loadConsent() {
    const raw = safeStorageGet(window.localStorage, STORAGE_KEYS.CONSENT);
    if (!raw) {
      return {
        status: "pending",
        approxLocation: true,
        updatedAt: null
      };
    }
    try {
      const parsed = JSON.parse(raw);
      return {
        status: parsed.status || "pending",
        approxLocation: parsed.approxLocation !== false,
        updatedAt: parsed.updatedAt || null
      };
    } catch (_err) {
      return { status: "pending", approxLocation: true, updatedAt: null };
    }
  }

  function saveConsent(consent) {
    state.consent = consent;
    safeStorageSet(window.localStorage, STORAGE_KEYS.CONSENT, JSON.stringify(consent));
  }

  function safeCookieGet(name) {
    try {
      const prefix = `${name}=`;
      const parts = document.cookie ? document.cookie.split(";") : [];
      for (let i = 0; i < parts.length; i += 1) {
        const item = parts[i].trim();
        if (item.indexOf(prefix) === 0) {
          return decodeURIComponent(item.slice(prefix.length));
        }
      }
      return null;
    } catch (_err) {
      return null;
    }
  }

  function safeCookieSet(name, value, maxAgeSec) {
    try {
      if (window.location.protocol !== "http:" && window.location.protocol !== "https:") return;
      document.cookie = `${name}=${encodeURIComponent(value)}; max-age=${maxAgeSec}; path=/; SameSite=Lax`;
    } catch (_err) {
      // Ignore cookie restrictions
    }
  }

  function getPersistedValue(key) {
    return safeStorageGet(window.localStorage, key) || safeCookieGet(key);
  }

  function setPersistedValue(key, value) {
    safeStorageSet(window.localStorage, key, value);
    safeCookieSet(key, value, 31536000);
  }

  function removePersistedValue(key) {
    safeStorageRemove(window.localStorage, key);
    safeCookieSet(key, "", 0);
  }

  function getOrCreateVisitor() {
    let vid = getPersistedValue(STORAGE_KEYS.VISITOR_ID);
    const prevVisits = Number(getPersistedValue(STORAGE_KEYS.VISIT_COUNT) || 0);
    let status = "New";

    if (!vid) {
      vid = generateId("vis");
      setPersistedValue(STORAGE_KEYS.VISITOR_ID, vid);
      setPersistedValue(STORAGE_KEYS.VISIT_COUNT, "0");
    } else {
      // Re-sync both stores in case only one survived
      setPersistedValue(STORAGE_KEYS.VISITOR_ID, vid);
      if (prevVisits >= 1) {
        status = "Returning";
      }
    }

    state.visitorId = vid;
    state.visitorStatus = status;
  }

  function getOrCreateSession() {
    const nowMs = Date.now();
    const timeoutMs = Math.max(5, Number(cfg.sessionTimeoutMinutes || 30)) * 60 * 1000;
    const existing = loadSessionJson(STORAGE_KEYS.SESSION, null);

    if (existing && existing.id && nowMs - Number(existing.lastActivityAt || 0) < timeoutMs) {
      existing.lastActivityAt = nowMs;
      saveSessionJson(STORAGE_KEYS.SESSION, existing);
      state.session = existing;
      return { session: existing, isNewSession: false };
    }

    // First session increments 0 -> 1 (remains New); subsequent sessions mark Returning
    const prevCount = Number(getPersistedValue(STORAGE_KEYS.VISIT_COUNT) || 0);
    setPersistedValue(STORAGE_KEYS.VISIT_COUNT, String(prevCount + 1));
    if (prevCount >= 1) {
      state.visitorStatus = "Returning";
    }

    const freshSession = {
      id: generateId("ses"),
      startedAt: nowMs,
      lastActivityAt: nowMs,
      initialReferrer: normalizeReferrer(document.referrer)
    };
    saveSessionJson(STORAGE_KEYS.SESSION, freshSession);
    state.seenMarkers = {};
    saveSessionJson(STORAGE_KEYS.SEEN_MARKERS, state.seenMarkers);
    state.session = freshSession;
    return { session: freshSession, isNewSession: true };
  }

  function touchSessionActivity() {
    if (!state.session) return;
    state.session.lastActivityAt = Date.now();
    saveSessionJson(STORAGE_KEYS.SESSION, state.session);
  }

  function getSessionDurationSec() {
    if (!state.session) return 0;
    return Math.max(0, Math.round((Date.now() - Number(state.session.startedAt || Date.now())) / 1000));
  }

  function getLocalVisitDate() {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function getTimezone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch (_err) {
      return "UTC";
    }
  }

  function getDeviceCategory() {
    const ua = navigator.userAgent || "";
    if (/ipad|tablet|(android(?!.*mobile))|(windows(?!.*phone)(.*touch))|kindle|playbook|silk/i.test(ua)) {
      return "Tablet";
    }
    if (
      (navigator.userAgentData && navigator.userAgentData.mobile) ||
      /mobile|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(ua)
    ) {
      return "Mobile";
    }
    return "Desktop";
  }

  function getBrowserName() {
    const ua = navigator.userAgent || "";
    if (navigator.userAgentData && Array.isArray(navigator.userAgentData.brands)) {
      const known = navigator.userAgentData.brands.find(function (b) {
        return /edge|chrome|opera|brave|vivaldi/i.test(b.brand);
      });
      if (known) {
        return `${known.brand.replace("Google ", "").replace("Microsoft ", "")} ${known.version || ""}`.trim();
      }
    }
    if (/EdgA?\/([\d.]+)/.test(ua)) return `Edge ${RegExp.$1.split(".")[0]}`;
    if (/OPR\/([\d.]+)/.test(ua)) return `Opera ${RegExp.$1.split(".")[0]}`;
    if (/SamsungBrowser\/([\d.]+)/.test(ua)) return `Samsung Internet ${RegExp.$1.split(".")[0]}`;
    if (/Firefox\/([\d.]+)/.test(ua)) return `Firefox ${RegExp.$1.split(".")[0]}`;
    if (/CriOS\/([\d.]+)/.test(ua) || /Chrome\/([\d.]+)/.test(ua)) {
      const match = ua.match(/(?:Chrome|CriOS)\/([\d]+)/);
      return `Chrome ${match ? match[1] : ""}`.trim();
    }
    if (/Version\/([\d.]+).*Safari/.test(ua)) return `Safari ${RegExp.$1.split(".")[0]}`;
    if (/Safari/i.test(ua)) return "Safari";
    return "Unknown";
  }

  function getOSName() {
    const ua = navigator.userAgent || "";
    const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
    if (/iPhone|iPad|iPod/i.test(ua)) return "iOS";
    if (/Android/i.test(ua)) return "Android";
    if (/CrOS/i.test(ua)) return "ChromeOS";
    if (/Win/i.test(platform) || /Windows/i.test(ua)) return "Windows";
    if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) return "macOS";
    if (/Linux/i.test(platform) || /Linux/i.test(ua)) return "Linux";
    return "Unknown";
  }

  function getScreenResolution() {
    if (!window.screen) return "Unknown";
    return `${window.screen.width}x${window.screen.height}`;
  }

  function normalizeReferrer(rawRef) {
    const ref = String(rawRef || "").trim();
    if (!ref) return "Direct";
    try {
      const parsed = new URL(ref);
      if (parsed.origin === window.location.origin && window.location.origin !== "null") {
        return state.session && state.session.initialReferrer
          ? state.session.initialReferrer
          : "Internal Navigation";
      }
      return parsed.hostname + (parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "");
    } catch (_err) {
      return ref.slice(0, 200);
    }
  }

  function getPagePath() {
    const file = window.location.pathname.split("/").pop() || "index.html";
    return `${file}${window.location.search || ""}`;
  }

  function computeScrollDepth() {
    const doc = document.documentElement;
    const body = document.body;
    const scrollTop = window.pageYOffset || doc.scrollTop || (body ? body.scrollTop : 0) || 0;
    const viewport = window.innerHeight || doc.clientHeight || 0;
    const fullHeight = Math.max(
      body ? body.scrollHeight : 0,
      doc.scrollHeight || 0,
      viewport
    );
    if (!fullHeight) return 0;
    const pct = Math.round(((scrollTop + viewport) / fullHeight) * 100);
    return Math.min(100, Math.max(0, pct));
  }

  async function resolveApproxLocation() {
    const tz = getTimezone();
    if (!cfg.enableApproxLocation || !state.consent.approxLocation) {
      state.approxLocation = `Timezone: ${tz}`;
      return state.approxLocation;
    }

    const cached = safeStorageGet(window.sessionStorage, STORAGE_KEYS.APPROX_LOCATION);
    if (cached) {
      state.approxLocation = cached;
      return cached;
    }

    const providers = Array.isArray(cfg.locationProviders) ? cfg.locationProviders : [];
    for (let i = 0; i < providers.length; i += 1) {
      const url = providers[i];
      try {
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller ? setTimeout(function () { controller.abort(); }, 3000) : null;
        const res = await fetch(url, {
          method: "GET",
          cache: "no-store",
          signal: controller ? controller.signal : undefined
        });
        if (timer) clearTimeout(timer);
        if (!res.ok) continue;

        const data = await res.json();
        if (data && data.success === false) continue;

        const city = data.city || "";
        const region = data.region || data.region_name || "";
        const country = data.country_name || data.country || "";
        const formatted = [city, region, country].filter(Boolean).join(", ");
        if (formatted) {
          state.approxLocation = formatted;
          safeStorageSet(window.sessionStorage, STORAGE_KEYS.APPROX_LOCATION, formatted);
          return formatted;
        }
      } catch (_err) {
        // Silently fall through to next provider or timezone fallback
      }
    }

    state.approxLocation = `${tz} (Timezone)`;
    safeStorageSet(window.sessionStorage, STORAGE_KEYS.APPROX_LOCATION, state.approxLocation);
    return state.approxLocation;
  }

  function hasSeenMarker(markerKey) {
    return Boolean(state.seenMarkers && state.seenMarkers[markerKey]);
  }

  function markSeen(markerKey) {
    if (!markerKey) return;
    state.seenMarkers[markerKey] = true;
    saveSessionJson(STORAGE_KEYS.SEEN_MARKERS, state.seenMarkers);
  }

  function buildEvent(type, extra, dedupMarkerKey) {
    if (state.consent.status !== "accepted") return null;
    if (dedupMarkerKey && hasSeenMarker(dedupMarkerKey)) {
      return null;
    }
    if (dedupMarkerKey) {
      markSeen(dedupMarkerKey);
    }

    touchSessionActivity();
    if (type !== "session_end") {
      state.maxScrollDepth = Math.max(state.maxScrollDepth, computeScrollDepth());
    }

    return Object.assign(
      {
        event_id: dedupMarkerKey
          ? `${state.session.id}_${dedupMarkerKey}`
          : generateId("evt"),
        type: type,
        timestamp: new Date().toISOString(),
        visit_date: getLocalVisitDate(),
        visitor_id: state.visitorId,
        session_id: state.session.id,
        visitor_status: state.visitorStatus,
        device_category: getDeviceCategory(),
        browser: getBrowserName(),
        os: getOSName(),
        screen_resolution: getScreenResolution(),
        approx_location: state.approxLocation,
        timezone: getTimezone(),
        referrer: state.session ? state.session.initialReferrer : normalizeReferrer(document.referrer),
        page_path: getPagePath(),
        page_title: document.title || cfg.siteName,
        session_duration_sec: getSessionDurationSec(),
        max_scroll_depth: state.maxScrollDepth,
        consent_status: state.consent.approxLocation ? "accepted_with_location" : "accepted_no_location"
      },
      extra || {}
    );
  }

  function enqueueEvent(type, extra, dedupMarkerKey) {
    const evt = buildEvent(type, extra, dedupMarkerKey);
    if (!evt) return;
    state.eventQueue.push(evt);
    logDebug("Queued event:", evt.type, evt);
    if (state.eventQueue.length >= 10) {
      flushQueue(false);
    }
  }

  function loadRetryQueue() {
    const raw = safeStorageGet(window.localStorage, STORAGE_KEYS.RETRY_QUEUE);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_err) {
      return [];
    }
  }

  function saveRetryQueue(items) {
    if (!items.length) {
      safeStorageRemove(window.localStorage, STORAGE_KEYS.RETRY_QUEUE);
      return;
    }
    safeStorageSet(window.localStorage, STORAGE_KEYS.RETRY_QUEUE, JSON.stringify(items.slice(-80)));
  }

  async function flushQueue(useBeacon) {
    if (state.consent.status !== "accepted") return;
    const endpoint = String(cfg.endpointUrl || "").trim();

    const retryItems = loadRetryQueue();
    const combined = retryItems.concat(state.eventQueue);
    state.eventQueue = [];

    if (!combined.length) return;

    if (!endpoint) {
      logDebug("endpointUrl is not configured yet. Events held locally:", combined.length);
      saveRetryQueue(combined);
      return;
    }

    // Clear retry queue optimistically before sending; restore on failure
    saveRetryQueue([]);

    const payloadStr = JSON.stringify({
      action: "track",
      site: cfg.siteName,
      events: combined
    });

    if (useBeacon && typeof navigator.sendBeacon === "function") {
      try {
        const blob = new Blob([payloadStr], { type: "text/plain;charset=utf-8" });
        const sent = navigator.sendBeacon(endpoint, blob);
        if (sent) {
          logDebug("Flushed via sendBeacon:", combined.length);
          return;
        }
      } catch (_err) {
        // Fall through to keepalive fetch
      }
    }

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: payloadStr,
        redirect: "follow",
        keepalive: Boolean(useBeacon)
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const json = await res.json().catch(function () { return { ok: true }; });
      if (json && json.ok === false) {
        throw new Error(json.error || "Apps Script returned ok=false");
      }
      logDebug("Flushed to Google Sheets:", combined.length, json);
    } catch (err) {
      logDebug("Flush failed, buffering for retry:", err && err.message ? err.message : err);
      saveRetryQueue(loadRetryQueue().concat(combined));
    }
  }

  function observePortfolioSections() {
    if (!("IntersectionObserver" in window)) return;

    const observed = SECTION_TARGETS.filter(function (item) {
      return Boolean(document.querySelector(item.selector));
    });
    if (!observed.length) return;

    const pagePath = getPagePath();
    const observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          const targetMeta = observed.find(function (item) {
            return entry.target.matches(item.selector);
          });
          if (!targetMeta) return;

          const visibleRatio = entry.intersectionRatio || 0;
          const visibleHeight = entry.boundingClientRect ? entry.intersectionRect.height : 0;
          if (visibleRatio < 0.15 && visibleHeight < 160) return;

          const marker = `sec_${pagePath}_${targetMeta.id}`;
          enqueueEvent(
            "section_view",
            {
              section_id: targetMeta.id,
              section_name: targetMeta.name,
              viewport_pct: Math.round(visibleRatio * 100),
              scroll_depth: computeScrollDepth()
            },
            marker
          );
          observer.unobserve(entry.target);
        });
      },
      { threshold: [0.15, 0.35] }
    );

    observed.forEach(function (item) {
      const el = document.querySelector(item.selector);
      if (el) observer.observe(el);
    });
    state.observers.push(observer);
  }

  function trackDetailPageViews() {
    const file = window.location.pathname.split("/").pop() || "index.html";
    const params = new URLSearchParams(window.location.search);
    const itemId = Number(params.get("id") || 0);
    if (!itemId) return;

    if (file === "project.html" && window.PortfolioData && window.PortfolioData.getProjectById) {
      window.PortfolioData.getProjectById(itemId).then(function (project) {
        if (!project) return;
        enqueueEvent(
          "project_view",
          {
            project_id: String(project.id),
            project_title: project.title,
            target_url: getPagePath()
          },
          `proj_view_${project.id}`
        );
      });
    }

    if (file === "certificate.html" && window.PortfolioData && window.PortfolioData.getCertificateById) {
      window.PortfolioData.getCertificateById(itemId).then(function (cert) {
        if (!cert) return;
        enqueueEvent(
          "certificate_view",
          {
            certificate_id: String(cert.id),
            certificate_title: cert.title,
            issued_by: cert.issued_by || "",
            target_url: getPagePath()
          },
          `cert_view_${cert.id}`
        );
      });
    }
  }

  function detectResumeTriggerLocation(anchor) {
    if (anchor.closest("nav.main-nav")) return "Navbar";
    if (anchor.closest("#home")) return "Hero";
    if (anchor.closest("#about") || anchor.closest(".resume-cta-box")) return "About Section";
    return "Portfolio";
  }

  function bindGlobalListeners() {
    if (state.listenersBound) return;
    state.listenersBound = true;

    let scrollTimer = null;
    window.addEventListener(
      "scroll",
      function () {
        if (state.consent.status !== "accepted") return;
        if (scrollTimer) return;
        scrollTimer = setTimeout(function () {
          scrollTimer = null;
          const depth = computeScrollDepth();
          state.maxScrollDepth = Math.max(state.maxScrollDepth, depth);
          const pageKey = getPagePath();
          SCROLL_MILESTONES.forEach(function (milestone) {
            if (depth >= milestone) {
              enqueueEvent(
                "scroll_milestone",
                {
                  category: "Scroll Depth",
                  element_label: `${milestone}% Scroll`,
                  element_id: `scroll_${milestone}`,
                  target_url: pageKey,
                  scroll_depth: depth
                },
                `scroll_${pageKey}_${milestone}`
              );
            }
          });
        }, 250);
      },
      { passive: true }
    );

    document.addEventListener("click", function (event) {
      if (state.consent.status !== "accepted") return;
      const anchor = event.target && event.target.closest ? event.target.closest("a, button") : null;
      if (!anchor || anchor.closest(".spt-consent-banner, .spt-privacy-modal, .spt-privacy-pill")) return;

      const href = anchor.getAttribute("href") || "";
      const text = (anchor.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120);

      // 1. Resume & file downloads
      if (
        anchor.tagName === "A" &&
        (/resume/i.test(href) || anchor.hasAttribute("download") || /\.pdf$/i.test(href))
      ) {
        const isCertLink = anchor.id === "certificateLink";
        if (isCertLink) {
          const params = new URLSearchParams(window.location.search);
          const certId = params.get("id") || "";
          const certTitle = (document.getElementById("certificateTitle") || {}).textContent || "Certificate";
          const issuedBy = (document.getElementById("issuedBy") || {}).textContent || "";
          enqueueEvent("certificate_open", {
            certificate_id: certId,
            certificate_title: certTitle,
            issued_by: issuedBy,
            target_url: href
          });
        }
        enqueueEvent("download", {
          file_name: href.split("/").pop() || "File",
          target_url: href,
          trigger_location: detectResumeTriggerLocation(anchor)
        });
        flushQueue(true);
        return;
      }

      // 2. Project card clicks on index.html
      if (anchor.tagName === "A" && anchor.closest("#projectsGrid") && href.indexOf("project.html") !== -1) {
        const match = href.match(/[?&]id=(\d+)/);
        const heading = anchor.querySelector("h3");
        enqueueEvent("project_click", {
          project_id: match ? match[1] : "",
          project_title: heading ? heading.textContent.trim() : text,
          target_url: href
        });
        flushQueue(true);
        return;
      }

      // 3. Certificate card clicks on index.html
      if (anchor.tagName === "A" && anchor.closest("#certificatesGrid") && href.indexOf("certificate.html") !== -1) {
        const match = href.match(/[?&]id=(\d+)/);
        const heading = anchor.querySelector("h3");
        const issuer = anchor.querySelector("p");
        enqueueEvent("certificate_click", {
          certificate_id: match ? match[1] : "",
          certificate_title: heading ? heading.textContent.trim() : text,
          issued_by: issuer ? issuer.textContent.trim() : "",
          target_url: href
        });
        flushQueue(true);
        return;
      }

      // 4. Project detail page buttons (#githubRepo, #liveDemo, #certificateLink)
      if (anchor.id === "githubRepo" && href && href !== "#") {
        const params = new URLSearchParams(window.location.search);
        const title = (document.getElementById("projectTitle") || {}).textContent || "Project";
        enqueueEvent("github_click", {
          project_id: params.get("id") || "",
          project_title: title,
          target_url: href
        });
        flushQueue(true);
        return;
      }

      if (anchor.id === "liveDemo" && href && href !== "#") {
        const params = new URLSearchParams(window.location.search);
        const title = (document.getElementById("projectTitle") || {}).textContent || "Project";
        enqueueEvent("live_demo_click", {
          project_id: params.get("id") || "",
          project_title: title,
          target_url: href
        });
        flushQueue(true);
        return;
      }

      if (anchor.id === "certificateLink" && href && href !== "#") {
        const params = new URLSearchParams(window.location.search);
        const certTitle = (document.getElementById("certificateTitle") || {}).textContent || "Certificate";
        const issuedBy = (document.getElementById("issuedBy") || {}).textContent || "";
        enqueueEvent("certificate_open", {
          certificate_id: params.get("id") || "",
          certificate_title: certTitle,
          issued_by: issuedBy,
          target_url: href
        });
        flushQueue(true);
        return;
      }

      // 5. GitHub / Social links on homepage
      if (anchor.tagName === "A" && /github\.com/i.test(href)) {
        enqueueEvent("click_event", {
          category: "GitHub Profile",
          element_label: text || "GitHub",
          element_id: anchor.id || "",
          target_url: href
        });
        flushQueue(true);
        return;
      }

      if (anchor.tagName === "A" && (anchor.closest("#socialLinks") || anchor.closest("#socialLinksContact"))) {
        enqueueEvent("click_event", {
          category: "Social Link",
          element_label: text,
          element_id: anchor.id || "",
          target_url: href
        });
        return;
      }

      // 6. Navigation, Contact links, Gallery slider buttons, CTA links
      if (anchor.closest("nav.main-nav")) {
        enqueueEvent("click_event", {
          category: "Navigation",
          element_label: text,
          element_id: anchor.id || "",
          target_url: href
        });
      } else if (href.indexOf("mailto:") === 0 || href.indexOf("tel:") === 0) {
        enqueueEvent("click_event", {
          category: "Contact Channel",
          element_label: href.indexOf("mailto:") === 0 ? "Email Click" : "Phone Click",
          element_id: anchor.id || "",
          target_url: href.split(":")[0]
        });
      } else if (anchor.id === "prevSlide" || anchor.id === "nextSlide") {
        enqueueEvent("click_event", {
          category: "Project Gallery",
          element_label: anchor.id === "prevSlide" ? "Previous Slide" : "Next Slide",
          element_id: anchor.id,
          target_url: getPagePath()
        });
      } else if (anchor.classList.contains("btn")) {
        enqueueEvent("click_event", {
          category: "CTA Button",
          element_label: text,
          element_id: anchor.id || "",
          target_url: href
        });
      }
    });

    // Track contact form submission intent WITHOUT capturing any PII/form values
    const contactForm = document.getElementById("contactForm");
    if (contactForm) {
      contactForm.addEventListener("submit", function () {
        if (state.consent.status !== "accepted") return;
        enqueueEvent("click_event", {
          category: "Contact Form",
          element_label: "Contact Form Submitted",
          element_id: "contactForm",
          target_url: "#contact"
        });
        flushQueue(false);
      });
    }

    let lastExitFlushAt = 0;
    function flushOnExit() {
      if (state.consent.status !== "accepted") return;
      const now = Date.now();
      if (now - lastExitFlushAt < 1000) return;
      lastExitFlushAt = now;
      enqueueEvent("session_end", {});
      flushQueue(true);
    }

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") {
        flushOnExit();
      }
    });

    window.addEventListener("pagehide", flushOnExit, { passive: true });
  }

  function startTracking() {
    if (state.initializedTracking || state.consent.status !== "accepted") return;
    state.initializedTracking = true;

    getOrCreateVisitor();
    const sessionInfo = getOrCreateSession();

    // Set immediate cached/timezone location so tracking starts with 0ms delay
    const cachedLoc = safeStorageGet(window.sessionStorage, STORAGE_KEYS.APPROX_LOCATION);
    state.approxLocation = cachedLoc || (
      !cfg.enableApproxLocation || !state.consent.approxLocation
        ? `Timezone: ${getTimezone()}`
        : `${getTimezone()} (Timezone)`
    );

    observePortfolioSections();
    trackDetailPageViews();
    bindGlobalListeners();

    const locPromise = resolveApproxLocation();

    Promise.race([
      locPromise,
      new Promise(function (resolve) { setTimeout(resolve, 800); })
    ]).then(function () {
      if (sessionInfo.isNewSession) {
        enqueueEvent("session_start", { is_new_session: true }, `ses_start_${sessionInfo.session.id}`);
      }
      const pagePath = getPagePath();
      enqueueEvent("page_view", {}, `pv_${sessionInfo.session.id}_${pagePath}`);
      flushQueue(false);
    });

    if (!state.flushTimer) {
      state.flushTimer = setInterval(function () {
        flushQueue(false);
      }, Math.max(1500, Number(cfg.flushIntervalMs || 2500)));
    }

    if (!state.heartbeatTimer) {
      state.heartbeatTimer = setInterval(function () {
        if (document.visibilityState === "visible" && state.consent.status === "accepted") {
          enqueueEvent("session_heartbeat", {});
        }
      }, Math.max(10000, Number(cfg.heartbeatIntervalMs || 30000)));
    }
  }

  function stopTrackingAndClear() {
    state.initializedTracking = false;
    state.eventQueue = [];
    if (state.flushTimer) {
      clearInterval(state.flushTimer);
      state.flushTimer = null;
    }
    if (state.heartbeatTimer) {
      clearInterval(state.heartbeatTimer);
      state.heartbeatTimer = null;
    }
    state.observers.forEach(function (obs) {
      obs.disconnect();
    });
    state.observers = [];
    saveRetryQueue([]);
  }

  function resetAnonymousIdentifiers() {
    removePersistedValue(STORAGE_KEYS.VISITOR_ID);
    removePersistedValue(STORAGE_KEYS.VISIT_COUNT);
    safeStorageRemove(window.sessionStorage, STORAGE_KEYS.SESSION);
    safeStorageRemove(window.sessionStorage, STORAGE_KEYS.SEEN_MARKERS);
    safeStorageRemove(window.sessionStorage, STORAGE_KEYS.APPROX_LOCATION);
    saveRetryQueue([]);
    state.visitorId = null;
    state.session = null;
    state.seenMarkers = {};
  }

  function renderConsentUI() {
    const banner = document.createElement("aside");
    banner.className = "spt-consent-banner";
    banner.setAttribute("role", "dialog");
    banner.setAttribute("aria-label", "Privacy and Analytics Notice");

    const dntEnabled = navigator.doNotTrack === "1" || window.doNotTrack === "1";

    banner.innerHTML = [
      '<div class="spt-consent-header">',
      '  <h4 class="spt-consent-title"><i class="fa-solid fa-shield-halved"></i> Privacy &amp; Analytics</h4>',
      '  <span class="spt-consent-badge">Anonymous</span>',
      '</div>',
      '<p class="spt-consent-copy">',
      dntEnabled
        ? "Do Not Track is active. Analytics stays paused unless you opt in below. No names, emails, or phone numbers are ever tracked."
        : "This portfolio uses anonymous analytics (page views, sections, project clicks, and session duration) to improve content. No names, emails, or personal identities are collected.",
      '</p>',
      '<div class="spt-consent-options">',
      '  <label class="spt-toggle-row">',
      '    <span>Allow approximate city/country lookup</span>',
      '    <input type="checkbox" id="sptBannerLocationToggle" checked />',
      '  </label>',
      '</div>',
      '<div class="spt-consent-actions">',
      '  <button type="button" class="spt-btn spt-btn-primary" id="sptAcceptBtn">Accept Analytics</button>',
      '  <button type="button" class="spt-btn spt-btn-secondary" id="sptDeclineBtn">Essential Only</button>',
      '</div>'
    ].join("");

    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "spt-privacy-pill";
    pill.setAttribute("aria-label", "Open analytics privacy settings");
    pill.innerHTML = '<span class="spt-privacy-dot"></span><span>Privacy</span>';

    const modal = document.createElement("div");
    modal.className = "spt-privacy-modal";
    modal.hidden = true;
    modal.innerHTML = [
      '<div class="spt-privacy-dialog" role="dialog" aria-modal="true" aria-labelledby="sptModalTitle">',
      '  <div class="spt-consent-header">',
      '    <h4 id="sptModalTitle" class="spt-consent-title"><i class="fa-solid fa-user-shield"></i> Analytics Privacy Preferences</h4>',
      '    <button type="button" class="spt-btn spt-btn-ghost" id="sptCloseModalBtn" aria-label="Close">&times;</button>',
      '  </div>',
      '  <p>Analytics data is completely anonymous and stored in the portfolio owner\'s Google Sheet solely to understand which projects, skills, and sections visitors find most useful.</p>',
      '  <div class="spt-consent-options">',
      '    <label class="spt-toggle-row">',
      '      <span>Anonymous Portfolio Analytics</span>',
      '      <input type="checkbox" id="sptModalAnalyticsToggle" />',
      '    </label>',
      '    <label class="spt-toggle-row">',
      '      <span>Approximate Location (City/Country only)</span>',
      '      <input type="checkbox" id="sptModalLocationToggle" />',
      '    </label>',
      '  </div>',
      '  <div class="spt-meta-note" id="sptModalVisitorInfo"></div>',
      '  <div class="spt-consent-actions">',
      '    <button type="button" class="spt-btn spt-btn-primary" id="sptSavePrefsBtn">Save Preferences</button>',
      '    <button type="button" class="spt-btn spt-btn-secondary" id="sptResetIdBtn">Reset Anonymous ID</button>',
      '  </div>',
      '</div>'
    ].join("");

    document.body.appendChild(banner);
    document.body.appendChild(pill);
    document.body.appendChild(modal);

    state.ui = {
      banner: banner,
      pill: pill,
      modal: modal,
      bannerLocationToggle: banner.querySelector("#sptBannerLocationToggle"),
      modalAnalyticsToggle: modal.querySelector("#sptModalAnalyticsToggle"),
      modalLocationToggle: modal.querySelector("#sptModalLocationToggle"),
      modalVisitorInfo: modal.querySelector("#sptModalVisitorInfo")
    };

    function syncUIState() {
      const isPending = state.consent.status === "pending";
      const isAccepted = state.consent.status === "accepted";

      banner.hidden = !isPending;
      pill.hidden = isPending;

      const dot = pill.querySelector(".spt-privacy-dot");
      if (dot) {
        dot.classList.toggle("spt-privacy-dot--paused", !isAccepted);
      }

      if (state.ui.bannerLocationToggle) {
        state.ui.bannerLocationToggle.checked = state.consent.approxLocation !== false;
      }
      if (state.ui.modalAnalyticsToggle) {
        state.ui.modalAnalyticsToggle.checked = isAccepted;
      }
      if (state.ui.modalLocationToggle) {
        state.ui.modalLocationToggle.checked = state.consent.approxLocation !== false;
      }
      if (state.ui.modalVisitorInfo) {
        const currentVid = safeStorageGet(window.localStorage, STORAGE_KEYS.VISITOR_ID);
        state.ui.modalVisitorInfo.textContent = isAccepted && currentVid
          ? `Status: Active • Anonymous ID: ${currentVid}`
          : "Status: Paused (Essential Only — no analytics events are sent).";
      }
    }

    banner.querySelector("#sptAcceptBtn").addEventListener("click", function () {
      saveConsent({
        status: "accepted",
        approxLocation: Boolean(state.ui.bannerLocationToggle.checked),
        updatedAt: new Date().toISOString()
      });
      syncUIState();
      startTracking();
    });

    banner.querySelector("#sptDeclineBtn").addEventListener("click", function () {
      saveConsent({
        status: "declined",
        approxLocation: false,
        updatedAt: new Date().toISOString()
      });
      stopTrackingAndClear();
      syncUIState();
    });

    pill.addEventListener("click", function () {
      syncUIState();
      modal.hidden = false;
    });

    modal.querySelector("#sptCloseModalBtn").addEventListener("click", function () {
      modal.hidden = true;
    });

    modal.addEventListener("click", function (ev) {
      if (ev.target === modal) modal.hidden = true;
    });

    modal.querySelector("#sptSavePrefsBtn").addEventListener("click", function () {
      const accepted = Boolean(state.ui.modalAnalyticsToggle.checked);
      const loc = Boolean(state.ui.modalLocationToggle.checked);
      saveConsent({
        status: accepted ? "accepted" : "declined",
        approxLocation: accepted && loc,
        updatedAt: new Date().toISOString()
      });
      if (accepted) {
        safeStorageRemove(window.sessionStorage, STORAGE_KEYS.APPROX_LOCATION);
        modal.hidden = true;
        syncUIState();
        startTracking();
      } else {
        stopTrackingAndClear();
        modal.hidden = true;
        syncUIState();
      }
    });

    modal.querySelector("#sptResetIdBtn").addEventListener("click", function () {
      stopTrackingAndClear();
      resetAnonymousIdentifiers();
      syncUIState();
      if (state.consent.status === "accepted") {
        startTracking();
      }
    });

    syncUIState();
  }

  function init() {
    renderConsentUI();
    if (state.consent.status === "accepted") {
      startTracking();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.PortfolioTracker = {
    getConsentState: function () { return Object.assign({}, state.consent); },
    flushNow: function () { return flushQueue(false); }
  };
})();
