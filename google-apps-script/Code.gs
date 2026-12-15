/**
 * Smart Portfolio Visitor Tracker - Google Apps Script Web App
 *
 * Worksheets managed automatically:
 * 1. Visitors
 * 2. Sessions
 * 3. Page Views
 * 4. Section Tracking
 * 5. Project Tracking
 * 6. Certificate Tracking
 * 7. Click Events
 * 8. Downloads
 * 9. Daily Analytics
 *
 * Security notes:
 * - Store ADMIN_KEY in Project Settings -> Script Properties (never in frontend JS).
 * - Optionally store SPREADSHEET_ID in Script Properties if deployed as standalone script.
 * - Public GET requests return health status only (never expose spreadsheet rows).
 */

const SHEET_SCHEMAS = {
  "Visitors": [
    "visitor_id",
    "first_seen",
    "last_seen",
    "total_visits",
    "total_sessions",
    "visitor_type",
    "device_category",
    "browser",
    "os",
    "screen_resolution",
    "approx_location",
    "timezone",
    "first_referrer",
    "last_referrer",
    "consent_status"
  ],
  "Sessions": [
    "session_id",
    "visitor_id",
    "visit_date",
    "started_at",
    "last_activity_at",
    "duration_sec",
    "visitor_status",
    "device_category",
    "browser",
    "os",
    "screen_resolution",
    "approx_location",
    "referrer",
    "landing_page",
    "exit_page",
    "page_views_count",
    "max_scroll_depth",
    "sections_viewed",
    "projects_clicked",
    "certificates_viewed"
  ],
  "Page Views": [
    "event_id",
    "timestamp",
    "visit_date",
    "visitor_id",
    "session_id",
    "page_path",
    "page_title",
    "referrer",
    "device_category",
    "max_scroll_depth"
  ],
  "Section Tracking": [
    "event_id",
    "timestamp",
    "visit_date",
    "visitor_id",
    "session_id",
    "section_id",
    "section_name",
    "page_path",
    "viewport_pct",
    "scroll_depth"
  ],
  "Project Tracking": [
    "event_id",
    "timestamp",
    "visit_date",
    "visitor_id",
    "session_id",
    "project_id",
    "project_title",
    "action_type",
    "target_url",
    "source_page"
  ],
  "Certificate Tracking": [
    "event_id",
    "timestamp",
    "visit_date",
    "visitor_id",
    "session_id",
    "certificate_id",
    "certificate_title",
    "issued_by",
    "action_type",
    "target_url",
    "source_page"
  ],
  "Click Events": [
    "event_id",
    "timestamp",
    "visit_date",
    "visitor_id",
    "session_id",
    "category",
    "element_label",
    "element_id",
    "target_url",
    "page_path"
  ],
  "Downloads": [
    "event_id",
    "timestamp",
    "visit_date",
    "visitor_id",
    "session_id",
    "file_name",
    "file_url",
    "trigger_location",
    "page_path"
  ],
  "Daily Analytics": [
    "visit_date",
    "total_visitors",
    "unique_visitors",
    "new_visitors",
    "returning_visitors",
    "total_sessions",
    "mobile_sessions",
    "desktop_sessions",
    "tablet_sessions",
    "total_page_views",
    "avg_session_duration_sec",
    "total_downloads",
    "top_section",
    "top_project"
  ]
};

const DEDUP_CACHE_TTL_SEC = 21600; // 6 hours

/**
 * Run this function once in the Apps Script Editor to create/format all 9 sheets.
 */
