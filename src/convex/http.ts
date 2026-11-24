import { httpRouter } from "convex/server";
import { streamAi, streamPreflight } from "./aiStudio";
import { gameMove, gameMovePreflight } from "./game404";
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

/**
 * 404 Game opponent endpoint.
 *
 * The 404 page is public, so this route is anonymous on purpose: it spends the
 * 404 Game key (or the System-Wide fallback) and never returns a credential.
 * The board is validated server-side and the local tactician answers when the
 * provider does not.
 */
http.route({
  path: "/ai/game-404",
  method: "OPTIONS",
  handler: gameMovePreflight,
});

http.route({
  path: "/ai/game-404",
  method: "POST",
  handler: gameMove,
});

export default http;
