import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Testimonials — Coverage Calls",
  description: "How insurance teams use Coverage Calls to answer faster, coach better, and close more.",
};

const testimonials = [
  {
    quote:
      "Switching our inbound call routing to Coverage Calls doubled our pickup-to-close conversion rate within the first 30 days. The browser interface is instant.",
    name: "Sarah Jenkins",
    role: "Principal Broker · Apex Health Partners",
  },
  {
    quote:
      "We discarded our legacy desk VoIP systems completely and never looked back. Call logs, recordings, and dispositions live in one place.",
    name: "Marcus Vance",
    role: "Founder & CEO · Vance Insurance Group",
  },
  {
    quote:
      "Live call context lets my team open calls knowing the prospect's coverage interest. It feels like having an unfair advantage.",
    name: "Elena Rostova",
    role: "VP of Inbound Sales · Pinnacle Direct",
  },
  {
    quote:
      "We scaled our remote sales force from 12 to 95 agents without purchasing a single hardware phone. Browser WebRTC is crystal clear.",
    name: "David Sterling",
    role: "Agency Director · Sterling & Co. Brokers",
  },
  {
    quote:
      "Whisper coaching and clean dispositions turned our junior reps into confident closers within two weeks.",
    name: "Chloe Bennett",
    role: "Head of Call Operations · HealthFirst Coverage",
  },
  {
    quote:
      "Call attribution down to the dollar transformed how we buy leads. We only pay for billable, qualified conversations now.",
    name: "Michael Chang",
    role: "Chief Revenue Officer · SecureLife Financial",
  },
];

export default function TestimonialsPage() {
  return (
    <section className="page-section">
      <div className="section-label">TESTIMONIALS / 01</div>
      <h1>Trusted by teams that live on inbound calls.</h1>
      <p className="page-lede">
        From solo agents to multi-agency operations, teams use Coverage Calls to answer faster, coach better, and
        close more — without buying a single desk phone.
      </p>

      <div className="testimonial-grid">
        {testimonials.map((item) => (
          <article key={item.name} className="testimonial-card">
            <blockquote>“{item.quote}”</blockquote>
            <span className="testimonial-name">{item.name}</span>
            <span className="attribution">{item.role}</span>
          </article>
        ))}
      </div>

      <div className="page-actions">
        <Link href="/register" className="btn btn-primary">
          Start your free trial
        </Link>
        <Link href="/contact" className="btn">
          Talk to the team
        </Link>
      </div>
    </section>
  );
}
