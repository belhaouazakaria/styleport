/**
 * Hands the user's source text from one translator page to the next, so a
 * "same text, different style" click does not make them retype it. The text
 * lives only in this tab's sessionStorage and is consumed exactly once.
 */
const CARRY_KEY = "saytwist:carry-text";
const MAX_CARRY_CHARS = 2000;

export function storeCarryText(text: string) {
  try {
    const value = text.trim().slice(0, MAX_CARRY_CHARS);
    if (!value) return;
    window.sessionStorage.setItem(CARRY_KEY, value);
  } catch {
    // Storage can be blocked; the next page simply opens empty.
  }
}

export function takeCarryText(): string {
  try {
    const value = window.sessionStorage.getItem(CARRY_KEY) || "";
    window.sessionStorage.removeItem(CARRY_KEY);
    return value.trim().slice(0, MAX_CARRY_CHARS);
  } catch {
    return "";
  }
}
