import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    // Phase A: access logging endpoint. Fire-and-forget — never blocks.
    // In Phase E this writes to app.access_logs table; for now it logs
    // to console and accepts the payload without crashing.
    console.log("[access-log]", {
      path: body.path,
      ip: body.ip,
      userAgent: body.userAgent,
      ts: new Date().toISOString(),
    });
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
}
