import { internalAction } from "../_generated/server";

/**
 * Authentication mail — the deployment's only outbound mail path.
 *
 * Every sign-in / sign-up code leaves through EmailJS's REST API
 * (`https://api.emailjs.com/api/v1.0/email/send`). There is no gateway, no
 * platform relay and no secondary provider: if the credentials are missing or
 * EmailJS rejects the send, delivery fails loudly in the deployment log and the
 * caller receives one calm, user-facing sentence.
 *
 * Required Convex deployment environment:
 *
 *   EMAILJS_SERVICE_ID    EmailJS service the template is attached to
 *   EMAILJS_TEMPLATE_ID   template that renders the verification code
 *                         (the two IDs fall back to the deployment's pinned
 *                         values when the env vars are unset)
 *   EMAILJS_PUBLIC_KEY    public key (`user_id`) of the EmailJS account
 *   EMAILJS_PRIVATE_KEY   private key (`accessToken`); EmailJS requires it for
 *                         server-side sends
 *
 * Optional:
 *
 *   EMAILJS_REPLY_TO      Reply-To address; the recipient is used when absent
 *
 * The template must reference one of the code parameters this module sends
 * (`code`, `otp`, `verification_code`, `passcode`, `token`) and address the
 * recipient with `to_email` / `email`.
 *
 * The sender display name is a hard constant — never an environment default,
 * project slug or provider letterhead:
 *
 *     Hawkins Lab — The Archive
 *
 * Failures are logged server-side with their provider detail; no provider
 * body, request id or stack frame is ever forwarded to the browser.
 */

/** The one and only sender display name. Never read from the environment. */
export const AUTH_EMAIL_SENDER_NAME = "Hawkins Lab — The Archive";

const AUTH_EMAIL_SUBJECT = `${AUTH_EMAIL_SENDER_NAME} verification code`;

const EMAILJS_SEND_URL = "https://api.emailjs.com/api/v1.0/email/send";

/**
 * Pinned, non-secret EmailJS identifiers for this deployment. The environment
 * variables always win; these defaults keep the configured service/template in
 * effect even when a deploy key lacks `deployment:env:write`.
 */
const PINNED_SERVICE_ID = "service_qsiz67g";
const PINNED_TEMPLATE_ID = "template_hw7pwdh";

const SEND_TIMEOUT_MS = 10_000;

