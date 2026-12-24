"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronRight, Menu, X } from "lucide-react";
import styles from "./site-header.module.css";

const navLinks = [
  { label: "How it Works", href: "/#how-it-works" },
  { label: "Features", href: "/#features" },
  { label: "Pricing", href: "/#pricing" },
  { label: "Testimonials", href: "/#testimonials" },
  { label: "Blog", href: "/blog" },
  { label: "About", href: "/about" },
];

/**
 * Shared public header used on the homepage and all marketing pages.
 *
 * - Transparent at the top; switches to an opaque, elevated pill once the
 *   page is scrolled (>24px).
 * - Desktop shows the full link strip; below 1024px a menu button opens a
 *   full navigation sheet with all primary links + Log in / Start trial.
 */
export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onResize = () => {
      if (window.innerWidth >= 1024) setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <header className={styles.header} data-scrolled={scrolled ? "true" : "false"}>
      <div className={styles.bar}>
        <Link href="/" aria-label="Coverage Calls home" className={styles.brand} onClick={close}>
          <img
            src="/images/coveragecallsfinal.png"
            alt="Coverage Calls"
            className={styles.logo}
          />
        </Link>

        <nav className={styles.desktopNav} aria-label="Primary">
          {navLinks.map((link) => (
            <Link key={link.label} href={link.href} className={styles.navLink}>
              {link.label}
            </Link>
          ))}
        </nav>

        <div className={styles.actions}>
          <Link href="/login" className={styles.login}>
            Log in
          </Link>
          <Link href="/register" className={styles.cta}>
            <span>Start free trial</span>
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
          <button
            type="button"
            className={styles.menuBtn}
            aria-expanded={open}
            aria-controls="site-mobile-menu"
            aria-label={open ? "Close navigation menu" : "Open navigation menu"}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {open && (
        <div id="site-mobile-menu" className={styles.mobileMenu}>
          <nav aria-label="Mobile navigation" className={styles.mobileNav}>
            {navLinks.map((link) => (
              <Link
                key={link.label}
                href={link.href}
                className={styles.mobileLink}
                onClick={close}
              >
                <span>{link.label}</span>
                <ChevronRight size={16} aria-hidden="true" />
              </Link>
            ))}
          </nav>
          <div className={styles.mobileActions}>
            <Link href="/login" className={styles.mobileLogin} onClick={close}>
              Log in
            </Link>
            <Link href="/register" className={styles.mobileCta} onClick={close}>
              <span>Start 7-day free trial</span>
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
