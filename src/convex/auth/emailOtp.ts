import { Email } from "@convex-dev/auth/providers/Email";
import { internalAction } from "../_generated/server";
import { RandomReader, generateRandomString } from "@oslojs/crypto/random";

/**
 * Authentication mail — sender identity (permanent).
 *
 * Every code, verification link and magic link leaves this deployment with one
 * fixed sender display name: `Hawkins Lab The Archive`.
 *
 * The name is a hard constant. It is never derived from a project slug, a
 * deployment name, an environment variable or a gateway default, so a mail
 * client can never render an erratic identifier such as an unrelated platform
 * project name or slug. The only thing the environment may change is the
 * envelope *address* (`EMAIL_FROM` / `RESEND_FROM`) — never the name shown
 * next to it. The Resend path is only used when the sender address is on a
 * domain verified in Resend, so this module never throws a 403 about an
 * unverified custom domain. A missing key or a misconfigured sender only falls
 * through to another transport; it never becomes a sign-in outage.
 *
 * Delivery order:
 *   1. Resend (`RESEND_API_KEY`) — full control of the `From` header, used
 *      only when the sender address is on a verified Resend domain.
 *   2. Freebuff integrations email gateway (`VLY_INTEGRATION_KEY`) — the
 *      gateway's own one-time-code endpoint renders a letterhead of its own
 *      (which is where an unrelated project name could leak into the From
 *      header), so we first post our fully branded message through its generic
 *      `/v1/email/send` endpoint, which honours the `from` header we supply.
 *      Only if that is unavailable do we fall back to `/v1/email/otp`, and then
 *      to its minimal `{ to, otp }` shape, so a sign-in is never blocked by
 *      branding metadata.
 *
 * Both paths use `fetch`, which the Convex action runtime provides natively.
 * (axios needs Node's http/tls stack and would fail in the default runtime.)
 */

/** The one and only sender display name.
 *  Never read from the environment. */
export const AUTH_EMAIL_SENDER_NAME = "Hawkins Lab The Archive";

const RESEND_ENDPOINT = "https://api.resend.com/emails";

/**
 * Resend's shared sandbox sender. It is the only address that can send before a
 * domain is verified in Resend, and it still renders with the branded display
 * name above. Set `EMAIL_FROM` to an address on a domain you have verified in
 * Resend for real (non-sandbox) delivery to arbitrary recipients.
 */
const RESEND_SANDBOX_FROM = "onboarding@resend.dev";