function setupTrackerSpreadsheet() {
  const ss = getSpreadsheet_();
  const sheetNames = Object.keys(SHEET_SCHEMAS);

  sheetNames.forEach(function (name) {
    let sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
    }
    const headers = SHEET_SCHEMAS[name];
    const currentHeaders = sheet.getLastRow() >= 1
      ? sheet.getRange(1, 1, 1, headers.length).getValues()[0]
      : [];
    const needsHeaders = headers.some(function (h, idx) {
      return String(currentHeaders[idx] || "").trim() !== h;
    });

    if (needsHeaders || sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }

    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange
      .setBackground("#111111")
      .setFontColor("#FFD700")
      .setFontWeight("bold")
      .setHorizontalAlignment("left");
    sheet.setFrozenRows(1);
    sheet.autoResizeColumns(1, headers.length);
  });

  // Remove default empty "Sheet1" if unused and our 9 tabs exist
  const defaultSheet = ss.getSheetByName("Sheet1") || ss.getSheetByName("Sheet 1");
  if (defaultSheet && ss.getSheets().length > sheetNames.length && defaultSheet.getLastRow() === 0) {
    ss.deleteSheet(defaultSheet);
  }

  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty("ADMIN_KEY")) {
    const generatedKey = "spt_" + Utilities.getUuid().replace(/-/g, "");
    props.setProperty("ADMIN_KEY", generatedKey);
    Logger.log("Generated initial ADMIN_KEY in Script Properties: " + generatedKey);
  } else {
    Logger.log("ADMIN_KEY is already configured in Script Properties.");
  }

  Logger.log("Setup complete for spreadsheet: " + ss.getUrl());
  return {
    spreadsheetId: ss.getId(),
    spreadsheetUrl: ss.getUrl(),
    sheets: sheetNames
  };
}

/**
 * Safe public GET handler - exposes health info only, never spreadsheet data.
 */
function doGet() {
  return jsonResponse_({
    ok: true,
    service: "Smart Portfolio Visitor Tracker",
    version: "1.0.0",
    timestamp: new Date().toISOString()
  });
}

