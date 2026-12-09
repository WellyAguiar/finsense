import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

const MIN_TOKEN_LENGTH = 16;

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Extrai o token de serviço de `Authorization: Bearer <token>` ou `x-service-token`.
 */
export function extractServiceToken(headers: Pick<Headers, "get">): string | null {
  const auth = headers.get("authorization")?.trim();
  if (auth && /^bearer\s+/i.test(auth)) {
    const token = auth.replace(/^bearer\s+/i, "").trim();
    if (token) return token;
  }
  const custom = headers.get("x-service-token")?.trim();
  return custom || null;
}

/**
 * Valida o token da API de serviço (Secretary -> FinSense) em tempo constante.
 * Rejeita segredos vazios ou curtos demais (< 16 chars) para evitar bypass acidental.
 */
export function isAuthorizedServiceRequest(
  headers: Pick<Headers, "get">,
  expectedSecret: string | null | undefined = process.env.FINSENSE_SERVICE_TOKEN
): boolean {
  const expected = expectedSecret?.trim();
  if (!expected || expected.length < MIN_TOKEN_LENGTH) return false;

  const provided = extractServiceToken(headers);
  if (!provided || provided.length < MIN_TOKEN_LENGTH) return false;

  return timingSafeEqual(sha256(provided), sha256(expected));
}

export function serviceUnauthorizedResponse() {
  return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
}
