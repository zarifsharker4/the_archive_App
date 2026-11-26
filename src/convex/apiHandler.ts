/**
 * SYSTEM-WIDE API HANDLER — one place for endpoint configuration, credential
 * and header resolution, timeouts, retries and error normalisation.
 *
 * Why this module exists
 * ----------------------
 * The Archive talks to several external services (OpenRouter for AI, the
 * Google Apps Script mailer for e-mail OTP and notifications). Each one used to
 * carry its own `fetch` call, its own timeout and its own ad-hoc error text, so
 * a provider hiccup could surface as "Called by client" or silently look like
 * success. This module is the shared transport:
 *
 *   • `API_ENDPOINTS` is the single registry of upstream URLs and the env var
 *     that may override each one.
 *   • `resolveApiKey` / `resolveHeaders` decide credentials and headers in one
 *     place. Secrets are read server-side only and never returned to a client.
 *   • `requestJson` applies one timeout, a bounded retry policy for transient
 *     failures (network error, 429, 5xx), follows Apps Script's 302 redirect,
 *     and normalises every failure into an `ApiHandlerError` with a status, a
 *     retryable flag and a user-safe sentence.
 *   • `fallbackRequestJson` walks an ordered list of providers, so a feature
 *     with a dedicated endpoint can continue on the shared endpoint instead of
 *     failing outright.
 *
 * Nothing here logs a key or a request body. Error text is truncated and never
 * echoes request headers, which is what makes it safe to put in a `ConvexError`.
 */

/** Upstream services the app is allowed to call. */
export type ApiService = "openrouter" | "openrouterImages" | "appsScriptMail";

/** Automatic retries after the first attempt (total attempts = retries + 1). */
const DEFAULT_RETRIES = 2;

/** Backoff between retries, in milliseconds. */
const RETRY_BASE_DELAY_MS = 350;

type EndpointConfig = {
  /** Human name used in normalised errors. */
  label: string;
  /** Environment variable that may override the URL. */
  urlEnv: string;
  /** Committed fallback URL. */
  url: string;
};

/**
 * Endpoint registry.
 *
 * `urlEnv` is read server-side (Convex actions and Node route handlers), never
 * exposed through a VITE_ variable. An empty override keeps the shipped URL.
 */
export const API_ENDPOINTS: Record<ApiService, EndpointConfig> = {
  openrouter: {
    label: "OpenRouter",
    urlEnv: "OPENROUTER_API_URL",
    url: "https://openrouter.ai/api/v1/chat/completions",
  },
  openrouterImages: {
    label: "OpenRouter images",
    urlEnv: "OPENROUTER_IMAGES_API_URL",
    url: "https://openrouter.ai/api/v1/images",
  },
  appsScriptMail: {
    label: "Apps Script mail service",
    urlEnv: "OTP_WEB_APP_URL",
    url: "https://script.google.com/macros/s/AKfycbzbwcPwh1cLjiMC_9Bd9bZCgVvWzQckaMXMwHJaLYnhmYqV7hG8JLvR0AlZul44offRNw/exec",
  },
};

/** Resolve the live endpoint URL (override first, committed URL second). */
export function resolveEndpoint(service: ApiService): string {
  const config = API_ENDPOINTS[service];
  const override = (process.env[config.urlEnv] ?? "").trim();
  return override || config.url;
}

/** Human label for an endpoint, safe to include in a user-facing sentence. */
export function endpointLabel(service: ApiService): string {
  return API_ENDPOINTS[service].label;
}

/**
 * Error raised by every request made through this module.
 *
 * `message` is written for a person; `status` and `retryable` are for callers
 * that want to rotate a credential or offer a "try again" control.
 */
export class ApiHandlerError extends Error {
  readonly service: ApiService;
  readonly status: number;
  readonly retryable: boolean;
  readonly attempts: number;

  constructor(options: {
    service: ApiService;
    message: string;
    status?: number;
    retryable?: boolean;
    attempts?: number;
  }) {
    super(options.message);
    this.name = "ApiHandlerError";
    this.service = options.service;
    this.status = options.status ?? 0;
    this.retryable = options.retryable ?? false;
    this.attempts = options.attempts ?? 1;
  }
}

export type RequestJsonOptions = {
  service: ApiService;
  /** Optional endpoint override (already resolved). */
  url?: string;
  method?: "GET" | "POST";
  body?: unknown;
  headers?: Record<string, string>;
  /** Bearer credential; resolved by the caller from a secure source. */
  apiKey?: string;
  /** Per-attempt ceiling. */
  timeoutMs?: number;
  /** Extra automatic retries after the first attempt. */
  retries?: number;
  /** Abort the whole call early, e.g. a smaller budget inside a UI action. */
  signal?: AbortSignal;
  /** Statuses that must not be retried even though they look transient. */
  noRetryStatuses?: number[];
  /** Do not parse the response as JSON (callers that expect text). */
  raw?: boolean;
};

