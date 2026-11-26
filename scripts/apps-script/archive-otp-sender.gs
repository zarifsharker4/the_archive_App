/**
 * THE ARCHIVE — e-mail OTP sender (Google Apps Script web app)
 * ==========================================================
 *
 * This is the canonical Apps Script source for the dedicated Archive e-mail
 * account. Paste it into Extensions → Apps Script on that account, then:
 *
 *   1. Deploy → New deployment → type "Web app".
 *   2. Execute as:  Me
 *      Who has access:  Anyone            ← required; otherwise every request
 *                                            gets HTTP 401 / a Google sign-in
 *                                            page and no OTP can be sent.
 *   3. Copy the /exec URL. Its deployment id must match
 *      OTP_DEPLOYMENT_ID in `src/convex/emailOtpSend.ts`
 *      (AKfycbzbwcPwh1cLjiMC_9Bd9bZCgVvWzQckaMXMwHJaLYnhmYqV7hG8JLvR0AlZul44offRNw).
 *      Editing an existing deployment with "Manage deployments → Edit → New
 *      version" keeps the id; creating a brand-new deployment changes it.
 *   4. Optional hardening: Project Settings → Script properties →
 *      OTP_API_KEY = <random string>, then set the same value on the Convex
 *      deployment. Empty on both sides is valid: the check is skipped.
 *
 * Request (POST, JSON body):
 *   { apiKey, email, otp, purpose, expiresMinutes, brandName, html?, text? }
 *
 * Response (JSON):
 *   { ok: true, sentTo: <address>, expiresMinutes: <minutes> } on success
 *   { ok: false, error: <sentence> } otherwise
 *
 * GET is a mail-free health check:
 *   { ok: true, service: "the-archive-otp-mailer", status: "online" }
 *
 * `html`/`text` are rendered by the web app (`src/convex/emailOtpTemplate.ts`),
 * so the inbox always shows the Archive's own dark-retro template. When a
 * caller omits them, the fallback template below — same palette, same layout —
 * is used.
 */

var MAX_PER_DAY = 25; // per recipient address, a blunt mail-bomb guard

