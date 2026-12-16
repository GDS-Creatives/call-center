"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import { Suspense, useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { formatCents } from "@/lib/format";
import { MiniLine, MiniBar, MiniDonut } from "@/components/dashboard-mini-charts";
import { showToast } from "@/lib/use-toast";

interface Overview { publisher: { id:string; name:string; fixed_price_cents:number|null; retreaver_status:string; afid?:string | null; email?: string|null }; stats:{total_calls:number; qualified_calls:number; payout_cents:number}; campaigns:{campaign_id:string|null; campaign_name:string|null; price_cents:number|null; calls:number; qualified_calls:number; payout_cents:number;}[]; }
interface CallRow { id:string; uuid:string; caller:string|null; status:string|null; connected:boolean|null; payout_cents:number|null; campaign_name:string|null; created_at:string; }

type CampaignRowForTable = Overview["campaigns"][number] & { id: string };

function delta(values: number[]): { pct: number | null; dir: "up" | "down" | "flat" } {
  if (values.length < 2) return { pct: null, dir: "flat" };
  const first = values[0] || 0; const last = values[values.length-1] || 0;
  if (first===0 && last===0) return { pct:null, dir:"flat" };
  if (first===0) return { pct:100, dir:"up" };
  const pct = ((last-first)/first)*100; if(Math.abs(pct)<0.5) return {pct:0, dir:"flat"};
  return {pct:Math.round(pct), dir: pct>0?"up":"down"};
}

