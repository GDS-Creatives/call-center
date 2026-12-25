import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import MetaPixel from "@/components/meta-pixel";
import CookieConsentBanner from "@/components/cookie-consent-banner";
import "@/app/homepage.css";
import "@/styles/public.css";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="landing-shell">
      <MetaPixel />
      <CookieConsentBanner />
      <SiteHeader />
      <main>{children}</main>
      <SiteFooter />
    </div>
  );
}
