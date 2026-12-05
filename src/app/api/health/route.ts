import { NextRequest, NextResponse } from "next/server";
import { getEnvStatus } from "@/lib/env";
import { isValidCronRequest } from "@/lib/auth-guard";
import { requireUserSession } from "@/lib/session";

/**
 * Rota pública: quem não está autenticado recebe só `ok` e a hora do servidor.
 * O estado das integrações (quais chaves existem, modelo, e-mail mascarado)
 * só sai para a sessão do dono ou para quem apresenta o CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const base = { ok: true, timestamp: new Date().toISOString() };

  const session = await requireUserSession().catch(() => null);
  const isMachine = isValidCronRequest(req.headers.get("authorization"));
  if (!session && !isMachine) {
    return NextResponse.json(base);
  }

  return NextResponse.json({ ...base, env: getEnvStatus() });
}