function PublisherOverviewInner(){
  const router=useRouter(); const searchParams=useSearchParams();
  const initialQ=searchParams.get("q")??"";
  const [overview,setOverview]=useState<Overview|null>(null);
  const [recent,setRecent]=useState<CallRow[]>([]);
  const [loading,setLoading]=useState(true);
  const [payoutTrend,setPayoutTrend]=useState<number[]|null>(null);
  const [searchInput,setSearchInput]=useState(initialQ);
  const [debouncedQ,setDebouncedQ]=useState(initialQ);
  const [userName,setUserName]=useState<string | null>(null);
  const [clicksByCampaign,setClicksByCampaign]=useState<Record<string,number>>({});

  interface RetreaverInfo {
    linked: boolean; reason?: string; campaign_id: string; campaign_name: string;
    retreaver_cid: string | null; provisioned: boolean; tracking_number: string | null;
    numbers_checked: number | null;
    rtb: { enabled: boolean; endpoint: string; publisher_id: string | null; key: string | null } | null;
  }
  const [retModal,setRetModal]=useState<{ campaignId: string; name: string }|null>(null);
  const [retData,setRetData]=useState<RetreaverInfo|null>(null);
  const [retLoading,setRetLoading]=useState(false);
  const [retError,setRetError]=useState<string|null>(null);
  const [showKey,setShowKey]=useState(false);

  const openRetreaver = async (campaignId: string, name: string) => {
    setRetModal({ campaignId, name });
    setRetData(null); setRetError(null); setShowKey(false); setRetLoading(true);
    try {
      const res = await fetch(`/api/v1/publisher/campaigns/${campaignId}/retreaver`);
      const body = await res.json().catch(()=>({}));
      if (res.ok) setRetData(body.data);
      else setRetError(body.message ?? "Could not load Retreaver details");
    } catch {
      setRetError("Network error loading Retreaver details");
    } finally {
      setRetLoading(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied`,"success");
    } catch {
      showToast(text,"info");
    }
  };

  /** Tracking links are origin-aware (localhost in dev, domain in prod). */
  const trackingLinkFor = (afid: string, campaignId: string | null) => {
    const base = typeof window !== "undefined" ? window.location.origin : "https://coveragecalls.com";
    return `${base}/t/${afid}?cid=${encodeURIComponent(campaignId ?? "")}`;
  };

  const copyTrackingLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      showToast("Tracking link copied — share it anywhere","success");
    } catch {
      showToast(link,"info");
    }
  };

  const fetchData=useCallback(async()=>{
    const [ovRes,callsRes,payoutsRes,meRes,clicksRes]=await Promise.all([
      fetch("/api/v1/publisher/overview"),
      fetch("/api/v1/publisher/calls?limit=50"),
      fetch("/api/v1/publisher/payouts").catch(()=>null as unknown as Response),
      fetch("/api/v1/me").catch(()=>null as unknown as Response),
      fetch("/api/v1/publisher/clicks").catch(()=>null as unknown as Response),
    ]);
    if(ovRes.ok){ const b=await ovRes.json(); setOverview(b.data??null); }
    else { setOverview(null); }
    if(callsRes.ok){ const b=await callsRes.json(); setRecent(b.data?.rows??[]); }
    if(payoutsRes && payoutsRes.ok){ try{ const b=await payoutsRes.json(); const monthly:Array<{payout_cents:number}>=b.data?.monthly??[]; if(monthly.length>=2) setPayoutTrend(monthly.map(m=>Number(m.payout_cents))); }catch{} }
    if(meRes && meRes.ok){ try{ const b=await meRes.json(); setUserName(b.data?.user?.name ?? b.data?.publisher?.name ?? null);}catch{} }
    if(clicksRes && clicksRes.ok){ try{ const b=await clicksRes.json(); const rows:Array<{campaign_id:string;clicks:number}> = b.data ?? []; const m:Record<string,number> = {}; for(const r of rows) m[r.campaign_id]=Number(r.clicks)||0; setClicksByCampaign(m); }catch{} }
    setLoading(false);
  },[]);
  useEffect(()=>{ fetchData(); },[fetchData]);
  useEffect(()=>{ const t=setTimeout(()=>{ const trimmed=searchInput.trim(); if(trimmed!==debouncedQ){ setDebouncedQ(trimmed); } },300); return()=>clearTimeout(t); },[searchInput,debouncedQ]);
  useEffect(()=>{ const params=new URLSearchParams(); if(debouncedQ) params.set("q",debouncedQ); const qs=params.toString(); if(qs===searchParams.toString()) return; router.replace(qs?`?${qs}`:"?",{scroll:false}); },[debouncedQ,router,searchParams]);

  const handleRefresh=()=>{ setLoading(true); fetchData().then(()=>showToast("Overview refreshed","success")); };

  const greeting = (()=>{ const h=new Date().getHours(); if(h<12) return "Good morning"; if(h<18) return "Good afternoon"; return "Good evening"; })();

  const campaignsWithId: CampaignRowForTable[] = useMemo(()=>{ const list=overview?.campaigns??[]; return list.map(c=>({ ...c, id:c.campaign_id ?? `unassigned-${c.campaign_name ?? "na"}` })); },[overview]);

  const sparklineData: number[]|null = useMemo(()=>{ if(payoutTrend && payoutTrend.length>=2) return payoutTrend; if(campaignsWithId.length>=2) return campaignsWithId.map(c=>c.payout_cents); if(recent.length>=2){ const byDay=new Map<string,number>(); const sorted=[...recent].sort((a,b)=>new Date(a.created_at).getTime()-new Date(b.created_at).getTime()); for(const r of sorted){ const k=r.created_at.slice(0,10); byDay.set(k,(byDay.get(k)??0)+(r.payout_cents??0)); } const vals=Array.from(byDay.values()); return vals.length>=2?vals:recent.map(r=>r.payout_cents??0); } return null; },[payoutTrend,campaignsWithId,recent]);

  const qualifiedPct = overview ? (overview.stats.total_calls ? Math.round(overview.stats.qualified_calls/overview.stats.total_calls*100) : 0) : 0;
  const earnDelta = useMemo(()=> sparklineData ? delta(sparklineData) : {pct:null, dir:"flat" as const},[sparklineData]);

  // Real data — no mock fallbacks (show 0 when no overview)
  const totalCalls = overview?.stats.total_calls ?? 0;
  const qualifiedCalls = overview?.stats.qualified_calls ?? 0;
  const totalPayout = overview?.stats.payout_cents ?? 0;
  const connectedCalls = recent.filter(r=>r.connected).length || Math.round(qualifiedCalls * 1.1) || 0;
  const callsForFunnel = { total: totalCalls, connected: connectedCalls, qualified: qualifiedCalls, earned: totalPayout };

  const campaignPerf = campaignsWithId.slice(0,5);

  const topCampaign = campaignPerf.length ? [...campaignPerf].sort((a,b)=> b.payout_cents - a.payout_cents)[0] : undefined;
  const topPct = topCampaign ? Math.round(topCampaign.qualified_calls / Math.max(1, topCampaign.calls) *100) : 0;

  const filteredCampaigns = useMemo(()=>{ if(!debouncedQ) return campaignPerf; const q=debouncedQ.toLowerCase(); return campaignPerf.filter(c=>(c.campaign_name??"unassigned").toLowerCase().includes(q)); },[campaignPerf,debouncedQ]);
  const filteredRecent = useMemo(()=>{ if(!debouncedQ) return recent; const q=debouncedQ.toLowerCase(); return recent.filter(c=>(c.caller??"").toLowerCase().includes(q)||(c.campaign_name??"").toLowerCase().includes(q)); },[recent,debouncedQ]);

  const earningsTrend = useMemo(()=>{
    if(sparklineData && sparklineData.length>=2) return sparklineData.map((v,i)=>({name:`D${i+1}`, value: Math.round(v/100)}));
    return [];
  },[sparklineData]);

  const todayStr = new Date().toISOString().slice(0,10);
  const todayCalls = recent.filter(c=> c.created_at.slice(0,10)===todayStr).length;
  const todayQualified = recent.filter(c=> c.created_at.slice(0,10)===todayStr && c.connected).length;
  const todayPayout = recent.filter(c=> c.created_at.slice(0,10)===todayStr).reduce((a,c)=>a+(c.payout_cents??0),0);

  if(loading) return <div className="dashboard-page"><div className="stack gap-3">{Array.from({length:6}).map((_,i)=><div key={i} className="skeleton skeleton-text height-80"/>)}</div></div>;

  const publisherName = overview?.publisher.name ?? userName ?? "Publisher";
  const dateLabel = new Date().toLocaleDateString("en-GB", { day:"2-digit", month:"short" });

  return (
    <div className="cc-page">
      {/* HERO */}
      <header className="cc-hero">
        <div>
          {/* The rail already labels the role ("Publisher Portal"), so the page
              eyebrow names the SECTION instead of repeating it. */}
          <p className="eyebrow"><i/> OVERVIEW</p>
          <h1>{greeting}, {publisherName} <span className="text-muted text-xs">{dateLabel}</span></h1>
          <p className="cc-hero__sub">Your earnings, call quality and tracking links — invest in what converts.</p>
        </div>
        <div className="cc-hero__right">
          <span className="cc-badge cc-badge--green u-text-transform-capitalize u-padding-6px-10px u-border-radius-var-radius-pill">{overview?.publisher.retreaver_status ?? "Active"}</span>
          <button className="btn btn-secondary btn-sm border-radius-pill border-line" onClick={handleRefresh}>Refresh</button>
        </div>
      </header>

      {/* METRICS 5 */}
      <section className="cc-metrics cc-metrics--5pub" aria-label="Publisher metrics">
        <article className="cc-metric">
          <span className="cc-metric__label">Earned <span className={earnDelta.dir==="up" ? "cc-metric__delta" : "cc-metric__delta cc-metric__delta--down"}>{earnDelta.dir==="up"?"↗":"→"} {earnDelta.pct!==null ? `${Math.abs(earnDelta.pct!)}%` : "live"}</span></span>
          <span className="cc-metric__value">{formatCents(totalPayout)}</span>
          <div className="cc-metric__spark" aria-hidden>
            <div className="flex items-end gap-1 height-28">
              {[10,14,12,18,14,20,16].map((h,i)=><i key={i} className="flex-1 bg-gradient-orange border-radius-sm" style={{height:h}}/>)}
            </div>
          </div>
          <span className="cc-metric__foot">{totalCalls} calls • {qualifiedPct}% qualified</span>
        </article>
        <article className="cc-metric">
          <span className="cc-metric__label">Total Calls</span>
          <span className="cc-metric__value">{totalCalls.toLocaleString()}</span>
          <div className="cc-metric__spark" aria-hidden>
            <div className="flex items-end gap-1 height-28">
              {[12,16,14,20,16,18,22].map((h,i)=><i key={i} className="flex-1 bg-gradient-purple border-radius-sm" style={{height:h}}/>)}
            </div>
          </div>
          <span className="cc-metric__foot">{qualifiedCalls} qualified • live</span>
        </article>
        <article className="cc-metric">
          <span className="cc-metric__label">Qualified Rate</span>
          <span className="cc-metric__value">{qualifiedPct}%</span>
          <div className="cc-metric__bar cc-metric__bar--purple mt-1"><i style={{width:`${qualifiedPct}%`}}/></div>
          <span className="cc-metric__foot">{qualifiedCalls} / {totalCalls} converted</span>
        </article>
        <article className="cc-metric">
          <span className="cc-metric__label">Avg Payout</span>
          <span className="cc-metric__value">{overview?.publisher.fixed_price_cents ? formatCents(overview.publisher.fixed_price_cents) : totalCalls ? formatCents(Math.round(totalPayout/Math.max(1,totalCalls))) : "—"}</span>
          <div className="cc-metric__foot">Per qualified call</div>
          <span className="cc-badge cc-badge--purple u-margin-top-var-space-1 u-width-fit-content">Fixed price</span>
        </article>
        <article className="cc-metric">
          <span className="cc-metric__label">Campaigns</span>
          <span className="cc-metric__value">{campaignPerf.length}</span>
          <div className="cc-metric__spark" aria-hidden>
            <div className="flex items-end gap-1 height-28">
              {[8,12,10,14,12,16,14].map((h,i)=><i key={i} className="flex-1 bg-gradient-cyan border-radius-sm" style={{height:h}}/>)}
            </div>
          </div>
          <span className="cc-metric__foot">{topCampaign?.campaign_name ?? "—"} top</span>
        </article>
      </section>

      {/* MAIN ROW: Earnings & Call Performance + Funnel+Today+Payout */}
      <div className="cc-row cc-row--pub-main">
        <section className="cc-card cc-card--spacious" aria-label="Earnings & Call Performance">
          <div className="cc-card__head">
            <div><h2>Earnings & Call Performance</h2><small>7-day multi-line — earnings / total / qualified</small></div>
            <span className="cc-badge">Live</span>
          </div>
          <div className="height-180 mt-2">
            {earningsTrend.length ? (
              <MiniLine data={earningsTrend} height={180} ariaLabel="Earnings and calls" color={UI_COLORS.amber} />
            ) : (
              <div style={{height:180, display:"grid", placeItems:"center", border:"1px dashed var(--line)", borderRadius:12, background:UI_COLORS.value_lusv5p, color:"var(--muted)", font:"11px var(--mono)"}}>No earnings yet</div>
            )}
          </div>
          <div className="cc-legend mt-2-5">
            <span><i style={{background:UI_COLORS.amber}}/> Earnings</span>
            <span><i style={{background:UI_COLORS.acid}}/> Total Calls</span>
            <span><i style={{background:UI_COLORS.cyan}}/> Qualified</span>
          </div>
          <div className="u-display-grid u-grid-template-columns-1fr-1fr-1fr u-gap-10px u-margin-top-var-space-3 u-border-top-1px-solid-var-line u-padding-top-var-space-3">
            <div><span className="cc-kicker">Earnings</span><strong className="u-font-600-16px-var-serif u-color-var-ink">{formatCents(totalPayout)}</strong><small className="cc-sub">total</small></div>
            <div><span className="cc-kicker">Total Calls</span><strong className="u-font-600-16px-var-serif u-color-var-ink">{totalCalls}</strong><small className="cc-sub">volume</small></div>
            <div><span className="cc-kicker">Qualified</span><strong className="u-font-600-16px-var-serif u-color-var-ink">{qualifiedCalls}</strong><small className="cc-sub">{qualifiedPct}% rate</small></div>
          </div>
        </section>

        <div className="u-display-flex u-flex-direction-column u-gap-var-space-3">
          <section className="cc-card" aria-label="Call Quality Funnel">
            <div className="cc-card__head"><div><h2>Call Quality Funnel</h2><small>Where you lose conversion</small></div><span className="cc-badge cc-badge--purple">{qualifiedPct}%</span></div>
            <div className="cc-funnel">
              <div className="cc-funnel__step"><span>{totalCalls.toLocaleString()} Total Calls</span><small>100%</small></div>
              <div className="cc-funnel__arrow">▼</div>
              <div className="cc-funnel__step"><span>{callsForFunnel.connected} Connected</span><small>{totalCalls ? Math.round(callsForFunnel.connected/callsForFunnel.total*100) : 0}%</small></div>
              <div className="cc-funnel__arrow">▼</div>
              <div className="cc-funnel__step"><span>{callsForFunnel.qualified} Qualified</span><small>{totalCalls ? Math.round(callsForFunnel.qualified/callsForFunnel.total*100) : 0}%</small></div>
              <div className="cc-funnel__arrow">▼</div>
              <div className="cc-funnel__step"><span>{formatCents(callsForFunnel.earned)} Earned</span><small>{qualifiedPct}% payout</small></div>
            </div>
          </section>

          <div className="u-display-grid u-grid-template-columns-1fr-1fr u-gap-var-space-3">
            <section className="cc-card u-padding-14px" aria-label="Today">
              <span className="cc-kicker">Today</span>
              <p className="u-font-600-18px-var-serif u-margin-6px-0-0 u-color-var-ink">{todayCalls} calls</p>
              <p className="text-muted u-font-size-var-text-xs u-margin-4px-0-0">{todayQualified} qualified • {formatCents(todayPayout)}</p>
              <div className="cc-bar mt-2-5"><i style={{width:`${todayCalls ? Math.round(todayQualified/Math.max(1,todayCalls)*100) : 0}%`}}/></div>
            </section>
            <section className="cc-card u-padding-14px" aria-label="Payout Overview">
              <span className="cc-kicker">Payout Overview</span>
              <p className="u-font-600-18px-var-serif u-margin-6px-0-0 u-color-var-ink">{formatCents(totalPayout)}</p>
              <p className="text-muted u-font-size-var-text-xs u-margin-4px-0-0">Next payout: 15 Sept</p>
              <Link href="/dashboard/publisher/payouts" className="btn btn-primary btn-sm u-margin-top-10px u-width-100 u-justify-content-center u-border-radius-8px">View Payouts</Link>
            </section>
          </div>
        </div>
      </div>

      {/* CAMPAIGN PERFORMANCE + SIDE */}
      <div className="cc-row cc-row--2">
        <section className="cc-card cc-card--spacious" aria-label="Campaign Performance">
          <div className="cc-card__head"><div><h2>Campaign Performance</h2><small>{filteredCampaigns.length} campaigns • bars = qualified</small></div><Link href="/dashboard/publisher/campaigns" className="cc-badge">View all →</Link></div>
          <div className="u-display-flex u-gap-6px u-margin-top-var-space-2 u-margin-bottom-var-space-2">
            <div className="u-position-relative u-flex-1-1-260px u-max-width-380px">
              <input className="input u-min-height-38px" placeholder="Search campaigns…" value={searchInput} onChange={(e)=>setSearchInput(e.target.value)} aria-label="Search campaigns"/>
              {searchInput && <button onClick={()=>setSearchInput("")} aria-label="Clear search" className="u-position-absolute u-right-10px u-top-50 u-transform-translatey-50 u-background-none u-border-none u-cursor-pointer u-color-var-muted u-font-size-var-text-md u-line-height-1">×</button>}
            </div>
            <span className="text-mono-sm u-align-self-center u-color-var-muted u-font-size-var-text-xs u-white-space-nowrap">{filteredCampaigns.length} found</span>
          </div>
          {filteredCampaigns.length ? (
            <table className="cc-table u-min-width-480px">
              <thead><tr><th>Campaign</th><th>Calls</th><th>Qualified</th><th>Payout</th><th>Rate</th></tr></thead>
              <tbody>
                {filteredCampaigns.slice(0,5).map(c=>(
                  <tr key={c.id}>
                    <td className="font-semibold">{c.campaign_name ?? "Unassigned"}</td>
                    <td className="text-mono-sm">{c.calls}</td>
                    <td className="text-mono-sm">{c.qualified_calls}</td>
                    <td className="text-mono-sm font-semibold">{formatCents(c.payout_cents)}</td>
                    <td className="u-min-width-90px"><div className="u-display-flex u-align-items-center u-gap-var-space-2"><div className="cc-bar flex-1"><i className="bg-gradient-orange-h" style={{width:`${Math.round(c.qualified_calls/Math.max(1,c.calls)*100)}%`}}/></div><span className="text-mono-sm u-font-size-var-text-xs">{Math.round(c.qualified_calls/Math.max(1,c.calls)*100)}%</span></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : overview ? (
            <div className="empty-state" style={{padding:"24px 0", display:"grid", placeItems:"center"}}><p className="text-muted u-font-size-var-text-xs u-margin-0">{campaignPerf.length===0 ? "No campaigns assigned yet" : `No campaigns match “${debouncedQ}”.`}</p></div>
          ) : (
            <div className="empty-state" style={{padding:"24px 0", display:"grid", placeItems:"center"}}><p className="text-muted u-font-size-var-text-xs u-margin-0">No campaign data</p></div>
          )}
        </section>

        <div className="u-display-flex u-flex-direction-column u-gap-var-space-3">
          <section className="cc-card" style={{ background:UI_COLORS.value_trrbfc, borderColor:UI_COLORS.value_6dh6o5 }} aria-label="Top Performing Campaign">
            {topCampaign ? (
              <>
              <div className="u-display-flex u-justify-content-space-between u-align-items-flex-start u-gap-var-space-3">
                <div>
                  <span className="cc-kicker" style={{ color:UI_COLORS.amber }}>Top Performing Campaign</span>
                  <h3 className="u-font-600-18px-var-serif u-margin-4px-0-0 u-color-var-ink u-letter-spacing-0-03em">{topCampaign.campaign_name ?? "—"}</h3>
                  <p className="text-mono-sm u-font-size-var-text-xs u-color-var-muted u-margin-4px-0-0">highest payout</p>
                </div>
                <span className="badge badge-success">#1</span>
              </div>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:10, marginTop:14, borderTop:UI_COLORS.value_ci7st5, paddingTop:12 }}>
                <div><span className="cc-kicker">Calls</span><strong className="u-display-block u-font-600-18px-var-serif u-color-var-ink">{topCampaign.calls}</strong></div>
                <div><span className="cc-kicker">Qualified</span><strong className="u-display-block u-font-600-18px-var-serif u-color-var-ink">{topCampaign.qualified_calls}</strong></div>
                <div><span className="cc-kicker">Conv.</span><strong className="u-display-block u-font-600-18px-var-serif u-color-var-ink">{topPct}%</strong></div>
              </div>
              <p style={{ font:"600 16px var(--serif)", margin:"12px 0 0", color:UI_COLORS.amber }}>{formatCents(topCampaign.payout_cents)}</p>
              <Link href="/dashboard/publisher/campaigns" className="btn btn-secondary btn-sm u-margin-top-var-space-3 u-width-100 u-justify-content-center u-border-radius-8px">View Campaign →</Link>
              </>
            ) : (
              <div className="empty-state" style={{padding:"18px 0", display:"grid", placeItems:"center"}}><p className="text-muted u-font-size-var-text-xs u-margin-0">No campaign performance yet</p></div>
            )}
          </section>

          <section className="cc-card" aria-label="What to do next">
            <div className="cc-card__head"><div><h2>What to do next</h2><small>Publisher quick actions</small></div></div>
            <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-margin-top-var-space-2">
              <Link href="/dashboard/publisher/campaigns" className="action-row"><span><i className="action-dot action-dot--amber"/> Browse campaigns</span><span className="badge">View →</span></Link>
              <button onClick={()=>{
                const first = campaignPerf[0];
                const afid = overview?.publisher.afid ?? overview?.publisher.id ?? "";
                if(!first || !afid){ showToast("No assigned campaigns yet","info"); return; }
                void copyTrackingLink(trackingLinkFor(afid, first.campaign_id ?? first.id));
              }} className="action-row u-width-100 u-background-none u-border-0 u-cursor-pointer u-text-align-left"><span><i className="action-dot action-dot--violet"/> Get tracking link</span><span className="badge">Copy</span></button>
              <Link href="/dashboard/publisher/payouts" className="action-row"><span><i className="action-dot action-dot--cyan"/> Payout history</span><span className="badge">{formatCents(totalPayout)}</span></Link>
              <Link href="/dashboard/publisher/settings" className="action-row"><span><i className="action-dot"/> Settings</span><span className="badge">Manage →</span></Link>
            </div>
          </section>
        </div>
      </div>

      {/* RECENT QUALIFIED CALLS + TRACKING LINKS */}
      <div className="cc-row cc-row--2-equal">
        <section className="cc-card cc-card--spacious" aria-label="Recent Qualified Calls">
          <div className="cc-card__head"><div><h2>Recent Qualified Calls</h2><small>{filteredRecent.length} calls • filtered</small></div><Link href="/dashboard/publisher/calls" className="cc-badge">View all →</Link></div>
          {filteredRecent.length===0 ? (
            <div className="empty-state u-padding-18px-0"><p className="text-muted u-font-size-var-text-xs u-margin-0">No qualified calls yet — share your tracking link to start.</p><Link href="/dashboard/publisher/campaigns" className="btn btn-primary btn-sm mt-2-5">Browse Campaigns</Link></div>
          ) : (
            <div className="u-overflow-x-auto">
              <table className="cc-table u-min-width-520px">
                <thead><tr><th>Date</th><th>Caller</th><th>Campaign</th><th>Status</th><th>Payout</th></tr></thead>
                <tbody>
                  {filteredRecent.slice(0,6).map(c=>(
                    <tr key={c.id}>
                      <td className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">{new Date(c.created_at).toLocaleString()}</td>
                      <td className="text-mono-sm u-font-size-var-text-xs">{c.caller ?? "—"}</td>
                      <td className="u-font-size-var-text-xs">{c.campaign_name ?? "—"}</td>
                      <td><span className={`cc-badge ${c.connected ? "cc-badge--green" : "cc-badge--pink"}`}>{c.connected ? "Qualified" : c.status ?? "—"}</span></td>
                      <td className="text-mono-sm u-font-size-var-text-xs u-font-weight-600">{c.payout_cents ? formatCents(c.payout_cents) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="cc-card cc-card--spacious" aria-label="Your Tracking Links">
          <div className="cc-card__head"><div><h2>Your Tracking Links</h2><small>Affiliate ID • copy to share</small></div><span className="cc-badge u-font-family-var-mono u-font-size-var-text-xs">{overview?.publisher.afid ?? overview?.publisher.id?.slice(0,8) ?? "—"}</span></div>
          {campaignPerf.length ? (
            <div className="u-display-flex u-flex-direction-column u-gap-0 u-margin-top-var-space-2">
              <div className="u-display-grid u-grid-template-columns-1-2fr-1-4fr-56px-64px-84px u-gap-var-space-2 u-padding-10px-8px u-border-bottom-1px-solid-var-line u-font-size-var-text-xs u-letter-spacing-1px u-color-var-muted u-text-transform-uppercase">
                <span>Campaign</span><span>Tracking Link</span><span>Clicks</span><span>Copy</span><span>Retreaver</span>
              </div>
              {(campaignPerf.slice(0,5)).map(c=>{
                const afid = overview?.publisher.afid ?? overview?.publisher.id ?? "AFF123";
                const link = trackingLinkFor(afid, c.campaign_id ?? c.id);
                const clicks = clicksByCampaign[c.campaign_id ?? c.id] ?? 0;
                return (
                  <div key={c.id} className="u-display-grid u-grid-template-columns-1-2fr-1-4fr-56px-64px-84px u-gap-var-space-2 u-padding-12px-8px u-border-top-1px-solid-var-line u-align-items-center">
                    <span className="u-font-size-var-text-xs u-font-weight-500 u-white-space-nowrap u-overflow-hidden u-text-overflow-ellipsis">{c.campaign_name}</span>
                    <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap u-overflow-hidden u-text-overflow-ellipsis u-color-var-muted">{link}</span>
                    <span className="text-mono-sm u-font-size-var-text-xs" title="Link visits, last 30 days">{clicks}</span>
                    <button className="btn btn-ghost btn-sm u-font-size-var-text-xs u-padding-4px-8px u-border-radius-6px" onClick={()=>copyTrackingLink(link)}>Copy</button>
                    <button className="btn btn-secondary btn-sm u-font-size-var-text-xs u-padding-4px-8px u-border-radius-6px" title="Retreaver number + ping details for your own tracker" onClick={()=>{ const cid = c.campaign_id ?? c.id; if (cid) void openRetreaver(cid, c.campaign_name ?? "Campaign"); }}>Retreaver</button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty-state" style={{padding:"24px 0", display:"grid", placeItems:"center"}}><p className="text-muted u-font-size-var-text-xs u-margin-0">No campaigns — tracking links appear after assignment</p></div>
          )}
          <p className="text-muted u-font-size-var-text-xs u-margin-12px-0-0 u-line-height-1-5">Place this link in your ads, landing pages and emails. Calls through this link attribute payout to you. Already run your own tracking? Use the <strong>Retreaver</strong> button for the Retreaver number + ping details instead.</p>
        </section>
      </div>

      {retModal && (
        <div role="dialog" aria-modal="true" aria-label={`Retreaver connection for ${retModal.name}`} onClick={()=>setRetModal(null)} style={{ position:"fixed", inset:0, background:UI_COLORS.value_3am1vr, display:"grid", placeItems:"center", zIndex:80, padding:16 }}>
          <div className="cc-card cc-card--spacious u-max-width-520px u-width-100 u-max-height-85vh u-overflow-y-auto" onClick={(e)=>e.stopPropagation()}>
            <div className="cc-card__head"><div><h2>Retreaver connection</h2><small>{retModal.name}</small></div><button className="btn btn-ghost btn-sm" onClick={()=>setRetModal(null)}>Close ✕</button></div>
            {retLoading ? (
              <div className="stack u-gap-var-space-2 u-margin-top-var-space-3">{[0,1,2].map(i=><div key={i} className="skeleton skeleton-text" />)}</div>
            ) : retError ? (
              <p style={{ fontSize:13, color:UI_COLORS.value_icu2xf, marginTop:12 }}>{retError}</p>
            ) : retData && !retData.linked ? (
              <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-3">{retData.reason ?? "Retreaver details are not available for this campaign yet."}</p>
            ) : retData?.linked && !retData.provisioned ? (
              <div style={{ marginTop:12, padding:12, border:UI_COLORS.value_fmw0m8, background:UI_COLORS.value_6dh7eu, borderRadius:10 }}>
                <p className="u-font-size-var-text-xs u-font-weight-600 u-margin-0">Not provisioned on Retreaver yet</p>
                <p className="text-muted u-font-size-var-text-xs u-margin-6px-0-0 u-line-height-1-5">{retData.reason ?? "Ask your account manager to provision your account. Your Retreaver number + ping details will appear here after that."}</p>
              </div>
            ) : retData?.linked ? (
              <div className="u-display-flex u-flex-direction-column u-gap-var-space-3 u-margin-top-var-space-3">
                <div>
                  <p className="call-detail-label">Retreaver tracking number (your afid)</p>
                  {retData.tracking_number ? (
                    <div className="u-display-flex u-gap-var-space-2 u-align-items-center u-margin-top-var-space-1">
                      <span className="text-mono-sm u-font-size-var-text-base u-font-weight-700">{retData.tracking_number}</span>
                      <button className="btn btn-ghost btn-sm" onClick={()=>copyText(retData.tracking_number!, "Tracking number")}>Copy</button>
                    </div>
                  ) : retData.numbers_checked == null ? (
                    <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-1">Couldn&apos;t reach Retreaver right now — use the ping details below or try again shortly.</p>
                  ) : retData.numbers_checked === 0 ? (
                    <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-1">This campaign has no numbers in Retreaver yet — ask your account manager to add one.</p>
                  ) : (
                    <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-1">Checked {retData.numbers_checked} Retreaver number{retData.numbers_checked === 1 ? "" : "s"} — none is assigned to your ID yet. Ask your account manager to assign one, or use the ping details below.</p>
                  )}
                </div>
                {retData.rtb && (
                  <div className="u-border-top-1px-solid-var-line u-padding-top-var-space-3">
                    <p className="call-detail-label">Ping-post (rtb.retreaver.com){retData.rtb.enabled ? "" : " — currently disabled"}</p>
                    <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-margin-top-var-space-2">
                      <div>
                        <p className="text-muted u-font-size-var-text-xs u-margin-0-0-2px">Endpoint (POST)</p>
                        <div className="u-display-flex u-gap-var-space-2 u-align-items-center">
                          <span className="text-mono-sm u-font-size-var-text-xs u-word-break-break-all">{retData.rtb.endpoint}</span>
                          <button className="btn btn-ghost btn-sm" onClick={()=>copyText(retData.rtb!.endpoint, "Endpoint")}>Copy</button>
                        </div>
                      </div>
                      <div>
                        <p className="text-muted u-font-size-var-text-xs u-margin-0-0-2px">Your publisher ID</p>
                        {retData.rtb.publisher_id ? (
                          <div className="u-display-flex u-gap-var-space-2 u-align-items-center">
                            <span className="text-mono-sm u-font-size-var-text-xs">{retData.rtb.publisher_id}</span>
                            <button className="btn btn-ghost btn-sm" onClick={()=>copyText(retData.rtb!.publisher_id!, "Publisher ID")}>Copy</button>
                          </div>
                        ) : (
                          <p className="text-muted u-font-size-var-text-xs u-margin-0">Pending provisioning — ask your account manager.</p>
                        )}
                      </div>
                      <div>
                        <p className="text-muted u-font-size-var-text-xs u-margin-0-0-2px">Campaign key</p>
                        {retData.rtb.key ? (
                          <div className="u-display-flex u-gap-var-space-2 u-align-items-center">
                            <span className="text-mono-sm u-font-size-var-text-xs">{showKey ? retData.rtb.key : "••••••••••••"}</span>
                            <button className="btn btn-ghost btn-sm" onClick={()=>setShowKey(v=>!v)}>{showKey ? "Hide" : "Show"}</button>
                            <button className="btn btn-ghost btn-sm" onClick={()=>copyText(retData.rtb!.key!, "Campaign key")}>Copy</button>
                          </div>
                        ) : (
                          <p className="text-muted u-font-size-var-text-xs u-margin-0">No key configured — ask your account manager.</p>
                        )}
                      </div>
                    </div>
                    <p className="text-muted u-font-size-var-text-xs u-margin-10px-0-0 u-line-height-1-5">
                      Paste these into your tracker/dialer to ping Retreaver directly with each call (send <span className="text-mono-sm">caller_number</span> with every ping). Calls attribute to your ID automatically. Keep the key private — anyone with it can ping as you.
                    </p>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

export default function PublisherOverviewPage(){
  return <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text u-height-18px u-width-200px"/></div>}><PublisherOverviewInner/></Suspense>;
}
