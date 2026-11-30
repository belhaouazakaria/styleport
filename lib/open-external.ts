import { isInAppBrowser } from "@/lib/in-app-browser";

/**
 * Opens an external page. Pop-ups are silently dropped in in-app browsers, so
 * there the page is opened in the same tab; elsewhere a new tab is used, with
 * a same-tab fallback if the browser blocked it.
 */
export function openExternal(url: string) {
  if (isInAppBrowser()) {
    window.location.assign(url);
    return;
  }
  const opened = window.open(url, "_blank");
  if (opened) {
    try {
      opened.opener = null;
    } catch {
      // Cross-origin windows may refuse; the window is still isolated enough.
    }
    return;
  }
  window.location.assign(url);
}
