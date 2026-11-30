/**
 * In-app browsers (Pinterest, Facebook, Instagram, Android WebViews) block
 * pop-ups, clipboard access and installs that normal browsers allow.
 */
export function isInAppBrowser(userAgent?: string) {
  const ua = userAgent ?? (typeof navigator === "undefined" ? "" : navigator.userAgent);
  return /Pinterest|FBAN|FBAV|Instagram|Line\/|Snapchat|; wv\)/i.test(ua);
}
