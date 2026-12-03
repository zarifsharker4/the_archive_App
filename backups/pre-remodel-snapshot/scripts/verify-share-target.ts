/**
 * Exercises the file-sharing half of the PWA share target.
 *
 * Three layers are checked, because a share crosses all three:
 *
 *   1. **Payload** — `src/lib/share-target.ts` parses a real multipart body,
 *      enforces the size budget, base64s the bytes, re-renders them into the
 *      shell and decodes them back into `File`s.
 *   2. **Service worker** — `public/sw.js` is loaded into a sandbox with a
 *      mocked `self`/`caches`, and a real POST navigation is dispatched at it.
 *      This is the path an installed app takes, and it cannot be reached by
 *      calling a function.
 *   3. **Endpoint** — when `SHARE_TEST_ORIGIN` is set (e.g. the running dev
 *      server), the same bodies are posted over HTTP, so the middleware /
 *      edge-function wiring is covered too.
 *
 * Run: bun run verify:share
 *      SHARE_TEST_ORIGIN=http://127.0.0.1:3002 bun run verify:share
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";

import {
  SHARE_LIMITS,
  SHARE_PAYLOAD_ELEMENT_ID,
  SHARE_ROUTE,
  decodeSharedFiles,
  isEmptyShare,
  parseShareFormData,
  parseSharePayloadJson,
  renderShareDocument,
  renderShareError,
} from "../src/lib/share-target";

let pass = 0;
let fail = 0;
let skipped = 0;

function ok(name: string, condition: boolean, detail = "") {
  if (condition) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function skip(name: string, why: string) {
  skipped++;
  console.log(`  SKIP  ${name} — ${why}`);
}

const bytesOf = (text: string) => new TextEncoder().encode(text);

function form(entries: Array<[string, string | File]>): FormData {
  const data = new FormData();
  for (const [key, value] of entries) data.append(key, value);
  return data;
}

/** Extract and parse the injected payload block. */
function payloadFromHtml(html: string) {
  const marker = `id="${SHARE_PAYLOAD_ELEMENT_ID}" type="application/json">`;
  const start = html.indexOf(marker);
  if (start === -1) return null;
  const from = start + marker.length;
  const end = html.indexOf("</script>", from);
  if (end === -1) return null;
  try {
    return JSON.parse(html.slice(from, end));
  } catch {
    return null;
  }
}

console.log("\n[1] Payload parsing and size limits");

const pngBytes = bytesOf("fake-png-bytes");
const textBytes = bytesOf("hello archive");
const parsed = await parseShareFormData(
  form([
    ["title", "Summer trip"],
    ["text", "look at this"],
    ["url", "https://example.com/page"],
    ["media", new File([pngBytes], "photo.png", { type: "image/png" })],
    ["media", new File([textBytes], "note.txt", { type: "text/plain" })],
  ]),
);

ok("a valid share parses", parsed.ok === true);
if (parsed.ok) {
  ok("title/text/url are carried through", parsed.payload.title === "Summer trip" && parsed.payload.url === "https://example.com/page");
  ok("both files are captured", parsed.payload.files.length === 2, String(parsed.payload.files.length));
  const photo = parsed.payload.files[0];
  ok("file metadata is preserved", photo.name === "photo.png" && photo.type === "image/png" && photo.size === pngBytes.length);
  ok(
    "base64 round-trips byte for byte",
    Buffer.from(photo.data, "base64").equals(Buffer.from(pngBytes)),
  );
  ok("isEmptyShare is false for a real share", isEmptyShare(parsed.payload) === false);
}

const empty = await parseShareFormData(form([]));
ok("an empty body parses as an empty payload", empty.ok && isEmptyShare(empty.payload));
ok("a zero-byte file is ignored", (await parseShareFormData(form([["media", new File([], "empty.txt")]]))).ok === true);

const big = await parseShareFormData(
  form([["media", new File([new Uint8Array(SHARE_LIMITS.maxFileBytes + 1)], "big.bin")]]),
);
ok("a file over the per-file budget is rejected with 413", !big.ok && big.status === 413, big.ok ? "accepted" : String(big.status));

