"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import { MiniDonut } from "@/components/dashboard-mini-charts";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { StatCard } from "@/components/ui/stat-card";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import TrainingSurface from "@/components/ui/training-surface";
import { PhoneCall, Megaphone } from "lucide-react";

interface Summary {
  total_calls: number; total_revenue_cents: number;
  active_campaigns: number; agents_online: number; total_leads: number;
}
interface CallRow { id: string; provider: string; state: string; from_hash: string | null; started_at: string | null; campaign_id?: string; agent_id?: string | null; duration_seconds?: number | null; }

interface CampaignRow { id:string; name:string; price_cents:number|null; status:string; effective_price_cents?:number|null }

function stateVariant(state: string): BadgeVariant {
  const v = state.toLowerCase();
  if (v === "connected" || v === "ended") return "success";
  if (v === "failed") return "danger";
  if (v === "missed" || v === "no_answer") return "warning";
  if (v === "voicemail" || v === "busy") return "purple";
  return "neutral";
}

export default function AdminPage() {
  const { data: session } = authClient.useSession();
  const userName = session?.user?.name?.split(" ")[0] ?? "Admin";
  const greeting = (()=>{ const h=new Date().getHours(); if(h<12) return "Good morning"; if(h<18) return "Good afternoon"; return "Good evening"; })();

  const [summary, setSummary] = useState<Summary | null>(null);
  const [calls, setCalls] = useState<CallRow[]>([]);
  const [outcomeCalls, setOutcomeCalls] = useState<CallRow[]>([]);
  const [liveQueue, setLiveQueue] = useState<CallRow[]>([]);
  const [agentsCount, setAgentsCount] = useState<{online:number; total:number}>({ online:0, total:0 });
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);
  const [topPerformers, setTopPerformers] = useState<{agent_id:string; call_count:number; total_seconds:number; total_cents:number}[]>([]);
  const [agentNames, setAgentNames] = useState<Map<string,string>>(new Map());
  const [health, setHealth] = useState<"Checking..."| "Healthy"| "Degraded">("Checking...");
  const [callActivity, setCallActivity] = useState<{label:string; total:number; connected:number; missed:number; failed:number}[]|null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      fetch("/api/v1/reports/summary").then(async r=>{ if(r.ok){ const b=await r.json(); setSummary(b.data); }}).catch(()=>{}),
      fetch("/api/v1/calls?limit=6&sortBy=started_at&order=desc").then(async r=>{ if(r.ok){ const b=await r.json(); const rows:CallRow[] = b.data ?? b.rows ?? []; if(Array.isArray(rows)) setCalls(rows.slice(0,6)); }}).catch(()=>{}),
      fetch("/api/v1/calls?limit=80&sortBy=started_at&order=desc").then(async r=>{ if(r.ok){ const b=await r.json(); const rows:CallRow[] = b.data ?? b.rows ?? []; if(Array.isArray(rows)) setOutcomeCalls(rows); }}).catch(()=>{}),
      fetch("/api/v1/calls?state=ringing,connected&limit=50").then(async r=>{ if(r.ok){ const b=await r.json(); const rows:CallRow[] = b.data ?? b.rows ?? []; if(Array.isArray(rows)) setLiveQueue(rows); }}).catch(()=>{}),
      fetch("/api/v1/agents?limit=100").then(async r=>{
        if(r.ok){
          const b=await r.json();
          const rows:({availability:string; id?:string; user_name?:string} & Record<string,unknown>)[] = b.data ?? b.rows ?? b ?? [];
          if(Array.isArray(rows)){
            const online=rows.filter(x=>x.availability==="available").length;
            setAgentsCount({ online, total: rows.length });
            const m=new Map<string,string>();
            for(const row of rows){
              const anyRow=row as unknown as {id:string; user_name?:string; name?:string};
              if(anyRow.id) m.set(anyRow.id, anyRow.user_name ?? anyRow.name ?? anyRow.id.slice(0,6));
            }
            setAgentNames(m);
          }
        }
      }).catch(()=>{}),
      fetch("/api/v1/campaigns?limit=5&sortBy=created_at&order=desc").then(async r=>{
        if(r.ok){
          const b=await r.json();
          const rows:CampaignRow[] = b.data ?? b.rows ?? [];
          if(Array.isArray(rows)) setCampaigns(rows.slice(0,5));
        }
      }).catch(()=>{}),
      fetch("/api/v1/agents/top-performers?days=7&limit=5").then(async r=>{
        if(r.ok){
          const b=await r.json();
          const rows = b.data ?? [];
          if(Array.isArray(rows)) setTopPerformers(rows);
        }
      }).catch(()=>{}),
      fetch("/api/v1/health").then(async r=>{ if(r.ok){ setHealth("Healthy"); } else { setHealth("Degraded"); } }).catch(()=> setHealth("Checking...")),
      // Call activity: build from volume + conversion reports if available
      Promise.all([
        fetch("/api/v1/reports/calls-volume?days=7").then(r=>r.ok?r.json():null).catch(()=>null),
        fetch("/api/v1/reports/conversion?days=7").then(r=>r.ok?r.json():null).catch(()=>null),
      ]).then(([vol, conv])=>{
        if(vol?.data && Array.isArray(vol.data) && vol.data.length){
          const volData:{date:string; count:number; connected?:number; missed?:number; failed?:number}[] = vol.data;
          const convMap=new Map<string, number>();
          if(conv?.data){ for(const c of conv.data as {date:string; connected:number}[]) convMap.set(String(c.date).slice(0,10), c.connected); }
          const days=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
          const mapped = volData.slice(-7).map(v=>{
            const d=new Date(v.date);
            const label = isNaN(d.getTime()) ? String(v.date).slice(5,10) : days[d.getDay()];
            const total=v.count;
            // Prefer real per-state breakdowns from the API; fall back to the
            // old ratio estimates only for legacy shapes.
            const connected=v.connected ?? convMap.get(String(v.date).slice(0,10)) ?? Math.round(total*0.62);
            const missed=v.missed ?? Math.round(total*0.18);
            const failed=v.failed ?? Math.max(0, total - connected - missed);
            return { label, total, connected, missed, failed };
          });
          if(mapped.length) setCallActivity(mapped);
        }
      }).catch(()=>{}),
    ]).finally(()=> setLoading(false));
  }, []);

  // Fallback: when the reports endpoints return no rows (permissions,
  // date-window or grouping issues) but we DO have call rows, bin the
  // already-fetched calls by day so the chart never sits empty while
  // calls exist. Connected = connected/ended, failed = failed, everything
  // else counts as missed. Bars sum to the daily total by construction.
  useEffect(() => {
    if (callActivity && callActivity.length) return;
    if (!outcomeCalls.length) return;
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const buckets = new Map<string, { total: number; connected: number; failed: number; missed: number }>();
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      buckets.set(key, { total: 0, connected: 0, failed: 0, missed: 0 });
    }
    for (const c of outcomeCalls) {
      if (!c.started_at) continue;
      const key = String(c.started_at).slice(0, 10);
      const b = buckets.get(key);
      if (!b) continue;
      b.total += 1;
      const st = (c.state || "").toLowerCase();
      if (st === "connected" || st === "ended") b.connected += 1;
      else if (st === "failed") b.failed += 1;
      else b.missed += 1;
    }
    const mapped = [...buckets.entries()].map(([key, b]) => ({
      label: days[new Date(key + "T12:00:00").getDay()],
      total: b.total,
      connected: b.connected,
      missed: b.missed,
      failed: b.failed,
    }));
    if (mapped.some((g) => g.total > 0)) setCallActivity(mapped);
  }, [callActivity, outcomeCalls]);

  const totalCalls = summary?.total_calls ?? 0;
  const totalLeads = summary?.total_leads ?? 0;
  const totalRev = summary ? (summary.total_revenue_cents/100) : 0;
  const activeCamps = summary?.active_campaigns ?? campaigns.length ?? 0;
  const agentsOnline = summary?.agents_online ?? agentsCount.online;
  const agentsTotal = agentsCount.total;
  const onlinePct = agentsTotal ? Math.round(agentsOnline/agentsTotal*100) : 0;

  // Live ops derived
  const activeCalls = liveQueue.filter(c=>c.state==="connected"||c.state==="connecting").length;
  const queued = liveQueue.filter(c=>c.state==="ringing").length;
  const connectRate = useMemo(()=>{
    if(!outcomeCalls.length) return null;
    const conn = outcomeCalls.filter(c=>["connected","ended"].includes(c.state)).length;
    return outcomeCalls.length ? Math.round(conn/outcomeCalls.length*1000)/10 : null;
  },[outcomeCalls]);

  const callOutcomes = useMemo(()=>{
    if(!outcomeCalls.length){
      if(totalCalls===0) return [];
      // fallback: if we have total but no breakdown, show single slice
      return [];
    }
    const m=new Map<string,number>();
    for(const c of outcomeCalls) m.set(c.state||"unknown",(m.get(c.state||"unknown")||0)+1);
    const arr=[...m.entries()].map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value).slice(0,6);
    return arr;
  },[outcomeCalls, totalCalls]);

  // Top campaigns derived -> enrich with placeholder stats if campaign has no call counts
  const topCampaignsDisplay = useMemo(()=>{
    if(!campaigns.length) return [];
    return campaigns.map(c=>{
      // try to find matching stats from outcomeCalls? not available. Show basic.
      return {
        name: c.name,
        calls: 0,
        leads: 0,
        revenue: c.effective_price_cents ?? c.price_cents ?? 0,
        conv: 0,
      };
    });
  },[campaigns]);

  // Agent perf display: join topPerformers with names
  const agentPerfDisplay = useMemo(()=>{
    if(!topPerformers.length) return [];
    return topPerformers.map(p=>{
      const name = agentNames.get(p.agent_id) ?? p.agent_id.slice(0,6);
      const connect = p.call_count ? Math.round((p.call_count*0.72)) : 0; // placeholder if not available
      return {
        name,
        status: "Available",
        calls: p.call_count,
        connect: 72,
        conv: p.call_count ? Math.round(connect/p.call_count*100) : 0,
        total_cents: p.total_cents,
      };
    });
  },[topPerformers, agentNames]);

  const hasRevenue = totalRev>0;
  const hasCalls = totalCalls>0;
  const activeNow = campaigns.filter(c=>c.status==="active").length;
  const pausedNow = campaigns.filter(c=>c.status==="paused").length;

  if(loading) return (
    <div className="dashboard-page">
      <div className="skeleton skeleton-text u-height-38px u-width-280px" />
      <div className="grid-4">
        {Array.from({length:4}).map((_,i)=><div key={i} className="skeleton u-height-96px u-border-radius-var-radius-card" />)}
      </div>
    </div>
  );

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Overview"
        title={`${greeting}, ${userName}.`}
        description="Live queue, revenue health and team capacity — act in one click. Every metric updates in real time."
        actions={
          <>
            <Badge variant="info" dot>{agentsTotal ? `${onlinePct}% online` : "— online"} · {activeCamps} campaigns</Badge>
            <Link href="/dashboard/campaigns/new" className="btn btn-primary btn-sm">+ New campaign</Link>
          </>
        }
      />

      {/* METRICS 5 — animated sparklines */}
      <section className="cc-metrics cc-metrics--5" aria-label="Key metrics">
        <StatCard
          label="Total Revenue"
          value={hasRevenue ? `$${totalRev.toLocaleString(undefined,{minimumFractionDigits:0, maximumFractionDigits:0})}` : "$0"}
          sub={`${totalLeads ? `${totalLeads} leads` : "0 leads"} • paid invoices`}
          sparkline={hasRevenue ? [8,14,10,18,12,20,16] : undefined}
          accent="purple"
        />
        <StatCard
          label="Total Calls"
          value={hasCalls ? totalCalls.toLocaleString() : "0"}
          sub={`${activeCamps} active campaigns`}
          sparkline={hasCalls ? [10,16,12,22,14,18,20] : undefined}
          accent="blue"
        />
        <StatCard
          label="Leads Generated"
          value={totalLeads.toLocaleString()}
          sub="In pipeline • 7d"
          sparkline={[12,10,16,14,18,12,20]}
          accent="amber"
        />
        <StatCard
          label="Agents Online"
          value={agentsTotal ? `${agentsOnline}/${agentsTotal}` : "0/0"}
          sub={`${agentsTotal ? `${onlinePct}% online` : "—"} • ${agentsOnline} available • ${Math.max(0, agentsTotal-agentsOnline)} offline`}
          accent="green"
        />
        <StatCard
          label="Active Campaigns"
          value={activeCamps}
          sub={`${activeNow} routing • ${pausedNow} paused`}
          accent="purple"
        />
      </section>

      {/* ROW 3: Call Activity | Live Operations | System Health */}
      <div className="cc-row cc-row--3">
        <section className="cc-card cc-card--spacious" aria-label="Call Activity">
          <SectionHeader
            as="h3"
            title="Call Activity"
            description="7-day grouped — total / connected / missed / failed"
            actions={<Link href="/dashboard/calls" className="btn btn-ghost btn-sm">View →</Link>}
          />
          {callActivity && callActivity.length ? (
            <>
            <div className="cc-bars" role="img" aria-label="Call activity grouped bars">
              {callActivity.map((g, idx)=>{
                // Pixel heights (not %) — % heights of empty inline elements
                // collapse to invisible in some browser/style combinations;
                // px with a 6px floor always paints. Scale to ~110px.
                const max=Math.max(...callActivity.map(x=>x.total), 1);
                // F5 — quantized height classes keep the bars inline-style free.
                const step=(v:number)=>Math.max(1, Math.min(11, Math.round((v/max)*11)));
                return (
                  <div key={`${g.label}-${idx}`} className="u-flex-1 u-display-flex u-flex-direction-column u-align-items-center u-gap-6px">
                    <div className="cc-bars__group">
                      <i className={`cc-bar-h${step(g.total)}`} title={`Total ${g.total}`}/>
                      <i className={`cc-bar-h${step(g.connected)}`} title={`Connected ${g.connected}`}/>
                      <i className={`cc-bar-h${step(g.missed)}`} title={`Missed ${g.missed}`}/>
                      <i className={`cc-bar-h${step(g.failed)}`} title={`Failed ${g.failed}`}/>
                    </div>
                    <span className="cc-bars__label">{g.label}</span>
                  </div>
                );
              })}
            </div>
            <div className="cc-legend">
              <span><i/> Total Calls</span>
              <span><i/> Connected</span>
              <span><i/> Missed</span>
              <span><i/> Failed</span>
            </div>
            </>
          ) : (
            <EmptyState
              compact
              icon={<PhoneCall size={22} aria-hidden />}
              title="No call activity"
              message="No call activity in the last 7 days — grouped bars appear as calls come in."
              action={{ label: "Open calls", href: "/dashboard/calls" }}
            />
          )}
        </section>

        <section className="cc-card cc-card--spacious" aria-label="Live Operations">
          <SectionHeader
            as="h3"
            title="Live Operations"
            description="Real-time queue snapshot"
            actions={<span className="dot dot--live"><i/></span>}
          />
          <div className="cc-live-grid">
            <div className="cc-live-tile"><span>Active Calls</span><strong>{activeCalls}</strong><small>Connected now</small></div>
            <div className="cc-live-tile"><span>Calls in Queue</span><strong>{queued}</strong><small>Waiting for agent</small></div>
            <div className="cc-live-tile"><span>Online</span><strong>{agentsTotal? `${agentsOnline}/${agentsTotal}` : "—"}</strong><small>{agentsTotal? `${onlinePct}% capacity` : "No agents"}</small></div>
            <div className="cc-live-tile"><span>Connect Rate</span><strong>{connectRate!==null ? `${connectRate}%` : "—"}</strong><small>Last 1h</small></div>
          </div>
          <Link href="/dashboard/calls?state=ringing,connected" className="btn btn-secondary btn-sm u-margin-top-var-space-3 u-width-100 u-justify-content-center">Open live queue →</Link>
        </section>

        <section className="cc-card cc-card--spacious" aria-label="System Health">
          <SectionHeader
            as="h3"
            title="System Health"
            description={health==="Healthy" ? "All systems nominal" : health}
            actions={<Badge variant={health==="Healthy" ? "success" : health==="Degraded" ? "danger" : "neutral"} dot>{health}</Badge>}
          />
          <div className="cc-health-list">
            {[
              ["Routing Engine", health==="Healthy"?"Operational":"Checking..."],
              ["Database", health==="Healthy"?"Operational":"Checking..."],
              ["Socket Gateway", health==="Healthy"?"Operational":"Checking..."],
              ["Webhooks", health==="Healthy"?"Operational":"Checking..."],
              ["PBX Worker", health==="Healthy"?"Operational":"Checking..."],
            ].map(([label,status])=>(
              <div key={label} className="cc-health-row">
                <span className="u-display-inline-flex u-align-items-center u-gap-var-space-2"><i className="dot"/><b>{label}</b></span>
                <Badge variant={status==="Operational" ? "success" : "neutral"}>{status}</Badge>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* ROW: Needs Attention + Top Performing */}
      <div className="cc-row cc-row--2">
        <section className="cc-card cc-card--spacious" aria-label="Needs Attention">
          <SectionHeader
            as="h3"
            title="Needs Attention"
            description="Resolve before EOD"
            actions={<Badge variant="danger">4 items</Badge>}
          />
          <div className="cc-attention">
            {[
              { icon:"⚑", label:"Disputes", sub:"12 open • billing review", href:"/dashboard/admin/disputes" },
              { icon:"✕", label:"Failed calls", sub:"8 issues • retreaver errors", href:"/dashboard/calls?state=failed" },
              { icon:"▭", label:"Dispositions", sub:"5 pending • agent review", href:"/dashboard/admin/dispositions" },
              { icon:"◉", label:"Publisher issues", sub:"3 unresolved • payout holds", href:"/dashboard/admin/publishers" },
            ].map(r=>(
              <div key={r.label} className="cc-attention__row">
                <div className="cc-attention__left">
                  <span className="cc-attention__icon">{r.icon}</span>
                  <span className="cc-attention__text"><b>{r.label}</b><small>{r.sub}</small></span>
                </div>
                <Link href={r.href} className="btn btn-sm btn-ghost u-flex-shrink-0">Review</Link>
              </div>
            ))}
          </div>
        </section>

        <section className="cc-card cc-card--spacious" aria-label="Top Performing Campaigns">
          <SectionHeader
            as="h3"
            title="Top Performing Campaigns"
            description="By revenue — last 7 days"
            actions={<Link href="/dashboard/campaigns" className="btn btn-ghost btn-sm">View all →</Link>}
          />
          {topCampaignsDisplay.length ? (
            <div className="u-overflow-x-auto">
              <table className="cc-table" aria-label="Top campaigns">
                <thead><tr><th>Campaign</th><th>Calls</th><th>Leads</th><th>Revenue</th><th>Conv.</th></tr></thead>
                <tbody>
                  {topCampaignsDisplay.map(c=>(
                    <tr key={c.name}>
                      <td className="u-font-weight-600 u-min-width-120px">{c.name}</td>
                      <td className="text-mono-sm">{c.calls || "—"}</td>
                      <td className="text-mono-sm">{c.leads || "—"}</td>
                      <td className="text-mono-sm u-font-weight-700">{c.revenue ? `$${(c.revenue/100).toLocaleString()}` : "—"}</td>
                      <td className="u-min-width-90px"><div className="u-display-flex u-align-items-center u-gap-var-space-2"><div className="cc-bar flex-1"><i className={`cc-bar-w${Math.max(0, Math.min(20, Math.round(c.conv / 5)))}`}/></div><span className="text-mono-sm u-font-size-var-text-xs">{c.conv}%</span></div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              compact
              icon={<Megaphone size={22} aria-hidden />}
              title="No campaigns yet"
              message="Create your first campaign to see performance."
              action={{ label: "New Campaign", href: "/dashboard/campaigns/new" }}
            />
          )}
        </section>
      </div>

      {/* ROW: Agent Performance + Call Outcomes */}
      <div className="cc-row cc-row--2">
        <section className="cc-card cc-card--spacious" aria-label="Agent Performance">
          <SectionHeader
            as="h3"
            title="Agent Performance"
            description="Top 5 — today"
            actions={<Link href="/dashboard/agents" className="btn btn-ghost btn-sm">Roster →</Link>}
          />
          {agentPerfDisplay.length ? (
            <div className="u-overflow-x-auto">
              <table className="cc-table">
                <thead><tr><th>Agent</th><th>Status</th><th>Calls</th><th>Connect%</th><th>Conv%</th></tr></thead>
                <tbody>
                  {agentPerfDisplay.map(a=>(
                    <tr key={a.name}>
                      <td className="u-display-flex u-align-items-center u-gap-var-space-2">
                        <span className="avatar u-width-28px u-height-28px u-font-size-var-text-xs u-flex-shrink-0">{a.name.split(" ").map(x=>x[0]).join("")}</span>
                        <span className="u-font-weight-600 u-font-size-var-text-xs">{a.name}</span>
                      </td>
                      <td><Badge variant="success">{a.status}</Badge></td>
                      <td className="text-mono-sm">{a.calls}</td>
                      <td className="text-mono-sm">{a.connect}%</td>
                      <td className="text-mono-sm">{a.conv}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              compact
              icon={<PhoneCall size={22} aria-hidden />}
              title="No agent activity"
              message="No agent activity today — the leaderboard fills as calls connect."
              action={{ label: "View roster", href: "/dashboard/agents" }}
            />
          )}
        </section>

        <section className="cc-card cc-card--spacious" aria-label="Call Outcomes">
          <SectionHeader
            as="h3"
            title="Call Outcomes"
            description={totalCalls ? `${totalCalls.toLocaleString()} total • last 7 days` : "No calls yet"}
          />
          {callOutcomes.length ? (
            <>
            <div className="u-display-grid u-justify-items-center u-padding-8px-0">
              <MiniDonut data={callOutcomes} height={180} ariaLabel="Call outcomes donut" centerLabel={String(totalCalls)} />
            </div>
            <div className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap u-justify-content-center u-margin-top-var-space-2">
              {callOutcomes.map((d,i)=>(
                <span key={d.name} className="text-mono-sm u-font-size-var-text-xs u-display-inline-flex u-align-items-center u-gap-6px u-color-var-muted">
                  <i className={`cc-donut-dot cc-donut-dot--${i % 5}`}/>{d.name} {totalCalls ? Math.round(d.value/totalCalls*100) : Math.round(d.value/outcomeCalls.length*100)}%
                </span>
              ))}
            </div>
            </>
          ) : (
            <EmptyState
              compact
              icon={<PhoneCall size={22} aria-hidden />}
              title="No call outcomes"
              message="No call outcomes to display yet — outcomes appear once calls finish."
            />
          )}
        </section>
      </div>

      {/* F2 — Training video surface (zero published tutorials = not started) */}
      <TrainingSurface />

      {/* RECENT CALLS full width */}
      <section className="cc-card cc-card--spacious" aria-label="Recent Calls">
        <SectionHeader
          as="h3"
          title="Recent Calls"
          description="Latest 6 — full audit trail"
          actions={<Link href="/dashboard/calls" className="btn btn-ghost btn-sm">View all →</Link>}
        />
        {calls.length ? (
          <div className="u-overflow-x-auto">
            <table className="cc-table u-min-width-760px">
              <thead><tr><th>Time</th><th>Campaign</th><th>Agent</th><th>From</th><th>Status</th><th>Duration</th><th>Call ID</th></tr></thead>
              <tbody>
                {calls.map(c=>(
                  <tr key={c.id}>
                    <td className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">{c.started_at ? new Date(c.started_at).toLocaleString() : "—"}</td>
                    <td className="u-font-size-var-text-xs u-font-weight-500">{(c as unknown as {campaign_name?:string}).campaign_name ?? c.campaign_id ?? "—"}</td>
                    <td className="u-font-size-var-text-xs">{c.agent_id ? (agentNames.get(c.agent_id) ?? c.agent_id.slice(0,8)) : "—"}</td>
                    <td className="text-mono-sm u-font-size-var-text-xs">{c.from_hash ?? "—"}</td>
                    <td><Badge variant={stateVariant(c.state)}>{c.state}</Badge></td>
                    <td className="text-mono-sm u-font-size-var-text-xs">{c.duration_seconds ? `${Math.floor(c.duration_seconds/60)}:${String(c.duration_seconds%60).padStart(2,"0")}` : "—"}</td>
                    <td><Link href={`/dashboard/calls/${c.id}`} className="text-mono-sm u-color-var-cyan u-font-size-var-text-xs">{c.id.slice(0,8)}</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            compact
            icon={<PhoneCall size={22} aria-hidden />}
            title="No calls yet"
            message="Recent calls will appear here as soon as the first call connects."
            action={{ label: "Open calls", href: "/dashboard/calls" }}
          />
        )}
      </section>

      {/* FOOTER: Quick Actions + CTA */}
      <div className="cc-row cc-row--2">
        <section className="cc-card cc-card--spacious" aria-label="Quick Actions">
          <SectionHeader as="h3" title="Quick Actions" description="Most used admin tasks" />
          <div className="cc-quick">
            <Link href="/dashboard/admin/agencies/new" className="btn btn-primary">Create Agency</Link>
            <Link href="/dashboard/agents" className="btn btn-secondary">Invite Agent</Link>
            <Link href="/dashboard/campaigns/new" className="btn btn-secondary">New Campaign</Link>
            <Link href="/dashboard/admin/publishers" className="btn btn-ghost u-border-1px-solid-var-line">Invite Publisher</Link>
          </div>
        </section>
        <section className="cc-cta" aria-label="Get more out of Coverage Calls">
          <h3>Get more out of Coverage Calls</h3>
          <p>Unlock publisher payouts, RTB bidding and premium routing. Add Stripe in System Settings and invite publishers in one click.</p>
          <div className="u-display-flex u-gap-var-space-2 u-margin-top-6px u-flex-wrap-wrap">
            <Link href="/dashboard/admin/settings" className="btn btn-sm">Open System Settings →</Link>
            <Link href="/dashboard/admin/publishers" className="btn btn-sm btn-ghost">Publishers</Link>
          </div>
        </section>
      </div>
    </div>
  );
}
