"use client";

import { Suspense, useEffect, useId, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import styles from "./verify-phone.module.css";

interface VerificationStatus {
  verified: boolean;
  phoneE164: string | null;
  verifiedAt: string | null;
  sendsRemaining: number;
  attemptsRemaining: number;
}

interface ApiBody<T> {
  success?: boolean;
  message?: string;
  data?: T;
  errors?: string[];
}

function safeDestination(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/dashboard";
  return value;
}

function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${remainder.toString().padStart(2, "0")}`;
}

function VerifyPhoneContent() {
  const searchParams = useSearchParams();
  const destination = useMemo(
    () => safeDestination(searchParams.get("next")),
    [searchParams],
  );
  const [phone, setPhone] = useState("");
  const [editingPhone, setEditingPhone] = useState(true);
  const [code, setCode] = useState("");
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [expirySeconds, setExpirySeconds] = useState(0);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [error, setError] = useState("");
  const [errorTarget, setErrorTarget] = useState<"phone" | "code">("code");
  const [verified, setVerified] = useState(false);
  const errorId = useId();
  const hintId = useId();
  const phoneHintId = useId();

  useEffect(() => {
    let active = true;
    async function loadStatus() {
      try {
        const response = await fetch("/api/v1/auth/phone/status", { cache: "no-store" });
        const body = (await response.json().catch(() => ({}))) as ApiBody<VerificationStatus>;
        if (!active) return;
        if (!response.ok || !body.data) {
          setError("Phone verification is temporarily unavailable. Please try again.");
          setErrorTarget("phone");
          return;
        }
        if (body.data.phoneE164) {
          setPhone(body.data.phoneE164);
          setEditingPhone(false);
        }
        if (body.data.verified) {
          setVerified(true);
          window.location.replace(destination);
        }
      } catch {
        if (active) {
          setError("Phone verification is temporarily unavailable. Please try again.");
          setErrorTarget("phone");
        }
      } finally {
        if (active) setLoadingStatus(false);
      }
    }
    void loadStatus();
    return () => {
      active = false;
    };
  }, [destination]);

  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000));
      setExpirySeconds(remaining);
      setResendSeconds((current) => Math.max(0, current - 1));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  async function sendCode() {
    setError("");
    setErrorTarget("phone");
    setSending(true);
    try {
      const response = await fetch("/api/v1/auth/phone/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const body = (await response.json().catch(() => ({}))) as ApiBody<{
        sent: boolean;
        expiresAt: string;
        sendsRemaining: number;
        retryAfterSeconds: number;
      }>;
      if (!response.ok || !body.data?.sent) {
        setError(body.message ?? "We could not send a verification code.");
        return;
      }
      setExpiresAt(body.data.expiresAt);
      setResendSeconds(60);
      setEditingPhone(false);
      setCode("");
    } catch {
      setError("We could not reach the verification service. Please try again.");
    } finally {
      setSending(false);
    }
  }

  async function verifyCode(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setErrorTarget("code");
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the six-digit code.");
      return;
    }
    setVerifying(true);
    try {
      const response = await fetch("/api/v1/auth/phone/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const body = (await response.json().catch(() => ({}))) as ApiBody<{ verified: boolean }>;
      if (!response.ok || !body.data?.verified) {
        setError(body.message ?? "That code is not correct");
        return;
      }
      setVerified(true);
      window.setTimeout(() => window.location.replace(destination), 500);
    } catch {
      setError("We could not reach the verification service. Please try again.");
    } finally {
      setVerifying(false);
    }
  }

  function changePhone() {
    setEditingPhone(true);
    setExpiresAt(null);
    setResendSeconds(0);
    setExpirySeconds(0);
    setCode("");
    setError("");
  }

  if (verified) {
    return (
      <>
        <div className="auth-card__head">
          <p className="auth-card__eyebrow">Verified — 04</p>
          <h1 className="auth-card__title">Phone verified</h1>
          <p className="auth-card__subtitle">Your mobile number is confirmed. Continuing to your dashboard.</p>
        </div>
        <div className={`auth-success ${styles.successPanel}`} role="status" aria-live="polite">
          <p className={styles.successTitle}>Verification complete</p>
          <button className="btn btn-primary" type="button" onClick={() => window.location.replace(destination)}>
            Continue to dashboard
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="auth-card__head">
        <p className="auth-card__eyebrow">Secure access — 04</p>
        <h1 className="auth-card__title">Verify your phone</h1>
        <p className="auth-card__subtitle">
          We will text a six-digit code to confirm your mobile number. The code expires in 10 minutes.
        </p>
      </div>

      {error && (
        <div id={errorId} className="auth-error" role="alert" aria-live="assertive">
          {error}
        </div>
      )}

      <section className={styles.phonePanel} aria-label="Phone verification code">
        {editingPhone ? (
          <div className={styles.field}>
            <label className="form-label auth-label" htmlFor="phone">Mobile number</label>
            <input
              id="phone"
              name="phone"
              className="input"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="(555) 123-4567"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              aria-invalid={errorTarget === "phone" && Boolean(error) ? true : undefined}
              aria-describedby={errorTarget === "phone" && error ? errorId : phoneHintId}
              disabled={loadingStatus || sending}
            />
            <p id={phoneHintId} className="auth-hint">US and Canada mobile numbers only.</p>
            <button
              className="btn btn-primary"
              type="button"
              onClick={sendCode}
              disabled={loadingStatus || sending || phone.trim().length === 0}
              aria-busy={sending}
            >
              {sending ? "Sending code…" : "Send code"}
            </button>
          </div>
        ) : (
          <div className={styles.metaRow}>
            <p className="auth-hint">Code sent to {phone}</p>
            <button className={styles.changeButton} type="button" onClick={changePhone}>
              Change phone number
            </button>
          </div>
        )}

        {!editingPhone && (
          <form className={`auth-form ${styles.codeField}`} onSubmit={verifyCode} noValidate>
            <label className="form-label auth-label" htmlFor="phone-code">Six-digit code</label>
            <input
              id="phone-code"
              name="code"
              className={`input ${styles.codeInput}`}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              aria-invalid={errorTarget === "code" && Boolean(error) ? true : undefined}
              aria-describedby={errorTarget === "code" && error ? errorId : hintId}
              autoFocus
            />
            <p id={hintId} className="auth-hint">Enter the code exactly as it appears in the text message.</p>
            <p className={styles.countdown} aria-live="polite" aria-atomic="true">
              {resendSeconds > 0
                ? `Resend available in ${formatCountdown(resendSeconds)}`
                : "You can request another code now."}
            </p>
            {expirySeconds > 0 && <p className={styles.expiry}>Code expires in {formatCountdown(expirySeconds)}</p>}
            <div className={styles.actions}>
              <button className="btn btn-primary" type="submit" disabled={verifying || code.length !== 6} aria-busy={verifying}>
                {verifying ? "Verifying…" : "Verify phone"}
              </button>
              <button
                className={`btn btn-secondary ${styles.secondaryAction}`}
                type="button"
                onClick={sendCode}
                disabled={sending || resendSeconds > 0}
                aria-busy={sending}
              >
                {sending ? "Resending…" : "Resend code"}
              </button>
            </div>
          </form>
        )}
      </section>

      <div className="auth-footer">
        <span>Codes expire after 10 minutes and allow five verification attempts.</span>
      </div>
    </>
  );
}

export default function VerifyPhonePage() {
  return (
    <Suspense fallback={<div className="auth-card"><p className="auth-hint">Loading phone verification…</p></div>}>
      <VerifyPhoneContent />
    </Suspense>
  );
}
