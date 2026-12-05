import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: ".env.local" });
config();

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  // O Neon é compartilhado com a Secretary (tabelas `sec_*`). Sem este filtro,
  // `db:push` enxerga essas tabelas como "sobrando" e propõe apagá-las.
  tablesFilter: ["!sec_*"],
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
});