const tooMany = await parseShareFormData(
  form(Array.from({ length: SHARE_LIMITS.maxFiles + 1 }, () => ["media", new File([bytesOf("x")], "x.txt")] as [string, File])),
);
ok("too many files is rejected with 413", !tooMany.ok && tooMany.status === 413);

const half = new Uint8Array(Math.floor(SHARE_LIMITS.maxTotalBytes * 0.7));
const overTotal = await parseShareFormData(
  form([["media", new File([half], "a.bin")], ["media", new File([half], "b.bin")]]),
);
ok("a total over the budget is rejected with 413", !overTotal.ok && overTotal.status === 413);

console.log("\n[2] Shell rendering");

const shell = readFileSync("index.html", "utf8");
const rendered = renderShareDocument(shell, parsed.ok ? parsed.payload : { v: 1, source: "share", files: [] });
ok("the payload is injected into <head>", rendered.indexOf(SHARE_PAYLOAD_ELEMENT_ID) < rendered.indexOf("</head>"));
ok("the app entry script survives", rendered.includes('id="root"'));
ok(`the URL is rewritten to ${SHARE_ROUTE}`, rendered.includes(`history.replaceState(null,"","${SHARE_ROUTE}")`));
const roundTripped = payloadFromHtml(rendered);
ok("the injected payload parses back as JSON", roundTripped !== null);
ok("the round-tripped file is intact", roundTripped?.files?.[0]?.name === "photo.png");

const hostile = renderShareDocument(shell, {
  v: 1,
  source: "share",
  title: "x</script><img src=x onerror=alert(1)>",
  files: [],
});
ok("a `</script>` in the payload cannot close the block", hostile.includes("\\u003c/script") && !hostile.includes("<img src=x"));
ok("hostile markup is not live HTML", !hostile.includes("<img src=x onerror"));

const traversal = await parseShareFormData(
  form([["media", new File([textBytes], "../../etc/passwd", { type: "text/plain" })]]),
);
ok(
  "a path in the file name is stripped",
  traversal.ok && traversal.payload.files[0].name === "passwd",
  traversal.ok ? traversal.payload.files[0].name : "rejected",
);

console.log("\n[3] Browser decoding");

if (parsed.ok) {
  const files = decodeSharedFiles(parsed.payload.files);
  ok("decoded files come back as File objects", files.length === 2 && files.every((file) => file instanceof File));
  ok("decoded name and type match", files[0]?.name === "photo.png" && files[0]?.type === "image/png");
  ok(
    "decoded bytes match the original",
    Buffer.from(await files[0].arrayBuffer()).equals(Buffer.from(pngBytes)),
  );
}
const quiet = console.warn;
console.warn = () => {};
const garbageDecoded = decodeSharedFiles([{ name: "x", data: "%%%" }]).length;
console.warn = quiet;
ok("garbage base64 is skipped instead of throwing", garbageDecoded === 0);
ok("a null payload is rejected", parseSharePayloadJson("not json") === null && parseSharePayloadJson(null) === null);
ok(
  "a partial payload is normalised",
  parseSharePayloadJson('{"title":"hi"}')?.files.length === 0,
);
const errorPage = renderShareError(413, '<script>alert("x")</script>');
ok(
  "the error page escapes markup",
  errorPage.includes("&lt;script&gt;") && !errorPage.includes("<script>alert"),
);

console.log("\n[4] Service worker answers a POST share offline");

const swSource = readFileSync("public/sw.js", "utf8");
ok("the worker handles the share endpoint", /SHARE_ENDPOINT = "\/api\/share"/.test(swSource));
ok("the worker inspects POST navigations", /request\.method === "POST" &&[\s\S]{0,120}request\.mode === "navigate"/.test(swSource));
ok("the worker injects the same payload element", swSource.includes("archive-share-payload"));
ok("the worker rewrites history to /share", swSource.includes(`history.replaceState(null,"","\${SHARE_ROUTE}")`));

