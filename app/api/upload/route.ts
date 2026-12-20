import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";

export async function POST(request: NextRequest) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json(
      { success: false, error: "Invalid request origin." },
      { status: 403 },
    );
  }

  return NextResponse.json(
    {
      success: false,
      error: "Uploads must be submitted through the authenticated token profile endpoint.",
    },
    { status: 403 },
  );
}
