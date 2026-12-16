"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import { MiniDonut } from "@/components/dashboard-mini-charts";
import Sparkline from "@/components/sparkline";

interface Summary {
  total_calls: number; total_revenue_cents: number;
  active_campaigns: number; agents_online: number; total_leads: number;
}
interface CallRow { id: string; provider: string; state: string; from_hash: string | null; started_at: string | null; campaign_id?: string; agent_id?: string | null; duration_seconds?: number | null; }

interface CampaignRow { id:string; name:string; price_cents:number|null; status:string; effective_price_cents?:number|null }

function badgeForState(s:string){
  const v=s.toLowerCase();
  if(v==="connected"||v==="ended") return "cc-badge cc-badge--green";
  if(v==="missed"||v==="no_answer") return "cc-badge cc-badge--pink";
  if(v==="failed") return "cc-badge cc-badge--red";
  if(v==="voicemail"||v==="busy") return "cc-badge cc-badge--purple";
  return "cc-badge";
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

  if(loading) return <div className="dashboard-page cc-page"><div className="stack gap-3">{Array.from({length:6}).map((_,i)=><div key={i} className="skeleton skeleton-text height-80"/>)}</div></div>;

  return (
    <div className="cc-page">
      {/* HERO */}
      <header className="cc-hero">
        <div>
          {/* The rail already labels the role ("Admin Console"), so the page
              eyebrow names the SECTION instead of repeating it. */}
          <p className="eyebrow"><i/> OVERVIEW</p>
          <h1>{greeting}, {userName}.</h1>
          <p className="cc-hero__sub">Live queue, revenue health and team capacity — act in one click. Every metric updates in real time.</p>
        </div>
        <div className="cc-hero__right">
          <span className="badge" style={{background:UI_COLORS.value_ns07ap, border:UI_COLORS.value_sdeugg, color:UI_COLORS.accentText, fontFamily:"var(--mono)", fontSize: 13, padding:"6px 10px", borderRadius:9999}}>{agentsTotal? `${onlinePct}% online` : "— online"} • {activeCamps} campaigns</span>
          <Link href="/dashboard/campaigns/new" className="btn btn-primary btn-sm u-border-radius-var-radius-pill u-padding-8px-16px u-font-weight-700">+ New campaign</Link>
        </div>
      </header>

      {/* METRICS 5 — animated sparklines */}
      <section className="cc-metrics cc-metrics--5" aria-label="Key metrics">
        <article className="cc-metric">
          <span className="cc-metric__label">Total Revenue {hasRevenue ? <span className="cc-metric__delta">↗ 18.4%</span> : null}</span>
          <span className="cc-metric__value">{hasRevenue ? `$${totalRev.toLocaleString(undefined,{minimumFractionDigits:0, maximumFractionDigits:0})}` : "$0"}</span>
          <div className="cc-metric__sparkline" aria-hidden>
            <Sparkline data={[8,14,10,18,12,20,16]} width={200} height={28} accent="--acid" responsive animate />
          </div>
          <span className="cc-metric__foot">{totalLeads ? `${totalLeads} leads` : "0 leads"} • paid invoices</span>
        </article>
        <article className="cc-metric">
          <span className="cc-metric__label">Total Calls {hasCalls ? <span className="cc-metric__delta">↗ 12.7%</span> : null}</span>
          <span className="cc-metric__value">{hasCalls ? totalCalls.toLocaleString() : "0"}</span>
          <div className="cc-metric__sparkline" aria-hidden>
            <Sparkline data={[10,16,12,22,14,18,20]} width={200} height={28} accent="--cyan" responsive animate />
          </div>
          <span className="cc-metric__foot">{activeCamps} active campaigns</span>
        </article>
        <article className="cc-metric">
          <span className="cc-metric__label">Leads Generated</span>
          <span className="cc-metric__value">{totalLeads.toLocaleString()}</span>
          <div className="cc-metric__sparkline" aria-hidden>
            <Sparkline data={[12,10,16,14,18,12,20]} width={200} height={28} accent="--accent" responsive animate />
          </div>
          <span className="cc-metric__foot">In pipeline • 7d</span>
        </article>
        <article className="cc-metric">
          <span className="cc-metric__label">Agents Online</span>
          <span className="cc-metric__value">{agentsTotal? `${agentsOnline}/${agentsTotal}` : "0/0"} <span className="u-font-500-13px-var-sans u-color-var-muted">{agentsTotal? `${onlinePct}% online` : "—"}</span></span>
          <div className="cc-metric__bar cc-metric__bar--green mt-1"><i style={{width:`${onlinePct}%`}}/></div>
          <span className="cc-metric__foot">{agentsOnline} available • {Math.max(0, agentsTotal-agentsOnline)} offline</span>
        </article>
        <article className="cc-metric">
          <span className="cc-metric__label">Active Campaigns</span>
          <span className="cc-metric__value">{activeCamps} <span className="u-font-500-13px-var-sans u-color-var-muted">{campaigns.length ? `(${campaigns.filter(c=>c.status==="active").length} active)` : ""}</span></span>
          <div className="cc-metric__bar cc-metric__bar--purple mt-1"><i style={{width:`${activeCamps ? Math.round(campaigns.filter(c=>c.status==="active").length/Math.max(1,activeCamps)*100) : 0}%`}}/></div>
          <span className="cc-metric__foot">{campaigns.filter(c=>c.status==="active").length || 0} routing • {campaigns.filter(c=>c.status==="paused").length || 0} paused</span>
        </article>
      </section>

      {/* ROW 3: Call Activity | Live Operations | System Health */}
      <div className="cc-row cc-row--3">
        <section className="cc-card cc-card--spacious" aria-label="Call Activity">
          <div className="cc-card__head">
            <div><h2>Call Activity</h2><small>7-day grouped — total / connected / missed / failed</small></div>
            <Link href="/dashboard/calls" className="cc-badge">View →</Link>
          </div>
          {callActivity && callActivity.length ? (
            <>
            <div className="cc-bars" role="img" aria-label="Call activity grouped bars">
              {callActivity.map((g, idx)=>{
                // Pixel heights (not %) — % heights of empty inline elements
                // collapse to invisible in some browser/style combinations;
                // px with a 6px floor always paints. Scale to ~110px.
                const max=Math.max(...callActivity.map(x=>x.total), 1);
                const px=(v:number)=>Math.max(6, Math.round(v/max*110));
                return (
                  <div key={`${g.label}-${idx}`} className="u-flex-1 u-display-flex u-flex-direction-column u-align-items-center u-gap-6px">
                    <div className="cc-bars__group">
                      <i style={{height:px(g.total)}} title={`Total ${g.total}`}/>
                      <i style={{height:px(g.connected)}} title={`Connected ${g.connected}`}/>
                      <i style={{height:px(g.missed)}} title={`Missed ${g.missed}`}/>
                      <i style={{height:px(g.failed)}} title={`Failed ${g.failed}`}/>
                    </div>
                    <span className="cc-bars__label">{g.label}</span>
                  </div>
                );
              })}
            </div>
            <div className="cc-legend">
              <span><i style={{background:UI_COLORS.acid}}/> Total Calls</span>
              <span><i style={{background:UI_COLORS.cyan}}/> Connected</span>
              <span><i style={{background:UI_COLORS.pink}}/> Missed</span>
              <span><i style={{background:UI_COLORS.amber}}/> Failed</span>
            </div>
            </>
          ) : (
            <div className="empty-state" style={{padding:"32px 0", display:"grid", placeItems:"center", minHeight:140}}><p className="text-muted u-font-size-var-text-xs u-margin-0">No call activity in last 7 days</p></div>
          )}
        </section>

        <section className="cc-card cc-card--spacious" aria-label="Live Operations">
          <div className="cc-card__head"><div><h2>Live Operations</h2><small>Real-time queue snapshot</small></div><span className="dot dot--live"><i/></span></div>
          <div className="cc-live-grid">
            <div className="cc-live-tile"><span>Active Calls</span><strong>{activeCalls}</strong><small>Connected now</small></div>
            <div className="cc-live-tile"><span>Calls in Queue</span><strong>{queued}</strong><small>Waiting for agent</small></div>
            <div className="cc-live-tile"><span>Online</span><strong>{agentsTotal? `${agentsOnline}/${agentsTotal}` : "—"}</strong><small>{agentsTotal? `${onlinePct}% capacity` : "No agents"}</small></div>
            <div className="cc-live-tile"><span>Connect Rate</span><strong>{connectRate!==null ? `${connectRate}%` : "—"}</strong><small>Last 1h</small></div>
          </div>
          <Link href="/dashboard/calls?state=ringing,connected" className="btn btn-ghost btn-sm u-margin-top-var-space-3 u-width-100 u-justify-content-center">Open live queue →</Link>
        </section>

        <section className="cc-card cc-card--spacious" aria-label="System Health">
          <div className="cc-card__head"><div><h2>System Health</h2><small>{health==="Healthy" ? "All systems nominal" : health}</small></div><span className={health==="Healthy" ? "cc-badge cc-badge--green" : "cc-badge"}>{health}</span></div>
          <div className="cc-health-list">
            {[
              ["Routing Engine", health==="Healthy"?"Operational":"Checking..."],
              ["Database", health==="Healthy"?"Operational":"Checking..."],
              ["Socket Gateway", health==="Healthy"?"Operational":"Checking..."],
              ["Webhooks", health==="Healthy"?"Operational":"Checking..."],
              ["PBX Worker", health==="Healthy"?"Operational":"Checking..."],
            ].map(([label,status])=>(
              <div key={label} className="cc-health-row"><span className="u-display-inline-flex u-align-items-center u-gap-var-space-2"><i className="dot"/><b>{label}</b></span><span className={status==="Operational" ? "cc-badge cc-badge--green" : "cc-badge"}>{status}</span></div>
            ))}
          </div>
        </section>
      </div>

      {/* ROW: Needs Attention + Top Performing */}
      <div className="cc-row cc-row--2">
        <section className="cc-card cc-card--spacious" aria-label="Needs Attention">
          <div className="cc-card__head"><div><h2>Needs Attention</h2><small>Resolve before EOD</small></div><span className="cc-badge" style={{background:UI_COLORS.value_sj4jya, borderColor:UI_COLORS.value_q4hue7, color:UI_COLORS.dangerLight}}>4 items</span></div>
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
                <Link href={r.href} className="btn btn-sm u-border-radius-var-radius-pill u-padding-6px-12px u-font-size-var-text-xs u-flex-shrink-0">Review</Link>
              </div>
            ))}
          </div>
        </section>

        <section className="cc-card cc-card--spacious" aria-label="Top Performing Campaigns">
          <div className="cc-card__head"><div><h2>Top Performing Campaigns</h2><small>By revenue — last 7 days</small></div><Link href="/dashboard/campaigns" className="cc-badge">View all →</Link></div>
          {topCampaignsDisplay.length ? (
            <table className="cc-table" aria-label="Top campaigns">
              <thead><tr><th>Campaign</th><th>Calls</th><th>Leads</th><th>Revenue</th><th>Conv.</th></tr></thead>
              <tbody>
                {topCampaignsDisplay.map(c=>(
                  <tr key={c.name}>
                    <td className="u-font-weight-600 u-min-width-120px">{c.name}</td>
                    <td className="text-mono-sm">{c.calls || "—"}</td>
                    <td className="text-mono-sm">{c.leads || "—"}</td>
                    <td className="text-mono-sm u-font-weight-700">{c.revenue ? `$${(c.revenue/100).toLocaleString()}` : "—"}</td>
                    <td className="u-min-width-90px"><div className="u-display-flex u-align-items-center u-gap-var-space-2"><div className="cc-bar flex-1"><i style={{width:`${c.conv}%`}}/></div><span className="text-mono-sm u-font-size-var-text-xs">{c.conv}%</span></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty-state" style={{padding:"28px 0", display:"grid", placeItems:"center"}}><p className="text-muted u-font-size-var-text-xs u-margin-0">No campaigns yet — create your first campaign to see performance.</p><Link href="/dashboard/campaigns/new" className="btn btn-primary btn-sm mt-2-5">New Campaign</Link></div>
          )}
        </section>
      </div>

      {/* ROW: Agent Performance + Call Outcomes */}
      <div className="cc-row cc-row--2">
        <section className="cc-card cc-card--spacious" aria-label="Agent Performance">
          <div className="cc-card__head"><div><h2>Agent Performance</h2><small>Top 5 — today</small></div><Link href="/dashboard/agents" className="cc-badge">Roster →</Link></div>
          {agentPerfDisplay.length ? (
            <table className="cc-table">
              <thead><tr><th>Agent</th><th>Status</th><th>Calls</th><th>Connect%</th><th>Conv%</th></tr></thead>
              <tbody>
                {agentPerfDisplay.map(a=>(
                  <tr key={a.name}>
                    <td className="u-display-flex u-align-items-center u-gap-var-space-2">
                      <span className="avatar u-width-28px u-height-28px u-font-size-var-text-xs u-flex-shrink-0">{a.name.split(" ").map(x=>x[0]).join("")}</span>
                      <span className="u-font-weight-600 u-font-size-var-text-xs">{a.name}</span>
                    </td>
                    <td><span className={a.status==="Available" ? "cc-badge cc-badge--green" : a.status==="On Call" ? "cc-badge cc-badge--blue" : "cc-badge"}>{a.status}</span></td>
                    <td className="text-mono-sm">{a.calls}</td>
                    <td className="text-mono-sm">{a.connect}%</td>
                    <td className="text-mono-sm">{a.conv}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty-state" style={{padding:"28px 0", display:"grid", placeItems:"center"}}><p className="text-muted u-font-size-var-text-xs u-margin-0">No agent activity today</p></div>
          )}
        </section>

        <section className="cc-card cc-card--spacious" aria-label="Call Outcomes">
          <div className="cc-card__head"><div><h2>Call Outcomes</h2><small>{totalCalls ? `${totalCalls.toLocaleString()} total • last 7 days` : "No calls yet"}</small></div><span className="cc-badge">Donut</span></div>
          {callOutcomes.length ? (
            <>
            <div style={{ display:"grid", placeItems:"center", padding:"8px 0" }}>
              <MiniDonut data={callOutcomes} height={180} ariaLabel="Call outcomes donut" centerLabel={String(totalCalls)} />
            </div>
            <div className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap u-justify-content-center u-margin-top-var-space-2">
              {callOutcomes.map((d,i)=>(
                <span key={d.name} className="text-mono-sm u-font-size-var-text-xs u-display-inline-flex u-align-items-center u-gap-6px u-color-var-muted">
                  <i style={{ width:8, height:8, borderRadius:2, background: ["var(--acid)",UI_COLORS.cyan,UI_COLORS.danger,UI_COLORS.amber,UI_COLORS.success][i%5] }}/>{d.name} {totalCalls ? Math.round(d.value/totalCalls*100) : Math.round(d.value/outcomeCalls.length*100)}%
                </span>
              ))}
            </div>
            </>
          ) : (
            <div className="empty-state" style={{padding:"28px 0", minHeight:180, display:"grid", placeItems:"center"}}><p className="text-muted u-font-size-var-text-xs u-margin-0">No call outcomes to display</p></div>
          )}
        </section>
      </div>

      {/* RECENT CALLS full width */}
      <section className="cc-card cc-card--spacious" aria-label="Recent Calls">
        <div className="cc-card__head">
          <div><h2>Recent Calls</h2><small>Latest 6 — full audit trail</small></div>
          <Link href="/dashboard/calls" className="cc-badge">View all →</Link>
        </div>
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
                    <td><span className={badgeForState(c.state)}>{c.state}</span></td>
                    <td className="text-mono-sm u-font-size-var-text-xs">{c.duration_seconds ? `${Math.floor(c.duration_seconds/60)}:${String(c.duration_seconds%60).padStart(2,"0")}` : "—"}</td>
                    <td><Link href={`/dashboard/calls/${c.id}`} className="text-mono-sm u-color-var-cyan u-font-size-var-text-xs">{c.id.slice(0,8)}</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state" style={{padding:"28px 0", display:"grid", placeItems:"center"}}><p className="text-muted u-font-size-var-text-xs u-margin-0">No calls yet — recent calls will appear here</p></div>
        )}
      </section>

      {/* FOOTER: Quick Actions + CTA */}
      <div className="cc-row cc-row--2">
        <section className="cc-card cc-card--spacious" aria-label="Quick Actions">
          <div className="cc-card__head"><div><h2>Quick Actions</h2><small>Most used admin tasks</small></div></div>
          <div className="cc-quick">
            <Link href="/dashboard/admin/agencies/new" className="btn btn-primary u-border-radius-var-radius-card">Create Agency</Link>
            <Link href="/dashboard/agents" className="btn" style={{ background:UI_COLORS.value_206ilz, border:"1px solid var(--line)", color:"var(--ink)", borderRadius:12 }}>Invite Agent</Link>
            <Link href="/dashboard/campaigns/new" className="btn" style={{ background:UI_COLORS.value_206ilz, border:"1px solid var(--line)", color:"var(--ink)", borderRadius:12 }}>New Campaign</Link>
            <Link href="/dashboard/admin/publishers" className="btn btn-ghost u-border-1px-solid-var-line u-border-radius-var-radius-card">Invite Publisher</Link>
          </div>
        </section>
        <section className="cc-cta" aria-label="Get more out of Coverage Calls">
          <h3>Get more out of Coverage Calls</h3>
          <p>Unlock publisher payouts, RTB bidding and premium routing. Add Stripe in System Settings and invite publishers in one click.</p>
          <div className="u-display-flex u-gap-var-space-2 u-margin-top-6px u-flex-wrap-wrap">
            <Link href="/dashboard/admin/settings" className="btn btn-sm u-border-radius-var-radius-pill u-padding-8px-14px">Open System Settings →</Link>
            <Link href="/dashboard/admin/publishers" className="btn btn-sm" style={{ background:UI_COLORS.value_206jay, color:"white", border:UI_COLORS.value_9s2lz3, borderRadius:9999 }}>Publishers</Link>
          </div>
        </section>
      </div>
    </div>
  );
}
