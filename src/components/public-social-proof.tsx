"use client";

import { useEffect, useState } from "react";
import { Trophy } from "lucide-react";

/**
 * F7-c — public social proof on the sign-up page. Reads the dedicated
 * projection endpoint (active AND opted-in rows only) and renders the
 * three-field announcements. No timestamp, no agent id, no free text.
 */
export default function PublicSocialProof() {
  const [items, setItems] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/public/social-proof")
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!active || !body) return;
        const raw: unknown = body?.data?.items;
        if (!Array.isArray(raw)) return;
        const lines = raw
          .map((row) =>
            row && typeof row === "object" && typeof (row as { announcement?: unknown }).announcement === "string"
              ? (row as { announcement: string }).announcement
              : "",
          )
          .filter(Boolean);
        setItems(lines);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (items.length === 0) return null;

  return (
    <section className="auth-social-proof" aria-label="Recent agent wins">
      <p className="auth-social-proof__eyebrow">
        <Trophy size={14} aria-hidden />
        Recent wins
      </p>
      <ul className="auth-social-proof__list" role="list">
        {items.map((line, index) => (
          <li key={`${index}-${line}`} className="auth-social-proof__item">
            {line}
          </li>
        ))}
      </ul>
    </section>
  );
}
