import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Building2,
  ChevronRight,
  Mic,
  PhoneCall,
  ShieldCheck,
  UserCheck,
  Users,
  Zap,
} from "lucide-react";
import styles from "./ab2.module.css";

/**
 * /about — plain server-rendered section rhythm:
 * hero (globe + wave) → platform facts → what we do → how it works →
 * why Coverage Calls → CTA. Every section follows eyebrow → headline → short
 * body → content; copy is grounded in the product (campaigns, verified
 * inbound calls, browser WebRTC calling, agencies / agents / publishers).
 */

const FACTS = [
  {
    icon: PhoneCall,
    title: "Browser-based",
    description: "WebRTC calling with no downloads or desk phones.",
  },
  {
    icon: Zap,
    title: "Real-time routing",
    description: "Calls verified, matched and routed instantly.",
  },
  {
    icon: Mic,
    title: "Recorded & transcribed",
    description: "Recordings and transcripts for training and compliance.",
  },
  {
    icon: Users,
    title: "Three roles, one platform",
    description: "Dedicated views for agents, agencies and publishers.",
  },
] as const;

const ROLES = [
  {
    icon: Building2,
    title: "For agencies",
    description:
      "Run campaigns and manage your team from one console: add agents, set permissions, track performance and see which campaigns produce the best calls.",
  },
  {
    icon: UserCheck,
    title: "For agents",
    description:
      "Answer verified inbound calls straight from the browser. Caller details, scripts and campaign context arrive with every call, and one-click dispositions keep the pipeline moving.",
  },
  {
    icon: BarChart3,
    title: "For publishers",
    description:
      "Send traffic to campaigns, follow every call through to payout, and manage tracking links from your own portal.",
  },
] as const;

const STEPS = [
  {
    step: "01",
    title: "Prospects call in",
    description:
      "High-intent campaigns reach people actively looking for coverage — Medicare, ACA and Final Expense.",
  },
  {
    step: "02",
    title: "Calls are verified and routed",
    description:
      "Every call is verified and matched to the right campaign, then routed live to the best available agent in their browser.",
  },
  {
    step: "03",
    title: "Agents close with full context",
    description:
      "Caller info, scripts and campaign context sit beside the call. Recordings, transcripts and dispositions are saved automatically.",
  },
] as const;

const FEATURES = [
  {
    icon: PhoneCall,
    title: "WebRTC calling",
    description: "Calls run in the browser. No downloads, plugins or desk phones.",
  },
  {
    icon: Zap,
    title: "Real-time routing",
    description:
      "Verified inbound calls are matched to the right campaign and routed to the best available agent.",
  },
  {
    icon: Mic,
    title: "Call recording & transcripts",
    description:
      "Every call is recorded and transcribed for training, quality and compliance.",
  },
  {
    icon: Users,
    title: "Agent management",
    description: "Add agents, set permissions and track performance from one place.",
  },
  {
    icon: BarChart3,
    title: "Campaign tracking",
    description: "See which campaigns drive the best calls and conversions.",
  },
  {
    icon: ShieldCheck,
    title: "Secure & compliant",
    description:
      "Security and compliance are built into the workflow, from consent to recorded calls.",
  },
] as const;

