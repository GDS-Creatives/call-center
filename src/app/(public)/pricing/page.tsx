import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Pricing — Coverage Calls",
  description:
    "Simple, scalable pricing for individual agents, growing agencies, and white-label operations.",
};

const plans = [
  {
    name: "Agent",
    price: "$97",
    blurb: "For individual agents taking inbound calls.",
    features: [
      "7-day free trial",
      "Live inbound calls in your browser",
      "Full call logs & recordings",
      "Scripts & lead context",
      "Closed Sales leaderboard",
    ],
    featured: false,
  },
  {
    name: "Agency",
    price: "$147",
    blurb: "For teams managing a growing group of agents.",
    features: [
      "Everything in Agent",
      "Team analytics & reports",
      "Whisper coaching",
      "Agency wallet & funding controls",
      "Priority support",
    ],
    featured: true,
  },
  {
    name: "White-Label",
    price: "$499",
    blurb: "For agencies ready to launch their own brand.",
    features: [
      "Everything in Agency",
      "Custom branding & domain",
      "Agent & client portals",
      "Dedicated onboarding",
      "Priority support",
    ],
    featured: false,
  },
];

export default function PricingPage() {
  return (
    <section className="page-section">
      <div className="section-label">PRICING / 01</div>
      <h1>Simple pricing that scales with your team.</h1>
      <p className="page-lede">
        Start with a 7-day free trial. Every plan includes verified inbound routing, browser calling, and a single
        console for calls, dispositions, and payouts. Cancel anytime.
      </p>

      <div className="pricing-grid">
        {plans.map((plan) => (
          <article key={plan.name} className={`pricing-card${plan.featured ? " featured" : ""}`}>
            {plan.featured && <div className="pricing-tag">Most popular</div>}
            <h3>{plan.name}</h3>
            <div className="price">
              {plan.price}
              <span>/mo</span>
            </div>
            <p className="plan-blurb">{plan.blurb}</p>
            <ul>
              {plan.features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
            <Link href="/register" className="btn btn-primary">
              Start free trial
            </Link>
          </article>
        ))}
      </div>

      <p className="page-note">
        All plans include a 7-day free trial. Final pricing is confirmed at signup. Questions about volume or
        white-label terms? <Link href="/contact" className="text-link">Talk to us</Link>.
      </p>
    </section>
  );
}
