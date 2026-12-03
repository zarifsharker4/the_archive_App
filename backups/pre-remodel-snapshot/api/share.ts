/**
 * `POST /api/share` — the Web Share Target endpoint.
 *
 * A share target that carries files must be a POST with `multipart/form-data`
 * (`share_target.params.files` does not exist for GET), and the site itself is
 * a static Vite build, so this function is the only place a body can be read.
 * It runs on Vercel's Edge runtime, which gives it the Web-standard `Request`,
 * `FormData` and `Response` that `parseShareFormData` needs.
 *
 * What it returns is the app shell with the files embedded as base64 JSON, not
 * a redirect: the payload has to reach the client somehow, and there is no
 * database to stage it in. The shell's own script then rewrites the URL to
 * `/share`, where the composer picks the files up.
 *
 * The installed app does not normally reach this function — `public/sw.js`
 * answers the same POST locally, with a much larger file budget. This is the
 * cold-start / first-share path, and it is capped at the platform's 4.5 MB
 * body limit.
 */
import {
  SHARE_ROUTE,
  formatBytes,
  isEmptyShare,
  parseShareFormData,
  renderShareDocument,
  renderShareError,
  SHARE_LIMITS,
} from "../src/lib/share-target";

export const config = { runtime: "edge" };

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
} as const;

function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: HTML_HEADERS });
}

/** Read the built shell. `/index.html` is a static asset, so this cannot recurse. */
async function readShell(origin: string): Promise<string | null> {
  for (const path of ["/index.html", "/"]) {
    try {
      const response = await fetch(new URL(path, origin), {
        headers: { accept: "text/html" },
        cache: "no-store",
      });
      if (!response.ok) continue;
      const body = await response.text();
      if (body.includes("<body")) return body;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

export default async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "GET" || request.method === "HEAD") {
    // A human (or a crawler) opened the endpoint directly: send them into the
    // app rather than showing a 405.
    return Response.redirect(new URL(SHARE_ROUTE, url.origin).href, 303);
  }

  if (request.method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD, POST", "Cache-Control": "no-store" },
    });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return html(
      renderShareError(400, "The share arrived without a readable body. Try sharing again."),
      400,
    );
  }

  const outcome = await parseShareFormData(form);
  if (!outcome.ok) {
    return html(renderShareError(outcome.status, outcome.message), outcome.status);
  }

  if (isEmptyShare(outcome.payload)) {
    return html(
      renderShareError(400, "There was nothing in that share — attach a file, a link or some text."),
      400,
    );
  }

  const shell = await readShell(url.origin);
  if (!shell) {
    return html(
      renderShareError(
        503,
        `The app shell could not be loaded, so the share was not opened. Shares sent from the installed app are handled offline and are limited to ${formatBytes(SHARE_LIMITS.maxTotalBytes)} here.`,
      ),
      503,
    );
  }

  return html(renderShareDocument(shell, outcome.payload));
}
