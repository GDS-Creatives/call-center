"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import { MiniDonut, MiniLine } from "@/components/dashboard-mini-charts";
import { AgentHero, AgentFeed } from "@/components/campaign-slots";
import { useSkills } from "@/features/skills/use-skills";
import { showToast } from "@/lib/use-toast";
import SetupCard from "@/components/ui/setup-card";

interface Summary { total_calls: number; total_revenue_cents: number; active_campaigns: number; agents_online: number; total_leads: number; }
interface LiveCall { id: string; from_hash: string; state: string; started_at: string; campaign_id: string; agent_id: string | null; duration_seconds?: number|null; payout_cents?: number|null; }
interface VolumePoint { date: string; count: number; }
interface DurationPoint { date: string; avg_seconds: number; total_calls: number; }
interface RevenuePoint { date: string; revenue_cents: number; count: number; }
interface ConversionPoint { date: string; total: number; connected: number; conversion_rate: number; }

function delta(values: number[]): { pct: number | null; dir: "up"|"down"|"flat" } {
  if(values.length<2) return {pct:null, dir:"flat"};
  const first=values[0]||0, last=values[values.length-1]||0;
  if(first===0 && last===0) return {pct:null, dir:"flat"};
  if(first===0) return {pct:100, dir:"up"};
  const pct=((last-first)/first)*100; if(Math.abs(pct)<0.5) return {pct:0, dir:"flat"};
  return {pct:Math.round(pct), dir: pct>0?"up":"down"};
}

/** Agent console — the ONLY role that renders at /dashboard. Admins and
 * publishers are redirected server-side by `src/app/dashboard/page.tsx`, so
 * there is no "Redirecting to Admin Console" flash on login. */
