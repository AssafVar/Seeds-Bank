/* eslint-env serviceworker */
// Seeds-Bank service worker. Static shell only (see sw/shellRoutes.js).
// Deliberately absent: runtime caching rules, clientsClaim, automatic
// skipWaiting, importScripts. A new version waits until the person taps
// Reload in the app. Kill switch: client/public/service-worker.kill.js.txt.
import { createHandlerBoundToURL, matchPrecache, precacheAndRoute, cleanupOutdatedCaches } from "workbox-precaching";
import { Route, registerRoute } from "workbox-routing";
import { EXTRA_PRECACHE } from "./sw/precacheRevisions";
import {
  OFFLINE_URL,
  SHELL_URL,
  createNavigationHandler,
  isShellNavigation,
  isSkipWaitingMessage,
} from "./sw/shellRoutes";

// The build replaces the literal self.__WB_MANIFEST with the list of built files.
precacheAndRoute([...self.__WB_MANIFEST, ...EXTRA_PRECACHE]);
cleanupOutdatedCaches();

registerRoute(
  new Route(
    ({ request, url }) => isShellNavigation(request, url, self.location.origin),
    createNavigationHandler({
      shell: createHandlerBoundToURL(SHELL_URL),
      offline: () => matchPrecache(OFFLINE_URL),
    })
  )
);

self.addEventListener("message", (event) => {
  if (isSkipWaitingMessage(event.data)) self.skipWaiting();
});
