import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-server/require-admin-auth";
import { getUserDb } from "@/lib/user-server/get-user-db";
import { CASE_INSENSITIVE } from "@/lib/db/indexes";

/**
 * One person's profile photo as an image, for admin lists that show many people
 * (the Participant Attendance List). Lists only carry a has-photo flag; the
 * browser loads and caches each photo here, a few at a time.
 */
export async function GET(request: Request) {
  const auth = await requireAdminAuth(request);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const email = String(new URL(request.url).searchParams.get("email") || "").trim();
  if (!email) {
    return NextResponse.json({ error: "email is required." }, { status: 400 });
  }

  try {
    const db = await getUserDb();
    const user = await db
      .collection("users")
      .findOne({ email }, { collation: CASE_INSENSITIVE, projection: { photoUrl: 1 } });
    const photo = String(user?.photoUrl || "").trim();
    if (!photo) {
      return NextResponse.json({ error: "No photo." }, { status: 404 });
    }
    if (/^https?:\/\//i.test(photo)) {
      return NextResponse.redirect(photo);
    }
    const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(photo);
    if (!match) {
      return NextResponse.json({ error: "No photo." }, { status: 404 });
    }
    return new NextResponse(new Uint8Array(Buffer.from(match[2], "base64")), {
      headers: {
        "Content-Type": match[1],
        // Short private cache: a changed photo shows within minutes.
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (error) {
    const details = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: "Failed to load photo.", details }, { status: 500 });
  }
}
