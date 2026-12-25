/**
 * Cookie / marketing-consent preference (D7).
 *
 * The browser stores the visitor's choice locally and mirrors it into a
 * first-party cookie so server routes can honour the same decision when
 * needed. No optional advertising script is loaded until the choice is
 * explicitly "accepted".
 */

export const COOKIE_CONSENT_KEY = "cc-cookie-consent-v1";
export const COOKIE_CONSENT_COOKIE = "cc_marketing_consent";
export const COOKIE_CONSENT_EVENT = "cc-cookie-consent-change";
export const COOKIE_CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;

export type CookieConsentChoice = "accepted" | "rejected";

export function isCookieConsentChoice(value: unknown): value is CookieConsentChoice {
  return value === "accepted" || value === "rejected";
}

/** Read the stored choice; null means the visitor has not decided yet. */
export function getCookieConsent(): CookieConsentChoice | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(COOKIE_CONSENT_KEY);
    return isCookieConsentChoice(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** Persist the choice, mirror it to a cookie, and notify listeners. */
export function setCookieConsent(choice: CookieConsentChoice): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COOKIE_CONSENT_KEY, choice);
  } catch {
    /* storage unavailable (private mode / quota) — the choice still applies this page */
  }
  try {
    const secure = window.location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${COOKIE_CONSENT_COOKIE}=${choice}; path=/; max-age=${COOKIE_CONSENT_MAX_AGE_SECONDS}; samesite=lax${secure}`;
  } catch {
    /* cookie unavailable — the local preference still gates the pixel */
  }
  window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_EVENT, { detail: choice }));
}

/** Subscribe to consent changes (same tab + other tabs). */
export function subscribeCookieConsent(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key === COOKIE_CONSENT_KEY) listener();
  };
  window.addEventListener(COOKIE_CONSENT_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(COOKIE_CONSENT_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** True only when the visitor has explicitly accepted marketing cookies. */
export function hasMarketingConsent(): boolean {
  return getCookieConsent() === "accepted";
}
