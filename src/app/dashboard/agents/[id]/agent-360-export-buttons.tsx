"use client";

import { useState } from "react";
import type { Agent360Filters, Agent360Tab } from "@/domain/agent-360";
import { buildAgent360ExportUrl, exportNoticeFor } from "./agent-360-view";

interface Agent360ExportButtonsProps {
  agentId: string;
  tab: Agent360Tab;
  filters: Agent360Filters;
}

/**
 * CSV / XLSX export buttons for one tab.
 *
 * The download goes through `fetch` (not a plain anchor) so the response's
 * `X-Export-Truncated: true` header can be read and the honest truncation
 * feedback shown before the file is saved.
 */
export default function Agent360ExportButtons({
  agentId,
  tab,
  filters,
}: Agent360ExportButtonsProps) {
  const [busy, setBusy] = useState<"csv" | "xlsx" | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download(format: "csv" | "xlsx") {
    if (busy) return;
    setBusy(format);
    setError(null);
    setTruncated(false);
    try {
      const response = await fetch(buildAgent360ExportUrl(agentId, tab, filters, format));
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "The export could not be prepared.");
        return;
      }
      setTruncated(exportNoticeFor(response.headers.get("X-Export-Truncated") === "true") !== null);
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `agent-360-${tab}.${format}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch {
      setError("Network error preparing the export.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="filter-bar__group u-flex-wrap-wrap">
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => void download("csv")}
        disabled={busy !== null}
      >
        {busy === "csv" ? "Exporting…" : "Export CSV"}
      </button>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => void download("xlsx")}
        disabled={busy !== null}
      >
        {busy === "xlsx" ? "Exporting…" : "Export XLSX"}
      </button>
      {truncated ? (
        <span role="status" className="filter-bar__meta">
          {exportNoticeFor(true)}
        </span>
      ) : null}
      {error ? (
        <span role="alert" className="text-muted u-font-size-var-text-xs">
          {error}
        </span>
      ) : null}
    </div>
  );
}
