/**
 * Public configuration for Smart Portfolio Visitor Tracker.
 * SECURITY: Never put ADMIN_KEY, spreadsheet IDs, or OAuth secrets in this file.
 * Public pages only send write-only analytics events to your Apps Script Web App URL.
 */
window.PORTFOLIO_TRACKER_CONFIG = {
  endpointUrl: "https://script.google.com/macros/s/AKfycbxEv2ByGI7uFv9kwaJ8TGxiIabxbu23dI_LXrJxLPr4q7cr9spHbELB_PCFoeB6-L0/exec",
  siteName: "ShafeeqAhamed M Portfolio",
  sessionTimeoutMinutes: 30,
  flushIntervalMs: 2500,
  heartbeatIntervalMs: 30000,
  enableApproxLocation: true,
  locationProviders: [
    "https://ipapi.co/json/",
    "https://ipwho.is/"
  ],
  debug: false
};
