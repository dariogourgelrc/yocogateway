import { NextRequest, NextResponse } from "next/server";
import type { UpsellResult } from "./service";

// Called from the merchant's own upsell pages (any domain). No cookies are
// involved — the short-lived token in the body is the only credential.
export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

export function preflight() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export function appUrlFor(request: NextRequest): string {
  return (process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin).replace(/\/+$/, "");
}

export async function readJson(request: NextRequest): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function respond(result: UpsellResult) {
  if (result.status === "error") {
    const { httpStatus, ...body } = result;
    return NextResponse.json(body, { status: httpStatus, headers: CORS_HEADERS });
  }
  return NextResponse.json(result, { headers: CORS_HEADERS });
}

export function serverError(err: unknown, label: string) {
  console.error(`${label}:`, err);
  return NextResponse.json(
    { status: "error", code: "server_error", message: "Something went wrong. Please try again." },
    { status: 500, headers: CORS_HEADERS }
  );
}
