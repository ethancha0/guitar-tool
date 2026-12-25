import { NextResponse } from "next/server";
import { resolveSongsterrSong } from "@/lib/songsterr/api";
import { songsterrErrorResponse } from "@/lib/songsterr/errorResponse";
import { requireUser } from "@/lib/supabase/requireUser";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = await requireUser();
  if (denied) return denied;

  const url = new URL(request.url);
  const input = url.searchParams.get("url")?.trim() ?? "";

  try {
    const { song } = await resolveSongsterrSong(input);
    return NextResponse.json({ song });
  } catch (err) {
    return songsterrErrorResponse(err, "Songsterr lookup failed.");
  }
}
