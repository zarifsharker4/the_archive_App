/**
 * THE ARCHIVE — Generic App-Driven E-mail Service (Google Apps Script)
 * ===================================================================
 *
 * Paste this into Extensions → Apps Script on the dedicated Archive Gmail
 * account, then:
 *
 *   1. Deploy → New deployment → type "Web app".
 *   2. Execute as:  Me
 *      Who has access:  Anyone          ← required; otherwise Google answers
 *                                          with a sign-in page / HTTP 401.
 *   3. Copy the /exec URL into the Convex deployment variable OTP_WEB_APP_URL
 *      (or keep the committed deployment id in `src/convex/apiHandler.ts`).
 *   4. Optional hardening: Project Settings → Script properties →
 *      OTP_API_KEY = <random string>. Set the same value as OTP_API_KEY or
 *      EMAIL_API_KEY on the Convex deployment. Empty on both sides is valid.
 *
 * No custom domain verification is required: mail leaves the Google account
 * that owns this script, and `MailApp.sendEmail` is Gmail sending on your own
 * behalf. The sender address shown in the message body is supplied by the app.
 *
 * ── Request (POST, JSON or form-encoded) ──────────────────────────────────
 *   {
 *     apiKey, appTag,
 *     to | email, subject,
 *     html, text,
 *     senderSite, senderEmail, supportEmail,
 *     otp, expiresMinutes,
 *     theme, appIcon, brandName,
 *     title, body
 *   }
 *
 *   Every field except `to` (or `email`) is optional. The script never locks
 *   into one template: when the app sends `html`/`text`, that content is used
 *   verbatim. When it does not, `buildHtml_` renders a themed shell from the
 *   same dynamic parameters (sender site, sender address, support address, app
 *   icon badge, theme accent and the OTP expiry line).
 *
 * ── Response (JSON) ──────────────────────────────────────────────────────
 *   { ok: true, sentTo, subject, expiresMinutes? }
 *   { ok: false, error: "<sentence>" }
 *
 * GET is a mail-free health check:
 *   { ok: true, service: "the-archive-mailer", status: "online" }
 */

/** Per-recipient daily cap: a blunt guard against a leaked URL being abused. */
var MAX_PER_DAY = 40;

function doPost(e) {
  try {
    var payload = parsePayload_(e);
    var expectedKey = String(
      properties_().getProperty("API_KEY") ||
        properties_().getProperty("OTP_API_KEY") ||
        "",
    ).trim();
    if (expectedKey && String(payload.apiKey || "").trim() !== expectedKey) {
      return json_({ ok: false, error: "Unauthorized sender key." });
    }

    var to = normalizeEmail_(payload.to || payload.email);
    if (!to) {
      return json_({ ok: false, error: "A valid recipient e-mail is required." });
    }
    if (todayCount_(to) >= MAX_PER_DAY) {
      return json_({
        ok: false,
        error: "Too many messages for this address today. Try again tomorrow.",
      });
    }

    var brandName = String(payload.brandName || "The Archive").trim() || "The Archive";
    var senderSite = String(payload.senderSite || "").trim();
    var senderEmail = String(payload.senderEmail || "").trim() || Session.getActiveUser().getEmail();
    var supportEmail = String(payload.supportEmail || "").trim() || senderEmail;
    var appIcon = String(payload.appIcon || "").trim();
    var appTag = String(payload.appTag || "notification").trim();
    var theme = String(payload.theme || "").trim();
    var otp = String(payload.otp || "").trim();
    var minutes = Math.max(1, Math.round(Number(payload.expiresMinutes) || 10));
    var title = String(payload.title || "").trim() || "New message from " + brandName;
    var body = String(payload.body || "").trim();

    var subject =
      String(payload.subject || "").trim() ||
      brandName +
        " · " +
        (otp ? String(otp) + " is your verification code" : title);

    var html =
      String(payload.html || "").trim() ||
      buildHtml_({
        title: title,
        body: body || "This is an automated notification from " + brandName + ".",
        brandName: brandName,
        senderSite: senderSite,
        senderEmail: senderEmail,
        supportEmail: supportEmail,
        appIcon: appIcon,
        appTag: appTag,
        theme: theme,
        otp: otp,
        minutes: minutes,
      });
    var text =
      String(payload.text || "").trim() ||
      buildText_({
        title: title,
        body: body || "This is an automated notification from " + brandName + ".",
        brandName: brandName,
        senderSite: senderSite,
        senderEmail: senderEmail,
        supportEmail: supportEmail,
        otp: otp,
        minutes: minutes,
      });

    MailApp.sendEmail({
      to: to,
      subject: subject,
      body: text,
      htmlBody: html,
      name: brandName,
      replyTo: supportEmail,
    });
    bumpCount_(to);

    var reply = { ok: true, sentTo: to, subject: subject };
    if (otp) reply.expiresMinutes = minutes;
    return json_(reply);
  } catch (err) {
    return json_({
      ok: false,
      error:
        "The mail service could not send that message: " +
        (err && err.message ? err.message : String(err)),
    });
  }
}

/** A GET never sends mail; it only confirms the deployment is alive. */
function doGet() {
  return json_({ ok: true, service: "the-archive-mailer", status: "online" });
}

// ── Request plumbing ──────────────────────────────────────────────────────

