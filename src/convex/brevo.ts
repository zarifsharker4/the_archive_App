import { v } from "convex/values";
import { internalAction } from "./_generated/server";

/**
 * Brevo transactional email — the only mail transport The Archive uses.
 *
 * Sign-in is a 6-digit one-time code mailed with Brevo's
 * `POST https://api.brevo.com/v3/smtp/email`. There is no email link, no
 * redirect URL and no second identity provider: the code in the inbox is the
 * whole credential, so a visitor only ever copies six digits back into the app.
 *
 * The API key is read from the deployment environment (`BREVO_API_KEY`) and is
 * never bundled, logged or returned to a client. A missing key fails loudly
 * with an actionable sentence instead of silently dropping the mail.
 */

const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

/**
 * Sender identity — `thearchiveapp.hawkins@gmail.com` must be a verified
 * sender in the Brevo account, or Brevo rejects the request.
 *
 * Deliverability: since February 2024 Gmail, Yahoo and Microsoft require
 * senders to pass SPF + DKIM + DMARC. A FREE mailbox such as gmail.com cannot
 * be authenticated (its DMARC policy is `p=quarantine` and its SPF record does
 * not include Brevo), so Brevo ACCEPTS the send — its log says "Sent" — and
 * then rewrites the From domain to `*.brevosend.com`; Gmail files or silently
 * rejects the result. That is why a code can be "sent" and never arrive.
 *
 * Point `BREVO_SENDER_EMAIL` (and optionally `BREVO_SENDER_NAME` /
 * `BREVO_REPLY_TO_EMAIL`) at an address on a domain authenticated under
 * Brevo → Senders, Domains & IPs → Domains, and the same payload routes from
 * that authenticated domain instead of a rewritten one.
 */
const APP_NAME = "The Archive";
const SENDER_NAME = "Hawkins Lab - The Archive";
const SENDER_EMAIL = "thearchiveapp.hawkins@gmail.com";
/** Replies (and support questions) come back to the lab inbox. */
const SUPPORT_EMAIL = "thearchiveapp.hawkins@gmail.com";

/** Free mailboxes Brevo cannot authenticate; sending From one is spam bait. */
const FREE_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.uk",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "mail.com",
  "zoho.com",
  "yandex.com",
]);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Resolve the deployed sender identity, falling back to the lab inbox. */
function resolveSenderIdentity() {
  const senderEmail = (process.env.BREVO_SENDER_EMAIL ?? SENDER_EMAIL)
    .trim()
    .toLowerCase();
  const senderName =
    (process.env.BREVO_SENDER_NAME ?? SENDER_NAME).trim() || SENDER_NAME;
  const replyToEmail = (process.env.BREVO_REPLY_TO_EMAIL ?? SUPPORT_EMAIL)
    .trim()
    .toLowerCase();
  return { senderEmail, senderName, replyToEmail };
}

/** How long the code in the email stays valid, mirrored in `emailOtp.ts`. */
const CODE_TTL_MINUTES = 10;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/**
 * The Stranger Things / Hellfire Club theme, built for mail clients.
 *
 * Everything is a table with inline styles on purpose: Gmail, Outlook and Apple
 * Mail all strip `<style>` blocks and ignore most modern CSS, so the layout,
 * the OLED-black `#09090b` field and the neon-red `#ef4444` accents are applied
 * inline, and the 6-digit code is a single monospace block large enough to read
 * across a desk (44px) with `letter-spacing` so the digits are copy-friendly.
 */
