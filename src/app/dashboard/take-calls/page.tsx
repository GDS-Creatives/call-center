"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import {
	Suspense,
	useState,
	useEffect,
	useCallback,
	useMemo,
	useRef,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { US_STATES } from "@/lib/us-states";
import { formatDuration } from "@/lib/format";
import { showToast } from "@/lib/use-toast";
import DeviceTest from "@/components/device-test";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { useTelnyxWebRTC } from "@/lib/use-telnyx-webrtc";
import { maskCallerNumber } from "../calls/caller-display";

type Avail = "offline" | "available" | "busy" | "away";

interface CallRow {
	id: string;
	state: string;
	from_hash: string | null;
	/** Present only once the campaign buffer has crossed (and the wallet covers it). */
	caller_number?: string | null;
	/** Last four digits only — safe to show masked before the buffer crosses. */
	caller_number_last4?: string | null;
	caller_state: string | null;
	campaign_id: string;
	started_at: string | null;
	connected_at: string | null;
	ended_at: string | null;
}

interface AgentInfo {
	id: string;
	availability: string;
	approval_status: string;
	membership_id: string;
	forwarding_number: string | null;
	endpoint_types: string[];
	states: string[];
	priority?: number;
	last_assigned_at?: string | null;
	user_name?: string;
	npn?: string | null;
}

const STATUS_LABELS: Record<Avail, string> = {
	offline: "Offline",
	available: "Online",
	busy: "Busy",
	away: "Away",
};

const STATUS_COLORS: Record<Avail, string> = {
	offline: "var(--muted)",
	available: UI_COLORS.value_3acmyu,
	busy: UI_COLORS.value_60n0ig,
	away: UI_COLORS.value_j45bm9,
};

const CALL_STATE_COLORS: Record<string, string> = {
	connected: "badge-success",
	ringing: "badge-warning",
	accepted: "badge-info",
	ended: "",
	failed: "badge-danger",
	missed: "badge-warning",
};

const PAGE_SIZE = 10;

function ChecklistRow({
	ok,
	pending,
	label,
	desc,
	meta,
}: {
	ok: boolean;
	pending?: boolean;
	label: string;
	desc: string;
	meta?: string;
}) {
	return (
		<div
			className='tc-check-row'
			style={{
				display: "flex",
				gap: 12,
				alignItems: "flex-start",
				padding: "12px 12px",
				borderRadius: 10,
				border: `1px solid ${ok ? UI_COLORS.value_zhr5te : pending ? UI_COLORS.value_fikykd : "var(--line)"}`,
				background: ok
					? UI_COLORS.value_zhr76h
					: pending
						? UI_COLORS.value_fikxry
						: UI_COLORS.value_8ufu1l,
			}}>
			<span
				aria-hidden
				style={{
					width: 28,
					height: 28,
					borderRadius: 999,
					display: "grid",
					placeItems: "center",
					flexShrink: 0,
					background: ok
						? UI_COLORS.value_zhr6id
						: pending
							? UI_COLORS.value_fikygx
							: UI_COLORS.value_8uftzv,
					border: `1px solid ${ok ? UI_COLORS.value_zhr5o8 : pending ? UI_COLORS.value_fikz5w : "var(--line)"}`,
					color: ok ? UI_COLORS.value_r4y464 : pending ? UI_COLORS.value_4oqi1n : "var(--muted)",
					fontSize: 13,
					fontWeight: 700,
					lineHeight: 1,
				}}>
				{ok ? "✓" : pending ? "•" : "×"}
			</span>
			<div className="u-flex-1 u-min-width-0">
				<div
					className="u-display-flex u-gap-var-space-2 u-align-items-center u-flex-wrap-wrap">
					<strong
						className="u-font-600-13px-var-sans u-letter-spacing-0-01em u-color-var-ink">
						{label}
					</strong>
					{meta && (
						<span
							className={`badge ${ok ? "badge-success" : pending ? "badge-warning" : ""}`}
							style={{
								fontSize: 13,
								padding: "2px 6px",
								textTransform: "uppercase",
								letterSpacing: 0.6,
							}}>
							{meta}
						</span>
					)}
				</div>
				<p
					style={{
						margin: "4px 0 0",
						font: "400 12px/1.5 var(--sans)",
						color: ok ? UI_COLORS.value_77g7nn : "var(--muted)",
						opacity: ok ? 0.95 : 0.9,
					}}>
					{desc}
				</p>
			</div>
		</div>
	);
}

