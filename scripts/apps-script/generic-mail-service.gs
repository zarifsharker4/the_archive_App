/**
 * HAWKINS LAB — THE ARCHIVE · Generic App-Driven E-mail Service (Apps Script)
 * ==========================================================================
 *
 * The verified gateway deployment:
 *   https://script.google.com/macros/s/AKfycbxeldXpKfk3UOPTw1sorPLVxMfxuXojhMsyU06wmooai-D1jph4RJ-ASOB7AZlQtf1mGw/exec
 *
 * Paste this into Extensions → Apps Script on the dedicated Archive Gmail
 * account (thearchiveapp.hawkins@gmail.com), then:
 *
 *   1. Deploy → Manage deployments → Edit → New version.
 *      "Execute as: Me" · "Who has access: Anyone".
 *      Editing the existing deployment keeps the /exec id above.
 *   2. Optional hardening: Project Settings → Script properties →
 *      OTP_API_KEY = <random string>, and the same value as EMAIL_API_KEY or
 *      OTP_API_KEY on the Convex deployment. Empty on both sides is valid.
 *
 * What it sends
 * -------------
 *   • Email OTP           { otp, purpose, expiresMinutes }
 *   • Passwordless link   { link | magicLink }      (the sign-in button)
 *
 * The app renders both messages itself (`src/convex/emailTheme.ts`) and posts
 * `html`/`text`; those are mailed verbatim, so the inbox design is owned by the
 * repository. When a caller sends no HTML, `buildHtml_` below renders the same
 * Hawkins Lab shell — darkest black, neon red, "THE ARCHIVE" emblem, the
 * sending site URL, the support mailbox, the fifteen-minute lifetime and the
 * "you can safely ignore this" notice.
 *
 * Request (POST, JSON or form-encoded)
 *   { apiKey, to|email, subject, html, text, otp, link|magicLink,
 *     purpose, appTag, brandName, senderSite|appUrl, senderEmail,
 *     supportEmail, expiresMinutes, theme, appIcon, title, body }
 *
 * Response (JSON)
 *   { ok: true, sentTo, subject, expiresMinutes? }
 *   { ok: false, error: "sentence" }
 *
 * GET is a mail-free health check.
 */

var MAX_PER_DAY = 40;
var BRAND = "Hawkins Lab-The Archive";
var SUPPORT = "thearchiveapp.hawkins@gmail.com";
var MINUTES_DEFAULT = 15;
var NEON = "#ff1f3d";
var NEON_DEEP = "#a80d20";