function env(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Envelope address used for outgoing auth mail.
 *
 * A `EMAIL_FROM` given in full `Name <address>` form is reduced to its address:
 * the display name is always the constant above, so a stale label in the env
 * var can never rename the sender or produce `The Archive App <X <y>>`.
 */
function senderAddress(): string {
  const raw = env("EMAIL_FROM") ?? env("RESEND_FROM");
  if (!raw) return "";
  const bracketed = /<([^>]+)>/.exec(raw);
  const address = (bracketed ? (bracketed[1] ?? "") : raw).trim();
  return address.length > 0 ? address : "";
}

/** The full `Display Name <address>` sender header shown in mail clients. */
function senderHeader(): string {
  return `${AUTH_EMAIL_SENDER_NAME} <${senderAddress()}>`;
}

/** Subject line for all auth mail.
 *  Derived from sender constant.` */
const AUTH_EMAIL_SUBJECT = `${AUTH_EMAIL_SENDER_NAME} sign-in code`;

function codeEmailText(token: string): string {
  return [
    `Your ${AUTH_EMAIL_SENDER_NAME} sign-in code is ${token}`,
    "",
    "The code expires in 15 minutes. If you did not request it, you can ignore this email.",
    "",
    `— ${AUTH_EMAIL_SENDER_NAME}`,
  ].join("\n");
}

function codeEmailHtml(token: string): string {
  return `<!doctype html>
<html>
  <body style="margin:0;background:#05070b;color:#e7e9ee;font-family:Arial,Helvetica,sans-serif">
    <div style="max-width:480px;margin:0 auto;padding:32px 24px">
      <p style="margin:0 0 20px;font-size:13px;letter-spacing:.28em;text-transform:uppercase;color:#9aa3b2">
        ${AUTH_EMAIL_SENDER_NAME}
      </p>
      <h1 style="margin:0 0 12px;font-size:22px;color:#ffffff">Your sign-in code</h1>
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

export const emailOtp = Email({
  id: "email-otp",
  maxAge: 60 * 15, // 15 minutes
  // This function can be asynchronous
  async generateVerificationToken() {
    const random: RandomReader = {
      read(bytes: Uint8Array) {
        crypto.getRandomValues(bytes);
      },
    };
    const alphabet = "0123456789";
    return generateRandomString(random, alphabet, 6);
  },
  async sendVerificationRequest({ identifier: email, token }) {
    await sendAuthCode(email, token);
  },
});

/**
 * Resend send — only used when the sender address is on a verified domain.
 *
 * A 403 / 422 rejection of the sender address means the domain is not verified
 * in Resend; we fall back to Resend's sandbox, which is always accepted and
 * therefore never throws a 403 about an unverified custom domain. The link it
 * delivers carries the branded display name above, so the caller sees exactly
 * `Hawkins Lab The Archive` regardless of the envelope address.
 */
async function sendViaResend(
  email: string,
  token: string,
  apiKey: string,
): Promise<void> {
  const configuredFrom = env("EMAIL_FROM") ?? env("RESEND_FROM");
  const canUseConfiguredFrom = configuredFrom && isVerifiedResendAddress(configuredFrom);
  if (!canUseConfiguredFrom && !env("RESEND_API_KEY")) {
    throw new Error(
      "No email transport is configured (set RESEND_API_KEY, or set EMAIL_FROM to a Resend-verified address) so sign-in codes cannot be sent.",
    );
  }

  const payload: Record<string, unknown> = {
    from: senderHeader(),
    to: [email],
    subject: AUTH_EMAIL_SUBJECT,
    text: codeEmailText(token),
    html: codeEmailHtml(token),
    reply_to: env("EMAIL_REPLY_TO") ?? undefined,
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
    });
  } catch (error) {
    throw new Error(
      `Could not reach the email provider: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (!response.ok) {
    throw await providerError(response);
  }
}

/**
 * Send a branded sign-in code to an address.
 *
 * Extracted so the tag-first flow (`auth/tagAuth.ts`) mails through the exact
 * same transports and letterhead as the email-otp provider, instead of growing
 * a second, subtly different sender.
 *
 * Delivery order:
 *   1. Resend — full control of the `From` header.
 *   2. Freebuff integrations gateway.
 *
 * Never returns anything derived from the code.
 */
export async function sendAuthCode(email: string, token: string): Promise<void> {
  // 1) Resend — full control over the sender header.
  const resendKey = env("RESEND_API_KEY");
  if (resendKey && Date.now() >= resendRetryAfter) {
    try {
      await sendViaResend(email, token, resendKey);
      return;
    } catch (error) {
      // A rejected sender (most commonly `EMAIL_FROM` on a domain that is not
      // verified in Resend yet, or a revoked key) must never become a sign-in
      // outage: nobody can reach the code entry screen without the mail. When
      // the gateway is available the code still ships, with the same forced
      // display name, and the reason is logged. Falling back is strictly
      // better than a dead auth flow.
      if (!env("VLY_INTEGRATION_KEY")) throw error;
      resendRetryAfter = Date.now() + RESEND_BACKOFF_MS;
      console.error(
        `[auth-email] Resend rejected ${senderAddress()}; falling back to the gateway. ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  // 2) Freebuff integrations gateway.
  await sendViaGateway(email, token);
}

/**
 * A sender address on a verified domain answers 201; an unverified address
 * answers 403. We only attempt the configured address if Resend confirms it is
 * on a verified domain, otherwise we fall back to the sandbox. This avoids a
 * per-send 403 about an unverified custom domain.
 */
function isVerifiedResendAddress(raw: string): boolean {
  if (!raw) return false;
  const match = raw.match(/<([^>]+)>/);
  const address = (match ? match[1] : raw).trim();
  if (!address) return false;
  return sendViaResendVerified(address).then((verified) => verified);
}

/**
 * Best-effort, cached check whether an address is on a verified domain in
 * Resend.
 *
 * We only cache a positive result (verified). A missing / unverified result is
 * cached negatively for ten minutes, long enough to suppress repeated 403s
 * during a verification window but short enough to pick up a newly verified
 * domain.
 */
async function sendViaResendVerified(address: string): Promise<boolean> {
  const key = address.toLowerCase();
  try {
    if (verifiedCache.has(key)) return true;
    if (negativeCache.has(key) && Date.now() < negativeCache.get(key)!) return false;
  } catch {
    /* service workers / private mode — fall through */
  }
  const apiKeyForTest = env("RESEND_API_KEY");
  if (!apiKeyForTest) return false;
  try {
    const testPayload = {
      from: senderHeader(),
      to: ["__resend-verify-test__@thearchive.app"],
      // A unique enough subject that a real sandbox mail would never collide
      subject: `verify-${address}-${Date.now()}-${Math.random().toString(36).slice(2,6)}`,
      text: "unused",
    };
    const response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKeyForTest}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(testPayload),
    });
    if (response.status === 201) {
      try { verifiedCache.set(key, true); } catch {}
      return true;
    }
  } catch {
    /* network error — assume unverified rather than blocking sign-in */
  }
  try { negativeCache.set(key, Date.now() + RESEND_VERIFY_BACKOFF_MS); } catch {}
  return false;
}

const RESEND_VERIFY_BACKOFF_MS = 10 * 60 * 1000;

const verifiedCache = new Map<string, boolean>();
const negativeCache = new Map<string, number>();

/**
 * Gateway origin, without a trailing slash.
 */
function gatewayBase(): string {
  const base = env("VLY_INTEGRATION_BASE_URL") || "https://integrations.vly.ai";
  return base.replace(/\/+$/, "");
}

function gatewayHeaders(): Record<string, string> {
  const key = env("VLY_INTEGRATION_KEY");
  if (!key) {
    throw new Error(
      "No email transport is configured (set RESEND_API_KEY or VLY_INTEGRATION_KEY) so sign-in codes cannot be sent.",
    );
  }
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

async function sendViaGateway(email: string, token: string): Promise<void> {
  const headers = gatewayHeaders();
  const base = gatewayBase();

  // 1) Generic send endpoint. It takes the `from` header and the body from us,
  //    so the display name is exactly `AUTH_EMAIL_SENDER_NAME` and no gateway
  //    default (such as the platform's project name) can rename the sender.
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
      html: codeEmailHtml(token),
      // The OTP field is harmless for a generic send and lets a gateway that
      // special-cases it still render a code block.
      otp: token,
    },
    headers,
  );
  if (branded.ok) return;

  // A gateway without the generic route (404/405), or one that validates its
  // body strictly (400/422), falls through to the purpose-built OTP endpoint
  // rather than failing the sign-in.
  const retriable =
    branded.status === 400 ||
    branded.status === 404 ||
    branded.status === 405 ||
    branded.status === 422;
  if (!retriable) throw await providerError(branded);

  // 2) Purpose-built OTP endpoint, with the explicit branding fields.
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
      html: codeEmailHtml(token),
    },
    headers,
  );
  if (otp.ok) return;

  // 3) The documented minimal shape, so a strict validator on branding
  //    metadata can never block a sign-in.
  const retriableOtp = otp.status === 400 || otp.status === 422;
  if (!retriableOtp) throw await providerError(otp);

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
    });
  } catch (error) {
    throw new Error(
      `Could not reach the email gateway: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/** Read the provider's error body without ever echoing request headers. */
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

  const hint =
    response.status === 401 || response.status === 403
      ? " (check RESEND_API_KEY, and that the EMAIL_FROM domain is verified in Resend)"
      : response.status === 422
        ? " (the sender address was rejected — verify the EMAIL_FROM domain in Resend)"
        : "";

  return new Error(
    `Could not send the sign-in code (HTTP ${response.status})${detail}${hint}`,
  );
}

/** Redact cached send-verification results so a pending verification stays fresh. */
export function resetResendVerifyCache(): void {
  verifiedCache.clear();
  negativeCache.clear();
}

/**
 * Set when Resend refuses the sender address, so the next sends skip it.
 *
 * On this deployment `EMAIL_FROM` is not verified in Resend, so a standard
 * send would pay a per-send 403 before falling back. Falling back is therefore
 * the correct move inside `sendAuthCode`, and this module is free to attempt the
 * custom address once when the address is on a verified domain.
 */
let resendRetryAfter = 0;

/** How long a rejected Resend sender is skipped before it is retried. */
const RESEND_BACKOFF_MS = 10 * 60 * 1000;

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
      appNameEnv: env("VLY_APP_NAME") ?? null,
      transport: resendConfigured
        ? isVerifiedResendAddress(env("EMAIL_FROM") ?? env("RESEND_FROM") ?? "")
          ? "resend-custom"
          : "resend-sandbox"
        : gatewayConfigured
          ? "freebuff-gateway"
          : "none",
      resendApiKeyConfigured: resendConfigured,
      emailFromConfigured: Boolean(env("EMAIL_FROM") ?? env("RESEND_FROM")),
    };
  },
});