export default function AboutPage() {
  return (
    <div className={styles.page}>
      {/* ============================================================
          HERO — globe background, wave, breadcrumb, clear hierarchy
          ============================================================ */}
      <section className={styles.hero}>
        <div className={styles.heroGlobe} aria-hidden="true" />
        <div className={styles.heroAura} aria-hidden="true" />
        {/* Darkens the globe behind the copy when the hero stacks (<=1080px). */}
        <div className={styles.heroScrim} aria-hidden="true" />

        <svg
          className={styles.heroWave}
          viewBox="0 0 1440 180"
          fill="none"
          preserveAspectRatio="none"
          aria-hidden="true"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M0 130 C360 60, 720 160, 1080 95 C1220 70, 1340 110, 1440 90 L1440 180 L0 180 Z"
            fill="url(#aboutWaveGrad1)"
            opacity="0.38"
          />
          <path
            d="M0 150 C300 100, 620 170, 960 115 C1180 80, 1320 140, 1440 125 L1440 180 L0 180 Z"
            fill="url(#aboutWaveGrad2)"
            opacity="0.52"
          />
          <defs>
            <linearGradient id="aboutWaveGrad1" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#4c1d95" stopOpacity="0" />
              <stop offset="45%" stopColor="#7c3aed" stopOpacity="0.45" />
              <stop offset="85%" stopColor="#a855f7" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#c084fc" stopOpacity="0.15" />
            </linearGradient>
            <linearGradient id="aboutWaveGrad2" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#25093e" stopOpacity="0.2" />
              <stop offset="55%" stopColor="#581c87" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#7e22ce" stopOpacity="0.35" />
            </linearGradient>
          </defs>
        </svg>

        <div className={styles.heroInner}>
          <nav className={styles.breadcrumbs} aria-label="Breadcrumb">
            <Link href="/">Home</Link>
            <span className={styles.breadcrumbSeparator} aria-hidden="true">
              <ChevronRight size={14} />
            </span>
            <span className={styles.breadcrumbCurrent} aria-current="page">
              About Us
            </span>
          </nav>

          <div className={styles.heroGrid}>
            <div className={styles.heroLeft}>
              <p className={styles.pill}>About Coverage Calls</p>

              <h1 className={styles.heroTitle}>
                The inbound call platform for{" "}
                <span className={styles.gradientText}>insurance teams.</span>
              </h1>

              <p className={styles.heroSubtitle}>
                Coverage Calls replaces brittle SIP softphones with browser-based WebRTC
                routing — so insurance agencies, agents and publishers can turn high-intent
                inbound calls into conversations.
              </p>

              <div className={styles.heroActions}>
                <a href="#how-it-works" className={styles.btnPrimary}>
                  See how it works <ArrowRight size={16} aria-hidden="true" />
                </a>
                <Link href="/contact" className={styles.btnGhost}>
                  Contact us
                </Link>
              </div>

              <ul className={styles.trustRow}>
                <li>
                  <PhoneCall size={16} aria-hidden="true" /> Browser-based calling
                </li>
                <li>
                  <ShieldCheck size={16} aria-hidden="true" /> Verified inbound calls
                </li>
                <li>
                  <BarChart3 size={16} aria-hidden="true" /> Campaign tracking
                </li>
              </ul>
            </div>

            <div className={styles.heroVisual} aria-hidden="true">
              <div className={`${styles.floatCard} ${styles.cardA}`}>
                <span className={styles.cardIcon}>
                  <PhoneCall size={18} />
                </span>
                <span className={styles.cardText}>
                  <span className={styles.cardTitle}>Live in the browser</span>
                  <span className={styles.cardSub}>WebRTC — no desk phones</span>
                </span>
              </div>
              <div className={`${styles.floatCard} ${styles.cardB}`}>
                <span className={styles.cardIcon}>
                  <Zap size={18} />
                </span>
                <span className={styles.cardText}>
                  <span className={styles.cardTitle}>Real-time routing</span>
                  <span className={styles.cardSub}>Matched to the right campaign</span>
                </span>
              </div>
              <div className={`${styles.floatCard} ${styles.cardC}`}>
                <span className={styles.cardIcon}>
                  <Users size={18} />
                </span>
                <span className={styles.cardText}>
                  <span className={styles.cardTitle}>Agents, agencies, publishers</span>
                  <span className={styles.cardSub}>One workspace for every role</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================================
          CONTENT — one consistent section rhythm
          ============================================================ */}
      <div className={styles.container}>
        <section className={styles.factsSection} aria-label="Coverage Calls at a glance">
          <ul className={styles.factsStrip}>
            {FACTS.map((fact) => {
              const Icon = fact.icon;
              return (
                <li key={fact.title} className={styles.fact}>
                  <span className={styles.factIcon} aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <span className={styles.factText}>
                    <span className={styles.factTitle}>{fact.title}</span>
                    <span className={styles.factDesc}>{fact.description}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        {/* WHAT WE DO */}
        <section className={styles.section} id="mission" aria-labelledby="mission-title">
          <header className={styles.sectionHeader}>
            <p className={styles.sectionEyebrow}>What we do</p>
            <h2 id="mission-title" className={styles.sectionTitle}>
              One platform for campaigns, calls and the people who answer them.
            </h2>
            <p className={styles.sectionLead}>
              Coverage Calls is the infrastructure between an insurance campaign and the agent
              who closes the call. Each role gets its own focused view of the same live call
              data.
            </p>
          </header>

          <ul className={styles.cardGrid}>
            {ROLES.map((role) => {
              const Icon = role.icon;
              return (
                <li key={role.title} className={styles.card}>
                  <span className={styles.cardIconLarge} aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <h3 className={styles.cardHeading}>{role.title}</h3>
                  <p className={styles.cardBody}>{role.description}</p>
                </li>
              );
            })}
          </ul>
        </section>

        {/* HOW IT WORKS */}
        <section className={styles.section} id="how-it-works" aria-labelledby="how-it-works-title">
          <header className={styles.sectionHeader}>
            <p className={styles.sectionEyebrow}>How it works</p>
            <h2 id="how-it-works-title" className={styles.sectionTitle}>
              From ad click to closed policy.
            </h2>
            <p className={styles.sectionLead}>
              High-intent campaigns bring prospects in. Coverage Calls verifies, routes and
              records every call so agents can focus on the conversation.
            </p>
          </header>

          <ol className={styles.stepsGrid}>
            {STEPS.map((item) => (
              <li key={item.step} className={styles.step}>
                <span className={styles.stepNumber}>{item.step}</span>
                <h3 className={styles.cardHeading}>{item.title}</h3>
                <p className={styles.cardBody}>{item.description}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* WHY COVERAGE CALLS */}
        <section
          className={styles.section}
          id="why-choose-us"
          aria-labelledby="why-choose-us-title"
        >
          <header className={styles.sectionHeader}>
            <p className={styles.sectionEyebrow}>Why Coverage Calls</p>
            <h2 id="why-choose-us-title" className={styles.sectionTitle}>
              Built for the way insurance teams actually work.
            </h2>
            <p className={styles.sectionLead}>
              No downloads, no desk phones and no disconnected tools — every feature is part
              of one workflow.
            </p>
          </header>

          <ul className={styles.featureGrid}>
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <li key={feature.title} className={styles.feature}>
                  <span className={styles.featureIcon} aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <div className={styles.featureText}>
                    <h3 className={styles.featureTitle}>{feature.title}</h3>
                    <p className={styles.featureDesc}>{feature.description}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        {/* CTA */}
        <section className={styles.ctaSection} aria-labelledby="about-cta-title">
          <div className={styles.ctaBanner}>
            <div className={styles.ctaGlow} aria-hidden="true" />
            <div className={styles.ctaCopy}>
              <p className={styles.ctaEyebrow}>Get started</p>
              <h2 id="about-cta-title" className={styles.ctaTitle}>
                Let&apos;s build better conversations.
              </h2>
              <p className={styles.ctaText}>
                Whether you&apos;re an agent, an agency or a publisher, start with a 7-day
                free trial or talk to our team about your campaigns.
              </p>
            </div>
            <div className={styles.ctaActions}>
              <Link href="/register" className={styles.btnWhite}>
                Start 7-day free trial <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <Link href="/contact" className={styles.btnOutline}>
                Talk to our team
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
