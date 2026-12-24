"use client";

import { useState, useEffect, Suspense } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { showToast } from "@/lib/use-toast";
import { usePublishers } from "@/features/publishers/use-publishers";
import { useSkills } from "@/features/skills/use-skills";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Tabs, TabTrigger } from "@/components/ui/tabs";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { Megaphone } from "lucide-react";

interface CampaignDetail {
	id: string;
	agency_id: string;
	name: string;
	status: string;
	routing_strategy: string;
	price_cents: number | null;
	max_publisher_payout_cents: number | null;
	min_publisher_payout_cents: number | null;
	visibility: string;
	is_exclusive: boolean;
	min_connected_seconds: number;
	buffer_seconds: number;
	allowed_endpoints: string[];
	required_skills: string[];
	record_calls: boolean;
	consent_policy: Record<string, unknown>;
	publisher_id: string | null;
	rtb_enabled: boolean;
	rtb_postback_key_encrypted: string | null;
	retreaver_cid: string | null;
	created_at: string;
}

const STRATEGY_LABELS: Record<string, string> = {
	priority: "Priority",
	round_robin: "Round robin",
};
const TABS = [
	{ key: "general", label: "General" },
	{ key: "publishers", label: "Publishers" },
	{ key: "bidding", label: "Bidding" },
	{ key: "rtb", label: "RTB & Numbers" },
	{ key: "assignments", label: "Assignments" },
] as const;

const TAB_DESCRIPTIONS: Record<string, string> = {
	general: "Routing, price, status, and recording — the campaign core.",
	publishers: "Multi-select which publishers can send traffic — uses campaign_publishers.",
	bidding: "Manual bid overrides apply immediately to billing and payout.",
	rtb: "Real-time bidding and Retreaver intake numbers.",
	assignments: "Agencies, agents, endpoints, and policy.",
};

function campaignStatusVariant(status: string): BadgeVariant {
	if (status === "active") return "success";
	if (status === "paused") return "warning";
	if (status === "archived") return "danger";
	return "neutral";
}

/**
 * Price editor that commits on blur/Enter instead of every keystroke.
 * Empty = null (unset, billed via effective-bid fallback). Zero/negative is
 * refused client-side: the DB CHECK (price_cents IS NULL OR price_cents > 0)
 * rejects 0, and a 0-price row breaks EVERY later edit to the campaign (0072).
 */
function PriceDollarsInput({ cents, onCommit }: {
	cents: number | null;
	onCommit: (cents: number | null) => void;
}) {
	const [draft, setDraft] = useState(cents != null ? String(cents / 100) : "");
	const [lastCents, setLastCents] = useState<number | null>(cents);
	if (cents !== lastCents) {
		setLastCents(cents);
		setDraft(cents != null ? String(cents / 100) : "");
	}
	function commit() {
		const raw = draft.trim();
		if (raw === "") {
			if (cents !== null) onCommit(null);
			return;
		}
		const parsed = Number(raw);
		if (!Number.isFinite(parsed) || parsed <= 0) {
			showToast("Price must be above $0.00 — reverting", "warning");
			setDraft(cents != null ? String(cents / 100) : "");
			return;
		}
		const next = Math.round(parsed * 100);
		if (next !== cents) onCommit(next);
		else setDraft(cents != null ? String(cents / 100) : "");
	}
	return (
		<>
			<span className='text-mono-sm mr-1'>$</span>
			<input
				type='number'
				min='0.01'
				step='0.01'
				placeholder={cents == null ? "unset" : undefined}
				value={draft}
				onChange={(e) => setDraft(e.target.value)}
				onBlur={commit}
				onKeyDown={(e) => {
					if (e.key === "Enter") (e.target as HTMLInputElement).blur();
				}}
				className='input max-w-110'
			/>
		</>
	);
}
type TabKey = (typeof TABS)[number]["key"];
const TAB_KEYS = new Set(TABS.map((t) => t.key));