function doPost(e) {
  try {
    var payload = parsePayload_(e);
    var apiKey = String(properties_().getProperty("OTP_API_KEY") || "").trim();
    if (apiKey && String(payload.apiKey || "").trim() !== apiKey) {
      return json_({ ok: false, error: "Unauthorized sender key." });
    }

    var email = String(payload.email || "").trim().toLowerCase();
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

    var purpose = String(payload.purpose || "Sign in to The Archive through email OTP");
    var minutes = Number(payload.expiresMinutes) || 10;
    var brandName = String(payload.brandName || "The Archive");
    var subject =
      String(payload.subject || "").trim() ||
      brandName.toUpperCase() + " · " + otp + " is your verification code";
    var html = String(payload.html || "") || archiveOtpHtml_({
      code: otp,
      email: email,
      purpose: purpose,
      minutes: minutes,
      brandName: brandName,
    });
    var text = String(payload.text || "") || archiveOtpText_({
      code: otp,
      email: email,
      purpose: purpose,
      minutes: minutes,
      brandName: brandName,
    });

    MailApp.sendEmail({
      to: email,
      subject: subject,
      body: text,
      htmlBody: html,
      name: brandName,
    });
    bumpCount_(email);

    return json_({ ok: true, sentTo: email, expiresMinutes: minutes });
  } catch (err) {
    return json_({
      ok: false,
      error: "The sender could not mail that code: " + (err && err.message ? err.message : String(err)),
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
        out[decodeURIComponent(parts[0])] = decodeURIComponent(parts[1].replace(/\+/g, " "));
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
  var key = "otp:" + email + ":" + Utilities.formatDate(new Date(), "UTC", "yyyy-MM-dd");
  return Number(properties_().getProperty(key) || "0");
}

function bumpCount_(email) {
  var key = "otp:" + email + ":" + Utilities.formatDate(new Date(), "UTC", "yyyy-MM-dd");
  properties_().setProperty(key, String(todayCount_(email) + 1));
}

// ── Dark-retro template (fallback; mirrors src/convex/emailOtpTemplate.ts) ──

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
    "----------------------------------------",
    "",
    o.purpose,
    "",
    "Your code: " + String(o.code).split("").join(" "),
    "(same code, no spaces: " + o.code + ")",
    "",
    "This code expires in " + o.minutes + " minutes and can be used once.",
    "",
    "If you did not request this code, ignore this e-mail. Nobody can sign in",
    "without it, and no one from The Archive will ever ask you for it.",
    "",
    "Sent to " + o.email,
  ].join("\n");
}

function archiveOtpHtml_(o) {
  var brand = escapeHtml_(String(o.brandName).toUpperCase());
  var email = escapeHtml_(o.email);
  var purpose = escapeHtml_(o.purpose);
  var code = escapeHtml_(o.code);
  var minutes = Math.max(1, Math.round(Number(o.minutes) || 10));
  var mono = "'SFMono-Regular', Menlo, Consolas, 'Courier New', monospace";
  var sans = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8" />' +
    '<meta name="viewport" content="width=device-width, initial-scale=1" />' +
    '<meta name="color-scheme" content="dark" /></head>' +
    '<body style="margin:0;padding:0;background-color:#070709;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#070709;">' +
    '<tr><td align="center" style="padding:28px 14px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background-color:#101014;border:1px solid #26262c;border-radius:16px;overflow:hidden;">' +
    '<tr><td style="height:3px;background-color:#ef4444;line-height:3px;font-size:0;">&nbsp;</td></tr>' +
    '<tr><td style="padding:26px 24px 0 24px;">' +
    '<p style="margin:0;font-family:' + mono + ';font-size:13px;letter-spacing:7px;color:#f4f4f5;font-weight:700;">' + brand + '</p>' +
    '<p style="margin:8px 0 0 0;font-family:' + mono + ';font-size:10px;letter-spacing:3px;text-transform:uppercase;color:#71717a;">secure access · one-time code</p>' +
    '</td></tr>' +
    '<tr><td style="padding:18px 24px 0 24px;">' +
    '<span style="display:inline-block;padding:6px 12px;border:1px solid #dc2626;border-radius:999px;background-color:#111116;font-family:' + mono + ';font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#ff3b3b;">' + purpose + '</span>' +
    '</td></tr>' +
    '<tr><td style="padding:22px 24px 0 24px;">' +
    '<p style="margin:0;font-family:' + sans + ';font-size:15px;line-height:24px;color:#a1a1aa;">Enter this code on the sign-in screen to continue.</p>' +
    '</td></tr>' +
    '<tr><td style="padding:18px 24px 0 24px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td align="center" style="background-color:#111116;border:1px solid #ef4444;border-radius:14px;padding:22px 10px;">' +
    '<div style="font-family:' + mono + ';font-size:34px;line-height:40px;font-weight:700;letter-spacing:11px;color:#ffffff;">' + code + '</div>' +
    '</td></tr></table></td></tr>' +
    '<tr><td style="padding:14px 24px 0 24px;">' +
    '<p style="margin:0;font-family:' + mono + ';font-size:12px;color:#a1a1aa;text-align:center;">expires in <span style="color:#ff3b3b;font-weight:700;">' + minutes + ' minutes</span> · single use</p>' +
    '</td></tr>' +
    '<tr><td style="padding:22px 24px 0 24px;">' +
    '<p style="margin:0;border-top:1px solid #26262c;padding-top:16px;font-family:' + sans + ';font-size:12px;line-height:20px;color:#71717a;">If you did not request this code, ignore this e-mail — nobody can sign in without it. The Archive will never ask you to share a code with anyone.</p>' +
    '</td></tr>' +
    '<tr><td style="padding:20px 24px 24px 24px;">' +
    '<p style="margin:0;font-family:' + mono + ';font-size:10px;color:#71717a;word-break:break-all;">sent to ' + email + '</p>' +
    '</td></tr>' +
    '</table>' +
    '<p style="margin:14px 0 0 0;font-family:' + mono + ';font-size:9px;letter-spacing:2px;text-transform:uppercase;color:#4a4a52;">' + brand + ' · automated message</p>' +
    '</td></tr></table></body></html>'
  );
}
