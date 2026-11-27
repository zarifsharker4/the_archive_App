/**
 * HAWKINS LAB — THE ARCHIVE · e-mail OTP sender (Google Apps Script web app)
 * =========================================================================
 *
 * This is the dedicated Archive e-mail account's OTP sender. The primary
 * delivery route is the verified gateway in `generic-mail-service.gs`; this
 * deployment stays as the fallback so a gateway that only implements generic
 * mail can never take e-mail sign-in offline.
 *
 *   1. Deploy → Manage deployments → Edit → New version.
 *      "Execute as: Me" · "Who has access: Anyone".
 *   2. Its deployment id must match `OTP_DEPLOYMENT_ID` in
 *      `src/convex/emailOtpSend.ts`, or set `OTP_WEB_APP_URL` on the Convex
 *      deployment to point here.
 *   3. Optional: Script properties → OTP_API_KEY = <random string>, matching
 *      OTP_API_KEY / EMAIL_API_KEY on the Convex deployment.
 *
 * Request (POST, JSON body):
 *   { apiKey, email, otp, purpose, expiresMinutes, brandName, html?, text? }
 *
 * Response (JSON):
 *   { ok: true, sentTo: <address>, expiresMinutes: <minutes> }
 *   { ok: false, error: <sentence> }
 *
 * GET is a mail-free health check.
 *
 * `html`/`text` are rendered by the web app (`src/convex/emailTheme.ts`), so
 * the inbox always shows the Hawkins Lab neon-red template. When a caller
 * omits them, the fallback below renders the same shell: darkest black, neon
 * red, the "THE ARCHIVE" emblem, sender identity, a fifteen-minute lifetime
 * and the "you can safely ignore this" notice.
 */

var MAX_PER_DAY = 25; // per recipient address, a blunt mail-bomb guard
var BRAND = "Hawkins Lab-The Archive";
var SUPPORT = "thearchiveapp.hawkins@gmail.com";
var MINUTES_DEFAULT = 15;
var NEON = "#ff1f3d";

function doPost(e) {
  try {
    var payload = parsePayload_(e);
    var apiKey = String(properties_().getProperty("OTP_API_KEY") || "").trim();
    if (apiKey && String(payload.apiKey || "").trim() !== apiKey) {
      return json_({ ok: false, error: "Unauthorized sender key." });
    }

    var email = String(payload.email || payload.to || "").trim().toLowerCase();
    var otp = String(payload.otp || "").trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return json_({ ok: false, error: "A valid recipient e-mail is required." });
    }
    if (!/^\d{4,10}$/.test(otp)) {
      return json_({ ok: false, error: "A numeric one-time code is required." });
    }

    var used = todayCount_(email);
    if (used >= MAX_PER_DAY) {
      return json_({
        ok: false,
        error: "Too many codes for this address today. Try again tomorrow.",
      });
    }

    var purpose = String(
      payload.purpose || "Sign in to The Archive through email OTP",
    );
    var minutes = Math.max(
      1,
      Math.round(Number(payload.expiresMinutes) || MINUTES_DEFAULT),
    );
    var brandName = String(payload.brandName || BRAND).trim() || BRAND;
    var senderSite = String(payload.senderSite || payload.appUrl || "").trim();
    var supportEmail =
      String(payload.supportEmail || "").trim() || SUPPORT;
    var subject =
      String(payload.subject || "").trim() ||
      brandName + " · " + otp + " is your verification code";
    var html =
      String(payload.html || "") ||
      archiveOtpHtml_({
        code: otp,
        email: email,
        purpose: purpose,
        minutes: minutes,
        brandName: brandName,
        senderSite: senderSite,
        supportEmail: supportEmail,
      });
    var text =
      String(payload.text || "") ||
      archiveOtpText_({
        code: otp,
        email: email,
        purpose: purpose,
        minutes: minutes,
        brandName: brandName,
        senderSite: senderSite,
        supportEmail: supportEmail,
      });

    MailApp.sendEmail({
      to: email,
      subject: subject,
      body: text,
      htmlBody: html,
      name: brandName,
      replyTo: supportEmail,
    });
    bumpCount_(email);

    return json_({ ok: true, sentTo: email, expiresMinutes: minutes });
  } catch (err) {
    return json_({
      ok: false,
      error:
        "The sender could not mail that code: " +
        (err && err.message ? err.message : String(err)),
    });
  }
}

