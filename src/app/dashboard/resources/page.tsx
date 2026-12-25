import Link from "next/link";
import { BookOpen, FileText, GraduationCap } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";

/**
 * Agent Resources hub — one rail entry for the two learning surfaces
 * (Scripts and Training). Keeps the sidebar at 9 items while both pages
 * stay one click away.
 */
export default function ResourcesPage() {
  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Learn"
        title="Resources"
        description="Call scripts and training guides — everything you need before and during a call."
      />

      <SectionHeader
        title="Choose a resource"
        description="Open a library to browse, search and pick up where you left off."
      />

      <div className="settings-layout">
        <Link href="/dashboard/scripts" className="card card--spacious settings-link-tile" aria-label="Open Scripts">
          <div className="u-display-flex u-gap-var-space-3 u-align-items-flex-start">
            <span className="avatar" aria-hidden>
              <FileText size={20} />
            </span>
            <div className="u-min-width-0">
              <h2 className="u-margin-0 u-font-600-18px-var-serif">Scripts</h2>
              <p className="text-muted u-font-size-var-text-sm u-margin-6px-0-0 u-line-height-1-6">
                Sales scripts with smart placeholders like [Your Name], [State] and
                [Beneficiary Name] that fill in during live calls.
              </p>
              <span className="u-display-inline-flex u-gap-6px u-margin-top-var-space-3 u-font-size-var-text-xs u-color-var-ink">
                Open Scripts <BookOpen size={14} aria-hidden />
              </span>
            </div>
          </div>
        </Link>

        <Link href="/dashboard/tutorials" className="card card--spacious settings-link-tile" aria-label="Open Training">
          <div className="u-display-flex u-gap-var-space-3 u-align-items-flex-start">
            <span className="avatar" aria-hidden>
              <GraduationCap size={20} />
            </span>
            <div className="u-min-width-0">
              <h2 className="u-margin-0 u-font-600-18px-var-serif">Training</h2>
              <p className="text-muted u-font-size-var-text-sm u-margin-6px-0-0 u-line-height-1-6">
                Short guides on getting set up, taking calls, caller privacy and wallet
                charges — mark each one complete as you go.
              </p>
              <span className="u-display-inline-flex u-gap-6px u-margin-top-var-space-3 u-font-size-var-text-xs u-color-var-ink">
                Open Training <GraduationCap size={14} aria-hidden />
              </span>
            </div>
          </div>
        </Link>
      </div>
    </div>
  );
}