/** The only sentence a client may see when delivery fails. */
export const DELIVERY_FAILED =
  "We could not deliver the verification email right now. Please try again in a moment.";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function env(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

type EmailJsConfig = {
  serviceId: string;
  templateId: string;
  publicKey: string;
  privateKey: string;
};

type EmailJsConfigResult = {
  config?: EmailJsConfig;
  /** Canonical names of the values that are still missing. */
  missing: string[];
};

function emailJsConfig(): EmailJsConfigResult {
  const serviceId = env("EMAILJS_SERVICE_ID") ?? PINNED_SERVICE_ID;
  const templateId = env("EMAILJS_TEMPLATE_ID") ?? PINNED_TEMPLATE_ID;
  const publicKey = env("EMAILJS_PUBLIC_KEY");
  const privateKey = env("EMAILJS_PRIVATE_KEY");

  // The two non-secret identifiers always resolve; only the keys are secrets.
  const missing: string[] = [];
  if (!publicKey) missing.push("EMAILJS_PUBLIC_KEY");
  if (!privateKey) missing.push("EMAILJS_PRIVATE_KEY");

  if (missing.length > 0) return { missing };

  return {
    config: {
      serviceId: serviceId!,
      templateId: templateId!,
      publicKey: publicKey!,
      privateKey: privateKey!,
    },
    missing: [],
  };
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
 * Deliver a branded verification code through EmailJS.
 *
 * Shared by the email-OTP provider (`auth/DevEmailOTP.ts`) and the tag-first
 * flow (`auth/tagAuth.ts`) so both emit exactly the same letterhead and every
 * failure has a single, neutral client-facing shape.
 */
export async function sendAuthCode(email: string, token: string): Promise<void> {
  const address = email.trim().toLowerCase();
  if (!EMAIL_RE.test(address)) {
    console.error("[auth-email] refusing to send to an invalid address");
    throw new Error("Enter a valid email address.");
  }
  if (!/^\d{6}$/.test(token)) {
    console.error("[auth-email] refusing to send a malformed verification code");
    throw new Error(DELIVERY_FAILED);
  }

  const { config, missing } = emailJsConfig();
  if (!config) {
    // Platform wiring problem, not a user problem. Name every absent variable
    // so the deployment log is actionable; the sign-in panel stays neutral.
    console.error(
      `[auth-email] EmailJS transport unavailable: missing ${missing.join(
        ", ",
      )} on the Convex deployment.`,
    );
    throw new Error(DELIVERY_FAILED);
  }

  const html = codeEmailHtml(token, logoUrl());
  const text = codeEmailText(token);
  const replyTo = env("EMAILJS_REPLY_TO");

  // EmailJS templates reference named parameters, so every common name for the
  // code and the recipient is supplied: a template written for `code`, `otp` or
  // `verification_code` all render the same sign-in mail.
  const templateParams: Record<string, string> = {
    to_email: address,
    to_name: address.split("@")[0],
    email: address,
    from_name: AUTH_EMAIL_SENDER_NAME,
    sender_name: AUTH_EMAIL_SENDER_NAME,
    app_name: AUTH_EMAIL_SENDER_NAME,
    brand_name: AUTH_EMAIL_SENDER_NAME,
    subject: AUTH_EMAIL_SUBJECT,
    code: token,
    otp: token,
    verification_code: token,
    passcode: token,
    token,
    expires_in_minutes: "15",
    logo_url: logoUrl(),
    message: text,
    message_html: html,
    html,
    ...(replyTo ? { reply_to: replyTo } : {}),
  };

  const response = await postEmailJs(config, {
    service_id: config.serviceId,
    template_id: config.templateId,
    user_id: config.publicKey,
    accessToken: config.privateKey,
    template_params: templateParams,
  });

  // Log the exact HTTP status and a safe truncation of the response body so we
  // can see what EmailJS actually returned without ever leaking secrets.
  const body = (await response.text()).trim();
  console.error(
    `[auth-email] EmailJS HTTP ${response.status} (service ${config.serviceId}, template ${config.templateId})`,
    body ? `: ${body.slice(0, 200)}` : "",
  );

  if (!response.ok) {
    // Provider-level error (non-2xx); log and fail closed.
    throw providerError(response, body);
  }

  // EmailJS answers a successful send with HTTP 200 and the exact body "OK".
  // A 2xx carrying anything else (a captive portal, a proxy error page) is not
  // proof of delivery, so it fails closed and the code is discarded upstream.
  if (body.toUpperCase() !== "OK") {
    console.error(
      `[auth-email] EmailJS returned HTTP ${response.status} without its OK acknowledgement: ${body.slice(
        0,
        200,
      )}`,
    );
    throw new Error(DELIVERY_FAILED);
  }
}

async function postEmailJs(
  config: EmailJsConfig,
  body: unknown,
): Promise<Response> {
  // AbortController rather than AbortSignal.timeout: it behaves identically on
  // modern runtimes and cannot leave a timer behind on older ones.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    return await fetch(EMAILJS_SEND_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    console.error(
      `[auth-email] EmailJS unreachable (service ${config.serviceId}, template ${
        config.templateId
      }): ${error instanceof Error ? error.message : String(error)}`,
    );
    throw new Error(DELIVERY_FAILED);
  } finally {
    clearTimeout(timer);
  }
}

/** Read the provider's error body for the logs, never echo it to the user. */
function providerError(response: Response, body: string): Error {
  const detail = body ? `: ${body.slice(0, 200)}` : "";
  // The provider body can contain request ids, HTML, or fragments of the
  // payload. It belongs in the deployment log, not in a sign-in panel.
  console.error(
    `[auth-email] EmailJS rejected the send (HTTP ${response.status})${detail}`,
  );
  return new Error(DELIVERY_FAILED);
}

/**
 * Diagnostic action — reports which transport is wired up and the exact sender
 * identity auth mail will use. Never sends mail and never returns a secret, so
 * it is safe to run against production:
 *
 *   bun convex run auth/emailOtp:emailTransportInfo
 */
export const emailTransportInfo = internalAction({
  args: {},
  handler: async () => {
    const { config, missing } = emailJsConfig();
    return {
      senderName: AUTH_EMAIL_SENDER_NAME,
      from: AUTH_EMAIL_SENDER_NAME,
      subject: AUTH_EMAIL_SUBJECT,
      logoUrl: logoUrl(),
      publicOrigin: publicOrigin(),
      transport: config ? "emailjs" : "unavailable",
      emailjsConfigured: Boolean(config),
      emailjsServiceConfigured: Boolean(config?.serviceId),
      emailjsTemplateConfigured: Boolean(config?.templateId),
      emailjsPublicKeyConfigured: Boolean(config?.publicKey),
      emailjsPrivateKeyConfigured: Boolean(config?.privateKey),
      missing,
    };
  },
});
