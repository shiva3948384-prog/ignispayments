import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentMerchant } from "@/lib/session";
import { isAllowedOutboundUrl } from "@/lib/urls";
import { sendTestWebhook } from "@/lib/webhooks";

const TestBody = z.object({
  url: z
    .string()
    .trim()
    .url()
    .max(2000)
    .refine(isAllowedOutboundUrl, {
      message: "Must be a public http(s) URL (private/internal hosts are not allowed).",
    }),
});

// POST /api/webhooks/test -> send a synthetic signed event to the given URL.
export async function POST(req: NextRequest) {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = TestBody.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "A valid callback URL is required" }, { status: 400 });
  }

  const delivery = await sendTestWebhook(merchant.id, parsed.data.url);
  return NextResponse.json({
    ok: delivery.status === "success",
    delivery: {
      id: delivery.id,
      status: delivery.status,
      attempts: delivery.attempts,
      responseStatus: delivery.responseStatus,
      error: delivery.error,
    },
  });
}
