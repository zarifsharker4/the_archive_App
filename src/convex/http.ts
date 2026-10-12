import { httpRouter } from "convex/server";
import { streamAi, streamPreflight } from "./aiStudio";
import { auth } from "./auth";

const http = httpRouter();

auth.addHttpRoutes(http);

/**
 * AI Studio streaming endpoint (Server-Sent Events).
 *
 * Registered here rather than as a Convex action because only HTTP actions can
 * return a `ReadableStream` body — that is what lets Cerebro Studio render
 * tokens as they are generated instead of waiting for the whole reply.
 */
http.route({
  path: "/ai/stream",
  method: "OPTIONS",
  handler: streamPreflight,
});

http.route({
  path: "/ai/stream",
  method: "POST",
  handler: streamAi,
});

export default http;
