import { timingSafeEqual } from "crypto";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const GENERIC_ERROR_MESSAGE =
  "Erro reportado pelo Pluggy. Sincronize em Configurações para ver o estado real da conexão.";

export type PluggyWebhookAuth =
  | "AUTHENTICATED"
  | "LEGACY_UNAUTHENTICATED"
  | "REJECTED";

/** Item IDs do Pluggy são UUIDs; qualquer outra coisa é descartada antes de tocar no banco ou na API. */
export function isPluggyItemId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function safeCompare(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * O segredo pode chegar de três formas, conforme o webhook foi cadastrado no Pluggy:
 * cabeçalho `x-webhook-secret`, `Authorization: Bearer <segredo>` (webhooks do dashboard,
 * que aceitam cabeçalhos) ou `?token=<segredo>` (webhookUrl do item, que só aceita URL).
 */
export function collectPluggyWebhookSecrets(params: {
  headers: Headers;
  searchParams: URLSearchParams;
}): string[] {
  const candidates: string[] = [];

  const header = params.headers.get("x-webhook-secret")?.trim();
  if (header) candidates.push(header);

  const authorization = params.headers.get("authorization")?.trim();
  if (authorization?.toLowerCase().startsWith("bearer ")) {
    const token = authorization.slice("bearer ".length).trim();
    if (token) candidates.push(token);
  }

  const queryToken = params.searchParams.get("token")?.trim();
  if (queryToken) candidates.push(queryToken);

  return candidates;
}

/** Primeiro segredo encontrado (cabeçalho próprio, depois Bearer, depois query), ou `null`. */
export function extractPluggyWebhookSecret(params: {
  headers: Headers;
  searchParams: URLSearchParams;
}): string | null {
  return collectPluggyWebhookSecrets(params)[0] ?? null;
}

/**
 * Com `PLUGGY_WEBHOOK_SECRET` definido, só passa quem apresentar o segredo.
 * Sem ele, o webhook continua funcionando em modo legado (sem autenticação),
 * e a rota deve tratar o conteúdo do evento como não confiável.
 *
 * `provided` pode ser a lista de todos os lugares onde o segredo pode ter vindo: basta um
 * conferir. Assim um cabeçalho alheio (de um proxy, por exemplo) não invalida o token certo da URL.
 */
export function checkPluggyWebhookAuth(params: {
  provided: string | readonly string[] | null | undefined;
  expected: string | null | undefined;
}): PluggyWebhookAuth {
  const expected = params.expected?.trim();
  if (!expected) return "LEGACY_UNAUTHENTICATED";

  const candidates = (
    typeof params.provided === "string" ? [params.provided] : params.provided ?? []
  )
    .map((value) => value.trim())
    .filter(Boolean);

  // Compara todos, sem parar no primeiro acerto, para o tempo não depender de qual conferiu.
  let matched = false;
  for (const candidate of candidates) {
    if (safeCompare(candidate, expected)) matched = true;
  }
  return matched ? "AUTHENTICATED" : "REJECTED";
}

/** URL do webhook enviada ao Pluggy ao criar o Connect Token; leva o segredo quando ele existe. */
export function buildPluggyWebhookUrl(
  origin: string | null | undefined,
  secret: string | null | undefined
): string | undefined {
  if (!origin || !origin.startsWith("https://")) return undefined;
  const url = new URL("/api/webhooks/pluggy", origin);
  const trimmed = secret?.trim();
  if (trimmed) url.searchParams.set("token", trimmed);
  return url.toString();
}

/**
 * Texto gravado em `connections.lastError`. Só usa a mensagem do evento quando a
 * chamada foi autenticada; mesmo assim remove caracteres de controle e limita o tamanho,
 * porque esse texto é exibido na tela e pode ser lido por outros sistemas.
 */
export function describePluggyError(event: unknown, trusted: boolean): string {
  if (!trusted) return GENERIC_ERROR_MESSAGE;

  const raw = (event as { error?: { message?: unknown } } | null)?.error?.message;
  if (typeof raw !== "string") return GENERIC_ERROR_MESSAGE;

  const clean = raw
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
  return clean || GENERIC_ERROR_MESSAGE;
}
