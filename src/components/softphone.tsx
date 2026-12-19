"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useSocket, useSocketEvent } from "@/lib/use-socket";
import type { Socket } from "socket.io-client";
import { formatTimer } from "@/lib/format";
import { useTelnyxWebRTC } from "@/lib/use-telnyx-webrtc";
import { renderScriptTemplate } from "@/server/services/script-renderer";
import { showToast } from "@/lib/use-toast";
import { shouldReportSessionExpired } from "@/lib/softphone-poll";
import { Minus, Expand } from "lucide-react";

interface IncomingCall {
  callId: string;
  campaignId: string;
  /**
   * The caller's number — null until the campaign buffer has crossed (and the
   * agent's wallet covers it). The caller hash is never sent to the browser:
   * it is an unkeyed SHA-256 of the number and would defeat the reveal gate.
   */
  callerNumber: string | null;
  callerState?: string | null;
}
interface ScriptPanel {
  title: string;
  content: string;
  category: string;
}
interface SoftphoneProps {
  membershipId: string | null;
  agentId?: string | null;
}
type CallState = "idle" | "ringing" | "connecting" | "connected" | "ended";

function useCallTimer(running: boolean) {
  const [elapsed, setElapsed] = useState(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (running) {
      intervalRef.current = setInterval(() => setElapsed((s) => s + 1), 1000);
    } else {
      if (intervalRef.current) clearInterval(intervalRef.current);
      setElapsed(0);
    }
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [running]);
  return elapsed;
}

function formatPhone(raw: string): string {
  if (!raw || raw.length < 6) return raw;
  const clean = raw.replace(/[^0-9a-f]/gi, "");
  if (clean.length >= 12) return `+${clean.slice(0,1)} (${clean.slice(1,4)}) ${clean.slice(4,7)}-${clean.slice(7,11)}`;
  if (clean.length >= 10) return `(${clean.slice(0,3)}) ${clean.slice(3,6)}-${clean.slice(6,10)}`;
  return raw.slice(0, 12);
}

/**
 * What the agent sees for the caller. The number appears only once the
 * campaign buffer has crossed (and the wallet covers it) — until then the
 * caller identity is deliberately hidden.
 */
const CALLER_LOCKED = "Caller ID locked";

function callerDisplay(incoming: IncomingCall | null | undefined): string {
  if (!incoming?.callerNumber) return CALLER_LOCKED;
  return formatPhone(incoming.callerNumber);
}