function CampaignDetailInner() {
	const params = useParams();
	const router = useRouter();
	const searchParams = useSearchParams();
	const id = params.id as string;
	const rawTab = searchParams.get("tab");
	const activeTab: TabKey = (
		rawTab && TAB_KEYS.has(rawTab as TabKey) ? rawTab : "general"
	) as TabKey;

	const { publishers } = usePublishers();
	const { names: skillOptions } = useSkills();
	const [campaign, setCampaign] = useState<CampaignDetail | null>(null);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState<string | null>(null);
	const [editingName, setEditingName] = useState(false);
	const [editName, setEditName] = useState("");

	const [assignments, setAssignments] = useState<{
		agencies: { id: string; name: string }[];
		agents: { id: string; name: string }[];
		assigned_agency_ids: string[];
		assigned_agent_ids: string[];
	} | null>(null);
	const [campaignPublishers, setCampaignPublishers] = useState<string[]>([]);
	const [publishersSaving, setPublishersSaving] = useState(false);
	const [assignmentLoading, setAssignmentLoading] = useState(true);
	const [assignmentSaving, setAssignmentSaving] = useState(false);
	const [rtbKey, setRtbKey] = useState("");
	const [showRtbKey, setShowRtbKey] = useState(false);
	const [deploying, setDeploying] = useState(false);
	const [retreaverNumbers, setRetreaverNumbers] = useState<
		{
			id: number;
			number: string | null;
			toll_free: boolean;
			afid: string | null;
			sid: string | null;
		}[]
	>([]);
	const [numbersLoading, setNumbersLoading] = useState(false);

	// Tracking (Telnyx) numbers attached to THIS campaign — the per-campaign
	// replacement for Settings → Phone Numbers. Admin-managed (settings:manage).
	const [isAdmin, setIsAdmin] = useState(false);
	const [trackingNumbers, setTrackingNumbers] = useState<
		{ id: string; e164: string; provider: string; status: string }[]
	>([]);
	const [trackingLoading, setTrackingLoading] = useState(false);
	const [newNumber, setNewNumber] = useState("");
	const [addingNumber, setAddingNumber] = useState(false);
	const [unassigningId, setUnassigningId] = useState<string | null>(null);

	async function loadTrackingNumbers() {
		setTrackingLoading(true);
		try {
			const res = await fetch(`/api/v1/phone-numbers?campaign_id=${id}`);
			if (res.ok) {
				const body = await res.json();
				setTrackingNumbers(body.data ?? []);
			}
		} catch {}
		setTrackingLoading(false);
	}

	async function addTrackingNumber() {
		const e164 = newNumber.trim();
		if (!e164 || !campaign) return;
		setAddingNumber(true);
		try {
			const res = await fetch("/api/v1/phone-numbers", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					number: e164,
					campaign_id: id,
					provider: "telnyx",
					agency_id: campaign.agency_id,
				}),
			});
			const body = await res.json();
			if (res.ok) {
				setTrackingNumbers((prev) => [...prev, body.data]);
				setNewNumber("");
				showToast("Number added to this campaign", "success");
			} else {
				showToast(body.message ?? "Failed to add number", "error");
			}
		} catch {
			showToast("Network error", "error");
		}
		setAddingNumber(false);
	}

	async function unassignTrackingNumber(numberId: string) {
		setUnassigningId(numberId);
		try {
			const res = await fetch(`/api/v1/phone-numbers/${numberId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ campaign_id: null }),
			});
			if (res.ok) {
				setTrackingNumbers((prev) => prev.filter((n) => n.id !== numberId));
				showToast("Number unassigned (kept as spare)", "success");
			} else {
				const body = await res.json();
				showToast(body.message ?? "Failed to unassign", "error");
			}
		} catch {
			showToast("Network error", "error");
		}
		setUnassigningId(null);
	}

	const [bidOverride, setBidOverride] = useState<{
		price_cents: number | null;
		payout_cents: number | null;
		note: string | null;
	} | null>(null);
	const [bidPrice, setBidPrice] = useState("");
	const [bidPayout, setBidPayout] = useState("");
	const [bidNote, setBidNote] = useState("");
	const [bidSaving, setBidSaving] = useState(false);

	function setTab(key: TabKey) {
		const qs = new URLSearchParams(searchParams.toString());
		qs.set("tab", key);
		router.push(`/dashboard/campaigns/${id}?${qs.toString()}`, {
			scroll: false,
		});
	}

	useEffect(() => {
		fetch("/api/v1/me")
			.then(async (res) => {
				if (res.ok) {
					const body = await res.json();
					setIsAdmin(body.data?.user?.role === "admin");
				}
			})
			.catch(() => {});
	}, []);

	useEffect(() => {
		if (activeTab === "rtb") loadTrackingNumbers();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [activeTab]);

	useEffect(() => {
		fetch(`/api/v1/campaigns/${id}/bid`)
			.then(async (res) => {
				if (res.ok) {
					const body = await res.json();
					const o = body.data?.override ?? null;
					setBidOverride(o);
					if (o) {
						setBidPrice(
							o.price_cents != null ? String(o.price_cents / 100) : "",
						);
						setBidPayout(
							o.payout_cents != null ? String(o.payout_cents / 100) : "",
						);
						setBidNote(o.note ?? "");
					}
				}
			})
			.catch(() => {});
	}, [id]);

	async function saveBid() {
		setBidSaving(true);
		try {
			const res = await fetch(`/api/v1/campaigns/${id}/bid`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					price_cents:
						bidPrice === "" ? null : Math.round(parseFloat(bidPrice) * 100),
					payout_cents:
						bidPayout === "" ? null : Math.round(parseFloat(bidPayout) * 100),
					note: bidNote || null,
				}),
			});
			const body = await res.json();
			if (res.ok) {
				setBidOverride(body.data);
				showToast("Bid override updated — effective immediately", "success");
			} else {
				showToast(body.message ?? "Bid update failed", "error");
			}
		} catch {
			showToast("Network error", "error");
		} finally {
			setBidSaving(false);
		}
	}

	async function clearBid() {
		setBidSaving(true);
		try {
			const res = await fetch(`/api/v1/campaigns/${id}/bid`, {
				method: "DELETE",
			});
			if (res.ok) {
				setBidOverride(null);
				setBidPrice("");
				setBidPayout("");
				setBidNote("");
				showToast("Bid override cleared", "success");
			}
		} catch {
			showToast("Network error", "error");
		} finally {
			setBidSaving(false);
		}
	}

	useEffect(() => {
		fetch(`/api/v1/campaigns/${id}`).then(async (res) => {
			if (res.ok) {
				const body = await res.json();
				setCampaign(body.data);
			}
			setLoading(false);
		});
	}, [id]);

	useEffect(() => {
		fetch(`/api/v1/campaigns/${id}/assignments`)
			.then(async (res) => {
				if (res.ok) {
					const body = await res.json();
					setAssignments(body.data);
				}
				setAssignmentLoading(false);
			})
			.catch(() => setAssignmentLoading(false));
	}, [id]);

	useEffect(() => {
		fetch(`/api/v1/campaigns/${id}/publishers`)
			.then(async (res) => {
				if (res.ok) {
					const body = await res.json();
					setCampaignPublishers(body.data?.publisher_ids ?? []);
				}
			})
			.catch(() => {});
	}, [id]);

	async function savePublishers() {
		setPublishersSaving(true);
		try {
			const res = await fetch(`/api/v1/campaigns/${id}/publishers`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ publisher_ids: campaignPublishers }),
			});
			if (res.ok) {
				showToast("Publishers updated", "success");
				const cr = await fetch(`/api/v1/campaigns/${id}`);
				if (cr.ok) {
					const b = await cr.json();
					setCampaign(b.data);
				}
			} else {
				const b = await res.json();
				showToast(b.message ?? "Failed to update publishers", "error");
			}
		} catch {
			showToast("Network error", "error");
		}
		setPublishersSaving(false);
	}

	function toggleAssignment(kind: "agency" | "agent", value: string) {
		if (!assignments) return;
		const key =
			kind === "agency" ? "assigned_agency_ids" : "assigned_agent_ids";
		const arr = assignments[key];
		setAssignments({
			...assignments,
			[key]: arr.includes(value)
				? arr.filter((v) => v !== value)
				: [...arr, value],
		});
	}

	async function saveAssignments() {
		if (!assignments) return;
		setAssignmentSaving(true);
		try {
			const res = await fetch(`/api/v1/campaigns/${id}/assignments`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					agency_ids: assignments.assigned_agency_ids,
					agent_ids: assignments.assigned_agent_ids,
				}),
			});
			if (res.ok) {
				showToast("Assignments saved", "success");
			} else {
				const body = await res.json();
				showToast(body.message ?? "Failed to save assignments", "error");
			}
		} catch {
			showToast("Network error saving assignments", "error");
		}
		setAssignmentSaving(false);
	}

	async function update(field: string, value: unknown) {
		setSaving(field);
		try {
			const res = await fetch(`/api/v1/campaigns/${id}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ [field]: value }),
			});
			if (res.ok) {
				const body = await res.json();
				setCampaign(body.data);
				showToast(`${field} updated`, "success");
			} else {
				const body = await res.json();
				showToast(body.message ?? `Failed to update ${field}`, "error");
			}
		} catch {
			showToast(`Network error updating ${field}`, "error");
		}
		setSaving(null);
	}

	function toggleArray(field: "allowed_endpoints", value: string) {
		if (!campaign) return;
		const arr = campaign[field];
		update(
			field,
			arr.includes(value) ? arr.filter((v) => v !== value) : [...arr, value],
		);
	}

	function toggleRequiredSkill(skill: string) {
		if (!campaign) return;
		const cur = campaign.required_skills ?? [];
		update(
			"required_skills",
			cur.includes(skill) ? cur.filter((s) => s !== skill) : [...cur, skill],
		);
	}

	async function handleRename() {
		if (!campaign || !editName.trim()) return;
		await update("name", editName.trim());
		setEditingName(false);
	}

	async function loadRetreaverNumbers() {
		setNumbersLoading(true);
		try {
			const res = await fetch(`/api/v1/campaigns/${id}/retreaver/numbers`);
			if (res.ok) {
				const body = await res.json();
				setRetreaverNumbers(body.data ?? []);
			} else {
				const body = await res.json();
				showToast(body.message ?? "Failed to load numbers", "error");
			}
		} catch {
			showToast("Network error loading numbers", "error");
		}
		setNumbersLoading(false);
	}

	async function deployToRetreaver() {
		setDeploying(true);
		try {
			const res = await fetch(`/api/v1/campaigns/${id}/retreaver`, {
				method: "POST",
			});
			const body = await res.json();
			if (res.ok) {
				setCampaign(body.data);
				showToast("Campaign deployed to Retreaver", "success");
			} else {
				showToast(body.message ?? "Deploy failed", "error");
			}
		} catch {
			showToast("Network error deploying campaign", "error");
		}
		setDeploying(false);
	}

	if (loading)
		return (
			<div className='dashboard-page'>
				<div className='skeleton skeleton-text u-height-38px u-width-280px' />
				<div className='stack gap-4'>
					<div className='skeleton skeleton-text w-320' />
					<div className='split'>
						<div className='skeleton skeleton-text height-200 flex-2' />
						<div className='skeleton skeleton-text height-200 flex-1' />
					</div>
				</div>
			</div>
		);

	if (!campaign)
		return (
			<div className='dashboard-page'>
				<PageHeader eyebrow="Campaign" title="Campaign not found" description="This campaign may have been deleted." />
				<EmptyState
					icon={<Megaphone size={22} aria-hidden />}
					title="Campaign not found"
					message="The campaign you opened does not exist any more."
					action={{ label: "Back to campaigns", href: "/dashboard/campaigns" }}
				/>
			</div>
		);

	return (
		<div className='dashboard-page'>
			<PageHeader
				eyebrow="Campaign"
				title={campaign.name}
				description={TAB_DESCRIPTIONS[activeTab]}
				actions={
					<>
						{campaign.retreaver_cid ? (
							<Badge variant="success">
								Deployed on Retreaver · cid {campaign.retreaver_cid}
							</Badge>
						) : (
							<Badge variant="neutral">Not on Retreaver</Badge>
						)}
						<button
							className='btn btn-ghost btn-sm'
							onClick={() => {
								setEditName(campaign.name);
								setEditingName(true);
							}}
							aria-label="Rename campaign"
							title="Rename campaign">
							✎ Rename
						</button>
						<button
							className='btn btn-primary btn-sm'
							onClick={deployToRetreaver}
							disabled={deploying}>
							{deploying ? <span className='spinner' /> : "Deploy to Retreaver"}
						</button>
						<button
							className='btn btn-ghost btn-sm'
							onClick={() => router.push("/dashboard/campaigns")}>
							Back
						</button>
					</>
				}
				tabs={
					<Tabs value={activeTab} onValueChange={(v) => setTab(v as TabKey)}>
						{TABS.map((t) => (
							<TabTrigger key={t.key} value={t.key}>
								{t.label}
							</TabTrigger>
						))}
					</Tabs>
				}
			/>

			{editingName && (
				<div className="card u-padding-14px u-display-flex u-align-items-center u-gap-var-space-2 u-flex-wrap-wrap">
					<input
						className='input font-sans font-semibold u-max-width-400px'
						type='text'
						aria-label="Campaign name"
						value={editName}
						onChange={(e) => setEditName(e.target.value)}
						onKeyDown={(e) => e.key === "Enter" && handleRename()}
						autoFocus
					/>
					<button
						className='btn btn-primary btn-sm'
						onClick={handleRename}
						disabled={saving === "name"}>
						{saving === "name" ? <span className='spinner' /> : "Save"}
					</button>
					<button
						className='btn btn-ghost btn-sm'
						onClick={() => setEditingName(false)}>
						Cancel
					</button>
				</div>
			)}

			{/* Tab contents */}
			<div>
				{activeTab === "general" && (
					<div className='camp-grid'>
						<div>
							<section className="card u-padding-var-space-6">
								<SectionHeader
									title="General"
									actions={
										<Badge variant={campaignStatusVariant(campaign.status)} className="u-text-transform-uppercase">
											{campaign.status}
										</Badge>
									}
								/>
								<dl className='data-list'>
									<dt>Routing</dt>
									<dd className='my-2'>
										<select
											className='input max-w-160'
											value={campaign.routing_strategy}
											onChange={(e) =>
												update("routing_strategy", e.target.value)
											}>
											{Object.entries(STRATEGY_LABELS).map(([v, l]) => (
												<option key={v} value={v}>
													{l}
												</option>
											))}
										</select>
									</dd>
									<dt>Price</dt>
									<dd className='my-2'>
										<PriceDollarsInput
											cents={campaign.price_cents}
											onCommit={(cents) => update("price_cents", cents)}
										/>
										<span
											className='text-muted text-mono-sm ml-1 text-xs'>
											/ qualified call{campaign.price_cents == null ? " (unset — effective bid applies)" : ""}
										</span>
									</dd>
									<dt>Retreaver CID</dt>
									<dd className='my-2'>
										<input
											className='input max-w-160'
											type='text'
											placeholder='e.g. 9872'
											value={campaign.retreaver_cid ?? ""}
											onChange={(e) =>
												update("retreaver_cid", e.target.value || null)
											}>
										</input>
										<span
											className='text-muted text-mono-sm ml-1 text-xs'>
											Retreaver campaign id (auto-linked)
										</span>
									</dd>
									<dt>Min connect</dt>
									<dd className='my-2'>
										<input
											className='input max-w-100'
											type='number'
											min='0'
											value={campaign.min_connected_seconds}
											onChange={(e) =>
												update(
													"min_connected_seconds",
													parseInt(e.target.value) || 0,
												)
											}>
										</input>
										<span
											className='text-muted text-mono-sm ml-1 text-xs'>
											seconds
										</span>
									</dd>
									<dt>Buffer</dt>
									<dd className="u-margin-10px-0px">
										<input
											className="input u-max-width-100px"
											type='number'
											min='0'
											value={campaign.buffer_seconds}
											onChange={(e) =>
												update("buffer_seconds", parseInt(e.target.value) || 0)
											}
										/>
										<span
											className="text-muted text-mono-sm u-margin-left-6px u-font-size-var-text-xs">
											seconds
										</span>
									</dd>
									<dt>Record calls</dt>
									<dd className="u-margin-10px-0px">
										<label className='toggle'>
											<input
												type='checkbox'
												checked={campaign.record_calls}
												onChange={(e) =>
													update("record_calls", e.target.checked)
												}
											/>
											<span>{campaign.record_calls ? "Yes" : "No"}</span>
										</label>
									</dd>
									<dt>Status</dt>
									<dd className="u-margin-10px-0px">
										<select
											className="input u-max-width-120px"
											value={campaign.status}
											onChange={(e) => update("status", e.target.value)}>
											<option value='draft'>Draft</option>
											<option value='active'>Active</option>
											<option value='paused'>Paused</option>
											<option value='archived'>Archived</option>
										</select>
									</dd>
									<dt>Created</dt>
									<dd className="text-mono-sm u-margin-10px-0px">
										{new Date(campaign.created_at).toLocaleDateString("en-US", {
											year: "numeric",
											month: "long",
											day: "numeric",
										})}
									</dd>
								</dl>
								{saving && (
									<p
										className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-var-space-3-0-0">
										Saving {saving}...
									</p>
								)}
							</section>
						</div>
						<div className="stack u-gap-var-space-5">
							<section className="card u-padding-var-space-6">
								<h2
									className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">
									Endpoints
								</h2>
								<div className="stack u-gap-var-space-2">
									{["webrtc", "pstn"].map((ep) => (
										<label
											key={ep}
											className="toggle u-display-flex u-align-items-center u-gap-10px u-cursor-pointer">
											<input
												type='checkbox'
												checked={campaign.allowed_endpoints.includes(ep)}
												onChange={() => toggleArray("allowed_endpoints", ep)}
											/>
											<span
												className="u-font-500-13px-var-mono u-text-transform-uppercase">
												{ep}
											</span>
											<span className="text-muted u-font-size-var-text-xs">
												{ep === "webrtc"
													? "Browser-based calls"
													: "Phone network"}
											</span>
										</label>
									))}
								</div>
							</section>

							<section className="card u-padding-var-space-6">
								<h2
									className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">
									Danger Zone
								</h2>
								<p
									className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-bottom-var-space-3">
									Archiving hides the campaign from active views.
								</p>
								<button
									className='btn btn-secondary btn-danger u-width-100 u-justify-content-center'
									onClick={() => update("status", "archived")}>
									{saving === "status" ? (
										<span className='spinner' />
									) : (
										"Archive campaign"
									)}
								</button>
							</section>
						</div>
					</div>
				)}

				{activeTab === "publishers" && (
					<section
						className="card u-padding-var-space-6 u-max-width-560px">
						<div
							className="u-display-flex u-align-items-center u-gap-10px u-margin-bottom-var-space-4">
							<h2
								className="u-font-500-18px-var-serif u-margin-0 u-letter-spacing-0-03em">
								Publishers
							</h2>
							<span className="badge u-font-size-var-text-xs">
								{campaignPublishers.length} selected
							</span>
							<span
								className="text-muted text-mono-sm u-margin-left-auto u-font-size-var-text-xs">
								campaign_publishers join • multi
							</span>
						</div>
						<p
							className="text-muted u-font-size-var-text-xs u-margin-0-0-var-space-4 u-line-height-1-6">
							Select all publishers that can send traffic for this campaign.
							Stored in{" "}
							<span className="u-color-var-ink u-font-weight-600">
								campaign_publishers
							</span>{" "}
							(legacy <span className='text-mono-sm'>publisher_id</span> stays
							synced to first).
						</p>
						<div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-max-height-320px u-overflow-y-auto u-border-1px-solid-var-line u-border-radius-8px u-padding-12px">
							{publishers.length === 0 ? (
								<span
									className="text-muted text-mono-sm u-font-size-var-text-xs">
									No publishers yet — create one in Admin → Publishers.
								</span>
							) : (
								publishers.map((p) => {
									const checked = campaignPublishers.includes(p.id);
									return (
										<label
											key={p.id}
											className={`u-display-flex u-align-items-center u-gap-10px u-font-size-var-text-sm u-cursor-pointer u-padding-6px-10px u-border-radius-8px${checked ? " u-background-var-panel" : ""}`}>
											<input
												type='checkbox'
												checked={checked}
												onChange={(e) => {
													const next = e.target.checked
														? [...campaignPublishers, p.id]
														: campaignPublishers.filter((id) => id !== p.id);
													setCampaignPublishers(next);
												}}
											/>
											<span className={checked ? "u-font-weight-600" : "u-font-weight-400"}>
												{p.name}
											</span>
											{checked && (
												<Badge variant="success" className="u-margin-left-auto u-font-size-var-text-xs">
													selected
												</Badge>
											)}
										</label>
									);
								})
							)}
						</div>
						<div
							className="u-display-flex u-gap-var-space-2 u-margin-top-14px u-align-items-center">
							<button
								className="btn btn-primary u-min-width-136px u-justify-content-center"
								onClick={savePublishers}
								disabled={publishersSaving}>
								{publishersSaving ? (
									<span className='spinner' />
								) : (
									"Save publishers"
								)}
							</button>
							<span
								className="text-muted text-mono-sm u-font-size-var-text-xs">
								Join table persists immediately; legacy publisher_id syncs to
								first.
							</span>
						</div>
					</section>
				)}

				{activeTab === "bidding" && (
					<section
						className="card u-padding-var-space-6 u-max-width-640px">
						<h2
							className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">
							Bidding
						</h2>
						<p
							className="text-muted u-font-size-var-text-xs u-margin-0-0-var-space-4">
							Manual bid — applies immediately to billing and publisher payout.
							No schedule. Leave empty to use campaign price. Max payout caps
							what the platform can pay the publisher for this offer.
						</p>
						<p
							className="text-mono-sm u-font-size-var-text-xs u-font-weight-700 u-margin-0-0-8px u-color-var-ink u-text-transform-uppercase u-letter-spacing-0-06em">
							Offer economics
						</p>
						<div
							className="u-display-flex u-flex-wrap-wrap u-gap-10px u-align-items-center u-margin-bottom-var-space-4">
							<label
								className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">
								Max publisher payout ($)
								<input
									className="input u-max-width-120px u-margin-left-6px u-margin-top-var-space-1 u-display-block"
									type='number'
									min='0'
									step='0.01'
									placeholder='e.g. 10.00'
									value={
										campaign.max_publisher_payout_cents != null
											? String(campaign.max_publisher_payout_cents / 100)
											: ""
									}
									onChange={(e) =>
										update(
											"max_publisher_payout_cents",
											e.target.value === ""
												? null
												: Math.round(parseFloat(e.target.value) * 100),
										)
									}
								/>
							</label>
							<label
								className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">
								Visibility
								<select
									className="input u-max-width-140px u-margin-left-6px u-margin-top-var-space-1 u-display-block"
									value={campaign.visibility ?? "default"}
									onChange={(e) => update("visibility", e.target.value)}>
									<option value='default'>Default (open)</option>
									<option value='exclusive'>Exclusive</option>
								</select>
							</label>
						</div>
						<p
							className="text-mono-sm u-font-size-var-text-xs u-font-weight-700 u-margin-4px-0-8px u-color-var-ink u-text-transform-uppercase u-letter-spacing-0-06em">
							Manual bid override
						</p>
						<div
							className="u-display-flex u-flex-wrap-wrap u-gap-10px u-align-items-center">
							<label
								className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">
								$ / call
								<input
									className="input u-max-width-120px u-margin-left-6px u-margin-top-var-space-1 u-display-block"
									type='number'
									min='0'
									step='0.01'
									placeholder='agent price'
									value={bidPrice}
									onChange={(e) => setBidPrice(e.target.value)}
								/>
							</label>
							<label
								className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">
								$ / payout
								<input
									className="input u-max-width-120px u-margin-left-6px u-margin-top-var-space-1 u-display-block"
									type='number'
									min='0'
									step='0.01'
									placeholder='publisher'
									value={bidPayout}
									onChange={(e) => setBidPayout(e.target.value)}
								/>
							</label>
							<div
								className="u-display-flex u-gap-var-space-2 u-align-self-flex-end u-margin-bottom-2px">
								<button
									className='btn btn-sm btn-primary'
									onClick={saveBid}
									disabled={bidSaving}>
									{bidSaving ? "Saving..." : "Apply Bid"}
								</button>
								{bidOverride && (
									<button
										className='btn btn-sm btn-secondary'
										onClick={clearBid}
										disabled={bidSaving}>
										Clear
									</button>
								)}
							</div>
						</div>
						<input
							className="input u-max-width-420px u-margin-top-var-space-3 u-display-block"
							type='text'
							placeholder='Bid note (e.g. low call volume — boost)'
							value={bidNote}
							onChange={(e) => setBidNote(e.target.value)}
						/>
						{bidOverride && (
							<div className="u-margin-top-14px u-padding-10px-12px u-border-radius-8px u-border-1px-solid-var-line u-background-var-panel">
								<p
									className="text-mono-sm u-font-size-var-text-xs u-margin-0 u-color-var-muted">
									Active override:{" "}
									<span className="u-color-var-ink">
										{bidOverride.price_cents != null
											? `$${(bidOverride.price_cents / 100).toFixed(2)}/call`
											: "—"}
									</span>{" "}
									• payout{" "}
									<span className="u-color-var-ink">
										{bidOverride.payout_cents != null
											? `$${(bidOverride.payout_cents / 100).toFixed(2)}`
											: "—"}
									</span>{" "}
									{bidOverride.note ? `• ${bidOverride.note}` : ""}
								</p>
							</div>
						)}
						{(campaign.visibility === "exclusive" || campaign.is_exclusive) && (
							<div className="u-margin-top-var-space-4 u-padding-14px u-border-radius-8px u-border-1px-solid-var-line u-background-var-panel">
								<p
									className="text-mono-sm u-font-size-var-text-xs u-font-weight-700 u-margin-0-0-4px u-color-var-ink">
									Exclusive access — only selected agencies/agents see and
									receive this campaign
								</p>
								<p
									className="text-muted u-font-size-var-text-xs u-margin-0-0-12px">
									Everyone else is hidden from browse, portal offers, ping and
									routing. Save below to apply.
								</p>
								{assignmentLoading || !assignments ? (
									<div className="stack u-gap-var-space-2">
										<div className='skeleton skeleton-text' />
									</div>
								) : (
									<>
										<div
											className="u-display-grid u-grid-template-columns-1fr-1fr u-gap-10px">
											<label
												className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">
												Agencies
												<select
													className="input u-margin-top-var-space-1 u-display-block u-min-height-84px"
													multiple
													size={Math.min(
														5,
														Math.max(3, assignments.agencies.length),
													)}
													value={assignments.assigned_agency_ids}
													onChange={(e) => {
														const selected = Array.from(
															e.target.selectedOptions,
														).map((o) => o.value);
														selected.forEach((v) => {
															if (!assignments.assigned_agency_ids.includes(v))
																toggleAssignment("agency", v);
														});
														assignments.assigned_agency_ids.forEach((v) => {
															if (!selected.includes(v))
																toggleAssignment("agency", v);
														});
													}}>
													{assignments.agencies.map((a) => (
														<option key={a.id} value={a.id}>
															{a.name}
														</option>
													))}
												</select>
											</label>
											<label
												className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">
												Agents
												<select
													className="input u-margin-top-var-space-1 u-display-block u-min-height-84px"
													multiple
													size={Math.min(
														5,
														Math.max(3, assignments.agents.length),
													)}
													value={assignments.assigned_agent_ids}
													onChange={(e) => {
														const selected = Array.from(
															e.target.selectedOptions,
														).map((o) => o.value);
														selected.forEach((v) => {
															if (!assignments.assigned_agent_ids.includes(v))
																toggleAssignment("agent", v);
														});
														assignments.assigned_agent_ids.forEach((v) => {
															if (!selected.includes(v))
																toggleAssignment("agent", v);
														});
													}}>
													{assignments.agents.map((a) => (
														<option key={a.id} value={a.id}>
															{a.name}
														</option>
													))}
												</select>
											</label>
										</div>
										<div
											className="u-display-flex u-gap-var-space-2 u-align-items-center u-margin-top-var-space-3">
											<button
												className='btn btn-sm btn-primary'
												onClick={saveAssignments}
												disabled={assignmentSaving}>
												{assignmentSaving ? "Saving…" : "Save exclusive access"}
											</button>
											<span className="text-muted u-font-size-var-text-xs">
												{assignments.assigned_agency_ids.length} agencies ·{" "}
												{assignments.assigned_agent_ids.length} agents selected
											</span>
										</div>
									</>
								)}
							</div>
						)}
					</section>
				)}

				{activeTab === "rtb" && (
					<div className='camp-grid'>
						<div>
							<section className="card u-padding-var-space-6">
								<h2
									className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">
									RTB Bidding
								</h2>
								<dl className='data-list'>
									<dt>RTB enabled</dt>
									<dd className="u-margin-10px-0px">
										<label className='toggle'>
											<input
												type='checkbox'
												checked={campaign.rtb_enabled}
												onChange={(e) =>
													update("rtb_enabled", e.target.checked)
												}
											/>
											<span>{campaign.rtb_enabled ? "Yes" : "No"}</span>
										</label>
										<p
											className="text-muted u-font-size-var-text-xs u-margin-8px-0-0">
											Routes Retreaver bid requests to this campaign&apos;s
											Telnyx number.
										</p>
									</dd>
									<dt>Postback key</dt>
									<dd className="u-margin-10px-0px">
										{campaign.rtb_postback_key_encrypted ? (
											<div
												className="stack-h u-gap-var-space-2 u-align-items-center u-flex-wrap-wrap">
												<span
													className="badge badge-success u-font-size-var-text-xs">
													Configured (encrypted)
												</span>
												<button
													className="quiet-button u-font-size-var-text-xs"
													onClick={() => setShowRtbKey(!showRtbKey)}>
													{showRtbKey ? "Hide" : "Replace"}
												</button>
												{showRtbKey && (
													<>
														<input
															className="input u-max-width-200px"
															type='text'
															value={rtbKey}
															onChange={(e) => setRtbKey(e.target.value)}
															placeholder='New Retreaver postback key'
														/>
														<button
															className='btn btn-primary btn-sm'
															onClick={() => {
																if (!rtbKey.trim()) return;
																update("rtb_postback_key", rtbKey.trim());
																setRtbKey("");
																setShowRtbKey(false);
															}}
															disabled={saving === "rtb_postback_key"}>
															{saving === "rtb_postback_key" ? (
																<span className='spinner' />
															) : (
																"Save"
															)}
														</button>
													</>
												)}
											</div>
										) : (
											<div
												className="stack-h u-gap-var-space-2 u-flex-wrap-wrap">
												<input
													className="input u-max-width-200px"
													type='text'
													value={rtbKey}
													onChange={(e) => setRtbKey(e.target.value)}
													placeholder='Retreaver postback key'
												/>
												<button
													className='btn btn-primary btn-sm'
													onClick={() => {
														if (!rtbKey.trim()) return;
														update("rtb_postback_key", rtbKey.trim());
														setRtbKey("");
													}}
													disabled={saving === "rtb_postback_key"}>
													{saving === "rtb_postback_key" ? (
														<span className='spinner' />
													) : (
														"Save"
													)}
												</button>
											</div>
										)}
										<p
											className="text-muted u-font-size-var-text-xs u-margin-8px-0-0">
											Paste the key from Retreaver (campaign → Postback Keys →
											Real Time Bidding). Stored encrypted with ENCRYPTION_KEY.
											Never shown again after saving.
										</p>
									</dd>
								</dl>
							</section>
						</div>
						<div className="stack u-gap-var-space-5">
							<section className="card u-padding-var-space-6">
								<div
									className="u-display-flex u-justify-content-space-between u-align-items-center u-margin-bottom-var-space-4">
									<h2
										className="u-font-500-18px-var-serif u-margin-0 u-letter-spacing-0-03em">
										Retreaver numbers
									</h2>
									{campaign.retreaver_cid && (
										<button
											className='btn btn-sm btn-secondary'
											onClick={loadRetreaverNumbers}
											disabled={numbersLoading}>
											{numbersLoading ? (
												<span className='spinner' />
											) : retreaverNumbers.length > 0 ? (
												"Refresh"
											) : (
												"Load"
											)}
										</button>
									)}
								</div>
								{campaign.retreaver_cid ? (
									retreaverNumbers.length === 0 ? (
										<p
											className="text-muted u-font-size-var-text-xs u-margin-0">
											{numbersLoading
												? "Fetching from Retreaver..."
												: "No numbers fetched yet. Click Load to see the intake numbers attached to this campaign in Retreaver."}
										</p>
									) : (
										<div className='data-table-wrap'>
											<table className='data-table'>
												<thead>
													<tr>
														<th>Number</th>
														<th>afid</th>
														<th>sid</th>
													</tr>
												</thead>
												<tbody>
													{retreaverNumbers.map((n) => (
														<tr key={n.id}>
															<td className='text-mono-sm'>
																{n.number ?? "—"}
																{n.toll_free && (
																	<span
																		className="badge u-margin-left-6px">
																		toll-free
																	</span>
																)}
															</td>
															<td className='text-mono-sm'>{n.afid ?? "—"}</td>
															<td className='text-mono-sm'>{n.sid ?? "—"}</td>
														</tr>
													))}
												</tbody>
											</table>
										</div>
									)
								) : (
									<p className="text-muted u-font-size-var-text-xs u-margin-0">
										Deploy to Retreaver or run the campaign sync to link this
										campaign first.
									</p>
								)}
							</section>
							<section className="card u-padding-var-space-6">
								<h2
									className="u-font-500-18px-var-serif u-margin-0-0-6px u-letter-spacing-0-03em">
									Tracking numbers
								</h2>
								<p
									className="text-muted u-font-size-var-text-xs u-margin-0-0-var-space-4">
									Telnyx DIDs that route inbound calls to this campaign. Inbound
									only matches active numbers.
								</p>
								{trackingLoading ? (
									<div className="stack u-gap-var-space-2">
										<div className='skeleton skeleton-text' />
										<div className='skeleton skeleton-text' />
									</div>
								) : trackingNumbers.length === 0 ? (
									<p className="text-muted u-font-size-var-text-xs u-margin-0">
										No tracking numbers on this campaign yet
										{isAdmin ? " — add the first one below." : "."}
									</p>
								) : (
									<div className='data-table-wrap'>
										<table className='data-table'>
											<thead>
												<tr>
													<th>Number</th>
													<th>Provider</th>
													<th>Status</th>
													{isAdmin && <th />}
												</tr>
											</thead>
											<tbody>
												{trackingNumbers.map((n) => (
													<tr key={n.id}>
														<td
															className="text-mono-sm u-font-weight-500">
															{n.e164}
														</td>
														<td className='text-mono-sm'>{n.provider}</td>
														<td>
															<span
																className="badge badge-success u-font-size-var-text-xs">
																{n.status}
															</span>
														</td>
														{isAdmin && (
															<td
																className="u-text-align-right u-white-space-nowrap">
																<button
																	className="quiet-button u-font-size-var-text-xs"
																	disabled={unassigningId === n.id}
																	onClick={() => unassignTrackingNumber(n.id)}>
																	{unassigningId === n.id ? "…" : "Unassign"}
																</button>
															</td>
														)}
													</tr>
												))}
											</tbody>
										</table>
									</div>
								)}
								{isAdmin && (
									<div
										className="stack-h u-gap-var-space-2 u-margin-top-var-space-4 u-flex-wrap-wrap">
										<input
											className="input u-max-width-200px"
											value={newNumber}
											onChange={(e) => setNewNumber(e.target.value)}
											placeholder='+15551234567'
											aria-label='New tracking number'
										/>
										<button
											className='btn btn-primary btn-sm'
											onClick={addTrackingNumber}
											disabled={addingNumber || !newNumber.trim()}>
											{addingNumber ? (
												<span className='spinner' />
											) : (
												"Add number"
											)}
										</button>
									</div>
								)}
							</section>
						</div>
					</div>
				)}

				{activeTab === "assignments" && (
					<div className='camp-grid'>
						<div>
							<section className="card u-padding-var-space-6">
								<h2
									className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">
									Assignments
								</h2>
								{assignmentLoading ? (
									<div className="stack u-gap-var-space-2">
										<div className='skeleton skeleton-text' />
										<div className='skeleton skeleton-text' />
									</div>
								) : assignments ? (
									<div className="stack u-gap-var-space-4">
										<div>
											<p
												className="u-font-size-var-text-xs u-font-weight-700 u-letter-spacing-0-08em u-text-transform-uppercase u-color-var-ink u-margin-bottom-10px u-font-family-var-mono">
												Agencies{" "}
												<span
													className="u-font-weight-400 u-color-var-muted u-text-transform-none u-letter-spacing-0 u-font-size-var-text-xs">
													— all their agents get calls
												</span>
											</p>
											<div
												className="stack-h u-gap-var-space-2 u-flex-wrap-wrap">
												{assignments.agencies.map((a) => (
													<button
														key={a.id}
														type='button'
														className="u-background-none u-border-0 u-padding-0 u-cursor-pointer"
														aria-pressed={assignments.assigned_agency_ids.includes(a.id)}
														onClick={() => toggleAssignment("agency", a.id)}>
														<Badge
															variant={assignments.assigned_agency_ids.includes(a.id) ? "success" : "neutral"}
															className="u-font-family-var-mono u-cursor-pointer">
															{a.name}
														</Badge>
													</button>
												))}
												{assignments.agencies.length === 0 && (
													<span className="text-muted u-font-size-var-text-xs">
														No agencies yet
													</span>
												)}
											</div>
										</div>
										<div>
											<p
												className="u-font-size-var-text-xs u-font-weight-700 u-letter-spacing-0-08em u-text-transform-uppercase u-color-var-ink u-margin-bottom-10px u-font-family-var-mono">
												Individual Agents{" "}
												<span
													className="u-font-weight-400 u-color-var-muted u-text-transform-none u-letter-spacing-0 u-font-size-var-text-xs">
													— direct assignment
												</span>
											</p>
											<div
												className="stack-h u-gap-var-space-2 u-flex-wrap-wrap">
												{assignments.agents.map((a) => (
													<button
														key={a.id}
														type='button'
														className="u-background-none u-border-0 u-padding-0 u-cursor-pointer"
														aria-pressed={assignments.assigned_agent_ids.includes(a.id)}
														onClick={() => toggleAssignment("agent", a.id)}>
														<Badge
															variant={assignments.assigned_agent_ids.includes(a.id) ? "success" : "neutral"}
															className="u-font-family-var-mono u-cursor-pointer">
															{a.name}
														</Badge>
													</button>
												))}
												{assignments.agents.length === 0 && (
													<span className="text-muted u-font-size-var-text-xs">
														No agents yet
													</span>
												)}
											</div>
										</div>
										<div>
											<p
												className="u-font-size-var-text-xs u-font-weight-700 u-letter-spacing-0-08em u-text-transform-uppercase u-color-var-ink u-margin-bottom-10px u-font-family-var-mono">
												Required Products{" "}
												<span
													className="u-font-weight-400 u-color-var-muted u-text-transform-none u-letter-spacing-0 u-font-size-var-text-xs">
													— agents missing any ticked product are skipped
													(skill_missing); empty = no product filter
												</span>
											</p>
											<div
												className="stack-h u-gap-var-space-2 u-flex-wrap-wrap">
												{skillOptions.length === 0 && (
													<span className="text-muted u-font-size-var-text-xs">
														No verticals yet — create one from Agents → Invite →
														+ New vertical.
													</span>
												)}
												{skillOptions.map((s) => {
													const on = (campaign?.required_skills ?? []).includes(
														s,
													);
													return (
														<button
															key={s}
															type='button'
															className="u-background-none u-border-0 u-padding-0 u-cursor-pointer"
															aria-pressed={on}
															onClick={() => toggleRequiredSkill(s)}
															disabled={saving === "required_skills"}>
															<Badge
																variant={on ? "success" : "neutral"}
																className="u-font-family-var-mono u-cursor-pointer">
																{s}
															</Badge>
														</button>
													);
												})}
											</div>
										</div>
										<div
											className="split u-gap-var-space-2 u-align-items-center">
											<button
												className='btn btn-primary btn-sm'
												onClick={saveAssignments}
												disabled={assignmentSaving}>
												{assignmentSaving ? (
													<span className='spinner' />
												) : (
													"Save assignments"
												)}
											</button>
											<span className="text-muted u-font-size-var-text-xs">
												No selections = all agencies/agents eligible (open
												campaign).
											</span>
										</div>
									</div>
								) : (
									<p className="text-muted u-font-size-var-text-xs">
										Could not load assignments.
									</p>
								)}
							</section>
						</div>
						<div className="stack u-gap-var-space-5">
							<section className="card u-padding-var-space-6">
								<h2
									className="u-font-500-18px-var-serif u-margin-0 u-letter-spacing-0-03em">
									Endpoints
								</h2>
								<div className="stack u-gap-var-space-2">
									{["webrtc", "pstn"].map((ep) => (
										<label
											key={ep}
											className="toggle u-display-flex u-align-items-center u-gap-10px u-cursor-pointer">
											<input
												type='checkbox'
												checked={campaign.allowed_endpoints.includes(ep)}
												onChange={() => toggleArray("allowed_endpoints", ep)}
											/>
											<span
												className="u-font-500-13px-var-mono u-text-transform-uppercase">
												{ep}
											</span>
											<span className="text-muted u-font-size-var-text-xs">
												{ep === "webrtc"
													? "Browser-based calls"
													: "Phone network"}
											</span>
										</label>
									))}
								</div>
							</section>

							<section className="card u-padding-var-space-6">
								<h2
									className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">
									Consent Policy
								</h2>
								<pre
									className="text-mono-sm u-font-size-var-text-xs u-color-var-muted u-overflow-auto u-max-height-200px">
									{JSON.stringify(campaign.consent_policy, null, 2)}
								</pre>
							</section>
						</div>
					</div>
				)}
			</div>
		</div>
	);
}

export default function CampaignDetailPage() {
	return (
		<Suspense
			fallback={
				<div className='dashboard-page'>
					<div className='skeleton skeleton-text' />
				</div>
			}>
			<CampaignDetailInner />
		</Suspense>
	);
}
