"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  getCookieConsent,
  setCookieConsent,
  subscribeCookieConsent,
  type CookieConsentChoice,
} from "@/lib/cookie-consent";

/**
 * D7 — cookie consent banner for public/auth pages where the Meta Pixel is
 * available. Essential cookies (session, security, device id) are always on;
 * optional advertising measurement is loaded only after an explicit Accept.
 */
export default function CookieConsentBanner() {
  const [choice, setChoice] = useState<CookieConsentChoice | "loading" | "pending">("loading");

  useEffect(() => {
    const sync = () => setChoice(getCookieConsent() ?? "pending");
    sync();
    return subscribeCookieConsent(sync);
  }, []);

  if (choice !== "pending") return null;

  function decide(next: CookieConsentChoice) {
    setCookieConsent(next);
    setChoice(next);
  }

  return (
    <section className="cookie-banner" role="region" aria-label="Cookie consent">
      <div className="cookie-banner__text">
        <strong className="cookie-banner__title">Cookies on Coverage Calls</strong>
        <p>
          We use essential cookies to run the site and, with your permission, advertising
          measurement cookies (Meta Pixel) to understand how visitors find us. Read our{" "}
          <Link href="/privacy" className="cookie-banner__link">
            Privacy Policy
          </Link>
          .
        </p>
      </div>
      <div className="cookie-banner__actions">
        <button
          type="button"
          className="cookie-banner__btn cookie-banner__btn--ghost"
          onClick={() => decide("rejected")}
        >
          Reject non-essential
        </button>
        <button
          type="button"
          className="cookie-banner__btn cookie-banner__btn--primary"
          onClick={() => decide("accepted")}
        >
          Accept
        </button>
      </div>
    </section>
  );
}
