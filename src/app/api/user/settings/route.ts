import { NextRequest, NextResponse } from "next/server";
import { getUserFromRequest } from "@/lib/supabase/server";
import { getUserSettings, upsertUserSettings } from "@/lib/db/user-settings";
import { validatePaystackSettings } from "@/lib/paystack/client";

export async function GET(request: NextRequest) {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const settings = await getUserSettings(user.id);
    // Never expose the full secret key — mask it
    if (settings) {
      return NextResponse.json({
        ...settings,
        stripe_secret_key: settings.stripe_secret_key
          ? maskKey(settings.stripe_secret_key)
          : "",
        stripe_webhook_secret: settings.stripe_webhook_secret
          ? maskKey(settings.stripe_webhook_secret)
          : "",
        whop_api_key: settings.whop_api_key ? maskKey(settings.whop_api_key) : "",
        whop_webhook_secret: settings.whop_webhook_secret
          ? maskKey(settings.whop_webhook_secret)
          : "",
        paystack_secret_key: settings.paystack_secret_key
          ? maskKey(settings.paystack_secret_key)
          : "",
      });
    }

    return NextResponse.json(null);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();

    const paystackError = validatePaystackSettings({
      secretKey: body.paystack_secret_key,
      publicKey: body.paystack_public_key,
      splitCode: body.paystack_split_code,
    });
    if (paystackError) {
      return NextResponse.json({ error: paystackError }, { status: 400 });
    }

    // Only update keys that were actually provided (non-masked, non-empty)
    const updates: Record<string, string> = {};
    if (body.stripe_secret_key && !body.stripe_secret_key.includes("•")) {
      updates.stripe_secret_key = body.stripe_secret_key;
    }
    if (body.stripe_publishable_key) {
      updates.stripe_publishable_key = body.stripe_publishable_key;
    }
    if (body.stripe_webhook_secret && !body.stripe_webhook_secret.includes("•")) {
      updates.stripe_webhook_secret = body.stripe_webhook_secret;
    }
    if (body.whop_api_key && !body.whop_api_key.includes("•")) {
      updates.whop_api_key = body.whop_api_key;
    }
    if (body.whop_company_id) {
      updates.whop_company_id = body.whop_company_id;
    }
    if (body.whop_webhook_secret && !body.whop_webhook_secret.includes("•")) {
      updates.whop_webhook_secret = body.whop_webhook_secret;
    }
    if (body.paystack_secret_key && !body.paystack_secret_key.includes("•")) {
      updates.paystack_secret_key = body.paystack_secret_key;
    }
    // Public key and split code aren't secret — saved as typed, and can be cleared
    if (typeof body.paystack_public_key === "string") {
      updates.paystack_public_key = body.paystack_public_key.trim();
    }
    if (typeof body.paystack_split_code === "string") {
      updates.paystack_split_code = body.paystack_split_code.trim();
    }

    // Merge with existing settings so masked fields aren't overwritten
    const existing = await getUserSettings(user.id);
    const merged = {
      stripe_secret_key: updates.stripe_secret_key ?? existing?.stripe_secret_key ?? "",
      stripe_publishable_key:
        updates.stripe_publishable_key ?? existing?.stripe_publishable_key ?? "",
      stripe_webhook_secret:
        updates.stripe_webhook_secret ?? existing?.stripe_webhook_secret ?? "",
      whop_api_key: updates.whop_api_key ?? existing?.whop_api_key ?? "",
      whop_company_id: updates.whop_company_id ?? existing?.whop_company_id ?? "",
      whop_webhook_secret:
        updates.whop_webhook_secret ?? existing?.whop_webhook_secret ?? "",
      paystack_secret_key:
        updates.paystack_secret_key ?? existing?.paystack_secret_key ?? "",
      paystack_public_key:
        updates.paystack_public_key ?? existing?.paystack_public_key ?? "",
      paystack_split_code:
        updates.paystack_split_code ?? existing?.paystack_split_code ?? "",
    };

    const saved = await upsertUserSettings(user.id, merged);

    return NextResponse.json({
      ...saved,
      stripe_secret_key: saved.stripe_secret_key ? maskKey(saved.stripe_secret_key) : "",
      stripe_webhook_secret: saved.stripe_webhook_secret
        ? maskKey(saved.stripe_webhook_secret)
        : "",
      whop_api_key: saved.whop_api_key ? maskKey(saved.whop_api_key) : "",
      whop_webhook_secret: saved.whop_webhook_secret
        ? maskKey(saved.whop_webhook_secret)
        : "",
      paystack_secret_key: saved.paystack_secret_key
        ? maskKey(saved.paystack_secret_key)
        : "",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

function maskKey(key: string): string {
  if (key.length <= 8) return "••••••••";
  return key.slice(0, 7) + "•".repeat(Math.min(key.length - 11, 20)) + key.slice(-4);
}