export function renderOtpEmail(code: string, mode: "signIn" | "signUp"): RenderedEmail {
  const signingIn = mode === "signIn";
  const action = signingIn ? "sign in to" : "finish creating your account on";
  const safeCode = escapeHtml(code);
  const spacedCode = safeCode.split("").join("&nbsp;");

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark" />
    <meta name="supported-color-schemes" content="dark" />
    <title>${escapeHtml(APP_NAME)} access code</title>
  </head>
  <body style="margin:0;padding:0;background:#09090b;">
    <!-- Preheader: the code itself, so the inbox list is useful at a glance. -->
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      Your ${escapeHtml(APP_NAME)} code is ${safeCode}. It expires in ${CODE_TTL_MINUTES} minutes.
    </div>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#09090b;padding:32px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#0d0d10;border:1px solid #26262b;border-radius:16px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
            <!-- Neon-red horizon -->
            <tr>
              <td style="height:4px;background:#ef4444;background-image:linear-gradient(90deg,#7f1d1d 0%,#ef4444 50%,#7f1d1d 100%);font-size:0;line-height:0;">&nbsp;</td>
            </tr>

            <tr>
              <td style="padding:28px 28px 8px 28px;">
                <p style="margin:0 0 10px 0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#ef4444;">
                  Hawkins Lab &middot; Hellfire Club
                </p>
                <h1 style="margin:0;font-size:26px;line-height:1.15;letter-spacing:-0.5px;color:#fafafa;font-weight:800;">
                  ${escapeHtml(APP_NAME)}
                </h1>
                <p style="margin:10px 0 0 0;font-size:14px;line-height:22px;color:#a1a1aa;">
                  Use the code below to ${action} ${escapeHtml(APP_NAME)}.
                </p>
              </td>
            </tr>

            <!-- The code -->
            <tr>
              <td style="padding:22px 28px 6px 28px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#09090b;border:1px solid #ef4444;border-radius:12px;">
                  <tr>
                    <td align="center" style="padding:22px 12px 8px 12px;">
                      <p style="margin:0 0 12px 0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;letter-spacing:2.5px;text-transform:uppercase;color:#71717a;">
                        One-time access code
                      </p>
                      <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:44px;line-height:52px;font-weight:700;letter-spacing:12px;color:#ef4444;">
                        ${spacedCode}
                      </p>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding:0 12px 20px 12px;">
                      <p style="margin:0;font-size:12px;line-height:18px;color:#71717a;">
                        Expires in ${CODE_TTL_MINUTES} minutes &middot; single use
                      </p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:20px 28px 0 28px;">
                <p style="margin:0;font-size:13px;line-height:21px;color:#a1a1aa;">
                  Type these six digits into the app to open your session. No link
                  to click, no password to remember, and nothing to install.
                </p>
              </td>
            </tr>

            <tr>
              <td style="padding:18px 28px 0 28px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#1a0d0f;border:1px solid #3f1d21;border-radius:10px;">
                  <tr>
                    <td style="padding:12px 14px;">
                      <p style="margin:0;font-size:12px;line-height:19px;color:#fca5a5;">
                        <strong style="color:#ef4444;">Didn't request this?</strong>
                        Ignore the message &mdash; the code expires on its own and
                        nobody can use it without this inbox.
                      </p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:24px 28px 28px 28px;">
                <p style="margin:0;font-size:12px;line-height:19px;color:#71717a;">
                  Need a hand? Reply to this email or write to
                  <a href="mailto:${SUPPORT_EMAIL}" style="color:#ef4444;text-decoration:none;">${SUPPORT_EMAIL}</a>.
                </p>
                <p style="margin:14px 0 0 0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#3f3f46;">
                  ${escapeHtml(APP_NAME)} &middot; ${escapeHtml(SENDER_NAME)}
                </p>
              </td>
            </tr>
          </table>

          <p style="margin:16px 0 0 0;font-size:11px;line-height:17px;color:#52525b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
            Sent by ${escapeHtml(SENDER_NAME)} because someone asked for a code for
            this address. Friends don't lie.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    `${APP_NAME} — one-time access code`,
    "",
    `    ${code}`,
    "",
    `Use it to ${action} ${APP_NAME}. It expires in ${CODE_TTL_MINUTES} minutes and can be used once.`,
    "",
    `Didn't request this? Ignore the message — the code expires on its own.`,
    "",
    `Support: ${SUPPORT_EMAIL}`,
    `${SENDER_NAME}`,
  ].join("\n");

  return {
    subject: `${code} is your ${APP_NAME} access code`,
    html,
    text,
  };
}

/**
 * Mail one 6-digit code through Brevo.
 *
 * Called only from `emailOtp.requestCode`, after the code has been stored
 * (hashed) with its expiry. A non-2xx answer throws with Brevo's own message so
 * the sign-in screen can say what is wrong instead of spinning.
 */
export const sendOtpEmail = internalAction({
  args: {
    email: v.string(),
    code: v.string(),
    mode: v.union(v.literal("signIn"), v.literal("signUp")),
  },
  handler: async (_ctx, { email, code, mode }) => {
    const apiKey = process.env.BREVO_API_KEY;
    if (!apiKey) {
      throw new Error(
        "Email delivery is not configured. Add BREVO_API_KEY to this Convex deployment.",
      );
    }

    const { senderEmail, senderName, replyToEmail } = resolveSenderIdentity();

    // The recipient is what decides where the mail is routed: normalise it in
    // the transport itself instead of trusting the caller, and refuse anything
    // that is not a plain address before Brevo accepts it and bounces later.
    const recipient = String(email ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(recipient)) {
      throw new Error("The access-code email needs a valid recipient address.");
    }
    const senderDomain = senderEmail.slice(senderEmail.lastIndexOf("@") + 1);
    if (FREE_MAIL_DOMAINS.has(senderDomain)) {
      // Never a secret: names the fix, and explains a "Sent but never arrived".
      console.warn(
        `[brevo] From domain ${senderDomain} is a free mailbox that cannot pass DMARC; ` +
          "Brevo will rewrite it to *.brevosend.com and Gmail may spam-file the mail. " +
          "Set BREVO_SENDER_EMAIL to an address on a domain authenticated in Brevo.",
      );
    }

    const { subject, html, text } = renderOtpEmail(code, mode);

    const response = await fetch(BREVO_ENDPOINT, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        replyTo: { email: replyToEmail, name: senderName },
        to: [{ email: recipient }],
        subject,
        htmlContent: html,
        textContent: text,
        tags: ["archive-otp", mode === "signUp" ? "sign-up" : "sign-in"],
      }),
    });

    // Brevo answers with JSON — a `messageId` when it queued the mail, or a
    // `code`/`message` pair when it refused it. Read the body either way so a
    // refusal reaches the sign-in screen with Brevo's own reason.
    const raw = await response.text();
    let parsed: { messageId?: string; code?: string; message?: string } | null =
      null;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const detail = String(parsed?.message ?? parsed?.code ?? raw)
        .trim()
        .slice(0, 240);
      throw new Error(
        `Brevo rejected the access-code email (${response.status})${detail ? `: ${detail}` : "."}`,
      );
    }

    return { messageId: parsed?.messageId ?? null };
  },
});
