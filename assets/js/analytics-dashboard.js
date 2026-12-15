(function () {
  "use strict";

  const SESSION_KEYS = {
    ENDPOINT: "spt_admin_endpoint_v1",
    KEY: "spt_admin_key_v1"
  };

  const state = {
    endpointUrl: "",
    adminKey: "",
    data: null,
    filteredSessions: [],
    refreshMs: 30000,
    countdownSec: 30,
    countdownTimer: null,
    isFetching: false
  };

  const els = {};

  function cacheElements() {
    [
      "authGate",
      "authForm",
      "adminKeyInput",
      "toggleKeyBtn",
      "rememberTabCheckbox",
      "unlockBtn",
      "authStatus",
      "logoutBtn",
      "dashboardView",
      "syncIndicator",
      "syncStateText",
      "lastSyncedText",
      "autoRefreshSelect",
      "countdownBadge",
      "manualRefreshBtn",
      "dashboardBanner",
      "kpiTotalVisitors",
      "kpiPageViewsSub",
      "kpiUniqueVisitors",
      "kpiReturningVisitors",
      "kpiReturningSub",
      "kpiTodaysVisitors",
      "kpiTodayDateSub",
      "kpiMobileVisitors",
      "kpiMobileSub",
      "kpiDesktopVisitors",
      "kpiDesktopSub",
      "kpiAvgDuration",
      "kpiDownloads",
      "topProjectsList",
      "topCertificatesList",
      "topSectionsList",
      "dailyChartWrap",
      "activityTimelineList",
      "filterDate",
      "filterDevice",
      "filterVisitorId",
      "clearFiltersBtn",
      "exportCsvBtn",
      "tableCountSummary",
      "visitorTableBody"
    ].forEach(function (id) {
      els[id] = document.getElementById(id);
    });
  }

  function formatDuration(totalSec) {
    const sec = Math.max(0, Math.round(Number(totalSec || 0)));
    if (sec < 60) return `${sec}s`;
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    if (mins < 60) return `${mins}m ${rem}s`;
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }

  function formatTimestamp(isoStr) {
    if (!isoStr) return "-";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return String(isoStr);
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function showBanner(el, type, message) {
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      el.className = "status-banner";
      return;
    }
    el.hidden = false;
    el.textContent = message;
    el.className = `status-banner status-banner--${type}`;
  }

  function setSyncVisual(status, headline, subtext) {
    if (els.syncIndicator) {
      els.syncIndicator.className = "sync-dot" + (status ? ` sync-dot--${status}` : "");
    }
    if (els.syncStateText && headline) els.syncStateText.textContent = headline;
    if (els.lastSyncedText && subtext) els.lastSyncedText.textContent = subtext;
  }

  async function postAppsScript(endpoint, payload) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeout = controller ? setTimeout(function () { controller.abort(); }, 20000) : null;

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload),
        redirect: "follow",
        signal: controller ? controller.signal : undefined
      });
      if (timeout) clearTimeout(timeout);

      if (!response.ok) {
        throw new Error(`Apps Script returned HTTP ${response.status}`);
      }

      const json = await response.json();
      if (!json || json.ok === false) {
        throw new Error((json && json.error) || "Request rejected by Google Apps Script.");
      }
      return json;
    } catch (err) {
      if (timeout) clearTimeout(timeout);
      if (err && err.name === "AbortError") {
        throw new Error("Request timed out waiting for Google Apps Script.");
      }
      throw err;
    }
  }

  function renderRankList(container, items, getTitle, getCount, getSub) {
    if (!container) return;
    container.replaceChildren();

    if (!items || !items.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No tracking data recorded yet.";
      container.appendChild(empty);
      return;
    }

    const topItems = items.slice(0, 7);
    const maxVal = Math.max(1, getCount(topItems[0]) || 1);

    topItems.forEach(function (item) {
      const count = getCount(item);
      const wrap = document.createElement("div");
      wrap.className = "rank-item";

      const meta = document.createElement("div");
      meta.className = "rank-meta";

      const title = document.createElement("span");
      title.className = "rank-title";
      title.textContent = getTitle(item);
      title.title = getTitle(item);

      const val = document.createElement("span");
      val.className = "rank-count";
      val.textContent = String(count);

      meta.appendChild(title);
      meta.appendChild(val);
      wrap.appendChild(meta);

      const subText = getSub ? getSub(item) : "";
      if (subText) {
        const sub = document.createElement("div");
        sub.className = "rank-detail";
        sub.textContent = subText;
        wrap.appendChild(sub);
      }

      const track = document.createElement("div");
      track.className = "rank-track";
      const fill = document.createElement("div");
      fill.className = "rank-fill";
      fill.style.width = `${Math.max(4, Math.round((count / maxVal) * 100))}%`;
      track.appendChild(fill);
      wrap.appendChild(track);

      container.appendChild(wrap);
    });
  }

  function renderDailyChart(dailyRows) {
    const wrap = els.dailyChartWrap;
    if (!wrap) return;
    wrap.replaceChildren();

    if (!dailyRows || !dailyRows.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.style.width = "100%";
      empty.textContent = "No daily analytics rows recorded yet.";
      wrap.appendChild(empty);
      return;
    }

    const recent = dailyRows.slice(-14);
    const maxSessions = Math.max.apply(
      null,
      recent.map(function (r) { return Number(r.total_sessions || r.total_visitors || 0); }).concat([1])
    );

    recent.forEach(function (row) {
      const count = Number(row.total_sessions || row.total_visitors || 0);
      const col = document.createElement("div");
      col.className = "daily-bar-col";
      col.title = `${row.visit_date}: ${count} sessions, ${row.unique_visitors || 0} unique visitors, ${row.total_page_views || 0} page views`;

      const val = document.createElement("span");
      val.className = "daily-bar-val";
      val.textContent = String(count);

      const track = document.createElement("div");
      track.className = "daily-bar-track";
      const fill = document.createElement("div");
      fill.className = "daily-bar-fill";
      fill.style.height = `${Math.max(4, Math.round((count / maxSessions) * 100))}%`;
      track.appendChild(fill);

      const dateEl = document.createElement("span");
      dateEl.className = "daily-bar-date";
      dateEl.textContent = String(row.visit_date || "").slice(5);

      col.appendChild(val);
      col.appendChild(track);
      col.appendChild(dateEl);
      wrap.appendChild(col);
    });
  }

  function renderActivityTimeline(events) {
    const list = els.activityTimelineList;
    if (!list) return;
    list.replaceChildren();

    if (!events || !events.length) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent = "No recent visitor activity recorded yet.";
      list.appendChild(empty);
      return;
    }

    events.slice(0, 40).forEach(function (ev) {
      const li = document.createElement("li");
      li.className = "activity-item";

      const top = document.createElement("div");
      top.className = "activity-top";

      const typeEl = document.createElement("span");
      typeEl.className = "activity-type";
      typeEl.textContent = String(ev.type || "Event");

      const timeEl = document.createElement("span");
      timeEl.className = "activity-time";
      timeEl.textContent = formatTimestamp(ev.timestamp);

      top.appendChild(typeEl);
      top.appendChild(timeEl);

      const detailEl = document.createElement("div");
      detailEl.className = "activity-detail";
      detailEl.textContent = String(ev.detail || "-");

      const visEl = document.createElement("div");
      visEl.className = "activity-visitor";
      visEl.textContent = `Visitor: ${ev.visitorId || "-"}`;

      li.appendChild(top);
      li.appendChild(detailEl);
      li.appendChild(visEl);
      list.appendChild(li);
    });
  }

  function applySessionFilters() {
    const sessions = (state.data && state.data.sessions) || [];
    const dateFilter = (els.filterDate && els.filterDate.value || "").trim();
    const deviceFilter = (els.filterDevice && els.filterDevice.value || "").trim().toLowerCase();
    const queryFilter = (els.filterVisitorId && els.filterVisitorId.value || "").trim().toLowerCase();

    state.filteredSessions = sessions.filter(function (s) {
      if (dateFilter && String(s.visit_date || "").slice(0, 10) !== dateFilter) {
        return false;
      }
      if (deviceFilter && String(s.device_category || "").toLowerCase() !== deviceFilter) {
        return false;
      }
      if (queryFilter) {
        const haystack = [
          s.visitor_id,
          s.session_id,
          s.approx_location,
          s.browser,
          s.os
        ].join(" ").toLowerCase();
        if (haystack.indexOf(queryFilter) === -1) return false;
      }
      return true;
    });

    renderVisitorTable(state.filteredSessions);
  }

  function renderVisitorTable(rows) {
    const tbody = els.visitorTableBody;
    if (!tbody) return;
    tbody.replaceChildren();

    if (els.tableCountSummary) {
      const total = ((state.data && state.data.sessions) || []).length;
      els.tableCountSummary.textContent = `Showing ${rows.length} of ${total} tracked sessions`;
    }

    if (!rows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 10;
      td.className = "empty-state";
      td.textContent = "No sessions match the selected filters.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    rows.forEach(function (row) {
      const tr = document.createElement("tr");

      // 1. Visitor ID + New/Returning chip
      const tdId = document.createElement("td");
      const idSpan = document.createElement("div");
      idSpan.className = "mono-id";
      idSpan.textContent = row.visitor_id || "-";
      const chip = document.createElement("span");
      const isRet = String(row.visitor_status) === "Returning";
      chip.className = `status-chip ${isRet ? "status-chip--returning" : "status-chip--new"}`;
      chip.textContent = isRet ? "Returning" : "New";
      tdId.appendChild(idSpan);
      tdId.appendChild(chip);

      // 2. Visit Date
      const tdDate = document.createElement("td");
      tdDate.textContent = row.visit_date || "-";
      tdDate.title = row.started_at ? `Started: ${formatTimestamp(row.started_at)}` : "";

      // 3. Device
      const tdDevice = document.createElement("td");
      tdDevice.textContent = row.device_category || "-";

      // 4. Browser (+ OS)
      const tdBrowser = document.createElement("td");
      tdBrowser.textContent = row.browser || "-";
      if (row.os) {
        const osSub = document.createElement("div");
        osSub.className = "rank-detail";
        osSub.textContent = row.os;
        tdBrowser.appendChild(osSub);
      }

      // 5. Location
      const tdLoc = document.createElement("td");
      tdLoc.textContent = row.approx_location || "Not shared";

      // 6. Sections Viewed
      const tdSec = document.createElement("td");
      tdSec.textContent = row.sections_viewed || "-";

      // 7. Projects Clicked
      const tdProj = document.createElement("td");
      tdProj.textContent = row.projects_clicked || "-";

      // 8. Certificates Viewed
      const tdCert = document.createElement("td");
      tdCert.textContent = row.certificates_viewed || "-";

      // 9. Scroll Depth
      const tdScroll = document.createElement("td");
      tdScroll.textContent = `${Number(row.max_scroll_depth || 0)}%`;

      // 10. Session Duration
      const tdDur = document.createElement("td");
      tdDur.textContent = formatDuration(row.duration_sec);

      [tdId, tdDate, tdDevice, tdBrowser, tdLoc, tdSec, tdProj, tdCert, tdScroll, tdDur].forEach(function (cell) {
        tr.appendChild(cell);
      });
      tbody.appendChild(tr);
    });
  }

  function renderDashboard(payload) {
    state.data = payload;
    const s = payload.summary || {};

    const totalVisitors = Number(s.totalVisitors || 0);
    const uniqueVisitors = Number(s.uniqueVisitors || 0);
    const returningVisitors = Number(s.returningVisitors || 0);
    const mobileVisitors = Number(s.mobileVisitors || 0);
    const desktopVisitors = Number(s.desktopVisitors || 0);

    els.kpiTotalVisitors.textContent = String(totalVisitors);
    els.kpiPageViewsSub.textContent = `${Number(s.totalPageViews || 0)} page views recorded`;
    els.kpiUniqueVisitors.textContent = String(uniqueVisitors);
    els.kpiReturningVisitors.textContent = String(returningVisitors);
    const retPct = uniqueVisitors ? Math.round((returningVisitors / uniqueVisitors) * 100) : 0;
    els.kpiReturningSub.textContent = `${retPct}% of unique visitors`;

    els.kpiTodaysVisitors.textContent = String(Number(s.todaysVisitors || 0));
    els.kpiTodayDateSub.textContent = payload.todayDate ? `Date: ${payload.todayDate}` : "Today";

    const devTotal = Math.max(1, mobileVisitors + desktopVisitors + Number(s.tabletVisitors || 0));
    els.kpiMobileVisitors.textContent = String(mobileVisitors);
    els.kpiMobileSub.textContent = `${Math.round((mobileVisitors / devTotal) * 100)}% of visitors`;
    els.kpiDesktopVisitors.textContent = String(desktopVisitors);
    els.kpiDesktopSub.textContent = `${Math.round((desktopVisitors / devTotal) * 100)}% of visitors`;

    els.kpiAvgDuration.textContent = formatDuration(s.avgSessionDurationSec);
    els.kpiDownloads.textContent = String(Number(s.totalDownloads || 0));

    renderRankList(
      els.topProjectsList,
      payload.topProjects,
      function (p) { return p.title; },
      function (p) { return p.totalInteractions; },
      function (p) {
        return `Views: ${p.views} • Clicks: ${p.clicks} • GitHub: ${p.githubClicks} • Demo: ${p.demoClicks}`;
      }
    );

    renderRankList(
      els.topCertificatesList,
      payload.topCertificates,
      function (c) { return c.title; },
      function (c) { return c.totalInteractions; },
      function (c) {
        return `Views: ${c.views} • Clicks: ${c.clicks} • Opens: ${c.opens}`;
      }
    );

    renderRankList(
      els.topSectionsList,
      payload.topSections,
      function (sec) { return sec.sectionName; },
      function (sec) { return sec.views; },
      null
    );

    renderDailyChart(payload.dailyAnalytics);
    renderActivityTimeline(payload.recentTimeline);
    applySessionFilters();
  }

  async function refreshDashboard(isManual) {
    if (state.isFetching || !state.endpointUrl || !state.adminKey) return;
    state.isFetching = true;
    if (els.manualRefreshBtn) els.manualRefreshBtn.disabled = true;

    setSyncVisual("loading", "Synchronizing with Google Sheets...", "Fetching latest rows");
    if (isManual) {
      showBanner(els.dashboardBanner, "loading", "Fetching live analytics from Google Sheets...");
    }

    try {
      const data = await postAppsScript(state.endpointUrl, {
        action: "admin_dashboard",
        adminKey: state.adminKey
      });

      renderDashboard(data);
      const syncedAt = new Date().toLocaleTimeString();
      setSyncVisual("", "Live Sync Active", `Last synced at ${syncedAt}`);
      showBanner(els.dashboardBanner, isManual ? "success" : "", isManual ? `Synced successfully at ${syncedAt}.` : "");
      if (isManual) {
        setTimeout(function () {
          showBanner(els.dashboardBanner, "", "");
        }, 3000);
      }
    } catch (err) {
      const message = err && err.message ? err.message : "Failed to load data from Google Apps Script.";
      if (/unauthorized/i.test(message)) {
        logoutDashboard(false);
        showBanner(els.authStatus, "error", message);
        return;
      }
      setSyncVisual("error", "Sync Error", "Check Apps Script URL, deployment access, or Admin Key");
      showBanner(els.dashboardBanner, "error", `Sync failed: ${message}`);
    } finally {
      state.isFetching = false;
      if (els.manualRefreshBtn) els.manualRefreshBtn.disabled = false;
      resetCountdown();
    }
  }

  function resetCountdown() {
    if (state.countdownTimer) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    }

    if (!state.refreshMs || state.refreshMs <= 0) {
      if (els.countdownBadge) els.countdownBadge.textContent = "Paused";
      return;
    }

    state.countdownSec = Math.round(state.refreshMs / 1000);
    if (els.countdownBadge) els.countdownBadge.textContent = `${state.countdownSec}s`;

    state.countdownTimer = setInterval(function () {
      state.countdownSec -= 1;
      if (state.countdownSec <= 0) {
        refreshDashboard(false);
        return;
      }
      if (els.countdownBadge) els.countdownBadge.textContent = `${state.countdownSec}s`;
    }, 1000);
  }

  function unlockUI() {
    els.authGate.hidden = true;
    els.dashboardView.hidden = false;
    if (els.logoutBtn) els.logoutBtn.hidden = false;
  }

  function logoutDashboard(showNotice) {
    state.adminKey = "";
    state.data = null;
    if (state.countdownTimer) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    }
    try {
      sessionStorage.removeItem(SESSION_KEYS.KEY);
      sessionStorage.removeItem(SESSION_KEYS.ENDPOINT);
    } catch (_err) {
      // Ignore
    }
    if (els.adminKeyInput) els.adminKeyInput.value = "";
    els.dashboardView.hidden = true;
    if (els.logoutBtn) els.logoutBtn.hidden = true;
    els.authGate.hidden = false;
    showBanner(els.dashboardBanner, "", "");
    if (showNotice) {
      showBanner(els.authStatus, "success", "Logged out safely.");
    } else {
      showBanner(els.authStatus, "", "");
    }
  }

  function exportFilteredCsv() {
    const rows = state.filteredSessions || [];
    if (!rows.length) {
      showBanner(els.dashboardBanner, "error", "No filtered sessions available to export.");
      return;
    }
    const headers = [
      "visitor_id",
      "visitor_status",
      "visit_date",
      "device_category",
      "browser",
      "os",
      "approx_location",
      "sections_viewed",
      "projects_clicked",
      "certificates_viewed",
      "max_scroll_depth",
      "duration_sec"
    ];
    const escapeCsv = function (val) {
      let str = String(val === undefined || val === null ? "" : val);
      if (/^[=+\-@]/.test(str)) str = "'" + str;
      return `"${str.replace(/"/g, '""')}"`;
    };
    const lines = [headers.join(",")].concat(
      rows.map(function (r) {
        return headers.map(function (h) { return escapeCsv(r[h]); }).join(",");
      })
    );
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `portfolio-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function getConfiguredEndpoint() {
    return String(
      (window.PORTFOLIO_TRACKER_CONFIG && window.PORTFOLIO_TRACKER_CONFIG.endpointUrl) || ""
    ).trim();
  }

  async function handleUnlockSubmit(event) {
    event.preventDefault();
    const endpoint = getConfiguredEndpoint();
    const adminKey = String(els.adminKeyInput.value || "").trim();

    if (!endpoint || !/^https:\/\/script\.google\.com\//i.test(endpoint)) {
      showBanner(els.authStatus, "error", "Apps Script endpointUrl is missing or invalid in assets/js/tracker-config.js.");
      return;
    }
    if (!adminKey) {
      showBanner(els.authStatus, "error", "Please enter your Admin Access Key.");
      return;
    }

    els.unlockBtn.disabled = true;
    showBanner(els.authStatus, "loading", "Verifying admin access key with Google Apps Script...");

    try {
      const data = await postAppsScript(endpoint, {
        action: "admin_dashboard",
        adminKey: adminKey
      });

      state.endpointUrl = endpoint;
      state.adminKey = adminKey;

      if (els.rememberTabCheckbox && els.rememberTabCheckbox.checked) {
        try {
          sessionStorage.setItem(SESSION_KEYS.ENDPOINT, endpoint);
          sessionStorage.setItem(SESSION_KEYS.KEY, adminKey);
        } catch (_err) {
          // Ignore storage error
        }
      }

      unlockUI();
      renderDashboard(data);
      const syncedAt = new Date().toLocaleTimeString();
      setSyncVisual("", "Live Sync Active", `Last synced at ${syncedAt}`);
      resetCountdown();
    } catch (err) {
      const msg = err && err.message ? err.message : "Authentication failed.";
      showBanner(els.authStatus, "error", msg);
    } finally {
      els.unlockBtn.disabled = false;
    }
  }

  function init() {
    cacheElements();

    const cfgEndpoint = getConfiguredEndpoint();
    let savedKey = "";
    try {
      savedKey = sessionStorage.getItem(SESSION_KEYS.KEY) || "";
    } catch (_err) {
      // Ignore
    }

    if (els.toggleKeyBtn && els.adminKeyInput) {
      els.toggleKeyBtn.addEventListener("click", function () {
        const isPwd = els.adminKeyInput.type === "password";
        els.adminKeyInput.type = isPwd ? "text" : "password";
        els.toggleKeyBtn.innerHTML = isPwd
          ? '<i class="fa-solid fa-eye-slash"></i>'
          : '<i class="fa-solid fa-eye"></i>';
      });
    }

    if (els.authForm) els.authForm.addEventListener("submit", handleUnlockSubmit);
    if (els.logoutBtn) {
      els.logoutBtn.addEventListener("click", function () {
        logoutDashboard(true);
      });
    }
    if (els.manualRefreshBtn) {
      els.manualRefreshBtn.addEventListener("click", function () {
        refreshDashboard(true);
      });
    }
    if (els.autoRefreshSelect) {
      els.autoRefreshSelect.addEventListener("change", function () {
        state.refreshMs = Number(els.autoRefreshSelect.value || 0);
        resetCountdown();
      });
    }

    [els.filterDate, els.filterDevice, els.filterVisitorId].forEach(function (input) {
      if (!input) return;
      input.addEventListener("input", applySessionFilters);
      input.addEventListener("change", applySessionFilters);
    });

    if (els.clearFiltersBtn) {
      els.clearFiltersBtn.addEventListener("click", function () {
        if (els.filterDate) els.filterDate.value = "";
        if (els.filterDevice) els.filterDevice.value = "";
        if (els.filterVisitorId) els.filterVisitorId.value = "";
        applySessionFilters();
      });
    }

    if (els.exportCsvBtn) {
      els.exportCsvBtn.addEventListener("click", exportFilteredCsv);
    }

    // Resume tab session automatically if credentials were kept in sessionStorage
    if (cfgEndpoint && savedKey) {
      state.endpointUrl = cfgEndpoint;
      state.adminKey = savedKey;
      unlockUI();
      refreshDashboard(false);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