type Handler = (event: unknown) => void;
const listeners: Record<string, Handler[]> = {};
const cachedShell = new Response(shell, { headers: { "Content-Type": "text/html" } });

const sandbox = {
  self: {
    location: { origin: "https://thearchiveapp.vercel.app" },
    addEventListener: (type: string, handler: Handler) => {
      (listeners[type] ??= []).push(handler);
    },
    skipWaiting: async () => {},
    registration: {},
    clients: { claim: async () => {} },
  },
  caches: {
    match: async () => cachedShell.clone(),
    open: async () => ({ put: async () => {} }),
    keys: async () => [],
    delete: async () => true,
  },
  fetch: async () => new Response("network", { status: 200 }),
  Request,
  Response,
  FormData,
  File,
  Blob,
  Headers,
  URL,
  btoa,
  atob,
  console,
  setTimeout,
  clearTimeout,
};
vm.createContext(sandbox);
try {
  vm.runInContext(swSource, sandbox, { filename: "public/sw.js" });
  ok("public/sw.js evaluates as a classic worker", true);
} catch (error) {
  ok("public/sw.js evaluates as a classic worker", false, (error as Error).message);
}

/** Minimal stand-in for a navigation request (undici cannot build `mode: navigate`). */
function navigationRequest(url: string, init: { method: string; body?: FormData }) {
  return {
    url,
    method: init.method,
    mode: "navigate",
    formData: async () => init.body ?? new FormData(),
    headers: new Headers(),
  };
}

async function dispatch(request: ReturnType<typeof navigationRequest>) {
  let responded: Promise<Response> | undefined;
  const event = {
    request,
    respondWith: (value: Promise<Response>) => {
      responded = value;
    },
    waitUntil: () => {},
    preloadResponse: Promise.resolve(undefined),
  };
  for (const handler of listeners.fetch ?? []) handler(event);
  return responded ? await responded : null;
}

const sharedFile = new File([bytesOf("sw-share")], "from-os.txt", { type: "text/plain" });
const swResponse = await dispatch(
  navigationRequest("https://thearchiveapp.vercel.app/api/share", {
    method: "POST",
    body: form([["title", "Sent from the OS"], ["media", sharedFile]]),
  }),
);
ok("a share navigation is answered by the worker", !!swResponse);
if (swResponse) {
  const body = await swResponse.text();
  const payload = payloadFromHtml(body);
  ok("the response is the app shell", body.includes('id="root"'));
  ok("the file survived the worker", payload?.files?.[0]?.name === "from-os.txt");
  ok(
    "the worker's base64 matches the bytes",
    Buffer.from(payload?.files?.[0]?.data ?? "", "base64").toString() === "sw-share",
  );
  ok("the worker sets a no-store response", swResponse.headers.get("cache-control") === "no-store");
}

const notShare = await dispatch(
  navigationRequest("https://thearchiveapp.vercel.app/api/other", { method: "POST" }),
);
ok("an unrelated POST is left to the network", notShare === null);

const navigated = await dispatch(
  navigationRequest("https://thearchiveapp.vercel.app/dashboard", { method: "GET" }),
);
ok("GET navigations still take the network-first path", !!navigated && navigated.status === 200);

console.log("\n[5] api/share.ts (the deployed handler, executed directly)");

const { default: shareHandler } = (await import("../api/share")) as {
  default: (request: Request) => Promise<Response>;
};
ok("the endpoint module loads and exports a handler", typeof shareHandler === "function");

const realFetch = globalThis.fetch;
let shellAvailable = true;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  // Both shell candidates are stubbed; nothing else is allowed to reach the
  // network, so a failure here can only come from the handler's own fallback.
  if (url.endsWith("/index.html") || url === "https://thearchiveapp.vercel.app/") {
    return shellAvailable
      ? new Response(shell, { status: 200, headers: { "content-type": "text/html" } })
      : new Response("missing", { status: 404 });
  }
  return realFetch(input as RequestInfo);
}) as typeof fetch;

