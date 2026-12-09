import { NextRequest, NextResponse } from "next/server";
import { asc } from "drizzle-orm";
import { getDb, categories } from "@/db";
import { ensureBaseSeed } from "@/db/seed";
import {
  isAuthorizedServiceRequest,
  serviceUnauthorizedResponse,
} from "@/lib/service-auth";

export async function GET(req: NextRequest) {
  if (!isAuthorizedServiceRequest(req.headers)) {
    return serviceUnauthorizedResponse();
  }

  const db = getDb();
  await ensureBaseSeed();

  const rows = await db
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

  return NextResponse.json({ categories: rows });
}
