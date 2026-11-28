// Validates a "return to" location left in router state by RequireAuth. Only an
// in-app path under /app is ever accepted; the result is meant for the router's
// navigate()/<Navigate>, never for window.location. Anything else returns null.
export function safeAppPath(from) {
  let raw = null;
  if (typeof from === "string") {
    raw = from;
  } else if (from && typeof from === "object" && typeof from.pathname === "string") {
    raw = from.pathname + (typeof from.search === "string" ? from.search : "") + (typeof from.hash === "string" ? from.hash : "");
  }
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return null;
  // Backslashes and control characters are normalised by URL parsers in ways
  // that can turn "/\evil.com" or "/\t/evil.com" into a protocol-relative URL.
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || raw[i] === "\\") return null;
  }
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    if (url.pathname !== "/app" && !url.pathname.startsWith("/app/")) return null;
    return url.pathname + url.search + url.hash;
  } catch (e) {
    return null;
  }
}

export const DEFAULT_APP_PATH = "/app";
