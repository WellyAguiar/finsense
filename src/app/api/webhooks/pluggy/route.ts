import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, connections } from "@/db";
import { isDbConfigured, isPluggyConfigured } from "@/lib/env";
import { syncPluggyItem } from "@/lib/pluggy";
import {
  checkPluggyWebhookAuth,
  collectPluggyWebhookSecrets,
  describePluggyError,
  isPluggyItemId,
} from "@/lib/pluggy-webhook";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const authState = checkPluggyWebhookAuth({
    provided: collectPluggyWebhookSecrets({
      headers: req.headers,
      searchParams: req.nextUrl.searchParams,
    }),
    expected: process.env.PLUGGY_WEBHOOK_SECRET,
  });

  if (authState === "REJECTED") {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  if (!isDbConfigured() || !isPluggyConfigured()) {
    return NextResponse.json({ received: true, skipped: true });
  }

  const event = await req.json().catch(() => null);
  const eventName = typeof event?.event === "string" ? event.event : "";
  const itemId: unknown = event?.itemId;

  if (!eventName || !isPluggyItemId(itemId)) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const trusted = authState === "AUTHENTICATED";
  if (!trusted) {
    console.warn(
      "Pluggy webhook em modo legado (sem PLUGGY_WEBHOOK_SECRET): o conteúdo do evento não é confiável."
    );
  }

  try {
    if (eventName === "item/created" || eventName === "item/updated") {
      // syncPluggyItem busca os dados na API autenticada do Pluggy com as nossas chaves:
      // um itemId que não é nosso falha lá, sem gravar nada aqui.
      await syncPluggyItem(itemId, 90);
    } else if (eventName === "item/error") {
      if (trusted) {
        const db = getDb();
        await db
          .update(connections)
          .set({
            status: "LOGIN_ERROR",
            lastError: describePluggyError(event, true),
            updatedAt: new Date(),
          })
          .where(eq(connections.pluggyItemId, itemId));
      } else {
        // Sem autenticação, o evento é só um aviso de "olhe este item": nada do que ele diz
        // é gravado. O estado real vem da API do Pluggy, consultada com as nossas chaves.
        await syncPluggyItem(itemId, 90);
      }
    }
  } catch (err) {
    console.error(`Pluggy webhook error (${eventName}, item ${itemId}):`, err);
    return NextResponse.json(
      { received: false, error: "Falha ao processar evento do Pluggy." },
      { status: 500 }
    );
  }

  return NextResponse.json({ received: true });
}
