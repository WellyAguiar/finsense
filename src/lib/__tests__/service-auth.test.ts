import { describe, expect, it } from "vitest";
import { extractServiceToken, isAuthorizedServiceRequest } from "@/lib/service-auth";

const STRONG_SECRET = "finsense-svc-9f8e7d6c5b4a3210-secret";

function makeHeaders(map: Record<string, string>): Headers {
  return new Headers(map);
}

describe("FinSense Service API Auth (adversarial & boundary)", () => {
  it("aceita Bearer token exato e x-service-token exato", () => {
    expect(
      isAuthorizedServiceRequest(
        makeHeaders({ authorization: `Bearer ${STRONG_SECRET}` }),
        STRONG_SECRET
      )
    ).toBe(true);
    expect(
      isAuthorizedServiceRequest(
        makeHeaders({ authorization: `bearer ${STRONG_SECRET}` }),
        STRONG_SECRET
      )
    ).toBe(true);
    expect(
      isAuthorizedServiceRequest(
        makeHeaders({ "x-service-token": STRONG_SECRET }),
        STRONG_SECRET
      )
    ).toBe(true);
  });

  it("rejeita quando segredo esperado está vazio ou curto demais (< 16 chars)", () => {
    expect(
      isAuthorizedServiceRequest(makeHeaders({ authorization: "Bearer short" }), "short")
    ).toBe(false);
    expect(
      isAuthorizedServiceRequest(makeHeaders({ authorization: `Bearer ${STRONG_SECRET}` }), "")
    ).toBe(false);
    expect(
      isAuthorizedServiceRequest(makeHeaders({ authorization: `Bearer ${STRONG_SECRET}` }), null)
    ).toBe(false);
  });

  it("rejeita tokens inválidos, prefixos, substrings e ausência de header", () => {
    expect(isAuthorizedServiceRequest(makeHeaders({}), STRONG_SECRET)).toBe(false);
    expect(
      isAuthorizedServiceRequest(
        makeHeaders({ authorization: `Bearer ${STRONG_SECRET.slice(0, -1)}` }),
        STRONG_SECRET
      )
    ).toBe(false);
    expect(
      isAuthorizedServiceRequest(
        makeHeaders({ authorization: `Bearer ${STRONG_SECRET}x` }),
        STRONG_SECRET
      )
    ).toBe(false);
    expect(
      isAuthorizedServiceRequest(
        makeHeaders({ authorization: "Basic dXNlcjpwYXNz" }),
        STRONG_SECRET
      )
    ).toBe(false);
    expect(extractServiceToken(makeHeaders({ authorization: "Bearer   " }))).toBeNull();
  });
});
