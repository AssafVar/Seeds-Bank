// Pure decisions for the service worker, kept out of service-worker.js so Jest
// can test them. The worker only ever answers same-origin GET page navigations
// with the cached app shell. It never touches /api, cross-origin requests
// (presigned photos, map tiles, weather, YouTube) or anything that is not a GET.

// Paths that never get the shell: the API, and anything with a file extension
// (a missing asset must be a real 404, not the React app).
export const NAVIGATION_DENYLIST = [/^\/api(\/|$)/, /\/[^/?]+\.[^/]+$/];

export const SHELL_URL = "/index.html";
export const OFFLINE_URL = "/offline.html";

export function isShellNavigation(request, url, origin) {
  if (!request || !url) return false;
  if (request.mode !== "navigate" || request.method !== "GET") return false;
  if (url.origin !== origin) return false;
  const path = url.pathname;
  return !NAVIGATION_DENYLIST.some((pattern) => pattern.test(path));
}

// The only message a page may send the worker.
export function isSkipWaitingMessage(data) {
  return Boolean(data) && typeof data === "object" && data.type === "SKIP_WAITING" && Object.keys(data).length === 1;
}

// Shell first; if that cannot answer, the static offline page; if even that is
// missing, a plain network error (the browser's own page).
export function createNavigationHandler({ shell, offline, fallbackResponse = () => Response.error() }) {
  return async (params) => {
    try {
      const response = await shell(params);
      if (response) return response;
    } catch (e) {
      // fall through to the offline page
    }
    try {
      const page = await offline();
      if (page) return page;
    } catch (e) {
      // fall through
    }
    return fallbackResponse();
  };
}