export default function Softphone({ membershipId, agentId }: SoftphoneProps) {
  const { socket, connected: socketConnected } = useSocket(membershipId);
  const [callState, setCallState] = useState<CallState>("idle");
  const [incoming, setIncoming] = useState<IncomingCall | null>(null);
  const timerRunning = callState === "connected";
  const elapsed = useCallTimer(timerRunning);
  const [error, setError] = useState<string | null>(null);
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  // Browser-leg failure surfaced in the popup (e.g. this tab never received
  // the Telnyx INVITE). Distinct from server `error` so the agent knows the
  // bridge ran without a browser pickup.
  const [sdkError, setSdkError] = useState<string | null>(null);
  // Debug goes to the browser console only ([softphone] filter) — the
  // on-screen debug panel was removed: it covered the workspace and leaked
  // polling internals onto the agent dashboard.
  const addDebug = useCallback((msg: string) => {
    console.log("[softphone]", msg);
  }, []);

  const webrtc = useTelnyxWebRTC(agentId);

  const [script, setScript] = useState<ScriptPanel | null>(null);
  const [scriptError, setScriptError] = useState<boolean>(false);
  const [agentProfile, setAgentProfile] = useState<{ name?: string; npn?: string; state?: string; code?: string }>({});
  // 4.2 states
  const [isHeld, setIsHeld] = useState(false);
  const [showDialer, setShowDialer] = useState(false);
  const [dialDigits, setDialDigits] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [notes, setNotes] = useState<{ id: string; body: string; created_at: string }[]>([]);
  const [savingNote, setSavingNote] = useState(false);
  const [savingDTMF, setSavingDTMF] = useState(false);
  const [holding, setHolding] = useState(false);
  const [isRecording, setIsRecording] = useState(true);
  const [showScriptModal, setShowScriptModal] = useState(false);
  // Minimize: collapse panels to floating chips so the agent can work in
  // other dashboard tabs mid-call. Layout persists across dashboard pages.
  const [callMinimized, setCallMinimized] = useState(false);
  const [scriptMinimized, setScriptMinimized] = useState(false);
  // Speaker (remote-audio output) volume. Applied to #remoteMedia below.
  const [volume, setVolume] = useState(0.9);
  // Auto-pickup (client billing concern): answer the moment a call rings so
  // the publisher's billable clock starts with an agent on the line, not a
  // ringing phone. Default ON; per-agent toggle persisted locally. Manual
  // Accept/Reject stay available regardless.
  const [autoAnswer, setAutoAnswer] = useState<boolean>(() => {
    try { return localStorage.getItem("cc-auto-answer") !== "off"; } catch { return true; }
  });
  const autoAcceptedRef = useRef<string | null>(null);
  // Accept POST fired for this popup (auto or manual tap) — consent for the
  // late-answer effect to pick up a SIP INVITE that lands afterwards.
  const acceptPostedRef = useRef<string | null>(null);
  // SDK leg already answered for this popup (late-answer must fire once).
  const sdkAnsweredRef = useRef<string | null>(null);
  useEffect(() => {
    try { localStorage.setItem("cc-auto-answer", autoAnswer ? "on" : "off"); } catch {}
  }, [autoAnswer]);

  useEffect(() => {
    const el = document.getElementById("remoteMedia") as HTMLAudioElement | null;
    if (el) el.volume = volume;
  }, [volume, callState]);

  useEffect(() => {
    if (!agentId) return;
    fetch(`/api/v1/agents/${agentId}`).then(async (res) => {
      if (!res.ok) return;
      const body = await res.json();
      const a = body.data;
      if (!a) return;
      setAgentProfile({
        name: a.user_name ?? "",
        npn: a.npn ?? "",
        state: Array.isArray(a.states) && a.states.length > 0 ? a.states[0] : "",
        code: a.display_code ?? a.id?.slice(0, 8) ?? "",
      });
    }).catch(() => {});
  }, [agentId]);

  useEffect(() => {
    if (!incoming || !incoming.campaignId || callState === "idle") return;
    let cancelled = false;
    setScriptError(false);
    fetch(`/api/v1/scripts?campaign_id=${encodeURIComponent(incoming.campaignId)}`).then(async (res) => {
      if (!res.ok) { if (!cancelled) setScriptError(true); return; }
      const body = await res.json();
      const rows = body.data ?? [];
      const picked = rows.length > 0 ? rows[0] : null;
      if (!cancelled) {
        if (picked) {
          setScript({ title: picked.title, content: picked.content, category: picked.category });
          setScriptError(false);
        } else {
          setScript(null);
        }
      }
    }).catch(() => { if (!cancelled) setScriptError(true); });
    return () => { cancelled = true; };
  }, [incoming?.campaignId, callState]);

  const renderedScript = (() => {
    if (!script) return null;
    return renderScriptTemplate(script.content, {
      agent_name: agentProfile.name,
      npn: agentProfile.npn,
      state: agentProfile.state,
      phone: callerDisplay(incoming),
    });
  })();

  // Script stays docked (left) on ringing — the overlay no longer blurs the
  // page and the script never auto-covers the call dialog (right). The
  // expanded modal opens only on demand via View script / Expand / Script.
  useEffect(() => {
    if (callState === "idle" || callState === "ended") {
      setShowScriptModal(false);
      setCallMinimized(false);
      setScriptMinimized(false);
      setIsHeld(false);
      setShowDialer(false);
      setDialDigits("");
      // NOTE: notes + draft are intentionally kept (not wiped): the agent
      // reviews what was saved after hangup, and the list resets on the
      // NEXT incoming call (see call:ringing handler below).
      setIsRecording(true);
      setSdkError(null);
      autoAcceptedRef.current = null;
      acceptPostedRef.current = null;
      sdkAnsweredRef.current = null;
    }
  }, [callState]);

  // fetch notes when connected (and keep them visible after hangup)
  useEffect(() => {
    if ((callState !== "connected" && callState !== "ended") || !incoming?.callId) return;
    fetch(`/api/v1/calls/${incoming.callId}/notes`).then(async (r) => {
      if (r.ok) {
        const b = await r.json();
        setNotes(b.data ?? []);
      }
    }).catch(() => {});
  }, [callState, incoming?.callId]);

  useSocketEvent<IncomingCall>(socket as Socket | null, "call:ringing", (data) => {
    // New call starting: reset the previous call's notes/draft (they live on
    // in the call detail page + admin views).
    if (data.callId && data.callId !== activeCallId) {
      setNotes([]);
      setNoteBody("");
    }
    setIncoming(data);
    setCallState("ringing");
    setActiveCallId(data.callId);
    setError(null);
    setSdkError(null);
  });

  useSocketEvent(socket as Socket | null, "call:connected", (data: any) => {
    setCallState("connected");
    setActiveCallId(data?.callId ?? activeCallId);
  });

  useSocketEvent(socket as Socket | null, "call:ended", () => {
    setCallState("ended");
    setTimeout(() => { setCallState("idle"); setIncoming(null); setActiveCallId(null); }, 3000);
  });

  // The caller number unlocks once the campaign buffer crosses (and the
  // agent's wallet covers it). While the call is live we re-read the call so
  // the number appears the moment it is legitimately revealed — without ever
  // sending the caller hash to the browser.
  useEffect(() => {
    if (callState !== "connected" && callState !== "ringing") return;
    if (!activeCallId) return;
    if (incoming?.callerNumber) return;
    let cancelled = false;

    const refresh = async () => {
      try {
        const res = await fetch(`/api/v1/calls/${encodeURIComponent(activeCallId)}`, { credentials: "same-origin" });
        if (!res.ok) return;
        const body = await res.json().catch(() => null);
        const number = body?.data?.caller_number ?? null;
        if (cancelled || !number) return;
        setIncoming((prev) => (prev && prev.callId === activeCallId ? { ...prev, callerNumber: number } : prev));
      } catch {
        // A failed refresh just means the number is not revealed yet.
      }
    };

    void refresh();
    const timer = setInterval(refresh, 10000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [callState, activeCallId, incoming?.callerNumber]);

  // Flash the browser tab title on incoming calls so minimized/background
  // tabs get noticed (browsers block window.focus(); title + ringtone is the
  // standard). Stops the moment the call leaves ringing.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const original = document.title;
    if (callState !== "ringing") {
      if (original.startsWith("📞")) document.title = original.replace(/^📞 (Incoming call! ?)+/, "");
      return;
    }
    let visible = false;
    const id = setInterval(() => {
      visible = !visible;
      document.title = visible ? "📞 Incoming call! " + original : original;
    }, 1000);
    return () => {
      clearInterval(id);
      document.title = original;
    };
  }, [callState]);

  useEffect(() => {
    if (!agentId || callState !== "idle") return;
    addDebug(`Polling started (agent=${agentId.slice(0,8)})`);
    let pollCount = 0;
    let pollDelay = 1500;
    // Cap at 5s (not 15s): this is the popup backstop when the socket event
    // is missed — an idle-open tab must never be more than ~5s behind reality.
    const MAX_POLL_DELAY = 5000;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let isActive = true;

    // A dead session (401) looks EXACTLY like "no calls" — the agent stares
    // at an empty dashboard while calls miss. Say so loudly, once per idle
    // stretch, instead of backing off silently. A 403 is NOT an expired
    // session (the session is valid; the request was refused — e.g. an agent
    // without an agency scope or agent profile), so it must never claim the
    // session is gone — that toasted on every dashboard page for a signed-in
    // user.
    let authToastShown = false;
    const doPoll = async () => {
      if (!isActive) return;
      pollCount++;
      try {
        const res = await fetch(`/api/v1/calls?agent_id=${encodeURIComponent(agentId)}&state=ringing&limit=1`);
        if (!res.ok) {
          addDebug(`Poll #${pollCount}: HTTP ${res.status}`);
          if (shouldReportSessionExpired(res.status) && !authToastShown) {
            authToastShown = true;
            showToast("Session expired — log in again to receive calls", "error");
          }
          pollDelay = Math.min(pollDelay * 2, MAX_POLL_DELAY);
          return;
        }
        const body = await res.json();
        const calls = body.data ?? [];
        if (calls.length > 0) {
          addDebug(`Poll #${pollCount}: found assigned call ${calls[0].id.slice(0,8)}`);
          pollDelay = 1500;
          setIncoming({ callId: calls[0].id, campaignId: calls[0].campaign_id, callerNumber: calls[0].caller_number ?? null, callerState: calls[0].caller_state ?? null });
          setCallState("ringing");
          setActiveCallId(calls[0].id);
        } else {
          pollDelay = Math.min(pollDelay * 2, MAX_POLL_DELAY);
        }
      } catch (e: any) {
        addDebug(`Poll #${pollCount}: error ${e?.message}`);
        pollDelay = Math.min(pollDelay * 2, MAX_POLL_DELAY);
      }
      if (isActive) pollTimer = setTimeout(doPoll, pollDelay);
    };

    const handleVisibility = () => {
      if (document.hidden) {
        isActive = false;
        if (pollTimer) clearTimeout(pollTimer);
        addDebug("Polling paused (tab hidden)");
      } else if (callState === "idle") {
        isActive = true;
        pollDelay = 1500;
        addDebug("Polling resumed (tab visible)");
        pollTimer = setTimeout(doPoll, pollDelay);
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    pollTimer = setTimeout(doPoll, pollDelay);

    return () => {
      isActive = false;
      if (pollTimer) clearTimeout(pollTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
      addDebug("Polling stopped");
    };
  }, [agentId, callState, addDebug]);

  // Fallback: poll call state so the UI recovers when transitions arrive
  // without socket events — connected promotes, terminal states (missed /
  // ended / failed) clear a stuck "connecting" popup instead of spinning.
  // Also runs while "connected": a dropped socket can otherwise leave the
  // softphone showing a live call forever after the customer hangs up.
  useEffect(() => {
    if (!agentId || (callState !== "connecting" && callState !== "connected")) return;
    const targetId = activeCallId || incoming?.callId || null;
    addDebug(`Connect-poll started (agent=${agentId.slice(0,8)})`);
    let pollCount = 0;
    const interval = setInterval(async () => {
      pollCount++;
      try {
        const res = await fetch(`/api/v1/calls?agent_id=${encodeURIComponent(agentId)}&state=connected,missed,ended,failed&limit=5`);
        if (!res.ok) return;
        const body = await res.json();
        const rows = body.data ?? [];
        if (targetId) {
          const mine = rows.find((c: { id: string; state: string }) => c.id === targetId);
          if (mine && mine.state === "connected") {
            addDebug(`Connect-poll #${pollCount}: found connected`);
            setCallState("connected");
            setActiveCallId(mine.id);
            clearInterval(interval);
          } else if (mine) {
            addDebug(`Connect-poll #${pollCount}: call ${mine.state} — clearing popup`);
            setError(mine.state === "missed" ? "Call missed" : "Call ended");
            setCallState("ended");
            setTimeout(() => { setCallState("idle"); setIncoming(null); setActiveCallId(null); }, 3000);
            clearInterval(interval);
          }
          return;
        }
        const connected = rows.find((c: { state: string }) => c.state === "connected");
        if (connected) {
          addDebug(`Connect-poll #${pollCount}: found connected`);
          setCallState("connected");
          setActiveCallId((connected as { id: string }).id);
          clearInterval(interval);
        }
      } catch { /* ignore */ }
    }, 1000);
    return () => { clearInterval(interval); };
  }, [agentId, callState, activeCallId, incoming, addDebug]);

  const accept = useCallback(async () => {
    if (!incoming) return;
    setError(null);
    setSdkError(null);
    setCallState("connecting");
    setShowScriptModal(false);
    const t0 = performance.now();
    // ZERO-DELAY connect: fire browser pickup AND server bridge concurrently.
    // Previously answer() was awaited before the POST, serializing media
    // negotiation (~seconds) in front of the bridge. Both race now; the
    // server retry loop bridges the moment the leg answers.
    // Consent recorded: the late-answer effect below may answer a SIP INVITE
    // that lands after this instant (the normal case — the popup routinely
    // beats the INVITE by hundreds of ms).
    acceptPostedRef.current = incoming.callId;
    const ans = webrtc.answer("remoteMedia");
    // Report whether this tab holds the SIP call yet. Informational: a
    // "no-call" here is normal (INVITE still in flight), never a verdict.
    const acceptReq = fetch(`/api/v1/calls/${incoming.callId}/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sdk: ans.ok ? "answering" : "no-call" }),
    });
    if (ans.ok) {
      addDebug(`SDK answer → leg ${(ans.callId ?? "?").slice(0, 8)}… + bridge POST fired together`);
    } else {
      // No browser leg to answer (this tab never got the INVITE, or a stale
      // call object). The bridge still runs server-side and will take the
      // normal missed path — but say so loudly instead of spinning silently.
      addDebug(`SDK answer SKIPPED (${ans.reason}) — bridge running without browser pickup`);
      setSdkError(
        ans.reason === "no-sdk-call"
          ? "Browser didn't receive this call — audio may be on another tab. If it fails, ask the caller to redial."
          : "Browser call isn't answerable — bridge running without browser pickup.",
      );
    }
    if (ans.ok) {
      try {
        await ans.settled;
        addDebug(`SDK answer settled at +${Math.round(performance.now() - t0)}ms`);
      } catch (e: any) {
        addDebug(`SDK answer FAILED: ${e?.message ?? e} — bridge continues`);
        setSdkError("Browser pickup failed — bridge continuing without it.");
      }
    }
    let res: Response | null = null;
    try {
      res = await acceptReq;
    } catch {
      res = null;
    }
    const t2 = performance.now();
    if (!res || !res.ok) {
      // Bridge failed AFTER the browser answered: hang up the browser leg or
      // it stays live in the tracker and blocks the next answer. (When the
      // browser never answered there is nothing to hang up — hangup() is a
      // safe no-op then.)
      addDebug(`Accept: bridge POST ${res ? `HTTP ${res.status}` : "threw"} at +${Math.round(t2 - t0)}ms — releasing browser leg`);
      try {
        webrtc.hangup();
      } catch { /* best-effort */ }
      setError("Failed to accept call");
      setCallState("idle");
      return;
    }
    addDebug(`Accept: bridge POST → HTTP ${res.status} at +${Math.round(t2 - t0)}ms`);
  }, [incoming, webrtc, addDebug]);

  const reject = useCallback(async () => {
    if (!incoming) return;
    setError(null);
    autoAcceptedRef.current = incoming.callId;
    webrtc.hangup();
    await fetch(`/api/v1/calls/${incoming.callId}/reject`, { method: "POST" });
    setCallState("idle");
    setIncoming(null);
    setActiveCallId(null);
  }, [incoming, webrtc]);

  // Late INVITE answer: the server popup (socket/poll) routinely beats the
  // SIP INVITE to this tab by hundreds of ms, so accept() fires with no SDK
  // call — then the INVITE lands and nobody answers it (proven by the invite
  // beacon arriving after the accept POST). Consent was already given by the
  // accept above (auto or manual tap), so answer the moment the SDK tracks an
  // inbound leg for this popup. The server bridge loop picks it up within a
  // second. Fires once per popup; never answers without a posted accept.
  const sdkCallId = webrtc.sdkCallId;
  useEffect(() => {
    if (!incoming || (callState !== "ringing" && callState !== "connecting")) return;
    if (acceptPostedRef.current !== incoming.callId) return;
    if (!sdkCallId || sdkAnsweredRef.current === `${incoming.callId}:${sdkCallId}`) return;
    sdkAnsweredRef.current = `${incoming.callId}:${sdkCallId}`;
    addDebug(`Late INVITE arrived (leg ${sdkCallId.slice(0, 12)}) — answering now`);
    try {
      const el = document.getElementById("remoteMedia") as HTMLAudioElement | null;
      (el?.play?.() as unknown as Promise<void> | undefined)?.catch?.(() => {});
    } catch { /* audio unlock is best-effort */ }
    const res = webrtc.answer("remoteMedia");
    if (res.ok) {
      setSdkError(null);
      addDebug(`Late answer accepted leg ${(res.callId ?? "?").slice(0, 12)} — bridge loop will take it`);
    } else {
      sdkAnsweredRef.current = null;
      addDebug(`Late answer SKIPPED (${res.reason})`);
    }
  }, [incoming, callState, sdkCallId, webrtc, addDebug]);

  // Autoplay unlock: auto-answer fires with no user gesture, so Chrome blocks
  // #remoteMedia and the agent hears silence on a LIVE call. Retry playback
  // on any user gesture (click/key/touch) while a call is active — first
  // gesture wins, listeners detach with the call.
  useEffect(() => {
    if (callState !== "ringing" && callState !== "connecting" && callState !== "connected") return;
    const unlock = () => {
      try {
        const el = document.getElementById("remoteMedia") as HTMLAudioElement | null;
        const p = el?.play?.() as unknown as Promise<void> | undefined;
        p?.then?.(() => addDebug("Audio unlocked on user gesture"))?.catch?.(() => {});
      } catch { /* still blocked — next gesture retries */ }
    };
    document.addEventListener("click", unlock);
    document.addEventListener("keydown", unlock);
    document.addEventListener("touchend", unlock);
    return () => {
      document.removeEventListener("click", unlock);
      document.removeEventListener("keydown", unlock);
      document.removeEventListener("touchend", unlock);
    };
  }, [callState, addDebug]);

  // Auto-pickup: fire accept() once per ringing call while enabled. The ref
  // guard makes it idempotent across re-renders and StrictMode double-effects.
  // Covers both socket ringing and the polling fallback (both set `incoming`).
  useEffect(() => {
    if (!autoAnswer || !incoming || callState !== "ringing") return;
    if (autoAcceptedRef.current === incoming.callId) return;
    autoAcceptedRef.current = incoming.callId;
    addDebug("Auto-pickup ON — answering immediately (publisher bills from answer)");
    try {
      const el = document.getElementById("remoteMedia") as HTMLAudioElement | null;
      const p = el?.play?.() as unknown as Promise<void> | undefined;
      p?.catch?.(() => {
        addDebug("Audio autoplay blocked — click anywhere to enable audio");
        showToast("Click anywhere to enable call audio", "warning");
      });
    } catch { /* audio unlock is best-effort */ }
    void accept();
  }, [autoAnswer, incoming, callState, accept, addDebug]);

  const hangup = useCallback(async () => {
    const id = activeCallId || incoming?.callId;
    if (!id) return;
    webrtc.hangup();
    await fetch(`/api/v1/calls/${id}/hangup`, { method: "POST" });
    setCallState("ended");
    setTimeout(() => { setCallState("idle"); setIncoming(null); setActiveCallId(null); }, 3000);
  }, [incoming, activeCallId, webrtc]);

  const toggleMute = useCallback(() => {
    const next = webrtc.toggleMute();
    addDebug(next ? "Muted" : "Unmuted");
  }, [webrtc, addDebug]);

  const toggleHold = useCallback(async () => {
    const id = activeCallId || incoming?.callId;
    if (!id) return;
    setHolding(true);
    const wantHold = !isHeld;
    try {
      const res = await fetch(`/api/v1/calls/${id}/hold`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: wantHold ? "hold" : "unhold" }) });
      if (res.ok) {
        setIsHeld(wantHold);
        addDebug(wantHold ? "Held" : "Resumed");
        showToast(wantHold ? "Call held" : "Call resumed", "success");
      } else {
        // still toggle UI for demo
        setIsHeld(wantHold);
        showToast(wantHold ? "Hold (simulated)" : "Resume (simulated)", "success");
      }
    } catch {
      setIsHeld(wantHold);
    }
    setHolding(false);
  }, [activeCallId, incoming, isHeld, addDebug]);

  const sendDTMF = useCallback(async (digit: string) => {
    const id = activeCallId || incoming?.callId;
    if (!id) return;
    setSavingDTMF(true);
    // optimistic local echo
    setDialDigits((d) => (d + digit).slice(0, 20));
    webrtc.sendDTMF(digit);
    try {
      await fetch(`/api/v1/calls/${id}/dtmf`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ digits: digit }) });
    } catch {}
    setSavingDTMF(false);
  }, [activeCallId, incoming, webrtc]);

  const saveNote = useCallback(async () => {
    const id = activeCallId || incoming?.callId;
    const txt = noteBody.trim();
    if (!id || !txt) return;
    setSavingNote(true);
    try {
      const res = await fetch(`/api/v1/calls/${id}/notes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: txt }) });
      if (res.ok) {
        const b = await res.json();
        setNotes((n) => [...n, b.data]);
        setNoteBody("");
        showToast("Note saved", "success");
        addDebug(`Note saved ${b.data.id.slice(0,8)}`);
      } else {
        const b = await res.json().catch(() => ({}));
        showToast(b.message ?? "Failed to save note", "error");
      }
    } catch {
      showToast("Network error saving note", "error");
    }
    setSavingNote(false);
  }, [activeCallId, incoming, noteBody, addDebug]);

  // A call routed to this agent and waiting for pickup (ringing, or the
  // bridge handshake after accept) turns the pill dot yellow + blinking so a
  // minimized/background tab still signals "pick up now".
  const inboundWaiting = callState === "ringing" || callState === "connecting";

  const webrtcIndicator = membershipId ? (
    <div style={{ position: "fixed", bottom: 12, right: 12, zIndex: 99999, display: "flex", alignItems: "center", gap: 6, background: "var(--surface-card-flat)", border: "1px solid var(--line)", borderRadius: 20, padding: "4px 12px", fontSize: 13, fontFamily: "var(--mono)", opacity: 0.8 }}>
      <span className={inboundWaiting ? "softphone-inbound-dot" : undefined} style={{ width: 8, height: 8, borderRadius: "50%", background: inboundWaiting ? "#ff9800" : webrtc.isReady ? "var(--success)" : webrtc.error ? "var(--error)" : "#ff9800" }} />
      {inboundWaiting ? "Incoming call…" : webrtc.isReady ? "WebRTC Connected" : webrtc.error ? "Error: " + webrtc.error : "WebRTC Connecting..."}
      <span title={socketConnected ? "Live updates connected — call popups will arrive" : "Live updates OFFLINE — call popups may not arrive. Check connection, then refresh."} style={{ display: "inline-flex", alignItems: "center", gap: 4, marginLeft: 6, paddingLeft: 6, borderLeft: "1px solid var(--line)" }}>
        <span style={{ width: 8, height: 8, borderRadius: "50%", background: socketConnected ? "var(--success)" : "var(--error)" }} />
        {socketConnected ? "Live" : "No signal"}
      </span>
      {webrtc.error && (
        <button
          type="button"
          onClick={() => { addDebug("Manual WebRTC retry requested"); webrtc.retry(); }}
          title="Drop the failed client and reconnect"
          style={{ marginLeft: 6, fontSize: 13, borderRadius: 999, border: "1px solid var(--line)", background: "transparent", color: "var(--ink)", cursor: "pointer", padding: "3px 10px" }}
        >
          Retry
        </button>
      )}
    </div>
  ) : null;

  if (!membershipId || callState === "idle") {
    return webrtcIndicator ? <>{webrtcIndicator}</> : null;
  }

  return (
    <>
      {webrtcIndicator}
      {/* 4.2.2 centered script modal on ringing */}
      {showScriptModal && renderedScript && (
        <div style={{ position: "fixed", inset: 0, zIndex: 10000, display: "grid", placeItems: "center", background: "rgba(0,0,0,0.6)", backdropFilter: "blur(6px)" }} onClick={() => setShowScriptModal(false)}>
          <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640, width: "90%", maxHeight: "80vh", overflow: "auto", padding: 24, border: "1px solid rgba(168,85,247,0.3)", boxShadow: "0 20px 60px rgba(0,0,0,0.6)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <strong style={{ fontSize: 14, color: "var(--acid)" }}>{script?.title ?? "Call Script"}</strong>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span className="badge" style={{ fontSize: 13 }}>{script?.category}</span>
                <button className="btn btn-sm btn-ghost" onClick={() => setShowScriptModal(false)} style={{ padding: "2px 8px" }}>Close</button>
              </div>
            </div>
            <div style={{ fontSize: 14, lineHeight: 1.7, whiteSpace: "pre-wrap", fontFamily: "var(--mono)", background: "rgba(168,85,247,0.06)", border: "1px solid var(--line)", borderRadius: 8, padding: 16 }}>{renderedScript}</div>
            <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 10 }}>Call controls stay visible on the right while you read.</p>
          </div>
        </div>
      )}
      <div className="softphone-overlay">
      {(renderedScript || scriptError) && callState !== "ended" && !showScriptModal && !scriptMinimized && (
        <div className="softphone-script-dock">
          <div className="card" style={{ padding: "var(--space-4)" }}>
            {scriptError ? (
              <p className="text-muted" style={{ fontSize: 13 }}>Script unavailable — no script found for this campaign.</p>
            ) : script ? (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
                  <strong style={{ fontSize: 13, color: "var(--acid)" }}>{script.title}</strong>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span className="badge" style={{ fontSize: 13 }}>{script.category}</span>
                    <button className="btn btn-sm btn-ghost" onClick={() => setShowScriptModal(true)} style={{ fontSize: 13, padding: "4px 8px" }}>Expand</button>
                    <button className="softphone-min-btn" onClick={() => setScriptMinimized(true)} aria-label="Minimize script panel" title="Minimize"><Minus size={14} /></button>
                  </div>
                </div>
                <div style={{ fontSize: 13, lineHeight: 1.6, whiteSpace: "pre-wrap", fontFamily: "var(--mono)" }}>{renderedScript}</div>
              </>
            ) : null}
          </div>
        </div>
      )}
      {scriptMinimized && (renderedScript || scriptError) && callState !== "ended" && (
        <button className="softphone-script-chip" onClick={() => setScriptMinimized(false)} aria-label="Restore script panel">
          <span className="softphone-script-chip-dot" />
          <span className="softphone-pill-text">{script?.title ?? "Script"}</span>
          <span style={{ color: "var(--acid)", fontSize: 13 }}>Restore ↑</span>
        </button>
      )}
      <div className={`softphone-dialog ${callState}`} style={callMinimized ? { display: "none" } : undefined}>
        {callState !== "ended" && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%", padding: "4px 0" }}>
            <span style={{ fontSize: 13, color: "var(--muted)", display: "flex", alignItems: "center", gap: 4 }}>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: webrtc.isReady ? "var(--success)" : "var(--error)" }} />
              {webrtc.isReady ? "WebRTC" : "Connecting..."}
            </span>
            <button
              onClick={() => setAutoAnswer((v) => !v)}
              title={autoAnswer ? "Auto-pickup is ON — calls answer immediately (click to turn off)" : "Auto-pickup is OFF — you must Accept each call manually (click to turn on)"}
              aria-pressed={autoAnswer}
              style={{ fontSize: 13, padding: "4px 10px", borderRadius: 999, border: `1px solid ${autoAnswer ? "var(--success)" : "var(--line)"}`, background: "transparent", color: autoAnswer ? "var(--success)" : "var(--muted)", cursor: "pointer" }}
            >
              Auto {autoAnswer ? "ON" : "OFF"}
            </button>
            <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
              {isHeld && <span className="badge badge-warning" style={{ fontSize: 13 }}>ON HOLD</span>}
              {webrtc.isMuted && <span className="badge badge-danger" style={{ fontSize: 13 }}>MUTED</span>}
              {isRecording && callState === "connected" && <span className="badge" style={{ fontSize: 13, background: "rgba(239,68,68,0.15)", borderColor: "rgba(239,68,68,0.4)", color: "#ef4444" }}>● REC</span>}
              <button className="softphone-min-btn" onClick={() => setCallMinimized(true)} aria-label="Minimize call panel" title="Minimize"><Minus size={14} /></button>
            </span>
          </div>
        )}
        {callState === "ringing" && (
          <>
            <div className="softphone-ring-container">
              <div className="softphone-ring-outer" />
              <div className="softphone-ring-inner" />
              <div className="softphone-ring-icon">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                </svg>
              </div>
            </div>
            <div className="softphone-body">
              <p className="softphone-status">Incoming Call</p>
              <p className="softphone-caller">{callerDisplay(incoming)}</p>
              <p className="softphone-campaign">
                Campaign: {incoming?.campaignId?.slice(0, 8) ?? "—"}
                {incoming?.callerState ? ` · Caller State: ${incoming.callerState}` : ""}
              </p>
            </div>
            <div className="softphone-actions">
              <button className="softphone-btn softphone-btn-accept" onClick={accept}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                </svg>
                Accept
              </button>
              <button className="softphone-btn softphone-btn-reject" onClick={reject}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
                Reject
              </button>
            </div>
            {renderedScript && <button className="btn btn-sm btn-ghost" onClick={() => setShowScriptModal(true)} style={{ marginTop: 8, fontSize: 13 }}>View script</button>}
            <p style={{ marginTop: 6, fontSize: 13, color: "var(--muted)" }}>Mute · Speaker · Dialer appear here after you accept.</p>
          </>
        )}

        {callState === "connecting" && (
          <>
            <div className="softphone-ring-container">
              <div className="softphone-spinner-ring" />
              <div className="softphone-ring-icon">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                </svg>
              </div>
            </div>
            <div className="softphone-body">
              {/* Real browser-leg phase, not a static spinner label: the agent
                  sees Answering… only while the SDK leg is actually ringing /
                  answering / early media, otherwise Bridging…. */}
              <p className="softphone-status">
                {webrtc.sdkPhase === "ringing" || webrtc.sdkPhase === "answering" || webrtc.sdkPhase === "early"
                  ? "Answering…"
                  : "Bridging…"}
              </p>
              <p className="softphone-caller">{callerDisplay(incoming)}</p>
              {sdkError && (
                <p style={{ marginTop: 6, fontSize: 13, color: "#fbbf24", lineHeight: 1.5 }}>{sdkError}</p>
              )}
              <button className="softphone-btn softphone-btn-hangup" onClick={hangup} style={{ marginTop: 10 }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
                Cancel
              </button>
            </div>
          </>
        )}

        {callState === "connected" && (
          <>
            <div className="softphone-waveform">
              <span /><span /><span /><span /><span />
              <span /><span /><span /><span /><span />
            </div>
            <div className="softphone-body">
              <p className="softphone-status">Call Active {isHeld ? "(Held)" : ""}</p>
              <p className="softphone-caller">{callerDisplay(incoming)}</p>
              {incoming?.callerState && (
                <p className="softphone-campaign">Caller State: {incoming.callerState}</p>
              )}
              <p className="softphone-timer">{formatTimer(elapsed)}</p>
            </div>
            {/* Controls: mute / hold / dialer / recording */}
            <div style={{ display: "flex", gap: 8, width: "100%", flexWrap: "wrap" }}>
              <button className={`btn btn-sm ${webrtc.isMuted ? "btn-danger" : "btn-secondary"}`} onClick={toggleMute} style={{ flex: 1, fontSize: 13 }}>
                {webrtc.isMuted ? "Unmute" : "Mute"}
              </button>
              <button className={`btn btn-sm ${isHeld ? "btn-warning" : "btn-secondary"}`} onClick={toggleHold} disabled={holding} style={{ flex: 1, fontSize: 13 }}>
                {holding ? "..." : isHeld ? "Resume" : "Hold"}
              </button>
              <button className={`btn btn-sm ${showDialer ? "btn-primary" : "btn-secondary"}`} onClick={() => setShowDialer((v) => !v)} style={{ flex: 1, fontSize: 13 }}>
                Dialer
              </button>
              <button className={`btn btn-sm ${isRecording ? "btn-danger" : "btn-secondary"}`} onClick={() => setIsRecording((v) => !v)} style={{ flex: 1, fontSize: 13 }} title="Toggle recording indicator">
                {isRecording ? "● REC" : "○ REC"}
              </button>
            </div>
            {/* Speaker: remote-audio output volume */}
            <div style={{ width: "100%", display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 13, color: "var(--muted)", whiteSpace: "nowrap" }}>Speaker</span>
              <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} style={{ flex: 1, accentColor: "var(--acid)" }} aria-label="Speaker volume" />
              <span style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--mono)", minWidth: 34, textAlign: "right" }}>{Math.round(volume * 100)}%</span>
            </div>
            {showDialer && (
              <div style={{ width: "100%", background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)", borderRadius: 8, padding: 10 }}>
                <div style={{ fontFamily: "var(--mono)", fontSize: 16, textAlign: "center", minHeight: 22, letterSpacing: 2, color: "var(--acid)", borderBottom: "1px solid var(--line)", paddingBottom: 6, marginBottom: 8 }}>{dialDigits || "—"}</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 6 }}>
                  {["1","2","3","4","5","6","7","8","9","*","0","#"].map((d) => (
                    <button key={d} className="btn btn-secondary" onClick={() => sendDTMF(d)} disabled={savingDTMF} style={{ padding: "10px 0", fontSize: 16, fontWeight: 600 }}>{d}</button>
                  ))}
                </div>
              </div>
            )}
            <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
              <textarea className="input textarea" placeholder="Notes for this call (visible to admin)..." value={noteBody} onChange={(e) => setNoteBody(e.target.value)} rows={2} style={{ fontSize: 13 }} maxLength={2000} />
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button className="btn btn-sm btn-primary" onClick={saveNote} disabled={savingNote || !noteBody.trim()} style={{ fontSize: 13 }}>{savingNote ? "Saving..." : "Save note"}</button>
                {notes.length > 0 && <span style={{ fontSize: 13, color: "var(--muted)" }}>{notes.length} note(s) saved</span>}
                {renderedScript && <button className="btn btn-sm btn-ghost" onClick={() => setShowScriptModal(true)} style={{ marginLeft: "auto", fontSize: 13 }}>Script</button>}
              </div>
              {notes.length > 0 && (
                <div style={{ maxHeight: 80, overflow: "auto", display: "flex", flexDirection: "column", gap: 4, borderTop: "1px solid var(--line)", paddingTop: 6 }}>
                  {notes.map((n) => (
                    <div key={n.id} style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--mono)", background: "rgba(168,85,247,0.06)", padding: "4px 6px", borderRadius: 4 }}>{new Date(n.created_at).toLocaleTimeString()} — {n.body}</div>
                  ))}
                </div>
              )}
            </div>
            <div className="softphone-actions" style={{ marginTop: 8 }}>
              <button className="softphone-btn softphone-btn-hangup" onClick={hangup}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                </svg>
                Hang Up
              </button>
            </div>
          </>
        )}

        {callState === "ended" && (
          <div className="softphone-body">
            <p className="softphone-status softphone-ended">Call Ended</p>
            {elapsed > 0 && <p className="softphone-timer">{formatTimer(elapsed)}</p>}
            {notes.length > 0 ? (
              <div style={{ maxHeight: 120, overflow: "auto", display: "flex", flexDirection: "column", gap: 4, borderTop: "1px solid var(--line)", paddingTop: 6, marginTop: 6 }}>
                {notes.map((n) => (
                  <div key={n.id} style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--mono)", background: "rgba(168,85,247,0.06)", padding: "4px 6px", borderRadius: 4 }}>{new Date(n.created_at).toLocaleTimeString()} — {n.body}</div>
                ))}
              </div>
            ) : (
              <p style={{ fontSize: 13, color: "var(--muted)" }}>No notes saved for this call.</p>
            )}
          </div>
        )}

        {error && <p className="softphone-error">{error}</p>}
      </div>
      {/* Minimized call chip: live status + key actions, survives dashboard navigation */}
      {callMinimized && callState !== "ended" && (
        <div
          className="softphone-pill"
          role="status"
          aria-label={callState === "ringing" ? "Incoming call minimized" : "Active call minimized"}
          style={{
            background: "rgba(20,12,40,0.92)",
            border: `1px solid ${callState === "ringing" ? "var(--amber)" : callState === "connected" ? "var(--success)" : "var(--line)"}`,
            boxShadow: "0 8px 28px rgba(0,0,0,0.45)",
          }}
        >
          <span
            className="softphone-pill-dot"
            aria-hidden
            style={{
              background:
                callState === "connected" ? "var(--success)"
                : callState === "ringing" ? "var(--amber)"
                : "var(--cyan)",
              boxShadow:
                callState === "connected" ? "0 0 8px var(--success)"
                : callState === "ringing" ? "0 0 8px var(--amber)"
                : "0 0 8px var(--cyan)",
            }}
          />
          <span className="softphone-pill-text">
            {callState === "ringing"
              ? `Incoming · ${callerDisplay(incoming)}`
              : callState === "connecting"
                ? "Connecting…"
                : `${formatTimer(elapsed)} · ${callerDisplay(incoming)}`}
          </span>
          {callState === "ringing" ? (
            <>
              <button className="btn btn-sm btn-primary" onClick={accept} style={{ fontSize: 13, padding: "4px 10px" }}>Accept</button>
              <button className="btn btn-sm btn-secondary" onClick={reject} style={{ fontSize: 13, padding: "4px 10px" }}>Reject</button>
            </>
          ) : (
            <button className="btn btn-sm btn-secondary" onClick={hangup} style={{ fontSize: 13, padding: "4px 10px" }}>Hang Up</button>
          )}
          <button className="softphone-min-btn" onClick={() => setCallMinimized(false)} aria-label="Expand call panel" title="Expand"><Expand size={14} /></button>
        </div>
      )}
      <audio id="remoteMedia" autoPlay />
    </div>
    </>
  );
}