/** A GET is only a health check; it never sends mail. */
function doGet() {
  return json_({ ok: true, service: "the-archive-otp-mailer", status: "online" });
}

// ── Request plumbing ──────────────────────────────────────────────────────

function parsePayload_(e) {
  if (!e || !e.postData || !e.postData.contents) return {};
  var raw = e.postData.contents;
  try {
    return JSON.parse(raw) || {};
  } catch (err) {
    // Tolerate a form-encoded body (apiKey=…&email=…).
    var out = {};
    raw.split("&").forEach(function (pair) {
      var parts = pair.split("=");
      if (parts.length === 2) {
        out[decodeURIComponent(parts[0])] = decodeURIComponent(
          parts[1].replace(/\+/g, " "),
        );
      }
    });
    return out;
  }
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function properties_() {
  return PropertiesService.getScriptProperties();
}

// Daily per-address counter, so a leaked URL cannot be used to flood an inbox.
function todayCount_(email) {
  var key =
    "otp:" + email + ":" + Utilities.formatDate(new Date(), "UTC", "yyyy-MM-dd");
  return Number(properties_().getProperty(key) || "0");
}

function bumpCount_(email) {
  var key =
    "otp:" + email + ":" + Utilities.formatDate(new Date(), "UTC", "yyyy-MM-dd");
  properties_().setProperty(key, String(todayCount_(email) + 1));
}

// ── Hawkins Lab template (fallback; mirrors src/convex/emailTheme.ts) ──────

function escapeHtml_(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function archiveOtpText_(o) {
  var brand = String(o.brandName).toUpperCase();
  return [
    brand,
    "=========================",
    "",
    o.purpose,
    "",
    "ACCESS CODE: " + String(o.code).split("").join(" "),
    "(no spaces: " + o.code + ")",
    "",
    "This code expires in " + o.minutes + " minutes and can be used once.",
    "",
    "If you did not request this from your e-mail or account, you can safely",
    "ignore this message. Nobody is signed in, and it expires on its own.",
    "Hawkins Lab-The Archive will never ask you to share it with anyone.",
    "",
    "Sender site: " + (o.senderSite || ""),
    "Support: " + (o.supportEmail || SUPPORT),
    "Sent to " + o.email,
  ].join("\n");
}

function archiveOtpHtml_(o) {
  var brand = escapeHtml(String(o.brandName).toUpperCase());
  var email = escapeHtml(o.email);
  var purpose = escapeHtml(o.purpose);
  var code = escapeHtml(o.code);
  var site = escapeHtml(o.senderSite || "");
  var support = escapeHtml(o.supportEmail || SUPPORT);
  var minutes = Math.max(1, Math.round(Number(o.minutes) || MINUTES_DEFAULT));
  var mono = "'SFMono-Regular', Menlo, Consolas, 'Courier New', monospace";
  var sans =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

  var emblem =
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td width="52" height="52" align="center" valign="middle" bgcolor="#101014" ' +
    'style="width:52px;height:52px;background-color:#101014;border:2px solid ' +
    NEON +
    ';border-radius:12px;">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td align="center" style="padding:3px 5px;border:1px solid #a80d20;border-radius:6px;' +
    "font-family:" +
    mono +
    ';font-size:15px;line-height:17px;font-weight:700;letter-spacing:2px;color:' +
    NEON +
    ';">TA</td></tr></table></td></tr></table>';

  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8" />' +
    '<meta name="viewport" content="width=device-width, initial-scale=1" />' +
    '<meta name="color-scheme" content="dark" /></head>' +
    '<body style="margin:0;padding:0;background-color:#050506;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#050506" style="background-color:#050506;">' +
    '<tr><td align="center" style="padding:28px 12px 30px 12px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background-color:#0a0a0c;border:1px solid #232328;border-radius:16px;">' +
    '<tr><td style="height:3px;background-color:' +
    NEON +
    ';line-height:3px;font-size:0;">&nbsp;</td></tr>' +
    '<tr><td style="padding:24px 24px 0 24px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td width="52" valign="middle" style="width:52px;">' +
    emblem +
    "</td>" +
    '<td valign="middle" style="padding-left:12px;">' +
    '<p style="margin:0;font-family:' +
    mono +
    ';font-size:9px;line-height:14px;letter-spacing:3px;text-transform:uppercase;color:' +
    NEON +
    ';">Hawkins National Laboratory</p>' +
    '<p style="margin:3px 0 0 0;font-family:' +
    mono +
    ';font-size:15px;line-height:20px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:#f4f4f5;">The Archive</p>' +
    '<p style="margin:3px 0 0 0;font-family:' +
    mono +
    ';font-size:9px;line-height:14px;letter-spacing:2px;text-transform:uppercase;color:#71717a;">email-otp · verification</p>' +
    "</td></tr></table></td></tr>" +
    '<tr><td style="padding:18px 24px 0 24px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #232328;border-bottom:1px solid #232328;"><tr>' +
    '<td style="padding:9px 0;font-family:' +
    mono +
    ';font-size:9px;line-height:15px;letter-spacing:1px;text-transform:uppercase;color:#71717a;">sent from <span style="color:#a1a1aa;">' +
    site +
    '</span><br />support <span style="color:#a1a1aa;">' +
    support +
    "</span></td></tr></table></td></tr>" +
    '<tr><td style="padding:20px 24px 0 24px;">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td bgcolor="#101014" style="background-color:#101014;border:1px solid #a80d20;border-radius:999px;padding:6px 12px;font-family:' +
    mono +
    ';font-size:9px;line-height:13px;letter-spacing:2px;text-transform:uppercase;color:#ff6b7d;">' +
    purpose +
    "</td></tr></table></td></tr>" +
    '<tr><td style="padding:16px 24px 0 24px;">' +
    '<h1 style="margin:0;font-family:' +
    sans +
    ';font-size:23px;line-height:31px;font-weight:800;color:#f4f4f5;">Your access code</h1>' +
    '<p style="margin:11px 0 0 0;font-family:' +
    sans +
    ';font-size:14px;line-height:22px;color:#a1a1aa;">Enter this code on the sign-in screen to continue. It works once and only from this request.</p>' +
    "</td></tr>" +
    '<tr><td style="padding:20px 24px 0 24px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td align="center" bgcolor="#101014" style="background-color:#101014;border:2px solid ' +
    NEON +
    ';border-radius:14px;padding:24px 12px;">' +
    '<p style="margin:0 0 6px 0;font-family:' +
    mono +
    ';font-size:9px;line-height:14px;letter-spacing:4px;text-transform:uppercase;color:#71717a;">access code</p>' +
    '<div style="font-family:' +
    mono +
    ';font-size:34px;line-height:42px;font-weight:700;letter-spacing:12px;color:#ffffff;text-align:center;">' +
    code +
    "</div></td></tr></table></td></tr>" +
    '<tr><td align="center" style="padding:12px 24px 0 24px;font-family:' +
    mono +
    ';font-size:11px;line-height:18px;color:#a1a1aa;">expires in <span style="color:' +
    NEON +
    ';font-weight:700;">' +
    minutes +
    " minutes</span> · single use</td></tr>" +
    '<tr><td style="padding:22px 24px 0 24px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td style="border-top:1px solid #232328;padding-top:14px;font-family:' +
    sans +
    ';font-size:12px;line-height:20px;color:#71717a;">' +
    "If you did not request this from your e-mail or account, you can safely ignore this message. Nothing was opened, nobody is signed in, and the code stops working on its own after " +
    minutes +
    " minutes. Hawkins Lab-The Archive will never ask you to share it with anyone." +
    "</td></tr></table></td></tr>" +
    '<tr><td style="padding:18px 24px 0 24px;font-family:' +
    mono +
    ';font-size:10px;line-height:17px;color:#71717a;">' +
    brand +
    '<br /><span style="color:#4a4a52;word-break:break-all;">' +
    site +
    '</span><br /><span style="color:#4a4a52;word-break:break-all;">' +
    support +
    '</span><br /><span style="color:#4a4a52;word-break:break-all;">sent to ' +
    email +
    "</span></td></tr>" +
    '<tr><td style="padding:18px 24px 24px 24px;font-family:' +
    mono +
    ';font-size:8px;line-height:13px;letter-spacing:2px;text-transform:uppercase;color:#33333a;">automated transmission · hawkins lab · department of energy</td></tr>' +
    "</table></td></tr></table></body></html>"
  );
}