export type RequestJsonResult<T> = {
  data: T;
  status: number;
  attempts: number;
  text: string;
  response: Response;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientStatus(status: number, noRetry: number[]): boolean {
  if (noRetry.includes(status)) return false;
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function failureMessage(
  service: ApiService,
  status: number,
  detail: string,
  timedOut: boolean,
): string {
  const label = endpointLabel(service);
  if (timedOut) {
    return `${label} did not answer in time. Check your connection and try again in a moment.`;
  }
  if (status === 401 || status === 403) {
    return `${label} refused the configured credential. An administrator needs to update it.`;
  }
  if (status === 429) {
    return `${label} is rate limiting requests right now. Try again in a moment.`;
  }
  if (status === 402) {
    return `${label} reports the account is out of credit.`;
  }
  if (status >= 500) {
    return `${label} is temporarily unavailable (HTTP ${status}). Try again in a moment.`;
  }
  const clean = detail.replace(/\s+/g, " ").trim().slice(0, 180);
  return clean
    ? `${label} rejected the request (HTTP ${status}): ${clean}`
    : `${label} rejected the request (HTTP ${status}).`;
}

/**
 * Resolve a bearer credential from an explicit value, a primary env var and an
 * ordered list of fallback env vars. Blank values are skipped, duplicates
 * collapse, and the returned value is never logged.
 */
export function resolveApiKey(
  explicit: string | undefined,
  envNames: readonly string[],
): string | null {
  const clean = (value: string | undefined): string => {
    let key = (value ?? "").trim();
    if (
      (key.startsWith('"') && key.endsWith('"')) ||
      (key.startsWith("'") && key.endsWith("'"))
    ) {
      key = key.slice(1, -1);
    }
    return key.replace(/^bearer\s+/i, "").replace(/\s+/g, "");
  };

  const seen = new Set<string>();
  const candidates = [explicit, ...envNames.map((name) => process.env[name])];
  for (const candidate of candidates) {
    const key = clean(candidate);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    return key;
  }
  return null;
}

/** Canonical headers for a service call (no secrets are added implicitly). */
export function resolveHeaders(options: {
  service: ApiService;
  apiKey?: string | null;
  json?: boolean;
  extra?: Record<string, string>;
}): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.json) headers["Content-Type"] = "application/json";
  if (options.extra) Object.assign(headers, options.extra);
  if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;
  // OpenRouter attribution: app name only, never a credential.
  if (options.service === "openrouter") {
    headers["HTTP-Referer"] = "https://thearchiveapp.vercel.app";
    headers["X-Title"] = "The Archive";
  }
  return headers;
}

/**
 * One POST/GET with timeout, bounded retries and normalised errors.
 *
 * Retries only cover failures that can plausibly succeed again: a network
 * error, a timeout, HTTP 408/425/429 or a 5xx. Credential rejections (401/403)
 * and payment failures (402) fail immediately so callers can rotate keys
 * instead of burning the retry budget on the same dead credential.
 */
export async function requestJson<T = unknown>(
  options: RequestJsonOptions,
): Promise<RequestJsonResult<T>> {
  const {
    service,
    method = "POST",
    body,
    headers,
    apiKey,
    timeoutMs = 20_000,
    retries = DEFAULT_RETRIES,
    signal,
    noRetryStatuses = [401, 403, 402],
    raw = false,
  } = options;

  const url = options.url ?? resolveEndpoint(service);
  const attemptsAllowed = Math.max(1, retries + 1);
  let lastError: ApiHandlerError | null = null;

  for (let attempt = 1; attempt <= attemptsAllowed; attempt += 1) {
    if (signal?.aborted) {
      throw new ApiHandlerError({
        service,
        message: "The request was cancelled.",
        retryable: false,
        attempts: attempt,
      });
    }

    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal
      ? AbortSignal.any([signal, timeout])
      : timeout;

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          ...resolveHeaders({
            service,
            apiKey,
            json: body !== undefined,
            extra: headers,
          }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "follow",
        signal: combined,
      });
    } catch (error) {
      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      lastError = new ApiHandlerError({
        service,
        message: failureMessage(service, 0, "", timedOut),
        status: 0,
        retryable: true,
        attempts: attempt,
      });
      if (attempt >= attemptsAllowed) throw lastError;
      await sleep(RETRY_BASE_DELAY_MS * attempt);
      continue;
    }

    const text = await response.text().catch(() => "");

    if (!response.ok) {
      const retryable = isTransientStatus(response.status, noRetryStatuses);
      lastError = new ApiHandlerError({
        service,
        message: failureMessage(service, response.status, text, false),
        status: response.status,
        retryable,
        attempts: attempt,
      });
      if (!retryable || attempt >= attemptsAllowed) throw lastError;
      await sleep(RETRY_BASE_DELAY_MS * attempt);
      continue;
    }

    if (raw) {
      return {
        data: text as unknown as T,
        status: response.status,
        attempts: attempt,
        text,
        response,
      };
    }

    try {
      const data = (text.trim() ? JSON.parse(text) : null) as T;
      return {
        data,
        status: response.status,
        attempts: attempt,
        text,
        response,
      };
    } catch {
      throw new ApiHandlerError({
        service,
        message: `${endpointLabel(service)} returned an unreadable answer. Nothing was completed — try again.`,
        status: response.status,
        retryable: false,
        attempts: attempt,
      });
    }
  }

  throw (
    lastError ??
    new ApiHandlerError({
      service,
      message: `${endpointLabel(service)} could not be reached.`,
      retryable: true,
    })
  );
}

/**
 * Walk ordered route candidates until one succeeds.
 *
 * Used where a feature has a dedicated service plus a shared fallback (for
 * example a dedicated mailer URL with the committed deployment behind it).
 * Each candidate is a fully-resolved call; the first success wins.
 */
export async function fallbackRequestJson<T = unknown>(
  candidates: Array<Omit<RequestJsonOptions, "service"> & { service: ApiService }>,
): Promise<RequestJsonResult<T>> {
  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      return await requestJson<T>(candidate);
    } catch (error) {
      lastError = error;
      // A cancelled request must not silently continue to another provider.
      if (candidate.signal?.aborted) throw error;
    }
  }
  if (lastError instanceof Error) throw lastError;
  throw new ApiHandlerError({
    service: candidates[0]?.service ?? "openrouter",
    message: "No API route is configured for that request.",
    retryable: false,
  });
}