function doPost(e) {
  try {
    var payload = parsePayload_(e);
    // The verified deployment routes on `action`; `send_email` is the only
    // action this service implements. A missing action is accepted so older
    // callers keep working.
    var action = String(payload.action || "").trim();
    if (action && action !== "send_email") {
      return json_({ ok: false, error: "Unknown action: " + action });
    }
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

    var brandName = String(payload.brandName || BRAND).trim() || BRAND;
    var senderSite = String(payload.senderSite || payload.appUrl || "").trim();
    var senderEmail =
      String(payload.senderEmail || "").trim() ||
      Session.getActiveUser().getEmail() ||
      SUPPORT;
    var supportEmail = String(payload.supportEmail || "").trim() || SUPPORT;
    var appIcon = String(payload.appIcon || "").trim();
    var appTag = String(payload.appTag || payload.purpose || "notification").trim();
    var theme = String(payload.theme || "crimson").trim();
    var otp = String(payload.otp || "").trim();
    var link = String(payload.link || payload.magicLink || "").trim();
    var minutes = Math.max(
      1,
      Math.round(Number(payload.expiresMinutes) || MINUTES_DEFAULT),
    );
    var purpose = String(payload.purpose || "").trim();
    // Purpose-aware defaults, so a caller that sends only `otp` or only `link`
    // still gets a complete Hawkins Lab message instead of a generic notice.
    var title = String(payload.title || "").trim();
    if (!title) {
      title = otp
        ? "Your access code"
        : link
          ? "One tap back into The Archive"
          : "New message from " + brandName;
    }
    var body = String(payload.body || "").trim();
    if (!body) {
      body = otp
        ? "Enter this code on the sign-in screen to continue. It works once."
        : link
          ? "Open the button below on this device to finish signing in. The link works exactly once."
          : "This is an automated notification from " + brandName + ".";
    }

    var subject =
      String(payload.subject || "").trim() ||
      brandName + " · " + (otp ? otp + " is your verification code" : title);

    // `htmlBody`/`textBody` are the verified gateway's names for a caller-
    // supplied template; `html`/`text` are the generic names. Either works.
    var suppliedHtml = String(payload.htmlBody || payload.html || "").trim();
    var suppliedText = String(payload.textBody || payload.text || "").trim();
    var html =
      suppliedHtml ||
      buildHtml_({
        title: title,
        body: body,
        brandName: brandName,
        senderSite: senderSite,
        senderEmail: senderEmail,
        supportEmail: supportEmail,
        appIcon: appIcon,
        appTag: appTag,
        purpose: purpose,
        theme: theme,
        otp: otp,
        link: link,
        minutes: minutes,
        recipient: to,
      });
    var text =
      suppliedText ||
      buildText_({
        title: title,
        body: body,
        brandName: brandName,
        senderSite: senderSite,
        senderEmail: senderEmail,
        supportEmail: supportEmail,
        otp: otp,
        link: link,
        minutes: minutes,
        recipient: to,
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

    var reply = {
      ok: true,
      gatewayId: "HAWKINS_LAB_MAILER",
      action: "send_email",
      sentTo: to,
      subject: subject,
      usedCustomTemplate: !!suppliedHtml,
      data: { sentTo: to, subject: subject, usedCustomTemplate: !!suppliedHtml },
    };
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
  return "mail:" + email + ":" + Utilities.formatDate(new Date(), "UTC", "yyyy-MM-dd");
}

function todayCount_(email) {
  return Number(properties_().getProperty(dayKey_(email)) || "0");
}

function bumpCount_(email) {
  properties_().setProperty(dayKey_(email), String(todayCount_(email) + 1));
}

// ── Template ──────────────────────────────────────────────────────────────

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
  return NEON;
}

function emblem_() {
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td width="52" height="52" align="center" valign="middle" bgcolor="#101014" ' +
    'style="width:52px;height:52px;background-color:#101014;border:2px solid ' +
    NEON +
    ';border-radius:12px;">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td align="center" style="padding:3px 5px;border:1px solid ' +
    NEON_DEEP +
    ";border-radius:6px;font-family:'SFMono-Regular',Menlo,Consolas,monospace;" +
    'font-size:15px;line-height:17px;font-weight:700;letter-spacing:2px;color:' +
    NEON +
    ';">TA</td></tr></table></td></tr></table>'
  );
}

function buildText_(o) {
  var brand = String(o.brandName).toUpperCase();
  var lines = [
    brand,
    "=========================",
    "",
    o.title,
    "",
    o.body,
  ];
  if (o.otp) {
    lines.push(
      "",
      "ACCESS CODE: " + String(o.otp).split("").join(" "),
      "(no spaces: " + o.otp + ")",
      "",
      "This code expires in " + o.minutes + " minutes and can be used once.",
    );
  }
  if (o.link) {
    lines.push(
      "",
      "SIGN IN: " + o.link,
      "",
      "This link expires in " + o.minutes + " minutes and can be used once.",
    );
  }
  lines.push(
    "",
    "If you did not request this from your e-mail or account, you can safely",
    "ignore this message. Nobody is signed in, and it expires on its own.",
    "Hawkins Lab-The Archive will never ask you to share it with anyone.",
    "",
    "Display name: " + o.brandName,
  );
  if (o.senderSite) lines.push("Sender site: " + o.senderSite);
  if (o.senderEmail) lines.push("Sender: " + o.senderEmail);
  if (o.supportEmail) lines.push("Support: " + o.supportEmail);
  if (o.recipient) lines.push("Sent to: " + o.recipient);
  return lines.join("\n");
}

function buildHtml_(o) {
  var accent = accent_(o.theme);
  var brand = escapeHtml(String(o.brandName).toUpperCase());
  var mono = "'SFMono-Regular', Menlo, Consolas, 'Courier New', monospace";
  var sans =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  var site = escapeHtml(o.senderSite || "");
  var support = escapeHtml(o.supportEmail || "");
  var recipient = escapeHtml(o.recipient || "");
  var minutes = Math.max(1, Math.round(Number(o.minutes) || MINUTES_DEFAULT));
  var badge = escapeHtml(o.purpose || o.appTag || "secure access");
  var title = escapeHtml(o.title);
  var body = escapeHtml(o.body);

  var otpBlock = o.otp
    ? '<tr><td style="padding:20px 24px 0 24px;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
      '<td align="center" bgcolor="#101014" style="background-color:#101014;border:2px solid ' +
      accent +
      ';border-radius:14px;padding:24px 12px;">' +
      '<p style="margin:0 0 6px 0;font-family:' +
      mono +
      ';font-size:9px;line-height:14px;letter-spacing:4px;text-transform:uppercase;color:#71717a;">access code</p>' +
      '<div style="font-family:' +
      mono +
      ';font-size:34px;line-height:42px;font-weight:700;letter-spacing:12px;color:#ffffff;text-align:center;">' +
      escapeHtml(o.otp) +
      "</div></td></tr></table></td></tr>" +
      '<tr><td align="center" style="padding:12px 24px 0 24px;font-family:' +
      mono +
      ';font-size:11px;line-height:18px;color:#a1a1aa;text-align:center;">expires in ' +
      '<span style="color:' +
      accent +
      ';font-weight:700;">' +
      minutes +
      " minutes</span> · single use</td></tr>"
    : "";

  var linkBlock = o.link
    ? '<tr><td align="center" style="padding:24px 24px 0 24px;">' +
      '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
      '<td align="center" bgcolor="' +
      accent +
      '" style="background-color:' +
      accent +
      ';border-radius:12px;">' +
      '<a href="' +
      escapeHtml(o.link) +
      '" style="display:inline-block;padding:15px 30px;font-family:' +
      sans +
      ';font-size:15px;line-height:18px;font-weight:700;color:#ffffff;text-decoration:none;">Sign in to The Archive</a>' +
      "</td></tr></table></td></tr>" +
      '<tr><td style="padding:18px 24px 0 24px;">' +
      '<p style="margin:0;font-family:' +
      mono +
      ';font-size:10px;line-height:17px;color:#71717a;">If the button does not open, paste this address into your browser:</p>' +
      '<p style="margin:6px 0 0 0;font-family:' +
      mono +
      ';font-size:10px;line-height:17px;color:#ff6b7d;word-break:break-all;">' +
      escapeHtml(o.link) +
      "</p></td></tr>" +
      '<tr><td align="center" style="padding:12px 24px 0 24px;font-family:' +
      mono +
      ';font-size:11px;line-height:18px;color:#a1a1aa;text-align:center;">expires in ' +
      '<span style="color:' +
      accent +
      ';font-weight:700;">' +
      minutes +
      " minutes</span> · single use</td></tr>"
    : "";

  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8" />' +
    '<meta name="viewport" content="width=device-width, initial-scale=1" />' +
    '<meta name="color-scheme" content="dark" /></head>' +
    '<body style="margin:0;padding:0;background-color:#050506;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#050506" style="background-color:#050506;">' +
    '<tr><td align="center" style="padding:28px 12px 30px 12px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background-color:#0a0a0c;border:1px solid #232328;border-radius:16px;">' +
    '<tr><td style="height:3px;background-color:' +
    accent +
    ';line-height:3px;font-size:0;">&nbsp;</td></tr>' +

    // Hawkins Lab header
    '<tr><td style="padding:24px 24px 0 24px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td width="52" valign="middle" style="width:52px;">' +
    emblem_() +
    "</td>" +
    '<td valign="middle" style="padding-left:12px;">' +
    '<p style="margin:0;font-family:' +
    mono +
    ';font-size:9px;line-height:14px;letter-spacing:3px;text-transform:uppercase;color:' +
    accent +
    ';">Hawkins National Laboratory</p>' +
    '<p style="margin:3px 0 0 0;font-family:' +
    mono +
    ';font-size:15px;line-height:20px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:#f4f4f5;">The Archive</p>' +
    '<p style="margin:3px 0 0 0;font-family:' +
    mono +
    ';font-size:9px;line-height:14px;letter-spacing:2px;text-transform:uppercase;color:#71717a;">' +
    escapeHtml(o.appTag || "notification") +
    "</p></td></tr></table></td></tr>" +

    // Sender identity
    '<tr><td style="padding:18px 24px 0 24px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #232328;border-bottom:1px solid #232328;"><tr>' +
    '<td style="padding:9px 0;font-family:' +
    mono +
    ';font-size:9px;line-height:15px;letter-spacing:1px;text-transform:uppercase;color:#71717a;">sent from ' +
    '<span style="color:#a1a1aa;">' +
    site +
    "</span><br />support " +
    '<span style="color:#a1a1aa;">' +
    support +
    "</span></td></tr></table></td></tr>" +

    // Badge + heading
    '<tr><td style="padding:20px 24px 0 24px;">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td bgcolor="#101014" style="background-color:#101014;border:1px solid ' +
    NEON_DEEP +
    ';border-radius:999px;padding:6px 12px;font-family:' +
    mono +
    ';font-size:9px;line-height:13px;letter-spacing:2px;text-transform:uppercase;color:#ff6b7d;">' +
    badge +
    "</td></tr></table></td></tr>" +
    '<tr><td style="padding:16px 24px 0 24px;">' +
    '<h1 style="margin:0;font-family:' +
    sans +
    ';font-size:23px;line-height:31px;font-weight:800;color:#f4f4f5;">' +
    title +
    "</h1>" +
    '<p style="margin:11px 0 0 0;font-family:' +
    sans +
    ';font-size:14px;line-height:22px;color:#a1a1aa;">' +
    body +
    "</p></td></tr>" +

    otpBlock +
    linkBlock +

    // Security notice
    '<tr><td style="padding:22px 24px 0 24px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td style="border-top:1px solid #232328;padding-top:14px;font-family:' +
    sans +
    ';font-size:12px;line-height:20px;color:#71717a;">' +
    "If you did not request this from your e-mail or account, you can safely ignore this message. " +
    "Nothing was opened, nobody is signed in, and it stops working on its own after " +
    minutes +
    " minutes. Hawkins Lab-The Archive will never ask you to share it with anyone." +
    "</td></tr></table></td></tr>" +

    // Footer identity
    '<tr><td style="padding:18px 24px 0 24px;font-family:' +
    mono +
    ';font-size:10px;line-height:17px;color:#71717a;">' +
    brand +
    '<br /><span style="color:#4a4a52;word-break:break-all;">' +
    site +
    "</span><br /><span style=\"color:#4a4a52;word-break:break-all;\">" +
    support +
    "</span>" +
    (recipient
      ? '<br /><span style="color:#4a4a52;word-break:break-all;">sent to ' +
        recipient +
        "</span>"
      : "") +
    "</td></tr>" +
    '<tr><td style="padding:18px 24px 24px 24px;font-family:' +
    mono +
    ';font-size:8px;line-height:13px;letter-spacing:2px;text-transform:uppercase;color:#33333a;">' +
    "automated transmission · hawkins lab · department of energy</td></tr>" +
    "</table>" +
    '<p style="margin:12px 0 0 0;font-family:' +
    mono +
    ';font-size:8px;line-height:13px;letter-spacing:2px;text-transform:uppercase;color:#4a4a52;">classified · ' +
    brand +
    "</p>" +
    "</td></tr></table></body></html>"
  );
}