export default function AgentHome(){
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const user = session?.user;
  const clientRole = (user as { role?: string } | undefined)?.role;
  // Server truth from /api/v1/me. role === null → skeleton, never a
  // wrong-role first paint.
  const [serverRole, setServerRole] = useState<string | null>(null);
  const [summary,setSummary]=useState<Summary|null>(null);
  const [liveCalls,setLiveCalls]=useState<LiveCall[]>([]);
  const [loading,setLoading]=useState(true);
  const [volData,setVolData]=useState<VolumePoint[]>([]);
  const [durData,setDurData]=useState<DurationPoint[]>([]);
  const [revData,setRevData]=useState<RevenuePoint[]>([]);
  const [convData,setConvData]=useState<ConversionPoint[]>([]);
  const [recentCalls,setRecentCalls]=useState<LiveCall[]>([]);
  const [allAgentCalls,setAllAgentCalls]=useState<LiveCall[]>([]);
  const [dispoData,setDispoData]=useState<{name:string;value:number}[]>([]);
  const [agentAvail,setAgentAvail]=useState<string>("offline");
  const [queuePos] = useState<number>(1);
  // First-run verticals: new signups land here with zero skills and never
  // discover the settings picker. Null = unknown (don't flash the banner).
  const [agentSkills, setAgentSkills] = useState<string[] | null>(null);
  const [skillDraft, setSkillDraft] = useState<string[]>([]);
  const [savingSkills, setSavingSkills] = useState(false);
  const [skillsDismissed, setSkillsDismissed] = useState(false);
  const [myAgentId, setMyAgentId] = useState<string | null>(null);
  const { names: skillOptions } = useSkills();
  const [walletCents,setWalletCents]=useState<number>(0);

  useEffect(()=>{
    // Resolve the server role first; the dashboard data load below waits for
    // it so it always runs exactly once with the correct role (no double
    // fetch when a stale client role flips to the server truth).
    fetch("/api/v1/me").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        if (body.data?.publisherId || body.data?.publisher?.id) setServerRole("publisher");
        else setServerRole(body.data?.user?.role ?? clientRole ?? "agent");
      } else {
        setServerRole(clientRole ?? "agent");
      }
    }).catch(() => setServerRole(clientRole ?? "agent"));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    // Wait for role resolution: no wrong-role first paint, single fetch.
    if (serverRole === null) return;
    // Publishers live in /dashboard/publisher (layout redirects there): never
    // fire the agent/admin fetch batch for them — every one 403s and spams
    // the console on each login.
    if (serverRole === "publisher") { setLoading(false); return; }
    async function loadDashboard(){
      let recentUrl="/api/v1/calls?limit=5&sortBy=started_at&order=desc";
      let agentId: string | null = null;
      {
        try{
          const meRes=await fetch("/api/v1/me"); if(meRes.ok){
            const meBody=await meRes.json();
            agentId=meBody.data?.agentId ?? meBody.data?.agent?.id ?? null;
            if(meBody.data?.agent?.availability) setAgentAvail(meBody.data.agent.availability);
            else if(meBody.data?.availability) setAgentAvail(meBody.data.availability);
            if(agentId) {
              recentUrl=`/api/v1/calls?agent_id=${encodeURIComponent(agentId)}&limit=5&sortBy=started_at&order=desc`;
              setMyAgentId(agentId);
              const aRes=await fetch(`/api/v1/agents/${agentId}`); if(aRes.ok){
                const ab=await aRes.json();
                if(ab.data?.availability) setAgentAvail(ab.data.availability);
                if (Array.isArray(ab.data?.skills)) {
                  setAgentSkills(ab.data.skills);
                  setSkillDraft(ab.data.skills);
                } else {
                  setAgentSkills([]);
                }
              } else {
                setAgentSkills([]);
              }
            } else {
              setAgentSkills([]);
            }
          }
        }catch{}
      }
      // Revenue is admin-only (the route has no head elevation; agents and
      // heads lack revenue:view by design — margin privacy, the payout
      // strip). Don't fire a doomed 403 for everyone else.
      const revenuePromise = Promise.resolve(null as { data?: RevenuePoint[] } | null);
      const [s,c,v,d,rv,cv,rc]=await Promise.all([
        fetch("/api/v1/reports/summary").then(r=>r.ok?r.json():null),
        fetch("/api/v1/calls?state=ringing,connected&limit=5").then(r=>r.ok?r.json():null),
        fetch("/api/v1/reports/calls-volume?days=7").then(r=>r.ok?r.json():null),
        fetch("/api/v1/reports/duration?days=7").then(r=>r.ok?r.json():null),
        revenuePromise,
        fetch("/api/v1/reports/conversion?days=7").then(r=>r.ok?r.json():null),
        fetch(recentUrl).then(r=>r.ok?r.json():null),
      ]);
      if(s) setSummary(s.data); if(c) setLiveCalls(c.data ?? c.rows ?? []);
      if(v) setVolData(v.data ?? []); if(d) setDurData(d.data ?? []); if(rv) setRevData(rv.data ?? []); if(cv) setConvData(cv.data ?? []);
      if(rc) setRecentCalls(rc.data ?? rc.rows ?? []);
      // extra fetches for agent today derivation and wallet
      if(agentId){
        try{
          const allRes=await fetch(`/api/v1/calls?agent_id=${encodeURIComponent(agentId)}&limit=100&sortBy=started_at&order=desc`);
          if(allRes.ok){ const b=await allRes.json(); const rows:LiveCall[] = b.data ?? b.rows ?? []; if(Array.isArray(rows)) setAllAgentCalls(rows); }
        }catch{}
        try{
          const wRes=await fetch("/api/v1/wallet/agent");
          if(wRes.ok){ const b=await wRes.json(); const cents=b.data?.balance_cents ?? b.data?.balanceCents ?? b.balance_cents ?? 0; setWalletCents(Number(cents)||0); }
        }catch{}
        try{
          // also try earnings endpoint for per-agent payout sum
          const eRes=await fetch(`/api/v1/agents/earnings?agent_id=${encodeURIComponent(agentId)}`);
          if(eRes.ok){
            const b=await eRes.json();
            const rows = b.data ?? [];
            if(Array.isArray(rows) && rows[0]?.total_cents) {
              // wallet already captures, but keep as fallback
              if(!walletCents) setWalletCents(Number(rows[0].total_cents)||0);
            }
          }
        }catch{}
      }
      setLoading(false);
    }
    loadDashboard();
    fetch("/api/v1/dispositions").then(async r=>{
      if(!r.ok) return; try{ const b=await r.json(); const rows: {outcome:string}[] = b.data ?? []; if(Array.isArray(rows)&&rows.length){ const m=new Map<string,number>(); for(const row of rows) m.set(row.outcome||"unknown",(m.get(row.outcome||"unknown")||0)+1); const arr=[...m.entries()].map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value).slice(0,6); setDispoData(arr); } else setDispoData([]);}catch{}
    }).catch(()=>{});
  },[serverRole]);

  const greeting=(()=>{ const h=new Date().getHours(); if(h<12) return "Good morning"; if(h<18) return "Good afternoon"; return "Good evening"; })();
  const firstName=user?.name?.split(" ")[0] ?? "Operator";
  const volTrend=useMemo(()=>{ const fmt=(d:string)=>{ try{ const dt=new Date(d); return `${dt.getMonth()+1}/${dt.getDate()}`;}catch{ return d.slice(5,10);} }; return volData.map(p=>({name:fmt(p.date), value:p.count})); },[volData]);
  const earningsTrend=useMemo(()=>{ const fmt=(d:string)=>{ try{ const dt=new Date(d); return `${dt.getMonth()+1}/${dt.getDate()}`;}catch{ return d.slice(5,10);} }; return revData.map(p=>({name:fmt(p.date), value:Math.round(p.revenue_cents/100)})); },[revData]);
  const totalVol=volData.reduce((a,b)=>a+b.count,0);
  const avgDurSec=durData.length? Math.round(durData.reduce((a,b)=>a+b.avg_seconds,0)/durData.length):0;
  const totalEarn=revData.reduce((a,b)=>a+b.revenue_cents,0)/100;
  const volDelta=useMemo(()=>delta(volTrend.map(v=>v.value)),[volTrend]);
  const earnDelta=useMemo(()=>delta(earningsTrend.map(v=>v.value)),[earningsTrend]);

  // Agent real derived — no mocks
  const todayStr = new Date().toISOString().slice(0,10);
  // Prefer allAgentCalls (100) filtered by today; fallback to recentCalls/revData if empty
  const todayCallsList = useMemo(()=>{
    const src = allAgentCalls.length ? allAgentCalls : recentCalls;
    return src.filter(c=> c.started_at && c.started_at.slice(0,10)===todayStr);
  },[allAgentCalls, recentCalls, todayStr]);
  const agentCallsToday = todayCallsList.length;
  // Earnings today: sum payout_cents from today calls if available else from wallet/records proportional
  const agentEarningsToday = useMemo(()=>{
    if(todayCallsList.length){
      const sum = todayCallsList.reduce((acc,c)=> acc + ( (c as unknown as {payout_cents?:number}).payout_cents ?? 0 ), 0)/100;
      if(sum>0) return sum;
    }
    if(allAgentCalls.length===0 && recentCalls.length===0) return 0;
    return 0;
  },[todayCallsList, allAgentCalls.length, recentCalls.length]);
  const agentGoal = 60;
  const agentGoalCalls = 25;
  const agentGoalPct = agentGoal ? Math.min(100, Math.round((agentEarningsToday/agentGoal)*100)) : 0;
  const callsGoalPct = Math.min(100, Math.round(agentCallsToday/agentGoalCalls*100));
  const agentConnectRate = useMemo(()=>{
    const src = allAgentCalls.length ? allAgentCalls : (dispoData.length ? [] : recentCalls);
    if(dispoData.length){
      const connected = dispoData.find(d=>d.name.toLowerCase().includes("connect"))?.value ?? 0;
      const total = dispoData.reduce((a,b)=>a+b.value,0) || src.length || 0;
      if(total) return Math.round(connected/total*100);
      return null;
    }
    if(src.length){
      const conn = src.filter(c=> c.state==="connected" || c.state==="ended").length;
      return Math.round(conn/Math.max(1, src.length)*100);
    }
    return null;
  },[dispoData, allAgentCalls, recentCalls]);
  const agentAvgDur = avgDurSec ? `${String(Math.floor(avgDurSec/60)).padStart(2,"0")}:${String(avgDurSec%60).padStart(2,"0")}` : "—";
  const isAvailable = agentAvail === "available";

  // Role unknown or data loading: skeleton only — never paint the agent
  // console for an admin (login flash) or vice versa.
  if(serverRole === null || loading || sessionPending){
    return (<div className="dashboard-page"><div className="stack u-gap-var-space-6"><div className="skeleton skeleton-text w-200"/><div className="skeleton skeleton-text w-320"/><div className="metrics">{Array.from({length:4}).map((_,i)=><div key={i} className="skeleton skeleton-text u-height-100px"/>)}</div></div></div>);
  }

  // AGENT CONSOLE — matches screenshot but now with real wiring and overflow-fixed tiles
  return (
    <div className="cc-page">
      <header className="cc-hero">
        <div>
          {/* The rail already labels the role ("Operations Console"), so the
              page eyebrow names the SECTION instead of repeating it. */}
          <p className="eyebrow"><i/> OVERVIEW</p>
          <h1>{greeting}, {firstName}.</h1>
          <p className="cc-hero__sub">Your queue, earnings and setup progress in one glance.</p>
        </div>
        <div className="cc-hero__right">
          <span className={`cc-badge ${isAvailable ? "cc-badge--green" : ""}`} style={{ padding:"6px 12px", borderRadius:9999, fontWeight:600, letterSpacing:"0.02em" }}>
            <span style={{width:8, height:8, borderRadius:"50%", background: isAvailable ? UI_COLORS.available : "var(--muted)", display:"inline-block", marginRight:6, boxShadow:isAvailable?UI_COLORS.value_6nmz8c:"none"}}/> {isAvailable ? "Available" : "Offline"}
          </span>
          <Link href="/dashboard/take-calls" className="btn btn-ghost btn-sm u-border-radius-var-radius-pill u-border-1px-solid-var-line">{isAvailable ? "Go Offline" : "Go Online"}</Link>
        </div>
      </header>

      {/* Canonical setup checklist: keep this beside the first-run product
          picker so a new agent can see blockers and the next action together. */}
      <SetupCard />

      {/* First-run verticals: fresh signups arrive with zero skills and would
          otherwise never discover the settings picker. Default verticals
          only (server filters exclusive out for agents). */}
      {agentSkills !== null && agentSkills.length === 0 && !skillsDismissed && (
        <section className="card" aria-label="Pick your verticals" style={{ borderColor: UI_COLORS.value_vb7mol, background: UI_COLORS.value_nabv0a }}>
          <div className="u-display-flex u-align-items-center u-gap-10px u-flex-wrap-wrap">
            <div className="u-flex-1 u-min-width-220px">
              <h2 className="u-font-500-16px-var-serif u-margin-0 u-letter-spacing-0-02em">What do you sell? Pick your verticals</h2>
              <p className="text-muted u-font-size-var-text-xs u-margin-4px-0-0">Campaigns requiring these route to you. You can change this anytime in Settings.</p>
            </div>
            <button className="btn btn-ghost btn-sm" onClick={() => setSkillsDismissed(true)}>Later</button>
          </div>
          <div className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap u-margin-top-var-space-3">
            {skillOptions.map((s) => (
              <button
                key={s}
                type="button"
                className={skillDraft.includes(s) ? "badge badge-success" : "badge"}
                style={{ cursor: "pointer", border: 0, fontSize: 13, padding: "8px 14px" }}
                onClick={() => setSkillDraft((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))}
              >
                {s}
              </button>
            ))}
            {skillOptions.length === 0 && <span className="text-muted u-font-size-var-text-xs">Loading verticals…</span>}
          </div>
          <div className="u-margin-top-var-space-3">
            <button
              className="btn btn-primary btn-sm"
              disabled={savingSkills || skillDraft.length === 0 || !myAgentId}
              onClick={async () => {
                if (!myAgentId) return;
                setSavingSkills(true);
                try {
                  const res = await fetch(`/api/v1/agents/${myAgentId}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ skills: skillDraft }),
                  });
                  if (res.ok) {
                    const body = await res.json();
                    setAgentSkills(body.data?.skills ?? skillDraft);
                    showToast("Verticals saved — calls can now route to you", "success");
                  } else {
                    const body = await res.json().catch(() => ({}));
                    showToast(body.message ?? "Failed to save verticals", "error");
                  }
                } catch {
                  showToast("Network error saving verticals", "error");
                }
                setSavingSkills(false);
              }}
            >
              {savingSkills ? "Saving…" : `Save verticals${skillDraft.length ? ` (${skillDraft.length})` : ""}`}
            </button>
          </div>
        </section>
      )}

      {/* ROW 1: Ready + Performance + Goal */}
      <div className="cc-row cc-row--agent-hero">
        {/* READY TO TAKE CALLS */}
        <section className="cc-card cc-agent-ready" style={{ background:UI_COLORS.value_qpbzdf, borderColor: isAvailable ? UI_COLORS.value_zg5m3k : "var(--line)" }} aria-label="Ready to take calls">
          <div className="cc-agent-ready__top">
            <span className="cc-kicker">Ready to take calls</span>
            <span className={`cc-badge ${isAvailable ? "cc-badge--green" : "cc-badge--purple"}`} style={{ fontSize: 13 }}>{isAvailable ? "Available" : "Offline"}</span>
          </div>
          <div className="u-display-flex u-gap-var-space-4 u-align-items-center u-flex-wrap-wrap">
            <div className="cc-agent-phone" aria-hidden>☎</div>
            <div className="u-flex-1 u-min-width-160px">
              <p className="u-font-600-22px-var-serif u-margin-0 u-letter-spacing-0-03em u-color-var-ink">{isAvailable ? "Available" : "You are offline"}</p>
              <p className="text-muted u-font-size-var-text-xs u-margin-4px-0-0">{isAvailable ? <>You&apos;re first in queue <strong className="text-ink">#{queuePos}</strong> &lt;1 min · <span style={{color:UI_COLORS.available}}>next call is yours</span></> : "Go online to receive calls. Your place in queue is saved."}</p>
            </div>
          </div>
          <div className="u-display-flex u-gap-var-space-2 u-margin-top-2px">
            <Link href="/dashboard/take-calls" className="btn btn-primary" style={{flex:1, justifyContent:"center", borderRadius:10, minHeight:42, fontWeight:700, background: isAvailable ? UI_COLORS.acid : undefined}}>Take Call →</Link>
            <Link href="/dashboard/calls" className="btn" style={{flex:1, justifyContent:"center", borderRadius:10, minHeight:42, background:UI_COLORS.value_206ilz, border:"1px solid var(--line)", color:"var(--ink)"}}>History</Link>
          </div>
          <p className="text-mono-sm u-font-size-var-text-xs u-color-var-muted u-margin-2px-0-0 u-text-align-center">{liveCalls.length ? `${liveCalls.length} in queue now` : "Queue updates live"}</p>
        </section>

        {/* TODAY'S PERFORMANCE 2x2 */}
        <section className="cc-card" aria-label="Today's performance">
          <div className="cc-card__head"><div><h2>Today&apos;s Performance</h2><small>{new Date().toLocaleDateString()} • 2×2</small></div><span className="cc-badge" style={{ background:UI_COLORS.value_7s6e40, borderColor:UI_COLORS.value_7s6eup, color:UI_COLORS.infoText }}>{agentCallsToday} calls</span></div>
          <div className="cc-perf-grid">
            <div className="cc-perf-tile">
              <span className="cc-perf-tile__kicker">Calls</span><strong className="cc-perf-tile__value">{agentCallsToday}</strong><small className="cc-perf-tile__sub">Today • {volDelta.pct!==null ? `${volDelta.dir==="up"?"↗":"↘"} ${Math.abs(volDelta.pct!)}%` : "live"}</small>
              <div className="cc-perf-tile__chart"><MiniLine data={[{name:"a",value:8},{name:"b",value:12},{name:"c",value:10},{name:"d",value:18}]} height={52} compact ariaLabel="calls spark" color={UI_COLORS.cyan}/></div>
            </div>
            <div className="cc-perf-tile">
              <span className="cc-perf-tile__kicker">Earnings</span><strong className="cc-perf-tile__value">${agentEarningsToday.toFixed(2)}</strong><small className="cc-perf-tile__sub">{earnDelta.dir==="up"?"↗":"→"} {earnDelta.pct ?? 0}% vs yesterday</small>
              <div className="cc-perf-tile__chart"><MiniLine data={earningsTrend.length>=2 ? earningsTrend : [{name:"a",value:0},{name:"b",value:0}]} height={52} compact ariaLabel="earnings spark" color={UI_COLORS.acid}/></div>
            </div>
            <div className="cc-perf-tile">
              <span className="cc-perf-tile__kicker">Connect Rate</span><strong className="cc-perf-tile__value">{agentConnectRate!==null ? `${agentConnectRate}%` : "—"}</strong><small className="cc-perf-tile__sub">of calls connected</small>
              <div className="cc-perf-tile__chart"><div className="cc-perf-tile__bars"><i style={{flex:1, height:12, background:UI_COLORS.value_ikxrrg, borderRadius:2}}/><i style={{flex:1, height:18, background:UI_COLORS.cyan, borderRadius:2}}/><i style={{flex:1, height:14, background:UI_COLORS.value_7s6fnz, borderRadius:2}}/><i style={{flex:1, height:20, background:UI_COLORS.cyan, borderRadius:2}}/></div></div>
            </div>
            <div className="cc-perf-tile">
              <span className="cc-perf-tile__kicker">Avg Duration</span><strong className="cc-perf-tile__value">{agentAvgDur}</strong><small className="cc-perf-tile__sub">per connected call</small>
              <div className="cc-perf-tile__chart"><div className="cc-perf-tile__bars"><i style={{flex:1, height:10, background:UI_COLORS.value_tkxnwc, borderRadius:2}}/><i style={{flex:1, height:16, background:UI_COLORS.amber, borderRadius:2}}/><i style={{flex:1, height:12, background:UI_COLORS.value_6dh59c, borderRadius:2}}/><i style={{flex:1, height:18, background:UI_COLORS.amber, borderRadius:2}}/></div></div>
            </div>
          </div>
          <div className="u-display-flex u-gap-var-space-2 u-margin-top-var-space-3">
            <Link href="/dashboard/wallet/agent" className="btn btn-sm u-flex-1 u-border-radius-var-radius-input u-justify-content-center">My Wallet</Link>
            <Link href="/dashboard/reports" className="btn btn-ghost btn-sm u-flex-1 u-border-radius-var-radius-input u-justify-content-center">Reports →</Link>
          </div>
        </section>

        {/* QUICK ACTIONS (swapped with Today's Goal per client layout) */}
        <section className="cc-card" aria-label="Quick Actions">
          <div className="cc-card__head"><div><h2>Quick Actions</h2><small>One click to act</small></div></div>
          <div className="cc-quick u-grid-template-columns-1fr-1fr">
            <Link href="/dashboard/take-calls" className="btn btn-primary u-border-radius-var-radius-input u-min-height-44px u-flex-direction-column u-gap-2px"><span>Take Calls</span><small className="u-font-size-var-text-xs u-opacity-0-8">Go live</small></Link>
            <Link href="/dashboard/onboarding" className="btn" style={{ background:UI_COLORS.value_206ilz, border:"1px solid var(--line)", color:"var(--ink)", borderRadius:10, minHeight:44, flexDirection:"column", gap:2, display:"inline-flex", alignItems:"center", justifyContent:"center" }}><span>Book a Call</span><small className="u-font-size-var-text-xs u-color-var-muted">Schedule</small></Link>
            <Link href="/dashboard/scripts" className="btn" style={{ background:UI_COLORS.value_206ilz, border:"1px solid var(--line)", color:"var(--ink)", borderRadius:10, minHeight:44, flexDirection:"column", gap:2, display:"inline-flex", alignItems:"center", justifyContent:"center" }}><span>View Scripts</span><small className="u-font-size-var-text-xs u-color-var-muted">Pitch</small></Link>
            <Link href="/dashboard/reports" className="btn btn-ghost u-border-1px-solid-var-line u-border-radius-var-radius-input u-min-height-44px u-flex-direction-column u-gap-2px u-display-inline-flex u-align-items-center u-justify-content-center"><span>View Reports</span><small className="u-font-size-var-text-xs u-color-var-muted">Stats</small></Link>
          </div>
        </section>
      </div>

      {/* ROW 2: Earnings Trend + Call Outcomes */}
      <div className="cc-row cc-row--2">
        <section className="cc-card" aria-label="Earnings Trend">
          <div className="cc-card__head">
            <div><h2>Earnings Trend</h2><small>{earningsTrend.some(e=>e.value>0) ? `$${earningsTrend.reduce((a,b)=>a+b.value,0).toFixed(2)} • ${agentCallsToday} calls` : "No earnings yet"} • {agentAvgDur !== "—" ? `${agentAvgDur} avg` : ""}</small></div>
            <span className="cc-badge cc-badge--green">↗ {earnDelta.pct ?? 0}%</span>
          </div>
          <div className="u-height-160px u-margin-top-var-space-2">
            <MiniLine data={earningsTrend} height={160} ariaLabel="Earnings trend" color={UI_COLORS.acid} />
          </div>
          <div className="u-display-flex u-gap-var-space-3 u-flex-wrap-wrap u-margin-top-var-space-2 u-border-top-1px-solid-var-line u-padding-top-10px">
            <span className="text-mono-sm u-font-size-var-text-xs u-color-var-muted"><strong className="text-ink">${agentEarningsToday.toFixed(2)}</strong> today</span>
            <span className="text-mono-sm u-font-size-var-text-xs u-color-var-muted"><strong className="text-ink">{agentCallsToday}</strong> calls</span>
            <span className="text-mono-sm u-font-size-var-text-xs u-color-var-muted"><strong className="text-ink">{agentAvgDur}</strong> avg</span>
          </div>
        </section>

        <section className="cc-card" aria-label="Call Outcomes">
          <div className="cc-card__head"><div><h2>Call Outcomes</h2><small>{dispoData.length ? `${dispoData.reduce((a,b)=>a+b.value,0)} total • donut` : "No calls yet"}</small></div><span className="cc-badge">{dispoData.length ? `${dispoData.reduce((a,b)=>a+b.value,0)} calls` : "—"}</span></div>
          {dispoData.length ? (
            <>
              <div style={{ display:"grid", placeItems:"center", padding:"6px 0" }}>
                <MiniDonut data={dispoData} height={168} ariaLabel="Call outcomes" centerLabel={String(dispoData.reduce((a,b)=>a+b.value,0))} />
              </div>
              <div className="u-display-flex u-flex-wrap-wrap u-gap-var-space-2 u-justify-content-center u-margin-top-6px">
                {dispoData.slice(0,5).map((d,i)=>(
                  <span key={d.name} className="text-mono-sm u-font-size-var-text-xs u-display-inline-flex u-align-items-center u-gap-6px u-color-var-muted">
                    <i style={{width:8, height:8, borderRadius:2, background:[UI_COLORS.acid,UI_COLORS.cyan,UI_COLORS.danger,UI_COLORS.amber,UI_COLORS.success][i%5] }}/>{d.name} {dispoData.length ? Math.round(d.value/dispoData.reduce((a,b)=>a+b.value,0)*100) : 0}%
                  </span>
                ))}
              </div>
            </>
          ) : (
            <div className="empty-state" style={{padding:"28px 0", minHeight:168, display:"grid", placeItems:"center"}}><p className="text-muted u-font-size-var-text-xs u-margin-0">No call outcomes yet</p></div>
          )}
        </section>
      </div>

      {/* BOTTOM: Recent Calls + Side stack */}
      <div className="cc-row u-grid-template-columns-1-45fr-0-85fr">
        <section className="cc-card cc-card--spacious" aria-label="Recent Calls">
          <div className="cc-card__head"><div><h2>Recent Calls</h2><small>Last 5 — your history</small></div><Link href="/dashboard/calls" className="cc-badge">View all →</Link></div>
          {recentCalls.length===0 ? (
            <div className="empty-state u-padding-20px-0"><p className="text-muted u-margin-0">No calls yet — take your first call to see history.</p><Link href="/dashboard/take-calls" className="btn btn-primary btn-sm mt-2-5">Take Call →</Link></div>
          ) : (
            <div className="u-overflow-x-auto">
              <table className="cc-table u-min-width-580px">
                <thead><tr><th>Time</th><th>Campaign</th><th>Outcome</th><th>Duration</th><th>Earnings</th></tr></thead>
                <tbody>
                  {recentCalls.slice(0,5).map(c=>(
                    <tr key={c.id}>
                      <td className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">{c.started_at ? new Date(c.started_at).toLocaleTimeString() : "—"}</td>
                      <td className="u-font-size-var-text-xs u-font-weight-500">{(c as unknown as {campaign_name?:string}).campaign_name ?? c.campaign_id ?? "—"}</td>
                      <td><span className={c.state==="connected" ? "cc-badge cc-badge--green" : c.state==="missed" ? "cc-badge cc-badge--pink" : "cc-badge"}>{c.state}</span></td>
                      <td className="text-mono-sm u-font-size-var-text-xs">{c.duration_seconds ? `${String(Math.floor(c.duration_seconds/60)).padStart(2,"0")}:${String(c.duration_seconds%60).padStart(2,"0")}` : "—"}</td>
                      <td className="text-mono-sm u-font-size-var-text-xs u-font-weight-600">{(c as unknown as {payout_cents?:number}).payout_cents ? `$${(((c as unknown as {payout_cents:number}).payout_cents)/100).toFixed(2)}` : (c.state==="connected" ? "$0.00" : "—")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="u-display-flex u-flex-direction-column u-gap-var-space-3">
          <AgentHero />
          <section className="cc-card" aria-label="Today's goal">
            <div className="cc-card__head"><div><h2>Today&apos;s Goal</h2><small>{agentGoalPct}% complete</small></div><span className="cc-badge cc-badge--purple">{agentGoalPct}%</span></div>
            <div className="cc-goal">
              <div>
                <div className="cc-goal__row"><span className="u-font-weight-600 u-color-var-ink">${agentEarningsToday.toFixed(2)} / ${agentGoal.toFixed(2)}</span><span>{agentGoalPct}%</span></div>
                <div className="cc-goal__bar u-margin-top-6px"><i style={{width:`${agentGoalPct}%`, background:UI_COLORS.gradientAccent}}/></div>
                <p className="text-muted u-font-size-var-text-xs u-margin-6px-0-0">Earnings goal — keep closing to hit target.</p>
              </div>
              <div>
                <div className="cc-goal__row"><span className="u-font-weight-600 u-color-var-ink">{agentCallsToday}/{agentGoalCalls} calls</span><span>{callsGoalPct}%</span></div>
                <div className="cc-goal__bar u-margin-top-6px"><i style={{width:`${callsGoalPct}%`, background:UI_COLORS.gradientCyan}}/></div>
              </div>
              <div style={{ padding:"12px", borderRadius:10, background:UI_COLORS.value_95qfq8, border:UI_COLORS.value_pgdcbk, textAlign:"center" }}>
                <p className="u-font-600-13px-var-sans u-margin-0 u-color-var-ink">{agentCallsToday>=agentGoalCalls ? "Goal reached! 🎉" : "Keep going! 🎯"}</p>
                <p className="text-muted u-font-size-var-text-xs u-margin-4px-0-0">{agentCallsToday>=agentGoalCalls ? "You hit today's call target" : `${Math.max(0, agentGoalCalls-agentCallsToday)} more calls to hit today&apos;s goal`}</p>
              </div>
            </div>
          </section>
          <AgentFeed />

          <section className="cc-card" style={{ background:UI_COLORS.value_xfgw64, borderColor:UI_COLORS.value_ns07e5 }} aria-label="Console shortcuts">
            <h3 className="u-font-600-14px-var-serif u-margin-0 u-letter-spacing-0-02em u-color-var-ink">Console Shortcuts</h3>
            <p className="text-muted u-font-size-var-text-xs u-margin-6px-0-0 u-line-height-1-5">Jump to your scripts or review scheduled calls without leaving the console.</p>
            <div className="u-display-flex u-gap-var-space-2 u-margin-top-var-space-3 u-flex-wrap-wrap">
              <Link href="/dashboard/scripts" className="btn btn-primary btn-sm u-border-radius-var-radius-pill">Open Scripts</Link>
              <Link href="/dashboard/onboarding" className="btn btn-ghost btn-sm u-border-radius-var-radius-pill">Booked Calls</Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