/**
 * Main POST handler for both public event ingestion and authenticated admin queries.
 * Client requests use text/plain to avoid CORS preflight failures with Apps Script.
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, error: "Empty request body." });
    }

    const payload = JSON.parse(e.postData.contents);
    const action = String(payload.action || "track").trim();

    if (action === "admin_ping") {
      if (!isAuthorizedAdmin_(payload.adminKey)) {
        return jsonResponse_({ ok: false, error: "Unauthorized: invalid admin access key." });
      }
      const ss = getSpreadsheet_();
      return jsonResponse_({
        ok: true,
        authorized: true,
        spreadsheetName: ss.getName(),
        timestamp: new Date().toISOString()
      });
    }

    if (action === "admin_dashboard") {
      if (!isAuthorizedAdmin_(payload.adminKey)) {
        return jsonResponse_({ ok: false, error: "Unauthorized: invalid admin access key." });
      }
      return jsonResponse_(buildAdminDashboardPayload_());
    }

    if (action === "track") {
      return jsonResponse_(handleTrackPayload_(payload));
    }

    return jsonResponse_({ ok: false, error: "Unsupported action: " + action });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : "Server processing error."
    });
  }
}

function getSpreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  const configuredId = String(props.getProperty("SPREADSHEET_ID") || "").trim();
  if (configuredId) {
    return SpreadsheetApp.openById(configuredId);
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error("No active spreadsheet bound. Set SPREADSHEET_ID in Script Properties or bind this script to your Google Sheet.");
  }
  return active;
}

function isAuthorizedAdmin_(providedKey) {
  const expectedKey = String(PropertiesService.getScriptProperties().getProperty("ADMIN_KEY") || "").trim();
  const actualKey = String(providedKey || "").trim();
  if (!expectedKey || !actualKey) return false;
  return constantTimeEquals_(expectedKey, actualKey);
}

function constantTimeEquals_(a, b) {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const codeA = i < a.length ? a.charCodeAt(i) : 0;
    const codeB = i < b.length ? b.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function handleTrackPayload_(payload) {
  const rawEvents = Array.isArray(payload.events)
    ? payload.events
    : payload.event
      ? [payload.event]
      : [];

  if (!rawEvents.length) {
    return { ok: true, processed: 0, deduplicated: 0 };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getSpreadsheet_();
    ensureSheetsInitialized_(ss);

    const cache = CacheService.getScriptCache();
    const touchedDates = {};
    let processed = 0;
    let deduplicated = 0;

    // Group append rows per sheet to minimize Sheets API writes
    const appends = {
      "Page Views": [],
      "Section Tracking": [],
      "Project Tracking": [],
      "Certificate Tracking": [],
      "Click Events": [],
      "Downloads": []
    };

    rawEvents.slice(0, 50).forEach(function (ev) {
      if (!ev || !ev.visitor_id || !ev.session_id || !ev.type) return;

      const eventId = sanitizeCell_(ev.event_id || Utilities.getUuid(), 80);
      const isSessionLifecycle =
        ev.type === "session_start" ||
        ev.type === "session_heartbeat" ||
        ev.type === "session_end";

      if (!isSessionLifecycle && isDuplicateEvent_(cache, eventId)) {
        deduplicated += 1;
        return;
      }

      const timestamp = sanitizeCell_(ev.timestamp || new Date().toISOString(), 40);
      const visitDate = sanitizeCell_(ev.visit_date || timestamp.slice(0, 10), 20);
      touchedDates[visitDate] = true;

      upsertVisitor_(ss, ev, timestamp);
      upsertSession_(ss, ev, timestamp, visitDate);

      if (ev.type === "page_view") {
        appends["Page Views"].push([
          eventId,
          timestamp,
          visitDate,
          sanitizeCell_(ev.visitor_id, 64),
          sanitizeCell_(ev.session_id, 64),
          sanitizeCell_(ev.page_path || "/", 200),
          sanitizeCell_(ev.page_title || "", 200),
          sanitizeCell_(ev.referrer || "Direct", 300),
          sanitizeCell_(ev.device_category || "Unknown", 32),
          toSafeNumber_(ev.max_scroll_depth, 0)
        ]);
      } else if (ev.type === "section_view") {
        appends["Section Tracking"].push([
          eventId,
          timestamp,
          visitDate,
          sanitizeCell_(ev.visitor_id, 64),
          sanitizeCell_(ev.session_id, 64),
          sanitizeCell_(ev.section_id || "", 64),
          sanitizeCell_(ev.section_name || "", 100),
          sanitizeCell_(ev.page_path || "/", 200),
          toSafeNumber_(ev.viewport_pct, 0),
          toSafeNumber_(ev.scroll_depth, 0)
        ]);
      } else if (
        ev.type === "project_click" ||
        ev.type === "project_view" ||
        ev.type === "github_click" ||
        ev.type === "live_demo_click"
      ) {
        appends["Project Tracking"].push([
          eventId,
          timestamp,
          visitDate,
          sanitizeCell_(ev.visitor_id, 64),
          sanitizeCell_(ev.session_id, 64),
          sanitizeCell_(ev.project_id || "", 40),
          sanitizeCell_(ev.project_title || "", 200),
          sanitizeCell_(ev.type, 40),
          sanitizeCell_(ev.target_url || "", 300),
          sanitizeCell_(ev.page_path || "/", 200)
        ]);
      } else if (
        ev.type === "certificate_click" ||
        ev.type === "certificate_view" ||
        ev.type === "certificate_open"
      ) {
        appends["Certificate Tracking"].push([
          eventId,
          timestamp,
          visitDate,
          sanitizeCell_(ev.visitor_id, 64),
          sanitizeCell_(ev.session_id, 64),
          sanitizeCell_(ev.certificate_id || "", 40),
          sanitizeCell_(ev.certificate_title || "", 200),
          sanitizeCell_(ev.issued_by || "", 150),
          sanitizeCell_(ev.type, 40),
          sanitizeCell_(ev.target_url || "", 300),
          sanitizeCell_(ev.page_path || "/", 200)
        ]);
      } else if (ev.type === "download") {
        appends["Downloads"].push([
          eventId,
          timestamp,
          visitDate,
          sanitizeCell_(ev.visitor_id, 64),
          sanitizeCell_(ev.session_id, 64),
          sanitizeCell_(ev.file_name || "Resume", 150),
          sanitizeCell_(ev.target_url || "", 300),
          sanitizeCell_(ev.trigger_location || "portfolio", 100),
          sanitizeCell_(ev.page_path || "/", 200)
        ]);
      } else if (!isSessionLifecycle) {
        appends["Click Events"].push([
          eventId,
          timestamp,
          visitDate,
          sanitizeCell_(ev.visitor_id, 64),
          sanitizeCell_(ev.session_id, 64),
          sanitizeCell_(ev.category || ev.type, 64),
          sanitizeCell_(ev.element_label || "", 150),
          sanitizeCell_(ev.element_id || "", 80),
          sanitizeCell_(ev.target_url || "", 300),
          sanitizeCell_(ev.page_path || "/", 200)
        ]);
      }

      if (ev.type !== "session_heartbeat" && ev.type !== "session_end") {
        markEventProcessed_(cache, eventId);
      }
      processed += 1;
    });

    Object.keys(appends).forEach(function (sheetName) {
      const rows = appends[sheetName];
      if (rows.length) {
        appendRowsBatch_(ss.getSheetByName(sheetName), rows);
      }
    });

    Object.keys(touchedDates).forEach(function (dateStr) {
      recomputeDailyAnalyticsForDate_(ss, dateStr);
    });

    return {
      ok: true,
      processed: processed,
      deduplicated: deduplicated
    };
  } finally {
    lock.releaseLock();
  }
}

function ensureSheetsInitialized_(ss) {
  Object.keys(SHEET_SCHEMAS).forEach(function (name) {
    let sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
    }
    if (sheet.getLastRow() === 0) {
      const headers = SHEET_SCHEMAS[name];
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
    }
  });
}

function isDuplicateEvent_(cache, eventId) {
  if (!eventId) return false;
  return cache.get("ev_" + eventId) !== null;
}

function markEventProcessed_(cache, eventId) {
  if (!eventId) return;
  try {
    cache.put("ev_" + eventId, "1", DEDUP_CACHE_TTL_SEC);
  } catch (_err) {
    // Ignore cache quota issues gracefully
  }
}

function appendRowsBatch_(sheet, rows) {
  if (!sheet || !rows.length) return;
  const startRow = sheet.getLastRow() + 1;
  sheet.getRange(startRow, 1, rows.length, rows[0].length).setValues(rows);
}

function upsertVisitor_(ss, ev, timestamp) {
  const sheet = ss.getSheetByName("Visitors");
  const visitorId = sanitizeCell_(ev.visitor_id, 64);
  const lastRow = sheet.getLastRow();

  let targetRow = -1;
  let existing = null;
  if (lastRow > 1) {
    const data = sheet.getRange(2, 1, lastRow - 1, SHEET_SCHEMAS["Visitors"].length).getValues();
    for (let i = 0; i < data.length; i += 1) {
      if (String(data[i][0]) === visitorId) {
        targetRow = i + 2;
        existing = data[i];
        break;
      }
    }
  }

  const isNewSessionEvent = ev.type === "session_start";

  if (targetRow === -1) {
    const newRow = [
      visitorId,
      timestamp,
      timestamp,
      ev.type === "page_view" ? 1 : 0,
      1,
      sanitizeCell_(ev.visitor_status || "New", 20),
      sanitizeCell_(ev.device_category || "Desktop", 32),
      sanitizeCell_(ev.browser || "Unknown", 64),
      sanitizeCell_(ev.os || "Unknown", 64),
      sanitizeCell_(ev.screen_resolution || "", 32),
      sanitizeCell_(ev.approx_location || "Not shared", 120),
      sanitizeCell_(ev.timezone || "", 64),
      sanitizeCell_(ev.referrer || "Direct", 300),
      sanitizeCell_(ev.referrer || "Direct", 300),
      sanitizeCell_(ev.consent_status || "accepted", 32)
    ];
    sheet.appendRow(newRow);
  } else {
    const totalVisits = Number(existing[3] || 0) + (ev.type === "page_view" ? 1 : 0);
    const totalSessions = Number(existing[4] || 1) + (isNewSessionEvent ? 1 : 0);
    const visitorType = totalSessions > 1 || ev.visitor_status === "Returning" ? "Returning" : String(existing[5] || "New");
    const updatedRow = [
      visitorId,
      existing[1] || timestamp,
      timestamp,
      totalVisits,
      totalSessions,
      visitorType,
      sanitizeCell_(ev.device_category || existing[6], 32),
      sanitizeCell_(ev.browser || existing[7], 64),
      sanitizeCell_(ev.os || existing[8], 64),
      sanitizeCell_(ev.screen_resolution || existing[9], 32),
      chooseLocation_(existing[10], ev.approx_location),
      sanitizeCell_(ev.timezone || existing[11], 64),
      existing[12] || sanitizeCell_(ev.referrer || "Direct", 300),
      sanitizeCell_(ev.referrer || existing[13] || "Direct", 300),
      sanitizeCell_(ev.consent_status || existing[14] || "accepted", 32)
    ];
    sheet.getRange(targetRow, 1, 1, updatedRow.length).setValues([updatedRow]);
  }
}

function upsertSession_(ss, ev, timestamp, visitDate) {
  const sheet = ss.getSheetByName("Sessions");
  const sessionId = sanitizeCell_(ev.session_id, 64);
  const lastRow = sheet.getLastRow();

  let targetRow = -1;
  let existing = null;
  if (lastRow > 1) {
    const data = sheet.getRange(2, 1, lastRow - 1, SHEET_SCHEMAS["Sessions"].length).getValues();
    for (let i = 0; i < data.length; i += 1) {
      if (String(data[i][0]) === sessionId) {
        targetRow = i + 2;
        existing = data[i];
        break;
      }
    }
  }

  const incomingDuration = toSafeNumber_(ev.session_duration_sec, 0);
  const incomingScroll = toSafeNumber_(ev.max_scroll_depth, 0);

  if (targetRow === -1) {
    const newRow = [
      sessionId,
      sanitizeCell_(ev.visitor_id, 64),
      visitDate,
      timestamp,
      timestamp,
      incomingDuration,
      sanitizeCell_(ev.visitor_status || "New", 20),
      sanitizeCell_(ev.device_category || "Desktop", 32),
      sanitizeCell_(ev.browser || "Unknown", 64),
      sanitizeCell_(ev.os || "Unknown", 64),
      sanitizeCell_(ev.screen_resolution || "", 32),
      sanitizeCell_(ev.approx_location || "Not shared", 120),
      sanitizeCell_(ev.referrer || "Direct", 300),
      sanitizeCell_(ev.page_path || "/", 200),
      sanitizeCell_(ev.page_path || "/", 200),
      ev.type === "page_view" ? 1 : 0,
      incomingScroll,
      ev.type === "section_view" ? sanitizeCell_(ev.section_name || ev.section_id || "", 100) : "",
      isProjectInteraction_(ev.type) ? sanitizeCell_(ev.project_title || ev.project_id || "", 150) : "",
      isCertificateInteraction_(ev.type) ? sanitizeCell_(ev.certificate_title || ev.certificate_id || "", 150) : ""
    ];
    sheet.appendRow(newRow);
  } else {
    const sectionsList = mergeUniqueList_(existing[17], ev.type === "section_view" ? (ev.section_name || ev.section_id) : "");
    const projectsList = mergeUniqueList_(existing[18], isProjectInteraction_(ev.type) ? (ev.project_title || ev.project_id) : "");
    const certsList = mergeUniqueList_(existing[19], isCertificateInteraction_(ev.type) ? (ev.certificate_title || ev.certificate_id) : "");

    const updatedRow = [
      sessionId,
      existing[1] || sanitizeCell_(ev.visitor_id, 64),
      existing[2] || visitDate,
      existing[3] || timestamp,
      timestamp,
      Math.max(Number(existing[5] || 0), incomingDuration),
      existing[6] || sanitizeCell_(ev.visitor_status || "New", 20),
      sanitizeCell_(ev.device_category || existing[7], 32),
      sanitizeCell_(ev.browser || existing[8], 64),
      sanitizeCell_(ev.os || existing[9], 64),
      sanitizeCell_(ev.screen_resolution || existing[10], 32),
      chooseLocation_(existing[11], ev.approx_location),
      existing[12] || sanitizeCell_(ev.referrer || "Direct", 300),
      existing[13] || sanitizeCell_(ev.page_path || "/", 200),
      sanitizeCell_(ev.page_path || existing[14] || "/", 200),
      Number(existing[15] || 0) + (ev.type === "page_view" ? 1 : 0),
      Math.max(Number(existing[16] || 0), incomingScroll),
      sectionsList,
      projectsList,
      certsList
    ];
    sheet.getRange(targetRow, 1, 1, updatedRow.length).setValues([updatedRow]);
  }
}

function isProjectInteraction_(type) {
  return (
    type === "project_click" ||
    type === "project_view" ||
    type === "github_click" ||
    type === "live_demo_click"
  );
}

function isCertificateInteraction_(type) {
  return (
    type === "certificate_click" ||
    type === "certificate_view" ||
    type === "certificate_open"
  );
}

function chooseLocation_(existingLoc, incomingLoc) {
  const prev = String(existingLoc || "").trim();
  const next = String(incomingLoc || "").trim();
  if (!next || next === "Not shared" || next === "Unavailable") {
    return prev || next || "Not shared";
  }
  if (!prev || prev === "Not shared" || prev === "Unavailable" || prev.indexOf("(Timezone)") !== -1) {
    return sanitizeCell_(next, 120);
  }
  return prev;
}

function mergeUniqueList_(existingStr, newItem) {
  const items = String(existingStr || "")
    .split(",")
    .map(function (s) { return s.trim(); })
    .filter(Boolean);
  const candidate = sanitizeCell_(newItem, 100);
  if (candidate && items.indexOf(candidate) === -1) {
    items.push(candidate);
  }
  return items.join(", ").slice(0, 1500);
}

function recomputeDailyAnalyticsForDate_(ss, dateStr) {
  if (!dateStr) return;
  const sessions = readSheetObjects_(ss.getSheetByName("Sessions")).filter(function (row) {
    return row.visit_date === dateStr;
  });
  const pageViews = readSheetObjects_(ss.getSheetByName("Page Views")).filter(function (row) {
    return row.visit_date === dateStr;
  });
  const downloads = readSheetObjects_(ss.getSheetByName("Downloads")).filter(function (row) {
    return row.visit_date === dateStr;
  });
  const sections = readSheetObjects_(ss.getSheetByName("Section Tracking")).filter(function (row) {
    return row.visit_date === dateStr;
  });
  const projects = readSheetObjects_(ss.getSheetByName("Project Tracking")).filter(function (row) {
    return row.visit_date === dateStr;
  });

  const uniqueVisitorSet = {};
  const newVisitorSet = {};
  const returningVisitorSet = {};
  let mobile = 0;
  let desktop = 0;
  let tablet = 0;
  let totalDuration = 0;

  sessions.forEach(function (s) {
    uniqueVisitorSet[s.visitor_id] = true;
    if (s.visitor_status === "Returning") returningVisitorSet[s.visitor_id] = true;
    else newVisitorSet[s.visitor_id] = true;

    const dev = String(s.device_category || "").toLowerCase();
    if (dev === "mobile") mobile += 1;
    else if (dev === "tablet") tablet += 1;
    else desktop += 1;

    totalDuration += Number(s.duration_sec || 0);
  });

  const avgDuration = sessions.length ? Math.round(totalDuration / sessions.length) : 0;
  const topSection = getTopKey_(sections, "section_name") || "-";
  const topProject = getTopKey_(projects, "project_title") || "-";

  const rowValues = [
    dateStr,
    sessions.length,
    Object.keys(uniqueVisitorSet).length,
    Object.keys(newVisitorSet).length,
    Object.keys(returningVisitorSet).length,
    sessions.length,
    mobile,
    desktop,
    tablet,
    pageViews.length,
    avgDuration,
    downloads.length,
    topSection,
    topProject
  ];

  const dailySheet = ss.getSheetByName("Daily Analytics");
  const lastRow = dailySheet.getLastRow();
  let targetRow = -1;
  if (lastRow > 1) {
    const dates = dailySheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < dates.length; i += 1) {
      if (formatDateCell_(dates[i][0]) === dateStr) {
        targetRow = i + 2;
        break;
      }
    }
  }

  if (targetRow === -1) {
    dailySheet.appendRow(rowValues);
  } else {
    dailySheet.getRange(targetRow, 1, 1, rowValues.length).setValues([rowValues]);
  }
}

function getTopKey_(rows, field) {
  const counts = {};
  let bestKey = "";
  let bestCount = 0;
  rows.forEach(function (r) {
    const key = String(r[field] || "").trim();
    if (!key) return;
    counts[key] = (counts[key] || 0) + 1;
    if (counts[key] > bestCount) {
      bestCount = counts[key];
      bestKey = key;
    }
  });
  return bestKey;
}

function buildAdminDashboardPayload_() {
  const ss = getSpreadsheet_();
  ensureSheetsInitialized_(ss);

  const visitors = readSheetObjects_(ss.getSheetByName("Visitors"));
  const sessions = readSheetObjects_(ss.getSheetByName("Sessions"));
  const pageViews = readSheetObjects_(ss.getSheetByName("Page Views"));
  const sectionTracking = readSheetObjects_(ss.getSheetByName("Section Tracking"));
  const projectTracking = readSheetObjects_(ss.getSheetByName("Project Tracking"));
  const certificateTracking = readSheetObjects_(ss.getSheetByName("Certificate Tracking"));
  const clickEvents = readSheetObjects_(ss.getSheetByName("Click Events"));
  const downloads = readSheetObjects_(ss.getSheetByName("Downloads"));
  const dailyAnalytics = readSheetObjects_(ss.getSheetByName("Daily Analytics"));

  const todayStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Kolkata", "yyyy-MM-dd");

  const uniqueVisitorIds = {};
  const returningVisitorIds = {};
  const todayVisitorIds = {};
  const deviceVisitors = { Mobile: {}, Desktop: {}, Tablet: {} };
  let totalDuration = 0;

  sessions.forEach(function (s) {
    const vid = String(s.visitor_id || "");
    if (!vid) return;
    uniqueVisitorIds[vid] = true;
    if (String(s.visitor_status) === "Returning") returningVisitorIds[vid] = true;
    if (String(s.visit_date) === todayStr) todayVisitorIds[vid] = true;

    const dev = String(s.device_category || "Desktop");
    if (dev === "Mobile") deviceVisitors.Mobile[vid] = true;
    else if (dev === "Tablet") deviceVisitors.Tablet[vid] = true;
    else deviceVisitors.Desktop[vid] = true;

    totalDuration += Number(s.duration_sec || 0);
  });

  // Also check Visitors sheet for returning count accuracy
  visitors.forEach(function (v) {
    if (String(v.visitor_type) === "Returning" || Number(v.total_sessions || 0) > 1) {
      returningVisitorIds[String(v.visitor_id)] = true;
    }
  });

  const summary = {
    totalVisitors: sessions.length,
    uniqueVisitors: Object.keys(uniqueVisitorIds).length,
    returningVisitors: Object.keys(returningVisitorIds).length,
    todaysVisitors: Object.keys(todayVisitorIds).length,
    mobileVisitors: Object.keys(deviceVisitors.Mobile).length,
    desktopVisitors: Object.keys(deviceVisitors.Desktop).length,
    tabletVisitors: Object.keys(deviceVisitors.Tablet).length,
    totalPageViews: pageViews.length,
    totalDownloads: downloads.length,
    avgSessionDurationSec: sessions.length ? Math.round(totalDuration / sessions.length) : 0
  };

  // Top projects
  const projectMap = {};
  projectTracking.forEach(function (row) {
    const title = String(row.project_title || row.project_id || "Unknown").trim();
    if (!projectMap[title]) {
      projectMap[title] = { title: title, projectId: row.project_id, views: 0, clicks: 0, githubClicks: 0, demoClicks: 0 };
    }
    if (row.action_type === "project_view") projectMap[title].views += 1;
    else if (row.action_type === "github_click") projectMap[title].githubClicks += 1;
    else if (row.action_type === "live_demo_click") projectMap[title].demoClicks += 1;
    else projectMap[title].clicks += 1;
  });
  const topProjects = Object.keys(projectMap).map(function (k) {
    const item = projectMap[k];
    item.totalInteractions = item.views + item.clicks + item.githubClicks + item.demoClicks;
    return item;
  }).sort(function (a, b) {
    return b.totalInteractions - a.totalInteractions;
  });

  // Top certificates
  const certMap = {};
  certificateTracking.forEach(function (row) {
    const title = String(row.certificate_title || row.certificate_id || "Unknown").trim();
    if (!certMap[title]) {
      certMap[title] = { title: title, certificateId: row.certificate_id, issuedBy: row.issued_by || "", views: 0, clicks: 0, opens: 0 };
    }
    if (row.action_type === "certificate_view") certMap[title].views += 1;
    else if (row.action_type === "certificate_open") certMap[title].opens += 1;
    else certMap[title].clicks += 1;
  });
  const topCertificates = Object.keys(certMap).map(function (k) {
    const item = certMap[k];
    item.totalInteractions = item.views + item.clicks + item.opens;
    return item;
  }).sort(function (a, b) {
    return b.totalInteractions - a.totalInteractions;
  });

  // Top sections
  const sectionMap = {};
  sectionTracking.forEach(function (row) {
    const name = String(row.section_name || row.section_id || "Unknown").trim();
    if (!sectionMap[name]) {
      sectionMap[name] = { sectionName: name, sectionId: row.section_id, views: 0 };
    }
    sectionMap[name].views += 1;
  });
  const topSections = Object.keys(sectionMap).map(function (k) {
    return sectionMap[k];
  }).sort(function (a, b) {
    return b.views - a.views;
  });

  // Build recent activity timeline (latest 60 events across activity sheets)
  const timeline = [];
  pageViews.slice(-30).forEach(function (r) {
    timeline.push({
      timestamp: r.timestamp,
      visitDate: r.visit_date,
      visitorId: r.visitor_id,
      type: "Page View",
      detail: r.page_path + (r.page_title ? " — " + r.page_title : "")
    });
  });
  sectionTracking.slice(-30).forEach(function (r) {
    timeline.push({
      timestamp: r.timestamp,
      visitDate: r.visit_date,
      visitorId: r.visitor_id,
      type: "Section View",
      detail: r.section_name
    });
  });
  projectTracking.slice(-30).forEach(function (r) {
    timeline.push({
      timestamp: r.timestamp,
      visitDate: r.visit_date,
      visitorId: r.visitor_id,
      type: r.action_type,
      detail: r.project_title
    });
  });
  certificateTracking.slice(-30).forEach(function (r) {
    timeline.push({
      timestamp: r.timestamp,
      visitDate: r.visit_date,
      visitorId: r.visitor_id,
      type: r.action_type,
      detail: r.certificate_title
    });
  });
  downloads.slice(-20).forEach(function (r) {
    timeline.push({
      timestamp: r.timestamp,
      visitDate: r.visit_date,
      visitorId: r.visitor_id,
      type: "Resume Download",
      detail: r.file_name + " (" + r.trigger_location + ")"
    });
  });
  clickEvents.slice(-20).forEach(function (r) {
    timeline.push({
      timestamp: r.timestamp,
      visitDate: r.visit_date,
      visitorId: r.visitor_id,
      type: r.category || "Click",
      detail: r.element_label || r.target_url
    });
  });

  timeline.sort(function (a, b) {
    return String(b.timestamp).localeCompare(String(a.timestamp));
  });

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    todayDate: todayStr,
    summary: summary,
    dailyAnalytics: dailyAnalytics.sort(function (a, b) {
      return String(a.visit_date).localeCompare(String(b.visit_date));
    }),
    sessions: sessions.slice().reverse(),
    topProjects: topProjects,
    topCertificates: topCertificates,
    topSections: topSections,
    downloads: downloads.slice().reverse().slice(0, 50),
    recentTimeline: timeline.slice(0, 60)
  };
}

function readSheetObjects_(sheet) {
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(function (h) {
    return String(h || "").trim();
  });
  const rows = [];
  for (let r = 1; r < values.length; r += 1) {
    const obj = {};
    let hasAnyValue = false;
    for (let c = 0; c < headers.length; c += 1) {
      let val = values[r][c];
      if (val instanceof Date) {
        val = headers[c] === "visit_date"
          ? formatDateCell_(val)
          : val.toISOString();
      }
      if (val !== "" && val !== null && val !== undefined) {
        hasAnyValue = true;
      }
      obj[headers[c]] = val;
    }
    if (hasAnyValue) rows.push(obj);
  }
  return rows;
}

function formatDateCell_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone() || "Asia/Kolkata", "yyyy-MM-dd");
  }
  return String(val || "").slice(0, 10);
}

function sanitizeCell_(value, maxLength) {
  let str = String(value === undefined || value === null ? "" : value)
    .replace(/[\r\n]+/g, " ")
    .trim();
  // Prevent CSV/spreadsheet formula injection
  if (/^[=+\-@]/.test(str)) {
    str = "'" + str;
  }
  if (maxLength && str.length > maxLength) {
    str = str.slice(0, maxLength);
  }
  return str;
}

function toSafeNumber_(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : (fallback || 0);
}
