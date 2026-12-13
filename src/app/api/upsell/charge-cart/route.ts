import { NextRequest } from "next/server";
import { chargeUpsellCart } from "@/lib/upsell/service";
import { appUrlFor, preflight, readJson, respond, serverError } from "@/lib/upsell/http";

/** Charges the selected offers as one order linked to the original purchase. */
export async function POST(request: NextRequest) {
  try {
    const body = await readJson(request);
    return respond(
      await chargeUpsellCart({
        token: body.token,
        items: body.items,
        next: body.next,
        appUrl: appUrlFor(request),
      })
    );
  } catch (err) {
    return serverError(err, "Upsell cart charge error");
  }
}

export const OPTIONS = preflight;
