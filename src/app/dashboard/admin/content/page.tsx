import Link from "next/link";
import { BookOpen, FileText, GraduationCap, LayoutTemplate } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";

/**
 * Admin Content hub — one rail entry for CMS copy, Scripts and Tutorials.
 * The three editors remain separate pages (one job per screen).
 */
export default function AdminContentPage() {
  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="System"
        title="Content"
        description="Website copy, sales scripts and training guides in one place."
        actions={
          <Link href="/dashboard/admin" className="btn btn-ghost btn-sm">
            Back to Admin
          </Link>
        }
      />

      <SectionHeader
        title="Content libraries"
        description="Choose what to edit — each library opens its own page."
      />

      <div className="settings-layout">
        <Link href="/dashboard/admin/cms" className="card card--spacious settings-link-tile" aria-label="Open CMS">
          <div className="u-display-flex u-gap-var-space-3 u-align-items-flex-start">
            <span className="avatar" aria-hidden>
              <LayoutTemplate size={20} />
            </span>
            <div className="u-min-width-0">
              <h2 className="u-margin-0 u-font-600-18px-var-serif">CMS</h2>
              <p className="text-muted u-font-size-var-text-sm u-margin-6px-0-0 u-line-height-1-6">
                Public site copy: Privacy Policy, Terms, FAQ, blog posts, testimonials and
                homepage sections.
              </p>
              <span className="u-display-inline-flex u-gap-6px u-margin-top-var-space-3 u-font-size-var-text-xs u-color-var-ink">
                Open CMS <BookOpen size={14} aria-hidden />
              </span>
            </div>
          </div>
        </Link>

        <Link href="/dashboard/scripts" className="card card--spacious settings-link-tile" aria-label="Open Scripts">
          <div className="u-display-flex u-gap-var-space-3 u-align-items-flex-start">
            <span className="avatar" aria-hidden>
              <FileText size={20} />
            </span>
            <div className="u-min-width-0">
              <h2 className="u-margin-0 u-font-600-18px-var-serif">Scripts</h2>
              <p className="text-muted u-font-size-var-text-sm u-margin-6px-0-0 u-line-height-1-6">
                Create and manage the sales scripts agents open in the softphone, including
                the True Ring framework.
              </p>
              <span className="u-display-inline-flex u-gap-6px u-margin-top-var-space-3 u-font-size-var-text-xs u-color-var-ink">
                Open Scripts <FileText size={14} aria-hidden />
              </span>
            </div>
          </div>
        </Link>

        <Link href="/dashboard/tutorials" className="card card--spacious settings-link-tile" aria-label="Open Tutorials">
          <div className="u-display-flex u-gap-var-space-3 u-align-items-flex-start">
            <span className="avatar" aria-hidden>
              <GraduationCap size={20} />
            </span>
            <div className="u-min-width-0">
              <h2 className="u-margin-0 u-font-600-18px-var-serif">Tutorials</h2>
              <p className="text-muted u-font-size-var-text-sm u-margin-6px-0-0 u-line-height-1-6">
                Training guides and videos for agents and publishers, with publish/required
                controls and watch progress.
              </p>
              <span className="u-display-inline-flex u-gap-6px u-margin-top-var-space-3 u-font-size-var-text-xs u-color-var-ink">
                Open Tutorials <GraduationCap size={14} aria-hidden />
              </span>
            </div>
          </div>
        </Link>
      </div>
    </div>
  );
}
