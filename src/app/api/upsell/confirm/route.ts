import { NextRequest } from "next/server";
import { confirmUpsell } from "@/lib/upsell/service";
import { appUrlFor, preflight, readJson, respond, serverError } from "@/lib/upsell/http";

/** After the Paystack popup fallback succeeds: verify the payment and finish the upsell. */
export async function POST(request: NextRequest) {
  try {
    const body = await readJson(request);
    return respond(
      await confirmUpsell({ token: body.token, orderId: body.order_id, next: body.next, appUrl: appUrlFor(request) })
    );
  } catch (err) {
    return serverError(err, "Upsell confirm error");
  }
}

export const OPTIONS = preflight;
