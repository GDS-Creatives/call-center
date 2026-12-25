"use client";

import { useEffect, useState } from "react";
import Script from "next/script";

const PIXEL_ID = (process.env.NEXT_PUBLIC_META_PIXEL_ID ?? "").trim();
const PIXEL_ENABLED = ["true", "1"].includes(
  (process.env.NEXT_PUBLIC_META_PIXEL_ENABLED ?? "").trim().toLowerCase(),
);

/**
 * Meta Pixel base code — public/auth funnel pages only (never the dashboard).
 * Injects the browser pixel only after the public auth-state check confirms
 * the visitor is signed out, so signed-in operators are not tracked.
 *
 * Requires BOTH the build-time kill switch (NEXT_PUBLIC_META_PIXEL_ENABLED =
 * true/1) and a numeric Pixel ID, mirroring the server-side META_PIXEL_ENABLED
 * flag so turning the integration off leaves zero browser traffic too.
 */
export default function MetaPixel({ skipAuthCheck = false }: { skipAuthCheck?: boolean }) {
  const [allowed, setAllowed] = useState(false);
  const validId = PIXEL_ENABLED && /^\d+$/.test(PIXEL_ID);

  useEffect(() => {
    if (!validId) return;
    if (skipAuthCheck) {
      setAllowed(true);
      return;
    }
    let cancelled = false;
    fetch("/api/v1/public/auth-state", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { data?: { signed_in?: boolean } } | null) => {
        if (!cancelled && body?.data?.signed_in === false) setAllowed(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [validId, skipAuthCheck]);

  if (!allowed || !validId) return null;

  const snippet = `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${PIXEL_ID}');fbq('track','PageView');`;

  return (
    <Script
      id="meta-pixel-base"
      strategy="afterInteractive"
      dangerouslySetInnerHTML={{ __html: snippet }}
    />
  );
}