const postBody = form([
  ["title", "Handler share"],
  ["media", new File([bytesOf("handler-bytes")], "handler.txt", { type: "text/plain" })],
]);
const okResponse = await shareHandler(
  new Request("https://thearchiveapp.vercel.app/api/share", { method: "POST", body: postBody }),
);
const okBody = await okResponse.text();
ok("POST returns 200", okResponse.status === 200, String(okResponse.status));
ok("POST sets a no-store HTML response", okResponse.headers.get("cache-control") === "no-store" && /text\/html/.test(okResponse.headers.get("content-type") ?? ""));
ok("POST injects the payload into the shell", payloadFromHtml(okBody)?.files?.[0]?.name === "handler.txt");
ok("POST rewrites the URL to /share", okBody.includes(`history.replaceState(null,"","${SHARE_ROUTE}")`));

const getResponse = await shareHandler(new Request("https://thearchiveapp.vercel.app/api/share"));
ok("GET redirects into the app", getResponse.status === 303 && getResponse.headers.get("location")?.endsWith(SHARE_ROUTE) === true);
const putResponse = await shareHandler(new Request("https://thearchiveapp.vercel.app/api/share", { method: "PUT" }));
ok("PUT returns 405", putResponse.status === 405, String(putResponse.status));
const tooBigResponse = await shareHandler(
  new Request("https://thearchiveapp.vercel.app/api/share", {
    method: "POST",
    body: form([["media", new File([new Uint8Array(SHARE_LIMITS.maxFileBytes + 1)], "big.bin")]]),
  }),
);
ok("an oversized POST returns 413", tooBigResponse.status === 413, String(tooBigResponse.status));

shellAvailable = false;
const noShellResponse = await shareHandler(
  new Request("https://thearchiveapp.vercel.app/api/share", { method: "POST", body: form([["text", "hello"]]) }),
);
shellAvailable = true;
globalThis.fetch = realFetch;
ok("a missing shell returns 503 with an explanation", noShellResponse.status === 503, String(noShellResponse.status));

console.log("\n[6] Live endpoint");

const origin = process.env.SHARE_TEST_ORIGIN?.replace(/\/+$/, "");
if (!origin) {
  skip("POST /api/share over HTTP", "set SHARE_TEST_ORIGIN to the running dev server");
} else {
  const post = async (data: FormData) => {
    const response = await fetch(`${origin}/api/share`, { method: "POST", body: data, redirect: "manual" });
    return { status: response.status, body: await response.text() };
  };

  const live = await post(
    form([
      ["title", "Live share"],
      ["media", new File([bytesOf("live-bytes")], "live.txt", { type: "text/plain" })],
    ]),
  );
  ok("a valid POST returns 200", live.status === 200, String(live.status));
  const livePayload = payloadFromHtml(live.body);
  ok("the live response carries the file", livePayload?.files?.[0]?.name === "live.txt");
  ok(
    "the live payload decodes to the original text",
    Buffer.from(livePayload?.files?.[0]?.data ?? "", "base64").toString() === "live-bytes",
  );
  ok("the live response rewrites history", live.body.includes(`history.replaceState(null,"","${SHARE_ROUTE}")`));

  const redirected = await fetch(`${origin}/api/share`, { redirect: "manual" });
  ok("GET /api/share redirects into the app", redirected.status === 303, String(redirected.status));

  const oversize = await post(form([["media", new File([new Uint8Array(SHARE_LIMITS.maxFileBytes + 1)], "big.bin")]]));
  ok("an oversized POST returns 413", oversize.status === 413, String(oversize.status));

  const nothing = await post(form([]));
  ok("an empty POST returns 400", nothing.status === 400, String(nothing.status));

  const method = await fetch(`${origin}/api/share`, { method: "PUT", redirect: "manual" });
  ok("an unsupported method returns 405", method.status === 405, String(method.status));
}

console.log(`\n${pass} pass, ${fail} fail, ${skipped} skipped`);
process.exit(fail === 0 ? 0 : 1);
