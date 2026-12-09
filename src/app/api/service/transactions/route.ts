import { NextRequest, NextResponse } from "next/server";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import { getDb, transactions, accounts, categories } from "@/db";
import { ensureBaseSeed } from "@/db/seed";
import { learnCategorizationRule } from "@/lib/ai/categorizer";
import {
  isAuthorizedServiceRequest,
  serviceUnauthorizedResponse,
} from "@/lib/service-auth";

const patchServiceTxSchema = z
  .object({
    id: z.string().uuid(),
    categoryId: z.string().uuid().optional(),
    categorySlug: z.string().min(1).max(80).optional(),
    cleanMerchant: z.string().min(1).max(160).optional(),
    learnRule: z.boolean().optional().default(true),
    applyRetroactively: z.boolean().optional().default(false),
    markReviewedOnly: z.boolean().optional().default(false),
  })
  .refine(
    (d) => d.markReviewedOnly || Boolean(d.categoryId) || Boolean(d.categorySlug),
    { message: "Informe categoryId, categorySlug ou markReviewedOnly." }
  );

function shiftDaysIso(daysAgo: number): string {
  const dt = new Date(Date.now() - daysAgo * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

/**
 * GET /api/service/transactions
 * - mode=queue (padrão): retorna transações recentes sem categoria, em "outros"/"outras-receitas"
 *   ou com baixa confiança de IA (reviewed = false), para a fila diária da Secretary.
 * - q=<texto>: busca transações por estabelecimento/descrição (inclui já revisadas) para
 *   correção por conversa livre no Telegram.
 */
export async function GET(req: NextRequest) {
  if (!isAuthorizedServiceRequest(req.headers)) {
    return serviceUnauthorizedResponse();
  }

  const db = getDb();
  await ensureBaseSeed();

  const sp = req.nextUrl.searchParams;
  const q = sp.get("q")?.trim() || "";
  const limit = Math.max(1, Math.min(20, Number(sp.get("limit") || (q ? 10 : 3)) || 3));
  const days = Math.max(1, Math.min(180, Number(sp.get("days") || 45) || 45));
  const startDate = sp.get("startDate")?.trim() || shiftDaysIso(days);

  const allCategories = await db
    .select({
      id: categories.id,
      name: categories.name,
      slug: categories.slug,
      type: categories.type,
      icon: categories.icon,
      color: categories.color,
    })
    .from(categories)
    .orderBy(asc(categories.type), asc(categories.name));

  const fallbackSlugs = new Set(["outros", "outras-receitas"]);
  const fallbackCategoryIds = allCategories
    .filter((c) => fallbackSlugs.has(c.slug))
    .map((c) => c.id);

  const conditions = [
    inArray(transactions.kind, ["EXPENSE", "INCOME"]),
    gte(transactions.occurredAt, startDate),
  ];

  if (q) {
    conditions.push(
      or(
        ilike(transactions.cleanMerchant, `%${q}%`),
        ilike(transactions.rawDescription, `%${q}%`)
      )!
    );
  } else {
    conditions.push(eq(transactions.reviewed, false));
    const needsCategoryConditions = [
      isNull(transactions.categoryId),
      lt(transactions.aiConfidence, 0.75),
    ];
    if (fallbackCategoryIds.length > 0) {
      needsCategoryConditions.push(inArray(transactions.categoryId, fallbackCategoryIds));
    }
    conditions.push(or(...needsCategoryConditions)!);
  }

  const rows = await db
    .select({
      id: transactions.id,
      occurredAt: transactions.occurredAt,
      kind: transactions.kind,
      amountCents: transactions.amountCents,
      cleanMerchant: transactions.cleanMerchant,
      rawDescription: transactions.rawDescription,
      aiConfidence: transactions.aiConfidence,
      reviewed: transactions.reviewed,
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      categorySlug: categories.slug,
      accountName: accounts.name,
      institutionName: accounts.institutionName,
    })
    .from(transactions)
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(...conditions))
    .orderBy(desc(transactions.occurredAt), desc(transactions.createdAt))
    .limit(limit);

  return NextResponse.json({
    transactions: rows.map((r) => ({
      id: r.id,
      occurredAt: r.occurredAt,
      kind: r.kind,
      amountCents: Number(r.amountCents),
      cleanMerchant: r.cleanMerchant,
      rawDescription: r.rawDescription,
      aiConfidence: r.aiConfidence,
      reviewed: r.reviewed,
      categoryId: r.categoryId,
      categoryName: r.categoryName ?? null,
      categorySlug: r.categorySlug ?? null,
      accountName: r.accountName ?? "Conta",
      institutionName: r.institutionName ?? "",
    })),
    categories: allCategories,
  });
}

/**
 * PATCH /api/service/transactions
 * Atualiza a categoria de uma transação pelo ID (aceitando categoryId ou categorySlug),
 * marca como revisada e opcionalmente cria regra de aprendizado no FinSense.
 */
export async function PATCH(req: NextRequest) {
  if (!isAuthorizedServiceRequest(req.headers)) {
    return serviceUnauthorizedResponse();
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = patchServiceTxSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const db = getDb();
  const data = parsed.data;

  const [existing] = await db
    .select()
    .from(transactions)
    .where(eq(transactions.id, data.id))
    .limit(1);

  if (!existing) {
    return NextResponse.json({ error: "Transação não encontrada." }, { status: 404 });
  }

  if (data.markReviewedOnly) {
    const [updated] = await db
      .update(transactions)
      .set({ reviewed: true, updatedAt: new Date() })
      .where(eq(transactions.id, data.id))
      .returning();
    return NextResponse.json({
      ok: true,
      transaction: updated,
      category: null,
      learnedRule: false,
    });
  }

  const [targetCategory] = await db
    .select()
    .from(categories)
    .where(
      data.categoryId
        ? eq(categories.id, data.categoryId)
        : eq(categories.slug, data.categorySlug!)
    )
    .limit(1);

  if (!targetCategory) {
    return NextResponse.json({ error: "Categoria não encontrada." }, { status: 404 });
  }

  const nextMerchant = data.cleanMerchant?.trim() || existing.cleanMerchant;
  const [updated] = await db
    .update(transactions)
    .set({
      categoryId: targetCategory.id,
      cleanMerchant: nextMerchant,
      reviewed: true,
      updatedAt: new Date(),
    })
    .where(eq(transactions.id, data.id))
    .returning();

  let learnedRule = false;
  let retroactiveUpdated = 0;
  if (data.learnRule) {
    const pattern = existing.rawDescription.trim().slice(0, 28);
    if (pattern.length >= 3) {
      try {
        const res = await learnCategorizationRule({
          pattern,
          cleanMerchant: nextMerchant,
          categoryId: targetCategory.id,
          applyRetroactively: data.applyRetroactively,
        });
        learnedRule = Boolean(res.rule);
        retroactiveUpdated = res.updatedCount;
      } catch (err) {
        console.error("Falha ao aprender regra na API de serviço:", err);
      }
    }
  }

  return NextResponse.json({
    ok: true,
    transaction: {
      id: updated.id,
      occurredAt: updated.occurredAt,
      amountCents: Number(updated.amountCents),
      cleanMerchant: updated.cleanMerchant,
      categoryId: updated.categoryId,
      reviewed: updated.reviewed,
    },
    category: {
      id: targetCategory.id,
      name: targetCategory.name,
      slug: targetCategory.slug,
    },
    learnedRule,
    retroactiveUpdated,
  });
}
