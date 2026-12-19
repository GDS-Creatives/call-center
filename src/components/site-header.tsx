import Link from "next/link";

const navLinks = [
  { label: "How it Works", href: "/#how-it-works" },
  { label: "Features", href: "/#features" },
  { label: "Pricing", href: "/#pricing" },
  { label: "Testimonials", href: "/#testimonials" },
  { label: "Blog", href: "/blog" },
  { label: "About", href: "/about" },
];

/**
 * Public (marketing) header. The fixed glass pill floats over the page, so
 * the layout is built to never collide:
 *  - logo and the action cluster are `shrink-0` (they never get squeezed
 *    into the nav links);
 *  - the primary nav is a centred `flex-1` strip that only appears at `lg`
 *    (>= 1024px). Below that the six links cannot fit beside the logo and
 *    actions — at 768-1024px the logo used to butt against "How it Works",
 *    "How it Works" wrapped onto two lines and "About"/"Log in" ran together;
 *  - every link is `whitespace-nowrap`, and gaps step down between lg and xl.
 */
export function SiteHeader() {
  return (
    <header className="fixed top-0 left-0 right-0 z-50 max-w-[1300px] w-full mx-auto px-6 pt-5 pointer-events-none">
      <nav className="glass-pill rounded-full px-6 pt-[0.55rem] pb-[0.55rem] flex items-center justify-between gap-4 border border-white/10 shadow-2xl pointer-events-auto backdrop-blur-xl bg-[rgba(20,10,38,0.55)]">
        <Link href="/" aria-label="Coverage Calls home" className="flex shrink-0 items-center gap-2.5">
          <img src="/images/coveragecallsfinal.png" alt="Coverage Calls" className="h-[1.7rem] w-auto object-contain" />
        </Link>
        <nav
          className="hidden lg:flex flex-1 min-w-0 items-center justify-center gap-5 xl:gap-8 text-[0.9rem] text-gray-300 font-medium"
          aria-label="Primary"
        >
          {navLinks.map((l) => (
            <Link key={l.label} className="hover:text-white transition whitespace-nowrap" href={l.href}>
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="flex shrink-0 items-center gap-3 sm:gap-4">
          <Link
            className="hidden sm:block text-xs font-medium text-gray-300 hover:text-white transition whitespace-nowrap"
            href="/login"
          >
            Log in
          </Link>
          <Link
            className="relative group px-4 py-2 rounded-full border-0 bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-600 bg-[length:200%_auto] text-xs font-semibold shadow-lg hover:bg-[position:right_center] transition-all duration-500 no-underline text-white inline-flex items-center whitespace-nowrap"
            href="/register"
          >
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              Start free trial <span aria-hidden="true">→</span>
            </span>
          </Link>
        </div>
      </nav>
    </header>
  );
}