function parsePayload_(e) {
  if (!e || !e.postData || !e.postData.contents) {
    return e && e.parameter ? e.parameter : {};
  }
  var raw = e.postData.contents;
  try {
    return JSON.parse(raw) || {};
  } catch (err) {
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

function normalizeEmail_(value) {
  var email = String(value || "").trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : "";
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function properties_() {
  return PropertiesService.getScriptProperties();
}

function dayKey_(email) {
  return (
    "mail:" +
    email +
    ":" +
    Utilities.formatDate(new Date(), "UTC", "yyyy-MM-dd")
  );
}

function todayCount_(email) {
  return Number(properties_().getProperty(dayKey_(email)) || "0");
}

function bumpCount_(email) {
  properties_().setProperty(dayKey_(email), String(todayCount_(email) + 1));
}

// ── Dynamic template (used only when the app sends no html of its own) ────

function escapeHtml_(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function accent_(theme) {
  var value = String(theme || "").trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(value)) return value;
  // Named themes let the app pick a palette without shipping CSS.
  var named = {
    dark: "#8b5cf6",
    crimson: "#ef4444",
    archive: "#ef4444",
    light: "#0ea5e9",
    emerald: "#10b981",
    amber: "#f59e0b",
  };
  return named[value.toLowerCase()] || "#ef4444";
}

function iconMarkup_(appIcon) {
  var icon = String(appIcon || "").trim();
  if (!icon) return "";
  if (/^(https?:)?\/\//.test(icon) || icon.charAt(0) === "/") {
    return (
      '<img src="' +
      escapeHtml_(icon) +
      '" alt="" width="36" height="36" style="display:block;border:0;border-radius:10px;" />'
    );
  }
  return (
    '<span style="font-family:\'SFMono-Regular\',Menlo,Consolas,monospace;font-size:20px;line-height:36px;color:#ffffff;">' +
    escapeHtml_(icon.slice(0, 4)) +
    "</span>"
  );
}

function buildText_(o) {
  var brand = String(o.brandName).toUpperCase();
  var lines = [brand, "----------", "", o.title, "", o.body];
  if (o.otp) {
    lines.push(
      "",
      "Your code: " + String(o.otp).split("").join(" "),
      "This code expires in " + o.minutes + " minutes and can be used once.",
    );
  }
  lines.push("", "Sent by " + o.senderEmail);
  if (o.senderSite) lines.push("Site: " + o.senderSite);
  if (o.supportEmail) lines.push("Support: " + o.supportEmail);
  return lines.join("\n");
}

function buildHtml_(o) {
  var accent = accent_(o.theme);
  var brand = escapeHtml_(String(o.brandName).toUpperCase());
  var mono =
    "'SFMono-Regular', Menlo, Consolas, 'Courier New', monospace";
  var sans =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  var icon = iconMarkup_(o.appIcon);

  var otpBlock = o.otp
    ? '<tr><td align="center" style="padding:18px 24px 0 24px;">' +
      '<div style="background-color:#111116;border:1px solid ' +
      accent +
      ';border-radius:14px;padding:20px 10px;font-family:' +
      mono +
      ";font-size:32px;font-weight:700;letter-spacing:10px;color:#ffffff;text-align:center;\">" +
      escapeHtml_(o.otp) +
      "</div>" +
      '<p style="margin:10px 0 0 0;font-family:' +
      mono +
      ';font-size:11px;color:#a1a1aa;text-align:center;">expires in ' +
      o.minutes +
      " minutes · single use</p></td></tr>"
    : "";

  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8" />' +
    '<meta name="viewport" content="width=device-width, initial-scale=1" />' +
    '<meta name="color-scheme" content="dark" /></head>' +
    '<body style="margin:0;padding:0;background-color:#070709;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#070709;">' +
    '<tr><td align="center" style="padding:28px 14px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background-color:#101014;border:1px solid #26262c;border-radius:16px;overflow:hidden;">' +
    '<tr><td style="height:3px;background-color:' +
    accent +
    ';line-height:3px;font-size:0;">&nbsp;</td></tr>' +
    '<tr><td style="padding:24px 24px 0 24px;">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td style="width:44px;height:44px;vertical-align:middle;">' +
    icon +
    "</td>" +
    '<td style="padding-left:10px;">' +
    '<p style="margin:0;font-family:' +
    mono +
    ';font-size:13px;letter-spacing:5px;text-transform:uppercase;color:#f4f4f5;font-weight:700;">' +
    brand +
    "</p>" +
    '<p style="margin:4px 0 0 0;font-family:' +
    mono +
    ';font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#71717a;">' +
    escapeHtml_(o.appTag || "notification") +
    "</p></td></tr></table></td></tr>" +
    '<tr><td style="padding:20px 24px 0 24px;">' +
    '<h1 style="margin:0;font-family:' +
    sans +
    ';font-size:20px;line-height:28px;color:#f4f4f5;">' +
    escapeHtml_(o.title) +
    "</h1></td></tr>" +
    otpBlock +
    '<tr><td style="padding:16px 24px 0 24px;font-family:' +
    sans +
    ';font-size:14px;line-height:22px;color:#a1a1aa;">' +
    escapeHtml_(o.body) +
    "</td></tr>" +
    '<tr><td style="padding:22px 24px 0 24px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td style="border-top:1px solid #26262c;padding-top:14px;font-family:' +
    mono +
    ';font-size:10px;line-height:17px;color:#71717a;word-break:break-all;">' +
    "<p style=\"margin:0;\">Sent by " +
    escapeHtml_(o.senderEmail) +
    "</p>" +
    (o.senderSite
      ? '<p style="margin:3px 0 0 0;">Site: ' + escapeHtml_(o.senderSite) + "</p>"
      : "") +
    (o.supportEmail
      ? '<p style="margin:3px 0 0 0;">Support: ' + escapeHtml_(o.supportEmail) + "</p>"
      : "") +
    "</td></tr></table></td></tr>" +
    '<tr><td style="padding:18px 24px 24px 24px;font-family:' +
    mono +
    ';font-size:9px;letter-spacing:2px;text-transform:uppercase;color:#4a4a52;">' +
    brand +
    " · automated message</td></tr>" +
    "</table></td></tr></table></body></html>"
  );
}
