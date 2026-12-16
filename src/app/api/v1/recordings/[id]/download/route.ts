import { NextResponse } from "next/server";
import { apiHandler, fail } from "@/server/api-utils";
import { recordings, agents, calls } from "@/server/repositories";
import { resolveRecordingStreamUrl } from "@/server/services/recording-store";

export const GET = apiHandler(async (req, context) => {
  const { id } = await context.params;
  const recording = await recordings.findById(id, context.agencyId ?? undefined);
  if (!recording) return fail("Recording not found", 404);

  // Plain agents may download ONLY their own calls' recordings — including
  // unassigned ones (nobody's call is nobody's recording).
  if (context.user?.role !== "admin" && !context.isHead) {
    const me = context.membership ? await agents.findByMembershipId(context.membership.id).catch(() => null) : null;
    if (!me) return fail("Agent profile not found", 403);
    const call = await calls.findById(recording.call_id, context.agencyId ?? undefined).catch(() => null);
    if (!call || call.agent_id !== me.id) return fail("Recording not found", 404);
  }

  const ext = recording.content_type?.split("/")[1] ?? "wav";

  // Stored URLs are presigned and expire — always re-sign a fresh one when possible.
  let url: string;
  try {
    url = await resolveRecordingStreamUrl(recording);
  } catch {
    return fail("Could not refresh recording URL", 502);
  }

  // `?inline=1` serves the bytes for an <audio>/<video> element. Without it we
  // send `Content-Disposition: attachment`, which browsers REFUSE to render
  // inline — the media element would download the file or fail silently.
  const inline = new URL(req.url).searchParams.get("inline") === "1";

  // Forward the client's Range header so the media element can seek and only
  // pull the bytes it needs. Without this the whole recording is proxied on
  // every play and seeking is impossible.
  const range = req.headers.get("range");
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      headers: range ? { Range: range } : undefined,
    });
  } catch {
    // A storage/provider connection failure is an upstream problem, not a
    // bug in this route. Report it as 502 instead of letting it bubble up
    // as an opaque 500.
    return fail("Failed to fetch recording", 502);
  }
  if (!upstream.ok && upstream.status !== 206) return fail("Failed to fetch recording", 502);

  const headers = new Headers(upstream.headers);
  // Never let the upstream S3 disposition win — we decide it.
  headers.delete("content-disposition");
  headers.set(
    "Content-Disposition",
    `${inline ? "inline" : "attachment"}; filename="recording-${id}.${ext}"`,
  );
  headers.set("Accept-Ranges", "bytes");
  if (upstream.status === 206) {
    headers.set("Content-Range", upstream.headers.get("content-range") ?? "");
  }

  return new NextResponse(upstream.body, { status: upstream.status, headers });
}, { resource: "calls", action: "view" });
