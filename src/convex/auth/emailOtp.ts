import { internalAction } from "../_generated/server";

/**
 * Authentication mail — Freebuff's native email transport.
 *
 * Every sign-in / sign-up code leaves the deployment through the Freebuff
 * integrations gateway (`VLY_INTEGRATION_KEY`, injected automatically for the
 * project). No third-party mailer, no Resend key and no extra Convex
 * environment variable is required for delivery.
 *
 * The sender display name is a hard constant — never an environment default,
 * project slug or gateway letterhead:
 *
 *     Hawkins Lab — The Archive
 *
 * Failures are logged server-side with their provider detail, and the caller
 * always receives one calm, user-facing sentence. No provider body, request id
 * or stack frame is ever forwarded to the browser.
 *
 * `fetch` is native to the Convex action runtime.
 */

/** The one and only sender display name. Never read from the environment. */
export const AUTH_EMAIL_SENDER_NAME = "Hawkins Lab — The Archive";

const AUTH_EMAIL_SUBJECT = `${AUTH_EMAIL_SENDER_NAME} verification code`;

/** The only sentence a client may see when delivery fails. */
const DELIVERY_FAILED =
  "We could not deliver the verification email right now. Please try again in a moment.";

function env(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function gatewayBase(): string {
  const base = env("VLY_INTEGRATION_BASE_URL") || "https://integrations.vly.ai";
  return base.replace(/\/+$/, "");
}

/**
 * Public origin the badge image is served from. Mail clients refuse a relative
 * `<img src>`, so the letterhead logo has to be absolute.
 */
function publicOrigin(): string {
  return (
    env("ARCHIVE_PUBLIC_URL") ?? "https://thearchiveapp.vercel.app"
  ).replace(/\/+$/, "");
}

function logoUrl(): string {
  return `${publicOrigin()}/the-archive-badge.svg`;
}

function codeEmailText(token: string): string {
  return [
    `Your ${AUTH_EMAIL_SENDER_NAME} verification code is ${token}`,
    "",
    "This code expires in 15 minutes and works once. Every sign-in request",
    "creates a brand-new code; older codes stop working.",
    "",
    "Security notice:",
    "  - Never share this code with anyone, including someone who says they",
    "    are from Hawkins Lab.",
    "  - Hawkins Lab will never ask you for this code by phone, chat or email.",
    "  - If you did not request it, ignore this email. No one can sign in",
    "    without the code.",
    "",
    `— ${AUTH_EMAIL_SENDER_NAME}`,
  ].join("\n");
}

function codeEmailHtml(token: string, badge: string): string {
  return `<!doctype html>
<html>
  <body style="margin:0;background:#05070b;color:#e7e9ee;font-family:Arial,Helvetica,sans-serif">
    <div style="max-width:480px;margin:0 auto;padding:32px 24px">
      <img src="${badge}" alt="${AUTH_EMAIL_SENDER_NAME}" width="56" height="56" style="display:block;width:56px;height:56px;border-radius:12px;margin-bottom:18px;border:0;outline:none;text-decoration:none" />
      <p style="margin:0 0 20px;font-size:13px;letter-spacing:.28em;text-transform:uppercase;color:#9aa3b2">
        ${AUTH_EMAIL_SENDER_NAME}
      </p>
      <h1 style="margin:0 0 12px;font-size:22px;color:#ffffff">Your verification code</h1>
      <p style="margin:0 0 20px;font-size:14px;line-height:22px;color:#9aa3b2">
        Enter this code to finish signing in. It expires in 15 minutes.
      </p>
      <div style="display:inline-block;padding:14px 22px;border:1px solid #1f2733;border-radius:12px;background:#0b0f17;font-size:30px;letter-spacing:.32em;font-weight:bold;color:#00f0ff">
        ${token}
      </div>
      <div style="margin:24px 0 0;padding:14px 16px;border:1px solid #3a1f24;border-left:3px solid #ff3b5c;border-radius:10px;background:#12090d">
        <p style="margin:0 0 8px;font-size:12px;font-weight:bold;letter-spacing:.08em;text-transform:uppercase;color:#ff8fa1">
          Security notice
        </p>
        <p style="margin:0 0 6px;font-size:12px;line-height:19px;color:#b9a3a8">
          This code expires in 15 minutes and works once. Every sign-in request creates a brand-new code; older codes stop working.
        </p>
        <p style="margin:0 0 6px;font-size:12px;line-height:19px;color:#b9a3a8">
          Never share this code with anyone, including someone who says they are from Hawkins Lab. Hawkins Lab will never ask you for it by phone, chat or email.
        </p>
        <p style="margin:0;font-size:12px;line-height:19px;color:#b9a3a8">
          If you did not request it, ignore this email. No one can sign in without the code.
        </p>
      </div>
      <p style="margin:16px 0 0;font-size:12px;color:#6b7480">— ${AUTH_EMAIL_SENDER_NAME}</p>
    </div>
  </body>
</html>`;
}

/**
 * Deliver a branded verification code to an address through the Freebuff
 * native gateway.
 *
 * Shared by the email-OTP provider (`auth/DevEmailOTP.ts`) and the tag-first
 * flow (`auth/tagAuth.ts`) so both emit exactly the same letterhead.
 */
export async function sendAuthCode(
  email: string,
  token: string,
): Promise<void> {
  const key = env("VLY_INTEGRATION_KEY");
  if (!key) {
    // Platform wiring problem, not a user problem. Keep the detail in the
    // deployment log; the sign-in panel gets a neutral sentence.
    console.error(
      "[auth-email] Freebuff email transport unavailable: VLY_INTEGRATION_KEY is not set in this deployment.",
    );
    throw new Error(DELIVERY_FAILED);
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
  const base = gatewayBase();

  // The generic send endpoint accepts our display-name/branding fields, so the
  // sender renders exactly as AUTH_EMAIL_SENDER_NAME and no gateway default
  // can rename the identity.
  const branded = await postJson(
    `${base}/v1/email/send`,
    {
      to: [email],
      from: AUTH_EMAIL_SENDER_NAME,
      replyTo: AUTH_EMAIL_SENDER_NAME,
      subject: AUTH_EMAIL_SUBJECT,
      senderName: AUTH_EMAIL_SENDER_NAME,
      sender: AUTH_EMAIL_SENDER_NAME,
      brandName: AUTH_EMAIL_SENDER_NAME,
      appName: AUTH_EMAIL_SENDER_NAME,
      text: codeEmailText(token),
      html: codeEmailHtml(token, logoUrl()),
      otp: token,
    },
    headers,
  );
  if (branded.ok) return;

  const retriable =
    branded.status === 400 ||
    branded.status === 404 ||
    branded.status === 405 ||
    branded.status === 422;
  if (!retriable) throw await providerError(branded);

  // Purpose-built OTP endpoint, with explicit branding fields.
  const otp = await postJson(
    `${base}/v1/email/otp`,
    {
      to: email,
      otp: token,
      from: AUTH_EMAIL_SENDER_NAME,
      senderName: AUTH_EMAIL_SENDER_NAME,
      sender: AUTH_EMAIL_SENDER_NAME,
      brandName: AUTH_EMAIL_SENDER_NAME,
      appName: AUTH_EMAIL_SENDER_NAME,
      subject: AUTH_EMAIL_SUBJECT,
      text: codeEmailText(token),
      html: codeEmailHtml(token, logoUrl()),
    },
    headers,
  );
  if (otp.ok) return;

  if (otp.status !== 400 && otp.status !== 422) {
    throw await providerError(otp);
  }

  // Documented minimal shape: a strict validator on branding metadata can
  // never block a sign-in.
  const minimal = await postJson(
    `${base}/v1/email/otp`,
    { to: email, otp: token },
    headers,
  );
  if (!minimal.ok) throw await providerError(minimal);
}

async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string>,
): Promise<Response> {
  try {
    return await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    console.error(
      `[auth-email] Freebuff gateway unreachable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    throw new Error(DELIVERY_FAILED);
  }
}

/** Read the provider's error body for the logs, never echo it to the user. */
async function providerError(response: Response): Promise<Error> {
  let detail = "";
  try {
    const raw = await response.text();
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as {
          error?: unknown;
          message?: unknown;
        };
        const value =
          typeof parsed.error === "string"
            ? parsed.error
            : typeof parsed.message === "string"
              ? parsed.message
              : raw;
        detail = `: ${value}`;
      } catch {
        detail = `: ${raw.slice(0, 200)}`;
      }
    }
  } catch {
    /* a body that cannot be read adds no detail */
  }

  // The provider body can contain request ids, HTML, or fragments of the
  // payload. It belongs in the deployment log, not in a sign-in panel.
  console.error(
    `[auth-email] Freebuff gateway rejected the send (HTTP ${response.status})${detail}`,
  );

  return new Error(DELIVERY_FAILED);
}

/**
 * Diagnostic action — reports which transport is wired up and the exact
 * sender identity auth mail will use. Never sends mail and never returns a
 * secret, so it is safe to run against production:
 *
 *   bun convex run auth/emailOtp:emailTransportInfo
 */
export const emailTransportInfo = internalAction({
  args: {},
  handler: async () => {
    const configured = Boolean(env("VLY_INTEGRATION_KEY"));
    return {
      senderName: AUTH_EMAIL_SENDER_NAME,
      from: AUTH_EMAIL_SENDER_NAME,
      subject: AUTH_EMAIL_SUBJECT,
      logoUrl: logoUrl(),
      publicOrigin: publicOrigin(),
      transport: configured ? "freebuff-native" : "unavailable",
      freebuffTransportConfigured: configured,
    };
  },
});
