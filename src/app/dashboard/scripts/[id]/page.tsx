"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { FileText } from "lucide-react";

interface Script {
  id: string;
  title: string;
  content: string;
  category: string;
  tags: string[];
  created_at: string;
  updated_at: string;
}

export default function ScriptDetailPage() {
  const { id } = useParams() as { id: string };
  const router = useRouter();
  const [script, setScript] = useState<Script | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/v1/scripts/${id}`).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setScript(body.data);
      }
      setLoading(false);
    });
  }, [id]);

  if (loading) return <div className="dashboard-page"><div className="stack u-gap-var-space-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div></div>;

  if (!script) return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Resources"
        title="Script not found"
        description="This script does not exist or is not shared with your agency."
        actions={<button className="btn btn-ghost btn-sm" onClick={() => router.push("/dashboard/scripts")}>← Back to scripts</button>}
      />
      <EmptyState icon={<FileText size={22} strokeWidth={2} />} title="Nothing to show" message="The script may have been deleted. Go back to the library and pick another one." />
    </div>
  );

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Resources"
        title={script.title}
        description={`${script.category} script · updated ${new Date(script.updated_at).toLocaleDateString()}`}
        actions={<button className="btn btn-ghost btn-sm" onClick={() => router.push("/dashboard/scripts")}>← Back</button>}
      />
      <div className="card u-max-width-720px">
        <div className="card-header">
          <Badge variant="info">{script.category}</Badge>
          <span className="text-mono-sm">Updated {new Date(script.updated_at).toLocaleDateString()}</span>
        </div>
        {script.tags.length > 0 && (
          <div className="u-display-flex u-gap-6px u-margin-bottom-var-space-4">
            {script.tags.map((t) => <Badge key={t} variant="neutral">{t}</Badge>)}
          </div>
        )}
        <div className="script-content script-body">
          {script.content}
        </div>
      </div>
    </div>
  );
}
