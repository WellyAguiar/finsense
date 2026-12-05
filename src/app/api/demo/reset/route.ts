import { NextResponse } from "next/server";
import {
  getDb,
  transactions,
  creditCardBills,
  budgets,
  goals,
  recurringItems,
  aiInsights,
  documents,
  accounts,
  connections,
} from "@/db";
import { requireUserSession } from "@/lib/session";
import { unauthorizedResponse } from "@/lib/auth-guard";
import { ensureBaseSeed } from "@/db/seed";

/**
 * Remove contas, transações, faturas, orçamentos, metas e insights (útil para limpar dados demo
 * antes de conectar suas contas reais), preservando todas as categorias e regras padrão.
 */
export async function POST() {
  const session = await requireUserSession();
  if (!session) return unauthorizedResponse();

  // Esta rota apaga contas, transações e conexões reais. Fica desligada por padrão
  // e só funciona enquanto ALLOW_DATA_RESET=true estiver nas variáveis de ambiente.
  if (process.env.ALLOW_DATA_RESET !== "true") {
    return NextResponse.json(
      {
        error:
          "Limpeza de dados desativada. Para liberar, defina ALLOW_DATA_RESET=true nas variáveis de ambiente, faça novo deploy e remova a variável depois de usar.",
      },
      { status: 403 }
    );
  }

  const db = getDb();
  // Tudo ou nada: se uma das exclusões falhar, nenhuma vale (evita ficar com metade dos dados).
  await db.transaction(async (tx) => {
    await tx.delete(transactions);
    await tx.delete(creditCardBills);
    await tx.delete(budgets);
    await tx.delete(goals);
    await tx.delete(recurringItems);
    await tx.delete(aiInsights);
    await tx.delete(documents);
    await tx.delete(accounts);
    await tx.delete(connections);
  });
  await ensureBaseSeed();

  return NextResponse.json({
    ok: true,
    message: "Dados limpos! Categorias e regras padrão preservadas.",
  });
}
