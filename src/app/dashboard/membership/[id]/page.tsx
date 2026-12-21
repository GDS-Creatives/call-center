"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { UserX } from "lucide-react";
import EmptyState from "@/components/empty-state";
import Skeleton from "@/components/skeleton";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge } from "@/components/ui/badge";

interface MembershipDetail {
  id: string;
  agency_id: string;
  user_id: string;
  role: string;
  status: string;
}

const ROLE_PERMISSIONS: Record<string, string[]> = {
  admin: ["Full platform access", "Can manage agencies, users, and billing"],
  agent: ["View leads and calls", "Recharge wallet, manage affiliate settings"],
};

export default function MembershipDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const [membership, setMembership] = useState<MembershipDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/v1/memberships/${id}`).then(async (res) => {
      if (res.ok) {
        const b = await res.json();
        setMembership(b.data);
      }
      setLoading(false);
    });
  }, [id]);

  if (loading) return (
    <div className="dashboard-page">
      <PageHeader eyebrow="Settings" title="Membership Detail" />
      <Skeleton variant="text" count={4} />
    </div>
  );

  if (!membership) return (
    <div className="dashboard-page">
      <PageHeader eyebrow="Settings" title="Membership" />
      <div className="card card--spacious">
        <EmptyState
          icon={<UserX size={22} strokeWidth={2} />}
          title="Membership not found"
          message="This membership may have been removed, or the link is out of date."
          action={{ label: "Back to membership", onClick: () => router.push("/dashboard/membership") }}
        />
      </div>
    </div>
  );

  const permissions = ROLE_PERMISSIONS[membership.role] ?? ["Custom permissions"];

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Settings"
        title="Membership Detail"
        description="Role, status and permissions for this membership."
        actions={
          <button className="btn btn-ghost btn-sm" onClick={() => router.push("/dashboard/membership")}>Back</button>
        }
      />
      <div className="split">
        <section className="card card--spacious" aria-label="Membership details">
          <SectionHeader title="Details" />
          <dl className="data-list u-margin-top-var-space-3">
            <dt>Membership ID</dt><dd className="text-mono-sm">{membership.id}</dd>
            <dt>User ID</dt><dd className="text-mono-sm">{membership.user_id}</dd>
            <dt>Agency ID</dt><dd className="text-mono-sm">{membership.agency_id}</dd>
          </dl>
        </section>
        <section className="card card--spacious" aria-label="Role and status">
          <SectionHeader title="Role & Status" />
          <dl className="data-list u-margin-top-var-space-3">
            <dt>Role</dt><dd><Badge variant="default">{membership.role}</Badge></dd>
            <dt>Status</dt><dd><Badge variant={membership.status === "active" ? "success" : "default"}>{membership.status}</Badge></dd>
          </dl>
          <h3 className="card-section-title u-margin-top-var-space-5">Permissions</h3>
          <ul className="u-padding-left-var-space-4 u-font-size-var-text-sm u-line-height-1-8">
            {permissions.map((p, i) => <li key={i}>{p}</li>)}
          </ul>
        </section>
      </div>
    </div>
  );
}
