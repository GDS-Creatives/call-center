import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "How it Works — Coverage Calls",
  description:
    "From inbound call to closed deal: how Coverage Calls routes verified callers to your agents in the browser.",
};

const steps = [
  {
    num: "01",
    title: "We run the ads",
    desc: "High-intent campaigns reach people actively looking for coverage.",
  },
  {
    num: "02",
    title: "Prospects call in",
    desc: "Calls are verified and matched to the right campaign and licensed status.",
  },
  {
    num: "03",
    title: "Calls route to you",
    desc: "Live calls land in your browser instantly — no phone system needed.",
  },
  {
    num: "04",
    title: "You have the conversation",
    desc: "Talk, qualify, and close. Every call is recorded and tracked for quality.",
  },
  {
    num: "05",
    title: "We handle the rest",
    desc: "You only pay for qualified, billable calls. Everything stays transparent.",
  },
];

const features = [
  {
    title: "Browser WebRTC calling",
    desc: "Answer live calls in Chrome, Edge, Safari, or Firefox with any USB headset. No desk phones, no SIP configuration.",
  },
  {
    title: "Smart routing",
    desc: "Calls are matched to available, licensed agents by campaign, state, and skill so every caller reaches the right closer.",
  },
  {
    title: "Call logs & recordings",
    desc: "Every call is recorded, transcribed for team review, and attached to the lead timeline.",
  },
  {
    title: "Dispositions & Closed Sales",
    desc: "File outcomes in one click. Closed Sales are recorded once and announced to the team — without exposing caller details.",
  },
  {
    title: "Wallet & billing",
    desc: "Prepaid or postpaid plans with a transparent ledger. Top up, track usage, and review every charge.",
  },
  {
    title: "Reports that match the ledger",
    desc: "Overview, Calls, Revenue, Agents, and Publishers tabs backed by one revenue definition — exports match the screen.",
  },
];

export default function HowItWorksPage() {
  return (
    <>
      <section className="page-section">
        <div className="section-label">HOW IT WORKS / 01</div>
        <h1>From inbound call to closed deal — in one browser tab.</h1>
        <p className="page-lede">
          Coverage Calls handles the ads, verification, and routing. Your agents open a browser tab, take live
          calls, and file dispositions. Owners see every call, sale, and payout in one console.
        </p>

        <div className="steps-grid">
          {steps.map((step) => (
            <article key={step.num} className="step-card">
              <span>{step.num}</span>
              <h3>{step.title}</h3>
              <p>{step.desc}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="page-section">
        <div className="section-label">PLATFORM / 02</div>
        <h2>Everything the call needs — nothing it doesn&apos;t.</h2>
        <div className="feature-grid">
          {features.map((feature) => (
            <article key={feature.title} className="feature-card">
              <h3>{feature.title}</h3>
              <p>{feature.desc}</p>
            </article>
          ))}
        </div>
        <div className="page-actions">
          <Link href="/register" className="btn btn-primary">
            Create your account
          </Link>
          <Link href="/pricing" className="btn">
            See pricing
          </Link>
        </div>
      </section>
    </>
  );
}
