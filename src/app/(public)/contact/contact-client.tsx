"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Mail,
  PhoneCall,
  Play,
  Send,
  ShieldCheck,
} from "lucide-react";
import styles from "./contact.module.css";
import { trackMetaBrowserEvent } from "@/lib/meta-pixel-client";
import {
  EMPTY_CONTACT_FORM,
  validateContactForm,
  type ContactField,
  type ContactFormValues,
} from "./contact-validation";

const INQUIRY_TYPES = [
  "Agency Inbound Calls",
  "WebRTC & Custom API",
  "Carrier / Traffic Ingestion",
] as const;

const CALL_VOLUMES = [
  "< 500 calls",
  "1,000 - 5,000",
  "5,000 - 20,000",
  "20,000+ Enterprise",
] as const;

interface SubmittedMessage {
  name: string;
  email: string;
  referenceId: string | null;
}

const REQUIRED_FIELDS: ContactField[] = ["name", "email", "message"];

export default function ContactClient() {
  const [formData, setFormData] = useState<ContactFormValues>(EMPTY_CONTACT_FORM);
  const [blurred, setBlurred] = useState<Partial<Record<ContactField, boolean>>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<SubmittedMessage | null>(null);

  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const successHeadingRef = useRef<HTMLHeadingElement>(null);

  // The heading is plain readable text first: no entrance animation ever fades
  // the hero from opacity 0 (the 2026-12-20 visual-QA regression). When the
  // form swaps to the (much shorter) success state, bring the confirmation
  // into view so it can never land under the fixed header or off-screen.
  useEffect(() => {
    if (!submitted) return;
    const heading = successHeadingRef.current;
    if (!heading) return;
    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    heading.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
    heading.focus({ preventScroll: true });
  }, [submitted]);

  const errors = validateContactForm(formData);

  const showError = (field: ContactField): string | undefined => {
    if (!submitAttempted && !blurred[field]) return undefined;
    return errors[field];
  };

  const update = <K extends keyof ContactFormValues>(key: K, value: ContactFormValues[K]) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
  };

  const markBlurred = (field: ContactField) => {
    setBlurred((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSubmitting) return;
    setSubmitAttempted(true);
    setSubmitError(null);

    const currentErrors = validateContactForm(formData);
    const firstInvalid = REQUIRED_FIELDS.find((field) => currentErrors[field]);
    if (firstInvalid) {
      if (firstInvalid === "name") nameRef.current?.focus();
      else if (firstInvalid === "email") emailRef.current?.focus();
      else messageRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    try {
      const payload: ContactFormValues = {
        ...formData,
        name: formData.name.trim(),
        email: formData.email.trim(),
        phone: formData.phone.trim(),
        agency: formData.agency.trim(),
        message: formData.message.trim(),
      };
      const res = await fetch("/api/v1/public/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        data?: { id?: string };
      };
      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "Submission failed — please try again");
      }
      setSubmitted({
        name: payload.name,
        email: payload.email,
        referenceId: json.data?.id ?? null,
      });
      if (json.data?.id) {
        trackMetaBrowserEvent("Lead", `lead:contact:${json.data.id}`, {
          content_name: "Contact form",
        });
      }
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Submission failed — please try again",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForm = () => {
    setSubmitted(null);
    setFormData(EMPTY_CONTACT_FORM);
    setBlurred({});
    setSubmitAttempted(false);
    setSubmitError(null);
  };

  const nameError = showError("name");
  const emailError = showError("email");
  const phoneError = showError("phone");
  const agencyError = showError("agency");
  const messageError = showError("message");

  return (
    <div className={styles.page}>
      {/* Ambient glows (decorative) */}
      <div className={styles.ambient} aria-hidden="true">
        <div className={styles.orbTop} />
        <div className={styles.orbSide} />
      </div>

      {/* ── Hero ─────────────────────────────────────────────────── */}
      <section className={styles.hero}>
        <div className={styles.heroInner}>
          <p className={styles.heroEyebrow}>Contact us</p>
          <h1 className={`contact-hero-title text-white ${styles.heroTitle}`}>
            Get in touch with our team.
          </h1>
          <p className={styles.heroSubtitle}>
            Ready to test high-intent inbound calls or connect your CRM? Tell us what you need
            and a telephony specialist will get back to you.
          </p>
        </div>
      </section>

      {/* ── Two-column: direct channels (left) + labelled form (right) */}
      <section className={styles.contactSection} aria-label="Contact options and message form">
        <div className={styles.container}>
          <div className={styles.layout}>
            {/* Left: direct channels + response expectations */}
            <div className={styles.info}>
              <section className={styles.infoCard} aria-labelledby="direct-channels-title">
                <h2 id="direct-channels-title" className={styles.infoTitle}>
                  Talk to us directly
                </h2>
                <ul className={styles.channelList}>
                  <li>
                    <a href="mailto:team@coveragecalls.com" className={styles.channel}>
                      <span className={styles.channelIcon} aria-hidden="true">
                        <Mail size={18} />
                      </span>
                      <span className={styles.channelBody}>
                        <span className={styles.channelLabel}>Email</span>
                        <span className={styles.channelValue}>team@coveragecalls.com</span>
                      </span>
                      <ArrowRight className={styles.channelArrow} size={16} aria-hidden="true" />
                    </a>
                  </li>
                  <li>
                    <a href="tel:+18884202255" className={styles.channel}>
                      <span className={styles.channelIcon} aria-hidden="true">
                        <PhoneCall size={18} />
                      </span>
                      <span className={styles.channelBody}>
                        <span className={styles.channelLabel}>Phone</span>
                        <span className={styles.channelValue}>+1 (888) 420-CALL</span>
                      </span>
                      <ArrowRight className={styles.channelArrow} size={16} aria-hidden="true" />
                    </a>
                  </li>
                </ul>
                <p className={styles.hours}>
                  <Clock size={16} aria-hidden="true" />
                  <span>Support hours: Monday–Friday, 8am–8pm EST</span>
                </p>
              </section>

              <section className={styles.infoCard} aria-labelledby="expectations-title">
                <h2 id="expectations-title" className={styles.infoTitle}>
                  What to expect
                </h2>
                <ul className={styles.expectationList}>
                  <li>
                    <strong>Under 14 minutes</strong> — first response during support hours.
                  </li>
                  <li>
                    <strong>A specialist, not a bot</strong> — messages route straight to senior
                    insurance telephony specialists.
                  </li>
                  <li>
                    <strong>Useful detail helps</strong> — tell us your verticals, agent count and
                    the systems you want to connect.
                  </li>
                </ul>
              </section>

              <p className={styles.securityNote}>
                <ShieldCheck size={16} aria-hidden="true" />
                <span>All communication is 256-bit TLS encrypted &amp; HIPAA compliant.</span>
              </p>
            </div>

            {/* Right: the form */}
            <div className={styles.formCard}>
              <div className={styles.formHeader}>
                <h2 id="contact-form-title" className={styles.formTitle}>
                  Send us a message
                </h2>
                <p className={styles.formIntro}>
                  Fields marked <span aria-hidden="true">*</span> are required. Tell us about
                  your campaigns and we&apos;ll route it to the right specialist.
                </p>
              </div>

              {submitted ? (
                <div className={styles.success}>
                  <span className={styles.successIcon} aria-hidden="true">
                    <CheckCircle2 size={32} />
                  </span>
                  <h3 ref={successHeadingRef} tabIndex={-1} className={styles.successTitle}>
                    Message received
                  </h3>
                  <p className={styles.successText}>
                    Thanks, <strong>{submitted.name}</strong>. A telephony specialist will reply
                    to <strong>{submitted.email}</strong> within 14 minutes during support hours.
                  </p>
                  {submitted.referenceId && (
                    <p className={styles.successRef}>
                      Reference: <span>{submitted.referenceId}</span>
                    </p>
                  )}
                  <div className={styles.successActions}>
                    <button type="button" className={styles.secondaryButton} onClick={resetForm}>
                      Send another message
                    </button>
                    <Link href="/register" className={styles.textLink}>
                      Start a 7-day free trial <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              ) : (
                <form
                  className={styles.form}
                  onSubmit={handleSubmit}
                  noValidate
                  aria-labelledby="contact-form-title"
                  aria-busy={isSubmitting}
                >
                  <fieldset className={styles.fieldset}>
                    <legend className={styles.legend}>What can we help with?</legend>
                    <div className={`${styles.pillGroup} ${styles.inquiryGroup}`}>
                      {INQUIRY_TYPES.map((type) => (
                        <label key={type} className={styles.pill}>
                          <input
                            type="radio"
                            name="inquiryType"
                            value={type}
                            checked={formData.inquiryType === type}
                            onChange={() => update("inquiryType", type)}
                            className={styles.radioInput}
                          />
                          <span className={styles.pillBox}>{type}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <div className={styles.row}>
                    <div className={styles.field}>
                      <label htmlFor="contact-name" className={styles.label}>
                        Full name{" "}
                        <span className={styles.requiredMark} aria-hidden="true">
                          *
                        </span>
                      </label>
                      <input
                        ref={nameRef}
                        id="contact-name"
                        name="name"
                        type="text"
                        autoComplete="name"
                        required
                        aria-invalid={nameError ? true : undefined}
                        aria-describedby={nameError ? "contact-name-error" : undefined}
                        value={formData.name}
                        onChange={(e) => update("name", e.target.value)}
                        onBlur={() => markBlurred("name")}
                        placeholder="Eleanor Vance"
                        className={`${styles.input} ${nameError ? styles.inputError : ""}`}
                      />
                      {nameError && (
                        <p id="contact-name-error" className={styles.errorText} role="alert">
                          {nameError}
                        </p>
                      )}
                    </div>

                    <div className={styles.field}>
                      <label htmlFor="contact-email" className={styles.label}>
                        Agency / work email{" "}
                        <span className={styles.requiredMark} aria-hidden="true">
                          *
                        </span>
                      </label>
                      <input
                        ref={emailRef}
                        id="contact-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        required
                        aria-invalid={emailError ? true : undefined}
                        aria-describedby={emailError ? "contact-email-error" : undefined}
                        value={formData.email}
                        onChange={(e) => update("email", e.target.value)}
                        onBlur={() => markBlurred("email")}
                        placeholder="e.vance@agency.com"
                        className={`${styles.input} ${emailError ? styles.inputError : ""}`}
                      />
                      {emailError && (
                        <p id="contact-email-error" className={styles.errorText} role="alert">
                          {emailError}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className={styles.row}>
                    <div className={styles.field}>
                      <label htmlFor="contact-phone" className={styles.label}>
                        Direct phone number
                      </label>
                      <input
                        id="contact-phone"
                        name="phone"
                        type="tel"
                        autoComplete="tel"
                        aria-invalid={phoneError ? true : undefined}
                        aria-describedby={phoneError ? "contact-phone-error" : undefined}
                        value={formData.phone}
                        onChange={(e) => update("phone", e.target.value)}
                        onBlur={() => markBlurred("phone")}
                        placeholder="+1 (555) 019-2834"
                        className={`${styles.input} ${phoneError ? styles.inputError : ""}`}
                      />
                      {phoneError && (
                        <p id="contact-phone-error" className={styles.errorText} role="alert">
                          {phoneError}
                        </p>
                      )}
                    </div>

                    <div className={styles.field}>
                      <label htmlFor="contact-agency" className={styles.label}>
                        Agency name / brokerage
                      </label>
                      <input
                        id="contact-agency"
                        name="agency"
                        type="text"
                        autoComplete="organization"
                        aria-invalid={agencyError ? true : undefined}
                        aria-describedby={agencyError ? "contact-agency-error" : undefined}
                        value={formData.agency}
                        onChange={(e) => update("agency", e.target.value)}
                        onBlur={() => markBlurred("agency")}
                        placeholder="Pinnacle Direct Benefits"
                        className={`${styles.input} ${agencyError ? styles.inputError : ""}`}
                      />
                      {agencyError && (
                        <p id="contact-agency-error" className={styles.errorText} role="alert">
                          {agencyError}
                        </p>
                      )}
                    </div>
                  </div>

                  <fieldset className={styles.fieldset}>
                    <legend className={styles.legend}>Estimated monthly inbound call volume</legend>
                    <div className={`${styles.pillGroup} ${styles.volumeGroup}`}>
                      {CALL_VOLUMES.map((volume) => (
                        <label key={volume} className={styles.pill}>
                          <input
                            type="radio"
                            name="callVolume"
                            value={volume}
                            checked={formData.callVolume === volume}
                            onChange={() => update("callVolume", volume)}
                            className={styles.radioInput}
                          />
                          <span className={styles.pillBox}>{volume}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <div className={styles.field}>
                    <label htmlFor="contact-message" className={styles.label}>
                      How can we help?{" "}
                      <span className={styles.requiredMark} aria-hidden="true">
                        *
                      </span>
                    </label>
                    <p id="contact-message-hint" className={styles.hintText}>
                      Current verticals (Medicare, ACA, Final Expense), agent count and the systems
                      you want to connect.
                    </p>
                    <textarea
                      ref={messageRef}
                      id="contact-message"
                      name="message"
                      rows={4}
                      required
                      aria-invalid={messageError ? true : undefined}
                      aria-describedby={
                        messageError
                          ? "contact-message-error contact-message-hint"
                          : "contact-message-hint"
                      }
                      value={formData.message}
                      onChange={(e) => update("message", e.target.value)}
                      onBlur={() => markBlurred("message")}
                      className={`${styles.input} ${styles.textarea} ${
                        messageError ? styles.inputError : ""
                      }`}
                    />
                    {messageError && (
                      <p id="contact-message-error" className={styles.errorText} role="alert">
                        {messageError}
                      </p>
                    )}
                  </div>

                  {submitError && (
                    <p role="alert" className={styles.submitError}>
                      {submitError}
                    </p>
                  )}

                  <button type="submit" disabled={isSubmitting} className={styles.submitButton}>
                    {isSubmitting ? (
                      <>
                        <span className={styles.spinner} aria-hidden="true" />
                        <span>Sending your message…</span>
                      </>
                    ) : (
                      <>
                        <span>Send message</span>
                        <Send size={16} aria-hidden="true" />
                      </>
                    )}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ── Closing CTA ──────────────────────────────────────────── */}
      <section className={styles.ctaSection} aria-labelledby="contact-cta-title">
        <div className={styles.container}>
          <div className={styles.ctaBanner}>
            <div className={styles.ctaGlow} aria-hidden="true" />
            <div className={styles.ctaCopy}>
              <h2 id="contact-cta-title" className={styles.ctaTitle}>
                Ready to start taking better calls?
              </h2>
              <p className={styles.ctaText}>
                Start a 7-day free trial, or see how Coverage Calls works first.
              </p>
            </div>
            <div className={styles.ctaActions}>
              <Link href="/register" className={styles.ctaPrimary}>
                Start 7-day free trial <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <Link href="/#how-it-works" className={styles.ctaSecondary}>
                <Play size={14} aria-hidden="true" />
                See how it works
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
