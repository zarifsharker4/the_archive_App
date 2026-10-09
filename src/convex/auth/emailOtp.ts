import { Email } from "@convex-dev/auth/providers/Email";
import axios from "axios";
import { RandomReader, generateRandomString } from "@oslojs/crypto/random";

/**
 * Authentication mail — sender identity.
 *
 * Every code, verification link and magic link leaves this deployment with one
 * fixed sender identity: `The Archive App`. The name is a constant (not derived
 * from a project slug, deployment name or gateway default), so mail clients can
 * never render an erratic identifier such as "warm-carpets-relax" or
 * "TagDrop PWA".
 *
 * Two delivery paths are supported:
 *   1. Direct provider (preferred): set `RESEND_API_KEY` (+ optionally
 *      `EMAIL_FROM`) and mail is sent through the provider API with an explicit
 *      `from: "The Archive App <you@your-domain>"` header.
 *   2. Freebuff integrations email gateway (`VLY_INTEGRATION_KEY`): the
 *      gateway builds the letterhead, so we send it the same explicit branding
 *      fields and a branded body. If the gateway rejects the richer payload we
 *      automatically retry with the minimal `{ to, otp }` shape, so sign-in
 *      never breaks because of branding metadata.
 */
export const AUTH_EMAIL_SENDER_NAME = "The Archive App";

/** Envelope address used for outgoing auth mail. */
const AUTH_EMAIL_FROM_ADDRESS = (
  process.env.EMAIL_FROM ||
  process.env.RESEND_FROM ||
  "no-reply@thearchiveapp.vercel.app"
).trim();

/** The full `Display Name <address>` sender header shown in mail clients. */
const AUTH_EMAIL_FROM = `${AUTH_EMAIL_SENDER_NAME} <${AUTH_EMAIL_FROM_ADDRESS}>`;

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
    // 1) Direct provider path — full control over the sender header.
    const providerKey = process.env.RESEND_API_KEY?.trim();
    if (providerKey) {
      await sendViaProvider(email, token, providerKey);
      return;
    }

    // 2) Freebuff integrations gateway path.
    await sendViaGateway(email, token);
  },
});

async function sendViaProvider(
  email: string,
  token: string,
  apiKey: string,
): Promise<void> {
  try {
    await axios.post(
      "https://api.resend.com/emails",
      {
        from: AUTH_EMAIL_FROM,
        to: [email],
        subject: AUTH_EMAIL_SUBJECT,
        text: codeEmailText(token),
        html: codeEmailHtml(token),
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
      },
    );
  } catch (error) {
    throw deliveryError(error);
  }
}

function gatewayUrl(): string {
  const base =
    process.env.VLY_INTEGRATION_BASE_URL || "https://integrations.vly.ai";
  return `${base.replace(/\/+$/, "")}/v1/email/otp`;
}

function gatewayHeaders(): Record<string, string> {
  const key = process.env.VLY_INTEGRATION_KEY;
  if (!key) {
    throw new Error(
      "No email transport is configured (set RESEND_API_KEY or VLY_INTEGRATION_KEY) so sign-in codes cannot be sent.",
    );
  }
  return { Authorization: `Bearer ${key}` };
}

async function sendViaGateway(email: string, token: string): Promise<void> {
  const headers = gatewayHeaders();
  const url = gatewayUrl();

  // Branded payload: explicit sender name/address, subject and a branded body.
  try {
    await axios.post(
      url,
      {
        to: email,
        otp: token,
        from: AUTH_EMAIL_FROM,
        senderName: AUTH_EMAIL_SENDER_NAME,
        sender: AUTH_EMAIL_SENDER_NAME,
        brandName: AUTH_EMAIL_SENDER_NAME,
        appName: AUTH_EMAIL_SENDER_NAME,
        subject: AUTH_EMAIL_SUBJECT,
        text: codeEmailText(token),
        html: codeEmailHtml(token),
      },
      { headers },
    );
  } catch (error) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    // A gateway that validates its body strictly may reject the branding
    // fields. Falls back to the documented minimal shape so authentication
    // never depends on the gateway accepting mail-client metadata.
    if (status !== 400 && status !== 422) throw deliveryError(error);
    try {
      await axios.post(url, { to: email, otp: token }, { headers });
    } catch (retryError) {
      throw deliveryError(retryError);
    }
  }
}

// Never stringify the whole request error: it carries the request headers.
function deliveryError(error: unknown): Error {
  const response = (
    error as { response?: { status?: number; data?: { error?: unknown } } }
  )?.response;
  if (response) {
    const detail =
      typeof response.data?.error === "string" ? `: ${response.data.error}` : "";
    return new Error(
      `Could not send the sign-in code (HTTP ${response.status})${detail}`,
    );
  }
  const message = error instanceof Error ? error.message : String(error);
  return new Error(`Could not send the sign-in code: ${message}`);
}
