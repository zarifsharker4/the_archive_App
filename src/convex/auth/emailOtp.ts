import { internalAction } from "../_generated/server";

/**
 * Authentication mail — real delivery.
 *
 * Every sign-in / sign-up code leaves the deployment as **The Archive**, so a
 * user recognises the sender in their inbox. The display name is a hard
 * constant (never an environment default, project slug or gateway letterhead).
 * Only the transport and the envelope address are configurable:
 *
 *   1. **Resend** (`RESEND_API_KEY`) — full control of the `From` header.
 *      `EMAIL_FROM` must be an address on a domain verified in Resend. Without
 *      it, Resend's sandbox sender (`onboarding@resend.dev`) is used, which only
 *      delivers to the address that owns the Resend account.
 *   2. **Freebuff integrations gateway** (`VLY_INTEGRATION_KEY`) — automatic
 *      fallback when Resend is not configured or refuses the send, so a sender
 *      problem never becomes a sign-in outage.
 *
 * If neither transport is configured the code cannot be delivered, so the
 * action fails loudly instead of pretending a mail went out (the old
 * log-only transport was why sign-in emails never arrived).
 *
 * `fetch` is native to the Convex action runtime; axios would need Node's
 * http/tls stack.
 */

/** The one and only sender display name. Never read from the environment. */
export const AUTH_EMAIL_SENDER_NAME = "The Archive";

const AUTH_EMAIL_SUBJECT = `${AUTH_EMAIL_SENDER_NAME} verification code`;

const RESEND_ENDPOINT = "https://api.resend.com/emails";

/**
 * Resend's shared sandbox sender. It is the only address that can send before a
 * domain is verified in Resend, and it still renders with the branded display
 * name above. Set `EMAIL_FROM` to an address on a verified domain for real
 * delivery to arbitrary recipients.
 */
const RESEND_SANDBOX_FROM = "onboarding@resend.dev";

