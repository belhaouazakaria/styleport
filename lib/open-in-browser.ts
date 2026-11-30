/** Query flag that tells the real browser to show the add-to-home-screen guide on arrival. */
export const ADD_TO_HOME_PARAM = "add";
export const ADD_TO_HOME_VALUE = "home";

/**
 * Builds a link that hands the current page from an in-app browser to the
 * phone's real browser (Safari on iPhone, Chrome on Android). Returns null
 * where no such hand-off exists.
 */
export function buildOpenInBrowserUrl(href: string, userAgent: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  url.searchParams.set(ADD_TO_HOME_PARAM, ADD_TO_HOME_VALUE);
  url.hash = "";
  const https = url.toString();
  if (/iPhone|iPad|iPod/.test(userAgent)) {
    return `x-safari-${https}`;
  }
  if (/Android/i.test(userAgent)) {
    const rest = https.slice("https://".length);
    return `intent://${rest}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(https)};end`;
  }
  return null;
}