function TakeCallsInner() {
	const { data: session } = authClient.useSession();
	const user = session?.user;
	const router = useRouter();
	const searchParams = useSearchParams();

	const [membershipId, setMembershipId] = useState<string | null>(null);
	const [agentId, setAgentId] = useState<string | null>(null);
	const [agentInfo, setAgentInfo] = useState<AgentInfo | null>(null);
	const [statesDraft, setStatesDraft] = useState<string[]>([]);
	const [savingStates, setSavingStates] = useState(false);
	const [editingStates, setEditingStates] = useState(false);
	const [availability, setAvailability] = useState<Avail>("offline");
	const [calls, setCalls] = useState<CallRow[]>([]);
	const [loading, setLoading] = useState(true);
	const [toggling, setToggling] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [creatingAgent, setCreatingAgent] = useState(false);
	const [campaignMap, setCampaignMap] = useState<Record<string, string>>({});
	const [callSearch, setCallSearch] = useState(searchParams.get("q") ?? "");
	const [callDebounced, setCallDebounced] = useState(
		searchParams.get("q") ?? "",
	);
	const [callPage, setCallPage] = useState(
		Math.max(1, Number(searchParams.get("page") ?? "1") || 1),
	);
	const [deviceReady, setDeviceReady] = useState(false);
	// Funding gate (subscription AND top-up): resolved from the same rule
	// the server enforces on Go Online. Null while loading — never blocks
	// the checklist on its own; the server is the final gate.
	const [funding, setFunding] = useState<{
		funded: boolean;
		needs_subscription: boolean;
		needs_topup: boolean;
		cannot_afford_any_campaign: boolean;
		min_live_price_cents: number | null;
		not_enough_funds_message: string;
		// D8 — the computed 14-day funding lock and the day-10 warning.
		funding_locked: boolean;
		funding_lock_enforced: boolean;
		days_since_funding: number | null;
		funding_warning: boolean;
		funding_locked_message: string;
	} | null>(null);
	const [fundingChecked, setFundingChecked] = useState(false);
	const [liveCampaigns, setLiveCampaigns] = useState<
		Array<{ id: string; name: string; is_live_for_me?: boolean }>
	>([]);
	const [campaignSearch, setCampaignSearch] = useState("");
	const visibleCampaigns = useMemo(() => {
		const q = campaignSearch.trim().toLowerCase();
		if (!q) return liveCampaigns;
		return liveCampaigns.filter((c) => c.name.toLowerCase().includes(q));
	}, [liveCampaigns, campaignSearch]);
	const [togglingCampaign, setTogglingCampaign] = useState<string | null>(null);
	const hasMounted = useRef(false);
	// Shared ref-counted client (same instance as Softphone): keeps the SIP
	// registration alive while this page is open and reads status from the
	// same snapshot. Never answer from here — Softphone owns answering.
	const webrtc = useTelnyxWebRTC(agentId);

	// Set when the agent profile itself can't load (e.g. stale agency after an
	// agency switch): every agentInfo-derived check would otherwise sit on
	// "Loading…" forever with no error anywhere.
	const [agentLoadError, setAgentLoadError] = useState(false);
	const loadAgent = useCallback(async () => {
		const res = await fetch("/api/v1/me");
		if (!res.ok) { setAgentLoadError(true); return; }
		const body = await res.json();
		setMembershipId(body.data.membership?.id ?? null);
		const aid = body.data.agentId ?? null;
		setAgentId(aid);
		if (aid) {
			const agentRes = await fetch(`/api/v1/agents/${aid}`);
			if (agentRes.ok) {
				const agentBody = await agentRes.json();
				setAgentInfo(agentBody.data);
				setAgentLoadError(false);
				setAvailability(agentBody.data.availability ?? "offline");
				setStatesDraft(agentBody.data.states ?? []);
			} else {
				setAgentLoadError(true);
			}
		} else {
			setAgentLoadError(true);
		}
	}, []);

	useEffect(() => {
		if (!user) return;
		loadAgent().finally(() => setLoading(false));
	}, [user, loadAgent]);

	useEffect(() => {
		if (!agentId) return;
		fetch(
			`/api/v1/calls?agent_id=${encodeURIComponent(agentId)}&limit=50`,
		).then(async (res) => {
			if (res.ok) {
				const body = await res.json();
				setCalls(body.data ?? []);
			}
		});
	}, [agentId]);

	useEffect(() => {
		fetch("/api/v1/campaigns?limit=100")
			.then(async (r) => {
				if (!r.ok) return;
				const b = await r.json();
				const rows: Array<{ id: string; name: string }> = b.data ?? [];
				const m: Record<string, string> = {};
				for (const c of rows) m[c.id] = c.name;
				setCampaignMap(m);
			})
			.catch(() => {});
	}, []);

	useEffect(() => {
		const t = setTimeout(() => {
			const trimmed = callSearch.trim().toLowerCase();
			if (trimmed !== callDebounced) {
				setCallDebounced(trimmed);
				setCallPage(1);
			}
		}, 300);
		return () => clearTimeout(t);
	}, [callSearch, callDebounced]);

	useEffect(() => {
		if (!hasMounted.current) {
			hasMounted.current = true;
			return;
		}
		const p = new URLSearchParams();
		if (callDebounced) p.set("q", callDebounced);
		if (callPage > 1) p.set("page", String(callPage));
		const qs = p.toString();
		if (qs === searchParams.toString()) return;
		router.replace(qs ? `?${qs}` : "?", { scroll: false });
	}, [callDebounced, callPage, router, searchParams]);

	// hydrate deviceReady from storage on agent change (in case DeviceTest hasn't mounted yet)
	useEffect(() => {
		if (!agentId) return;
		try {
			const v = localStorage.getItem(`cc-device-ready:${agentId}`);
			if (v === "1") setDeviceReady(true);
		} catch {}
	}, [agentId]);

	const handleDeviceReady = useCallback((ready: boolean) => {
		setDeviceReady(ready);
	}, []);

	const fetchLiveCampaigns = useCallback(async () => {
		const res = await fetch("/api/v1/agent/campaigns?status=active&limit=100");
		if (!res.ok) return;
		const body = await res.json();
		setLiveCampaigns(
			(body.data ?? []).map(
				(c: { id: string; name: string; is_live_for_me?: boolean }) => ({
					id: c.id,
					name: c.name,
					is_live_for_me: c.is_live_for_me ?? false,
				}),
			),
		);
	}, []);

	useEffect(() => {
		if (!agentId) return;
		fetchLiveCampaigns();
		fetch("/api/v1/agent/funding").then(async (r) => {
			if (!r.ok) return;
			const b = await r.json();
			if (b.data) {
				setFunding({
					funded: b.data.funded ?? false,
					needs_subscription: b.data.needs_subscription ?? false,
					needs_topup: b.data.needs_topup ?? false,
					cannot_afford_any_campaign: b.data.cannot_afford_any_campaign ?? false,
					min_live_price_cents: b.data.min_live_price_cents ?? null,
					not_enough_funds_message:
						b.data.not_enough_funds_message ??
						"Not enough funds in the wallet. Please add funds to go live.",
					funding_locked: b.data.funding_locked ?? false,
					funding_lock_enforced: b.data.funding_lock_enforced ?? false,
					days_since_funding: b.data.days_since_funding ?? null,
					funding_warning: b.data.funding_warning ?? false,
					funding_locked_message:
						b.data.funding_locked_message ??
						"a funding top-up in the last 14 days (your account is locked — add funds to unlock automatically)",
				});
			}
		}).catch(() => {}).finally(() => setFundingChecked(true));
	}, [agentId, fetchLiveCampaigns]);

	const toggleLiveCampaign = useCallback(
		async (campaignId: string, next: boolean) => {
			setTogglingCampaign(campaignId);
			try {
				const res = await fetch(`/api/v1/agent/campaigns/${campaignId}/live`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ is_live: next }),
				});
				if (res.ok) {
					setLiveCampaigns((prev) =>
						prev.map((c) =>
							c.id === campaignId ? { ...c, is_live_for_me: next } : c,
						),
					);
					showToast(
						next
							? "You are live for this campaign"
							: "Paused for this campaign",
						"success",
					);
				} else {
					const body = await res
						.json()
						.catch(() => ({}) as { message?: string });
					showToast(body.message ?? "Failed to update campaign", "error");
				}
			} catch {
				showToast("Network error updating campaign", "error");
			} finally {
				setTogglingCampaign(null);
			}
		},
		[],
	);

	const toggleAvailability = useCallback(async () => {
		if (!agentId || toggling) return;
		const next: Avail = availability === "available" ? "offline" : "available";
		// Defense in depth: the CTA is disabled until all checks pass, but
		// never trust the button — re-verify the device check here so no
		// path can take an untested browser online.
		if (next === "available" && !deviceReady) {
			showToast("Test mic & speaker first — both must be verified", "warning");
			return;
		}
		setToggling(true);
		setError(null);
		try {
			const res = await fetch(`/api/v1/agents/${agentId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ availability: next }),
			});
			if (res.ok) {
				setAvailability(next);
				showToast(
					`You are now ${next === "available" ? "online" : "offline"}`,
					"success",
				);
			} else {
				const body = await res.json();
				setError(body.message ?? "Failed to update status");
				showToast(body.message ?? "Failed to update status", "error");
			}
		} catch {
			setError("Network error");
			showToast("Network error updating availability", "error");
		} finally {
			setToggling(false);
		}
	}, [agentId, availability, toggling, deviceReady]);

	function toggleState(code: string) {
		setStatesDraft((prev) =>
			prev.includes(code) ? prev.filter((s) => s !== code) : [...prev, code],
		);
	}

	async function saveStates() {
		if (!agentId) return;
		setSavingStates(true);
		setError(null);
		try {
			const res = await fetch(`/api/v1/agents/${agentId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ states: statesDraft }),
			});
			if (res.ok) {
				const body = await res.json();
				setAgentInfo(body.data);
				setStatesDraft(body.data.states ?? statesDraft);
				setEditingStates(false);
				showToast("States updated", "success");
			} else {
				const body = await res.json();
				setError(body.message ?? "Failed to update states");
				showToast(body.message ?? "Failed to update states", "error");
			}
		} catch {
			setError("Network error");
			showToast("Network error", "error");
		} finally {
			setSavingStates(false);
		}
	}

	const autoCreateAgent = useCallback(async () => {
		setCreatingAgent(true);
		setError(null);
		try {
			const res = await fetch("/api/v1/agents/auto-create", { method: "POST" });
			if (res.ok) {
				showToast("Agent profile created! Reloading...", "success");
				await loadAgent();
			} else {
				const body = await res.json();
				setError(body.message ?? "Failed to create agent profile");
				showToast(body.message ?? "Failed to create agent profile", "error");
			}
		} catch {
			setError("Network error");
			showToast("Network error creating agent profile", "error");
		} finally {
			setCreatingAgent(false);
		}
	}, [loadAgent]);

	const filteredCalls = useMemo(() => {
		if (!callDebounced) return calls;
		const q = callDebounced;
		return calls.filter(
			(c) =>
				c.id.toLowerCase().includes(q) ||
				(c.caller_number ?? "").toLowerCase().includes(q) ||
				(c.caller_number_last4 ?? "").toLowerCase().includes(q) ||
				c.state.toLowerCase().includes(q) ||
				(campaignMap[c.campaign_id] ?? "").toLowerCase().includes(q),
		);
	}, [calls, callDebounced, campaignMap]);

	const callTotalPages = Math.max(
		1,
		Math.ceil(filteredCalls.length / PAGE_SIZE),
	);
	const paginatedCalls = useMemo(
		() => filteredCalls.slice((callPage - 1) * PAGE_SIZE, callPage * PAGE_SIZE),
		[filteredCalls, callPage],
	);

	const callColumns: Column<CallRow>[] = [
		{
			key: "id",
			header: "Call",
			render: (c) => (
				<Link href={`/dashboard/calls/${c.id}`} className='clickable'>
					{c.id.slice(0, 8)}
				</Link>
			),
		},
		{
			key: "state",
			header: "Status",
			render: (c) => (
				<span className={`badge ${CALL_STATE_COLORS[c.state] ?? ""}`}>
					{c.state}
				</span>
			),
		},
		{
			key: "from_hash",
			header: "Caller",
			render: (c) =>
				c.caller_number ? (
					<span className='text-mono-sm u-font-weight-600'>{c.caller_number}</span>
				) : maskCallerNumber(c.caller_number_last4) ? (
					// The caller number unlocks only after the campaign buffer
					// crosses (and the wallet can cover it). Until then only
					// the last four digits are shown — the hash is never
					// rendered here, it would let the agent recover the number.
					<span className='text-mono-sm text-muted'>
						{maskCallerNumber(c.caller_number_last4)}
					</span>
				) : (
					<span className='text-muted'>Locked</span>
				),
		},
		{
			key: "caller_state",
			header: "State",
			render: (c) =>
				c.caller_state ? (
					<span className='badge badge-info'>{c.caller_state}</span>
				) : (
					<span className='text-muted'>—</span>
				),
		},
		{
			key: "campaign_id",
			header: "Campaign",
			render: (c) => (
				<span className='text-mono-sm'>
					{campaignMap[c.campaign_id] ?? c.campaign_id.slice(0, 8)}
				</span>
			),
		},
		{
			key: "duration",
			header: "Duration",
			render: (c) => {
				const d =
					c.connected_at && c.ended_at
						? Math.round(
								(new Date(c.ended_at).getTime() -
									new Date(c.connected_at).getTime()) /
									1000,
							)
						: 0;
				return (
					<span className='text-mono-sm'>
						{d > 0 ? formatDuration(d) : "—"}
					</span>
				);
			},
		},
		{
			key: "started_at",
			header: "Date",
			render: (c) => (
				<span className='text-mono-sm'>
					{c.started_at
						? new Date(c.started_at).toLocaleString("en-GB", {
								day: "2-digit",
								month: "2-digit",
								year: "numeric",
								hour: "2-digit",
								minute: "2-digit",
								second: "2-digit",
								hour12: false,
							})
						: "—"}
				</span>
			),
		},
	];

	// ---- Readiness + self-heal hooks: ALL hooks must run before the
	// `if (loading) return` below (Rules of Hooks — a hook after an early
	// return changes the hook count between renders and crashes React).
	const isOnline = availability === "available";
	const isApproved = agentInfo?.approval_status === "approved";
	const hasEndpoint = (agentInfo?.endpoint_types?.length ?? 0) > 0;
	const hasPSTN = agentInfo?.endpoint_types?.includes("pstn") ?? false;
	const hasWebRTC = agentInfo?.endpoint_types?.includes("webrtc") ?? false;
	const pstnForwardingOk = !hasPSTN || Boolean(agentInfo?.forwarding_number);
	const endpointReady = hasEndpoint && pstnForwardingOk;
	const statesReady = !!agentInfo; // loaded; empty means Any state and is valid
	const webrtcLabel = hasWebRTC
		? webrtc.isReady
			? "WebRTC live"
			: webrtc.error
				? "WebRTC error"
				: "WebRTC connecting"
		: hasPSTN
			? "PSTN forward"
			: "Not set";
	const liveCount = liveCampaigns.filter((c) => c.is_live_for_me).length;
	const campaignsReady = liveCount > 0;
	const fundingOk = funding != null ? funding.funded : false;
	const fundingPending = !fundingChecked;
	// D8: the funding lock is an INDEPENDENT hard exclusion, so an ENFORCED
	// lock leads every funding message. While enforcement is off the lock is
	// only computed: show that it is pending, keep the accurate warning, and
	// never tell the agent they are locked out of routing.
	const fundingLockedNow =
		funding != null && funding.funding_locked && funding.funding_lock_enforced;
	const fundingLockPending =
		funding != null && funding.funding_locked && !funding.funding_lock_enforced;
	const fundingWarningNow = funding != null && funding.funding_warning;
	const fundingDesc = !fundingChecked
		? "Checking subscription + wallet…"
		: funding == null
			? "Couldn't verify funding — refresh the page to retry. Online stays locked until verified."
			: fundingLockedNow
				? funding.funding_locked_message
				: fundingLockPending
					? `Funding lock pending — not enforced. No funding for ${Math.floor(funding.days_since_funding ?? 0)} days — add funds to keep taking calls.`
					: fundingWarningNow
						? `No funding for ${Math.floor(funding.days_since_funding ?? 0)} days — add funds to keep taking calls.`
						: funding.funded
							? "Subscription active + wallet topped up"
							: // The FUNDS message comes FIRST. The client's exact wording has
							// to reach the agent whenever the wallet cannot cover ANY live
							// campaign — including the common case where the agent also
							// needs a subscription. Checking the subscription first hid
							// the message behind "buy a subscription plan".
							funding.cannot_afford_any_campaign && funding.min_live_price_cents != null
								? funding.not_enough_funds_message
								: funding.needs_subscription && funding.needs_topup
									? "Buy a subscription plan and top up your wallet"
									: funding.needs_subscription
										? "Buy a subscription plan to go online"
										: "Top up your wallet to go online";
	const readyChecks = [
		{
			ok: isApproved,
			label: "Admin Approval",
			desc: isApproved
				? "Approved to receive calls"
				: agentInfo
					? `${agentInfo.approval_status} — Contact admin to approve`
					: agentLoadError
						? "Couldn't load your agent profile — log out and back in; if it persists, contact admin."
						: "Loading approval…",
			meta: isApproved ? "Approved" : (agentInfo?.approval_status ?? (agentLoadError ? "error" : "pending")),
		},
		{
			ok: fundingOk,
			label: "Funding",
			desc: fundingDesc,
			meta: !fundingChecked ? "…" : funding == null ? "Unverified" : funding.funded ? "Funded" : "Required",
		},
		{
			ok: deviceReady,
			label: "Mic & Speaker",
			desc: deviceReady
				? "Both tested — verified on this device"
				: "Test mic & speaker to unlock Go Online",
			meta: deviceReady ? "Verified" : "Required",
		},
		{
			ok: campaignsReady,
			label: "Live Campaigns",
			desc: campaignsReady
				? `Live for ${liveCount} campaign${liveCount === 1 ? "" : "s"} — routing enabled`
				: "Select at least one campaign below to go live",
			meta: campaignsReady ? `${liveCount} live` : "Required",
		},
		{
			ok: statesReady,
			label: "Licensed States",
			desc: agentInfo?.states?.length
				? `${agentInfo.states.length} states selected — routing filtered`
				: "Any state — you will receive calls from all states",
			meta: agentInfo?.states?.length
				? `${agentInfo.states.length} set`
				: "Any",
		},
		{
			ok: endpointReady,
			label: "Call Endpoint",
			desc: !hasEndpoint
				? "No endpoint configured — contact admin"
				: !pstnForwardingOk
					? "PSTN selected but forwarding number missing"
					: hasWebRTC && hasPSTN
						? `Hybrid: webrtc + pstn → ${agentInfo?.forwarding_number ?? ""}`
						: hasWebRTC
							? `Browser softphone · ${webrtcLabel}`
							: `Phone forward → ${agentInfo?.forwarding_number ?? ""}`,
			meta: endpointReady
				? hasWebRTC && hasPSTN
					? "Hybrid"
					: hasWebRTC
						? webrtcLabel
						: "PSTN"
				: "Missing",
		},
	];
	const passCount = readyChecks.filter((c) => c.ok).length;
	const allReady = passCount === readyChecks.length;
	const canGoOnline =
		isApproved && deviceReady && endpointReady && campaignsReady && fundingOk;
	const goOnlineBlockedReason = !isApproved
		? "Awaiting admin approval"
		: !fundingChecked
			? "Checking funding…"
			: fundingLockedNow
				? funding.funding_locked_message
				: !fundingOk
					? (funding == null
						? "Couldn't verify funding — refresh to retry"
						: // The FUNDS message comes FIRST — the client's exact
						// wording must not be hidden behind the subscription
						// blocker.
						funding.cannot_afford_any_campaign && funding.min_live_price_cents != null
							? funding.not_enough_funds_message
							: funding.needs_subscription && funding.needs_topup
								? "Buy a subscription + top up to go online"
								: funding.needs_subscription
									? "Buy a subscription plan to go online"
									: "Top up your wallet to go online")
					: !campaignsReady
						? "Select a campaign to go live"
						: !endpointReady
							? "Endpoint not ready"
							: !deviceReady
								? "Test mic & speaker first"
								: null;
	const isGoOnlineDisabled = !isOnline && !!goOnlineBlockedReason;

	// Self-heal: an agent left online from an earlier session (or approved
	// then un-approved, device changed, campaigns unassigned) is forced
	// offline the moment Take Calls loads with failing checks. One-shot.
	// (Declared after allReady so the effect never reads it before init.)
	const autoOfflineDone = useRef(false);
	useEffect(() => {
		if (autoOfflineDone.current) return;
		if (!agentId || !agentInfo) return;
		if (availability !== "available" || allReady) return;
		autoOfflineDone.current = true;
		fetch(`/api/v1/agents/${agentId}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ availability: "offline" }),
		}).then(async (res) => {
			if (res.ok) {
				setAvailability("offline");
				showToast("You were set offline — complete the checklist to go back online", "warning");
			}
		}).catch(() => {});
	}, [agentId, agentInfo, availability, allReady]);

	if (loading)
		return (
			<div className='dashboard-page'>
				<div className="stack u-gap-var-space-3">
					{Array.from({ length: 6 }).map((_, i) => (
						<div key={i} className='skeleton skeleton-text' />
					))}
				</div>
			</div>
		);

	return (
		<div className='dashboard-page tc-page'>
			{/* HERO */}
			<section className='tc-hero' aria-labelledby='tc-title'>
				<div className='tc-hero__main'>
					<p className='eyebrow'>
						<i aria-hidden /> AGENT / TAKE CALLS
					</p>
					<h1 id='tc-title'>Take Calls</h1>
					<p className='tc-subtitle'>
						Go online only when every check is green. Devices are verified on
						this browser — refresh keeps your test.
					</p>
					<div className='tc-hero__meta' role='list'>
						<span
							className={`badge ${isApproved ? "badge-success" : "badge-warning"}`}
							role='listitem'
							title={`Approval: ${agentInfo?.approval_status ?? "unknown"}`}>
							{isApproved
								? "Approved"
								: (agentInfo?.approval_status ?? (agentLoadError ? "Profile error" : "Pending approval"))}
						</span>
						<span
							className="badge u-text-transform-uppercase u-letter-spacing-0-6px"
							role='listitem'
							title={agentInfo?.endpoint_types?.join(", ") ?? "No endpoint"}>
							{agentInfo?.endpoint_types?.length
								? agentInfo.endpoint_types.join(" · ")
								: "No endpoint"}
						</span>
						{hasPSTN && agentInfo?.forwarding_number && (
							<span
								className='text-mono-sm tc-hero__forwarding'
								role='listitem'
								title={agentInfo.forwarding_number}>
								→ {agentInfo.forwarding_number}
							</span>
						)}
						<span className='text-mono-sm tc-hero__count' role='listitem'>
							{calls.length} total calls
						</span>
						{hasWebRTC && (
							<span
								className={`badge ${webrtc.isReady ? "badge-success" : webrtc.error ? "badge-danger" : "badge-warning"}`}
								style={{ fontSize: 13 }}
								title={webrtc.error ?? webrtcLabel}>
								{webrtcLabel}
							</span>
						)}
					</div>
				</div>

				<div className='tc-hero__cta'>
					<div className='tc-availability' aria-live='polite'>
						<span
							className='take-calls-dot'
							style={{
								background: STATUS_COLORS[availability],
								boxShadow: isOnline ? UI_COLORS.value_49qqu4 : "none",
							}}
							aria-hidden
						/>
						<div className="u-flex-1 u-min-width-0">
							<p className="take-calls-label u-margin-0">
								Availability
							</p>
							<p
								className='take-calls-value'
								style={{
									margin: "2px 0 0",
									color: isOnline ? UI_COLORS.value_3acmyu : "var(--ink)",
								}}>
								{STATUS_LABELS[availability]}
							</p>
						</div>
						{isOnline ? (
							<span
								className="badge badge-success u-font-size-var-text-xs u-flex-shrink-0">
								RECEIVING
							</span>
						) : (
							<span className="badge u-font-size-var-text-xs u-flex-shrink-0">
								{allReady ? "READY" : `${passCount}/${readyChecks.length} checks`}
							</span>
						)}
					</div>

					{agentId ? (
						<>
							<div
								className="u-position-relative"
								title={goOnlineBlockedReason ?? undefined}>
								<button
									className={`btn ${isOnline ? "btn-danger" : "btn-primary"} tc-cta-btn`}
									onClick={toggleAvailability}
									disabled={toggling || isGoOnlineDisabled}
									aria-describedby='tc-cta-help'
									aria-busy={toggling}>
									{toggling
										? "Updating…"
										: isOnline
											? "Go Offline"
											: "Go Online"}
								</button>
							</div>
							<p id='tc-cta-help' className='tc-cta-help'>
								{isOnline
									? "You are live — calls will be routed to your endpoint."
									: goOnlineBlockedReason === "Test mic & speaker first"
										? "Test mic & speaker first — primary CTA is gated until both are verified."
										: (goOnlineBlockedReason ??
											"Complete all checks to go online.")}
							</p>
							{!isOnline && !allReady && (
								<div className='tc-cta-progress' aria-hidden>
									<div className='tc-cta-progress__bar'>
										<span style={{ width: `${(passCount / readyChecks.length) * 100}%` }} />
									</div>
									<span
										className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">
										{passCount}/{readyChecks.length} ready
									</span>
								</div>
							)}
						</>
					) : (
						<button
							className='btn btn-primary tc-cta-btn'
							onClick={autoCreateAgent}
							disabled={creatingAgent}
							aria-busy={creatingAgent}>
							{creatingAgent ? "Creating…" : "Create Agent Profile"}
						</button>
					)}

					{!isApproved && agentId && (
						<div className='tc-callout tc-callout--warning' role='status'>
							<strong>Approval required</strong>
							<span>
								Your profile is {agentInfo?.approval_status ?? "pending"}.
								Contact admin to approve before you can receive calls.
							</span>
						</div>
					)}
					{isApproved && !endpointReady && agentId && (
						<div className='tc-callout tc-callout--warning' role='status'>
							<strong>Endpoint missing</strong>
							<span>
								{hasPSTN && !pstnForwardingOk
									? "PSTN endpoint needs a forwarding number — contact admin."
									: "No call endpoint configured — contact admin to set WebRTC or PSTN."}
							</span>
						</div>
					)}
					{isApproved && endpointReady && !isOnline && (
						<div
							className={`tc-callout ${allReady ? "tc-callout--success" : "tc-callout--muted"}`}
							role='status'>
							<strong>
								{allReady ? "Ready to receive calls" : "Almost ready"}
							</strong>
							<span>
								{allReady
									? "Click Go Online to start receiving inbound calls."
									: `Complete ${readyChecks.length - passCount} more check(s) to unlock Go Online.`}
							</span>
						</div>
					)}
					{isApproved && isOnline && (
						<div className='tc-callout tc-callout--success' role='status'>
							<strong>Live — receiving calls</strong>
							<span>
								Incoming calls will be routed to{" "}
								{hasWebRTC && hasPSTN
									? "browser or phone"
									: hasWebRTC
										? "your browser softphone"
										: hasPSTN
											? (agentInfo?.forwarding_number ??
												"your forwarding number")
											: "your endpoint"}
								.
							</span>
						</div>
					)}
				</div>
			</section>

			{/* MIDDLE 2-col */}
			<div className='tc-grid'>
				{/* LEFT */}
				<div className='tc-grid__left'>
					{/* Live Campaigns — P1.2: agent selects which offers to receive */}
					<section
						className="card card--spacious tc-card u-max-height-400px u-overflow-y-scroll"
						aria-labelledby='tc-campaigns-title'>
						<div className='tc-card__head'>
							<div>
								<h2
									id='tc-campaigns-title'
									className="u-margin-0 u-font-600-16px-var-serif u-letter-spacing-0-03em">
									Live Campaigns
								</h2>
								<p
									className="text-muted u-margin-4px-0-0 u-font-size-var-text-xs u-line-height-1-5">
									Select the offers you want calls from. You only ring for
									campaigns marked live.
								</p>
							</div>
							<span
								className={`badge ${campaignsReady ? "badge-success" : "badge-warning"}`}
								style={{ flexShrink: 0, fontSize: 13 }}>
								{campaignsReady ? `${liveCount} live` : "Select one"}
							</span>
						</div>
						<div className="u-margin-0-0-10px">
							<input
								className="input u-font-size-var-text-xs"
								type='search'
								placeholder='Search campaigns…'
								value={campaignSearch}
								onChange={(e) => setCampaignSearch(e.target.value)}
								aria-label='Search live campaigns'
							/>
						</div>
						{liveCampaigns.length === 0 ? (
							<p className="text-muted u-font-size-var-text-xs u-margin-0">
								No active campaigns available. Contact your admin.
							</p>
						) : visibleCampaigns.length === 0 ? (
							<p className="text-muted u-font-size-var-text-xs u-margin-0">
								No campaigns match “{campaignSearch.trim()}”.
							</p>
						) : (
							<div className="u-display-flex u-flex-direction-column u-gap-var-space-2">
								{visibleCampaigns.map((c) => {
									const live = !!c.is_live_for_me;
									const busy = togglingCampaign === c.id;
									return (
										<div
											key={c.id}
											style={{
												display: "flex",
												alignItems: "center",
												gap: 10,
												padding: "10px 12px",
												borderRadius: 10,
												border: `1px solid ${live ? UI_COLORS.value_zhr5o8 : "var(--line)"}`,
												background: live
													? UI_COLORS.value_zhr76h
													: UI_COLORS.value_8ufu1l,
											}}>
											<span
												aria-hidden
												style={{
													width: 8,
													height: 8,
													borderRadius: 999,
													background: live
														? UI_COLORS.value_3acmyu
														: "var(--muted)",
													flexShrink: 0,
												}}
											/>
											<strong
												className="u-font-size-var-text-xs u-flex-1 u-min-width-0 u-overflow-hidden u-text-overflow-ellipsis u-white-space-nowrap">
												{c.name}
											</strong>
											<button
												className={`btn btn-sm ${live ? "btn-secondary" : "btn-primary"}`}
												disabled={busy}
												onClick={() => toggleLiveCampaign(c.id, !live)}
												aria-pressed={live}
												style={{ fontSize: 13, whiteSpace: "nowrap" }}>
												{busy ? "…" : live ? "Live ✓" : "Go live"}
											</button>
										</div>
									);
								})}
							</div>
						)}
					</section>

					{/* Device Gate */}
					<section
						className='card card--spacious tc-card'
						aria-labelledby='tc-device-title'>
						<div className='tc-card__head'>
							<div>
								<h2
									id='tc-device-title'
									className="u-margin-0 u-font-600-16px-var-serif u-letter-spacing-0-03em">
									Device Readiness
								</h2>
								<p
									className="text-muted u-margin-4px-0-0 u-font-size-var-text-xs u-line-height-1-5">
									Verify headset on this browser. We gate{" "}
									<span
										className="text-mono-sm u-font-size-var-text-xs u-color-var-ink">
										Go Online
									</span>{" "}
									until mic & speaker are tested. Stored per device as{" "}
									<span className="text-mono-sm u-font-size-var-text-xs">
										cc-device-ready
									</span>
									.
								</p>
							</div>
							<span
								className={`badge ${deviceReady ? "badge-success" : "badge-warning"}`}
								style={{ flexShrink: 0, fontSize: 13 }}>
								{deviceReady ? "Verified" : "Action needed"}
							</span>
						</div>

						<DeviceTest
							compact={false}
							agentId={agentId}
							onReadyChange={handleDeviceReady}
						/>

						{!deviceReady && (
							<p
								className='text-mono-sm'
								style={{
									margin: "10px 0 0",
									fontSize: 13,
									color: UI_COLORS.value_60n0ig,
									background: UI_COLORS.value_fikxto,
									border: UI_COLORS.value_wk744h,
									padding: "8px 10px",
									borderRadius: 8,
								}}>
								Tip: Click <strong>Start mic check</strong> and allow
								permission, speak for a few seconds, then{" "}
								<strong>Play test sound</strong>. Both must show ✓ TESTED.
							</p>
						)}
					</section>

					{/* Agent Snapshot (swapped with Checklist: snapshot lives left now) */}
					{agentId && agentInfo && (
						<section
							className='card card--spacious tc-card tc-card--snapshot'
							aria-labelledby='tc-snapshot-title'>
							<div className='tc-card__head'>
								<h2
									id='tc-snapshot-title'
									className="u-margin-0 u-font-600-14px-var-serif u-letter-spacing-0-02em">
									Agent Snapshot
								</h2>
								<span
									className="badge u-font-size-var-text-xs u-text-transform-uppercase">
									{availability}
								</span>
							</div>

							<div className='tc-snapshot-grid'>
								<div className='tc-snapshot-field'>
									<span className='call-detail-label'>Approval</span>
									<span className="call-detail-value u-font-size-var-text-xs">
										{isApproved ? (
											<span style={{ color: UI_COLORS.value_3acmyu }}>
												Approved
											</span>
										) : (
											<span style={{ color: UI_COLORS.value_5e7fyo }}>
												{agentInfo.approval_status}
											</span>
										)}
									</span>
								</div>
								<div className='tc-snapshot-field'>
									<span className='call-detail-label'>Endpoint</span>
									<span
										className="call-detail-value text-mono-sm u-font-size-var-text-xs u-word-break-break-all">
										{agentInfo.endpoint_types?.length
											? agentInfo.endpoint_types.join(" · ")
											: "—"}
									</span>
								</div>
								<div className='tc-snapshot-field'>
									<span className='call-detail-label'>Forwarding</span>
									<span
										className="call-detail-value text-mono-sm u-font-size-var-text-xs">
										{agentInfo.forwarding_number ?? "Not set"}
									</span>
								</div>
								<div className='tc-snapshot-field'>
									<span className='call-detail-label'>Priority</span>
									<span
										className="call-detail-value text-mono-sm u-font-size-var-text-xs">
										{agentInfo.priority ?? "—"}
									</span>
								</div>
								<div
									className="tc-snapshot-field u-grid-column-1-1">
									<span className='call-detail-label'>Licensed States</span>
									<div
										className="u-display-flex u-gap-6px u-flex-wrap-wrap u-margin-top-6px">
										{agentInfo.states?.length ? (
											agentInfo.states.slice(0, 8).map((c: string) => (
												<span
													key={c}
													className="badge badge-info u-font-size-var-text-xs">
													{c}
												</span>
											))
										) : (
											<span
												className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">
												Any state (no restriction)
											</span>
										)}
										{(agentInfo.states?.length ?? 0) > 8 && (
											<span className="badge u-font-size-var-text-xs">
												+{(agentInfo.states?.length ?? 0) - 8} more
											</span>
										)}
									</div>
								</div>
								<div
									className="tc-snapshot-field u-grid-column-1-1 u-border-top-1px-solid-var-line u-padding-top-10px u-margin-top-2px">
									<span className='call-detail-label'>Last assigned</span>
									<span
										className="call-detail-value text-mono-sm u-font-size-var-text-xs u-color-var-muted">
										{agentInfo.last_assigned_at
											? new Date(agentInfo.last_assigned_at).toLocaleString(
													"en-GB",
													{
														day: "2-digit",
														month: "short",
														year: "numeric",
														hour: "2-digit",
														minute: "2-digit",
													},
												)
											: "Never"}
									</span>
								</div>
								<div
									className="tc-snapshot-field u-grid-column-1-1">
									<span className='call-detail-label'>Agent ID</span>
									<span
										className="call-detail-value text-mono-sm u-font-size-var-text-xs u-color-var-muted u-word-break-break-all">
										{agentInfo.id}
									</span>
								</div>
							</div>

							<div className='tc-snapshot-actions'>
								<Link
									href='/dashboard/settings'
									className="btn btn-sm btn-ghost u-flex-1 u-font-size-var-text-xs">
									Settings
								</Link>
								<a
									href='#tc-states'
									className="btn btn-sm btn-secondary u-flex-1 u-font-size-var-text-xs">
									Edit states
								</a>
							</div>

							{!pstnForwardingOk && (
								<p
									className='text-mono-sm'
									style={{
										margin: "10px 0 0",
										fontSize: 13,
										color: UI_COLORS.value_4oqi1n,
										background: UI_COLORS.value_fikxto,
										border: UI_COLORS.value_wk744h,
										padding: "8px 10px",
										borderRadius: 8,
									}}>
									PSTN fallback is selected but no forwarding number is set —
									routing may fail. Contact admin.
								</p>
							)}
						</section>
					)}
				</div>

				{/* RIGHT */}
				<div className='tc-grid__right'>
					{/* Readiness Checklist (swapped with Snapshot: checklist lives right now) */}
					<section
						className='card card--spacious tc-card'
						aria-labelledby='tc-checklist-title'>
						<div className="tc-card__head u-margin-bottom-14px">
							<div>
								<h2
									id='tc-checklist-title'
									className="u-margin-0 u-font-600-16px-var-serif u-letter-spacing-0-03em">
									Call Readiness Checklist
								</h2>
								<p
									className="text-muted u-margin-4px-0-0 u-font-size-var-text-xs">
									All green to receive calls. Mirrors routing gates.
								</p>
							</div>
							<span
								className='text-mono-sm'
								style={{
									fontSize: 13,
									letterSpacing: 0.6,
									textTransform: "uppercase",
									color: allReady ? UI_COLORS.value_3acmyu : "var(--muted)",
									border: `1px solid ${allReady ? UI_COLORS.value_zhr5o8 : "var(--line)"}`,
									padding: "4px 8px",
									borderRadius: 999,
									background: allReady
										? UI_COLORS.value_zhr6lt
										: UI_COLORS.value_8ufu0q,
								}}>
								{passCount}/{readyChecks.length} PASS
							</span>
						</div>

						<div className='tc-checklist'>
							<ChecklistRow
								ok={isApproved}
								pending={!isApproved && !!agentInfo}
								label='Admin approval'
								desc={
									isApproved
										? "You are approved — routing is enabled."
										: agentInfo
											? `Status: ${agentInfo.approval_status}. Contact admin to approve.`
											: agentLoadError
												? "Couldn't load your agent profile — log out and back in; if it persists, contact admin."
												: "Loading…"
								}
								meta={
									isApproved ? "Approved" : (agentInfo?.approval_status ?? (agentLoadError ? "error" : "…"))
								}
							/>
							<ChecklistRow
								ok={fundingOk}
								pending={fundingPending}
								label='Funding (plan + wallet)'
								desc={fundingDesc}
								meta={
									!fundingChecked ? "…" : funding == null ? "Unverified" : funding.funded ? "Funded" : "Required"
								}
							/>
							<ChecklistRow
								ok={deviceReady}
								label='Device (mic + speaker)'
								desc={
									deviceReady
										? "Mic started and speaker tone played — stored for this device."
										: "Grant mic, confirm level moves, then play tone. Both emit ✓ TESTED."
								}
								meta={deviceReady ? "Verified" : "Required"}
							/>
							<ChecklistRow
								ok={campaignsReady}
								label='Live campaigns'
								desc={
									campaignsReady
										? `Live for ${liveCount} campaign${liveCount === 1 ? "" : "s"} — calls will route.`
										: "Pick at least one campaign in Live Campaigns."
								}
								meta={campaignsReady ? `${liveCount} live` : "Required"}
							/>
							<ChecklistRow
								ok={statesReady}
								label='Licensed states'
								desc={
									agentInfo?.states?.length
										? `${agentInfo.states.length} states filtered — only matching caller states will route.`
										: "No restriction — eligible for calls from any state."
								}
								meta={
									agentInfo?.states?.length
										? `${agentInfo.states.length} set`
										: "Any"
								}
							/>
							<ChecklistRow
								ok={endpointReady}
								pending={!endpointReady && hasEndpoint}
								label='WebRTC / PSTN endpoint'
								desc={
									!hasEndpoint
										? "No endpoint assigned — routing will skip you."
										: !pstnForwardingOk
											? "PSTN needs a forwarding number."
											: hasWebRTC && hasPSTN
												? `Hybrid — browser + PSTN fallback to ${agentInfo?.forwarding_number ?? ""} · ${webrtcLabel}`
												: hasWebRTC
													? `Browser softphone — ${webrtcLabel}`
													: `PSTN forward to ${agentInfo?.forwarding_number ?? ""}`
								}
								meta={
									endpointReady
										? hasWebRTC && hasPSTN
											? "Hybrid"
											: hasWebRTC
												? webrtc.isReady
													? "WebRTC live"
													: "WebRTC…"
												: "PSTN"
										: "Missing"
								}
							/>
						</div>

						<div
							style={{
								marginTop: 14,
								padding: "10px 12px",
								borderRadius: 10,
								border: `1px solid ${allReady ? UI_COLORS.value_zhr5te : "var(--line)"}`,
								background: allReady
									? UI_COLORS.value_zhr77c
									: UI_COLORS.value_8ufu1l,
								display: "flex",
								justifyContent: "space-between",
								alignItems: "center",
								gap: 12,
								flexWrap: "wrap",
							}}>
							<span
								className='text-mono-sm'
								style={{
									fontSize: 13,
									color: allReady ? UI_COLORS.value_77g7nn : "var(--muted)",
								}}>
								{allReady
									? "All checks pass — you can go online."
									: `${readyChecks.length - passCount} check(s) still needed — Go Online is disabled.`}
							</span>
							<span className="u-display-inline-flex u-gap-6px">
								{readyChecks.map((c) => (
									<i
										key={c.label}
										aria-hidden
										style={{
											width: 8,
											height: 8,
											borderRadius: 999,
											background: c.ok
												? UI_COLORS.value_3acmyu
												: "var(--line)",
											boxShadow: c.ok ? UI_COLORS.value_6nckur : "none",
											display: "inline-block",
										}}
									/>
								))}
							</span>
						</div>
					</section>

					{/* States Editor */}
					{agentId && (
						<section
							id='tc-states'
							className='card card--spacious tc-card'
							aria-labelledby='tc-states-title'>
							<div className='tc-card__head'>
								<h2
									id='tc-states-title'
									className="u-margin-0 u-font-600-14px-var-serif u-letter-spacing-0-02em">
									Licensed States
								</h2>
								{!editingStates ? (
									<button
										className="btn btn-sm btn-ghost u-font-size-var-text-xs u-padding-6px-10px"
										onClick={() => {
											setStatesDraft([...(agentInfo?.states ?? [])]);
											setEditingStates(true);
										}}>
										Edit
									</button>
								) : null}
							</div>

							{editingStates ? (
								<div
									className="u-display-flex u-flex-direction-column u-gap-10px">
									<p
										className="text-muted u-font-size-var-text-xs u-margin-0 u-line-height-1-5">
										Pick states you are licensed to handle. Leave empty for “any
										state”. Used for state-wise routing — only calls from these
										states will route to you.
									</p>
									<div
										style={{
											display: "flex",
											gap: 6,
											flexWrap: "wrap",
											maxHeight: 220,
											overflowY: "auto",
											padding: 10,
											border: "1px solid var(--line)",
											borderRadius: 10,
											background: UI_COLORS.value_8ufu1l,
										}}>
										{US_STATES.map((s) => (
											<button
												key={s.code}
												type='button'
												className={
													statesDraft.includes(s.code)
														? "badge badge-success"
														: "badge"
												}
												onClick={() => toggleState(s.code)}
												style={{
													cursor: "pointer",
													border: 0,
													fontFamily: "var(--mono)",
													fontSize: 13,
													padding: "5px 8px",
												}}
												title={s.name}
												aria-pressed={statesDraft.includes(s.code)}>
												{s.code}
											</button>
										))}
									</div>
									<div className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap">
										<button
											className='btn btn-primary btn-sm'
											onClick={saveStates}
											disabled={savingStates}
											aria-busy={savingStates}>
											{savingStates ? "Saving…" : "Save states"}
										</button>
										<button
											className='btn btn-ghost btn-sm'
											onClick={() => setEditingStates(false)}>
											Cancel
										</button>
										{statesDraft.length > 0 && (
											<button
												className='btn btn-ghost btn-sm'
												onClick={() => setStatesDraft([])}>
												Clear
											</button>
										)}
									</div>
									<p
										className="text-mono-sm u-font-size-var-text-xs u-color-var-muted u-margin-0">
										{statesDraft.length} selected ·{" "}
										{statesDraft.length === 0
											? "Any state"
											: statesDraft.join(", ").slice(0, 60) +
												(statesDraft.join(", ").length > 60 ? "…" : "")}
									</p>
								</div>
							) : (
								<>
									<div className="u-display-flex u-gap-6px u-flex-wrap-wrap">
										{agentInfo?.states?.length ? (
											agentInfo.states.map((c: string) => (
												<span
													key={c}
													className="badge badge-info u-font-size-var-text-xs">
													{c}
												</span>
											))
										) : (
											<span
												className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">
												Any state (no restriction)
											</span>
										)}
									</div>
									<p
										className="text-muted u-font-size-var-text-xs u-margin-10px-0-0 u-line-height-1-5">
										State filter is live for routing. Ask admin to adjust
										campaign allowed states if you are not receiving calls.
									</p>
								</>
							)}
						</section>
					)}

					{!agentId && (
						<section className='card card--spacious tc-card'>
							<h2 className="u-margin-0 u-font-600-14px-var-serif">
								No agent profile
							</h2>
							<p
								className="text-muted u-font-size-var-text-xs u-margin-top-var-space-2 u-line-height-1-6">
								Create your agent profile to configure states and verify
								devices. An admin must approve you before routing begins.
							</p>
						</section>
					)}
			{error && (
				<p
					className='form-error'
					style={{
						marginTop: 4,
						padding: "10px 12px",
						background: UI_COLORS.value_3cxafv,
						border: UI_COLORS.value_m8mapk,
						borderRadius: 8,
					}}>
					{error}
				</p>
			)}

			{/* Recent Calls: right column, under Licensed States */}
			<section
				className="card card--table tc-calls-card u-overflow-hidden"
				aria-labelledby='tc-calls-title'>
				<div className="card-header u-gap-var-space-4 u-align-items-center">
					<div className="u-flex-1-1-160px u-min-width-0">
						<h2
							id='tc-calls-title'
							className="u-margin-0 u-font-600-16px-var-serif u-letter-spacing-0-02em">
							Recent Calls
						</h2>
						<p
							className="text-muted u-margin-4px-0-0 u-font-size-var-text-xs">
							Your last routed calls. Search by ID, hash, state or campaign.
						</p>
					</div>
					<div
						className="u-display-flex u-gap-10px u-align-items-center u-flex-wrap-wrap u-flex-1-1-280px u-justify-content-flex-end">
						<div
							className="u-position-relative u-flex-1-1-200px u-max-width-280px">
							<input
								className="input u-min-width-0 u-padding-left-36px"
								type='search'
								placeholder='Search calls…'
								value={callSearch}
								onChange={(e) => setCallSearch(e.target.value)}
								aria-label='Search calls'
							/>
							<span
								aria-hidden
								className="u-position-absolute u-left-12px u-top-50 u-transform-translatey-50 u-color-var-muted u-font-size-var-text-xs">
								⌕
							</span>
						</div>
						<span
							className='text-mono-sm'
							style={{
								whiteSpace: "nowrap",
								fontSize: 13,
								color: "var(--muted)",
								border: "1px solid var(--line)",
								padding: "6px 10px",
								borderRadius: 999,
								background: UI_COLORS.value_8ufu1l,
							}}>
							{filteredCalls.length} call(s){callDebounced ? " · filtered" : ""}
							{filteredCalls.length > PAGE_SIZE
								? ` · page ${callPage}/${callTotalPages}`
								: ""}
						</span>
					</div>
				</div>

				<div
					className="data-table-wrap u-border-top-1px-solid-var-line">
					{filteredCalls.length === 0 ? (
						<div className="empty-state u-padding-36px-24px">
							<div
								style={{
									width: 48,
									height: 48,
									borderRadius: 999,
									display: "grid",
									placeItems: "center",
									background: UI_COLORS.value_qu3cnn,
									border: UI_COLORS.value_r5ejkh,
									color: "var(--acid)",
									fontSize: 20,
									marginBottom: 12,
								}}
								aria-hidden>
								◯
							</div>
							<p
								className="u-margin-0 u-font-600-14px-var-serif u-color-var-ink">
								{calls.length === 0
									? "No calls yet"
									: `No calls match “${callDebounced}”`}
							</p>
							<p
								className="u-margin-6px-0-0 u-font-size-var-text-xs u-max-width-420px u-line-height-1-6">
								{calls.length === 0
									? "Once you go online, inbound calls routed to you will appear here. Test devices and go online to start."
									: "Try a different search or clear the filter to see all calls."}
							</p>
							{callDebounced && (
								<button
									className="btn btn-sm btn-ghost u-margin-top-var-space-3 u-font-size-var-text-xs"
									onClick={() => setCallSearch("")}>
									Clear search
								</button>
							)}
						</div>
					) : (
						<DataTable
							columns={callColumns}
							data={paginatedCalls}
							emptyMessage='No calls'
							page={callPage}
							totalPages={callTotalPages}
							total={filteredCalls.length}
							onPageChange={setCallPage}
							sortBy='started_at'
							order='desc'
							onSort={() => {}}
						/>
					)}
				</div>
			</section>
				</div>
			</div>
		</div>
	);
}

export default function TakeCallsPage() {
	return (
		<Suspense
			fallback={
				<div className='dashboard-page'>
					<div
						className="skeleton skeleton-text u-height-18px u-width-200px"
					/>
				</div>
			}>
			<TakeCallsInner />
		</Suspense>
	);
}
