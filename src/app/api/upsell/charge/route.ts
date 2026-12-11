import { NextRequest } from "next/server";
import { chargeUpsell } from "@/lib/upsell/service";
import { appUrlFor, preflight, readJson, respond, serverError } from "@/lib/upsell/http";

/** One-click upsell: charge the buyer's saved card for an offer (public/upsell.js). */
export async function POST(request: NextRequest) {
  try {
    const body = await readJson(request);
    return respond(
      await chargeUpsell({ token: body.token, offer: body.offer, next: body.next, appUrl: appUrlFor(request) })
    );
  } catch (err) {
    return serverError(err, "Upsell charge error");
  }
}

export const OPTIONS = preflight;