function env(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function senderAddress(): string {
  const raw = env("EMAIL_FROM") ?? env("RESEND_FROM");
  if (!raw) return RESEND_SANDBOX_FROM;
  const bracketed = /<([^>]+)>/.exec(raw);
  const address = (bracketed ? (bracketed[1] ?? "") : raw).trim();
  return address.length > 0 ? address : RESEND_SANDBOX_FROM;
}

/** The full `Display Name <address>` sender header shown in mail clients. */
function senderHeader(): string {
  return `${AUTH_EMAIL_SENDER_NAME} <${senderAddress()}>`;
}

/**
 * Public origin the badge image is served from. Mail clients refuse a relative
 * `<img src>`, so the letterhead logo has to be absolute.
 */
function publicOrigin(): string {
  return (env("ARCHIVE_PUBLIC_URL") ?? "https://thearchiveapp.vercel.app").replace(
    /\/+$/,
    "",
  );
}

function logoUrl(): string {
  return `${publicOrigin()}/the-archive-badge.svg`;
}

function codeEmailText(token: string): string {
  return [
    `Your ${AUTH_EMAIL_SENDER_NAME} verification code is ${token}`,
    "",
    "The code expires in 15 minutes. If you did not request it, you can ignore this email.",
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
      <p style="margin:24px 0 0;font-size:12px;line-height:20px;color:#6b7480">
        If you did not request this code you can safely ignore this email.
      </p>
      <p style="margin:16px 0 0;font-size:12px;color:#6b7480">— ${AUTH_EMAIL_SENDER_NAME}</p>
    </div>
  </body>
</html>`;
}

/**
 * Deliver a branded verification code to an address.
 *
 * Shared by the email-OTP provider (`auth/DevEmailOTP.ts`) and the tag-first
 * flow (`auth/tagAuth.ts`) so both emit exactly the same letterhead.
 */
export async function sendAuthCode(
  email: string,
  token: string,
): Promise<void> {
  const resendKey = env("RESEND_API_KEY");
  const gatewayKey = env("VLY_INTEGRATION_KEY");

  if (!resendKey && !gatewayKey) {
    throw new Error(
      "Sign-in email is not configured on this deployment. Add RESEND_API_KEY " +
        "(plus EMAIL_FROM on a verified domain, or the integrations gateway key) " +
        "to the Convex environment so verification codes can be delivered.",
    );
  }

  let firstError: unknown = null;

  // 1) Resend — full control over the sender header.
  if (resendKey) {
    try {
      await sendViaResend(email, token, resendKey);
      return;
    } catch (error) {
      firstError = error;
      console.error(
        `[auth-email] Resend rejected ${senderAddress()}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      if (!gatewayKey) throw error;
      console.error("[auth-email] Falling back to the integrations gateway.");
    }
  }

  // 2) Integrations gateway fallback.
  if (gatewayKey) {
    try {
      await sendViaGateway(email, token);
      return;
    } catch (error) {
      console.error(
        `[auth-email] Gateway delivery failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      if (firstError) throw firstError;
      throw error;
    }
  }

  throw firstError instanceof Error
    ? firstError
    : new Error("Could not send the verification code.");
}

async function sendViaResend(
  email: string,
  token: string,
  apiKey: string,
): Promise<void> {
  const payload: Record<string, unknown> = {
    from: senderHeader(),
    to: [email],
    subject: AUTH_EMAIL_SUBJECT,
    text: codeEmailText(token),
    html: codeEmailHtml(token, logoUrl()),
    reply_to: env("EMAIL_REPLY_TO") ?? senderAddress(),
  };

  let response: Response;
  try {
    response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      // A provider that never answers must not hold the sign-in request open.
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    throw new Error(
      `Could not reach the email provider: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (!response.ok) throw await providerError(response);
}

function gatewayBase(): string {
  const base = env("VLY_INTEGRATION_BASE_URL") || "https://integrations.vly.ai";
  return base.replace(/\/+$/, "");
}

function gatewayHeaders(): Record<string, string> {
  const key = env("VLY_INTEGRATION_KEY");
  if (!key) {
    throw new Error(
      "No email transport is configured (set RESEND_API_KEY or VLY_INTEGRATION_KEY) so verification codes cannot be sent.",
    );
  }
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

async function sendViaGateway(email: string, token: string): Promise<void> {
  const headers = gatewayHeaders();
  const base = gatewayBase();

  // Generic send endpoint: takes our `from` header and body, so the display
  // name is exactly AUTH_EMAIL_SENDER_NAME and no gateway default can rename
  // the sender.
  const branded = await postJson(
    `${base}/v1/email/send`,
    {
      to: [email],
      from: senderHeader(),
      replyTo: senderAddress(),
      subject: AUTH_EMAIL_SUBJECT,
      senderName: AUTH_EMAIL_SENDER_NAME,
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
      from: senderHeader(),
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
    throw new Error(
      `Could not reach the email gateway: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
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

  // The provider body can contain request ids, HTML, or even fragments of the
  // payload. It belongs in the deployment log, not in a sign-in panel.
  console.error(
    `[auth-email] provider rejected the send (HTTP ${response.status})${detail}`,
  );

  const hint =
    response.status === 401 || response.status === 403
      ? " The email provider rejected the API key — check RESEND_API_KEY."
      : response.status === 422
        ? " The sender address was rejected — verify the EMAIL_FROM domain in Resend."
        : response.status === 429
          ? " The email provider is rate limiting — try again shortly."
          : "";

  return new Error(
    `Could not send the verification code (HTTP ${response.status}).${hint}`,
  );
}

/**
 * Diagnostic action — reports which transport is wired up and the exact
 * `Display Name <address>` header auth mail will use. Never sends mail and
 * never returns a secret, so it is safe to run against production:
 *
 *   bun convex run auth/emailOtp:emailTransportInfo
 */
export const emailTransportInfo = internalAction({
  args: {},
  handler: async () => {
    const resendConfigured = Boolean(env("RESEND_API_KEY"));
    const gatewayConfigured = Boolean(env("VLY_INTEGRATION_KEY"));
    return {
      senderName: AUTH_EMAIL_SENDER_NAME,
      from: senderHeader(),
      subject: AUTH_EMAIL_SUBJECT,
      logoUrl: logoUrl(),
      publicOrigin: publicOrigin(),
      transport: resendConfigured
        ? "resend"
        : gatewayConfigured
          ? "freebuff-gateway"
          : "none",
      resendApiKeyConfigured: resendConfigured,
      emailFromConfigured: Boolean(env("EMAIL_FROM") ?? env("RESEND_FROM")),
    };
  },
});
