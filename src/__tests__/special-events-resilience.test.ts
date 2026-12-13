// filepath: src/__tests__/special-events-resilience.test.ts
import { describe, expect, it } from "vitest";
import {
  isIdempotentMutationRequest,
  isRetryableMutationNetworkError,
  normalizeClientFetchErrorMessage,
  readJsonResponseSafely,
} from "@/lib/liff/api-cache";
import {
  sanitizeIncomingApiRequest,
  sanitizeSafeUtf16String,
} from "@/lib/team-access";
import type { WorkerEnv } from "@/types/api";

async function createTestSessionToken(
  secret: string,
  payload: Record<string, unknown>
): Promise<string> {
  const toBase64Url = (bytes: Uint8Array) => {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  };
  const payloadPart = toBase64Url(
    new TextEncoder().encode(JSON.stringify(payload))
  );
  const signingInput = `v1.${payloadPart}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${toBase64Url(new Uint8Array(sigBuf))}`;
}

describe("special-events submission resilience & lone-surrogate safety", () => {
  it("strips lone surrogates safely so encodeURIComponent never throws URIError", () => {
    const boundaryEmojiName = "あ".repeat(79) + "😀"; // 79 + 2 code units -> slice(0, 80) splits surrogate pair
    expect(boundaryEmojiName.length).toBe(81);
    expect(() => encodeURIComponent(boundaryEmojiName.slice(0, 80))).toThrow();

    const safeBoundary = sanitizeSafeUtf16String(boundaryEmojiName, 80);
    expect(() => encodeURIComponent(safeBoundary)).not.toThrow();
    expect(safeBoundary).toBe("あ".repeat(79));

    const brokenName = `山田\uD83D太郎\uDC00😀`;
    const safeBroken = sanitizeSafeUtf16String(brokenName, 80);
    expect(() => encodeURIComponent(safeBroken)).not.toThrow();
    expect(safeBroken).toBe("山田太郎😀");
  });

  it("preserves POST JSON body and does not crash when session token name contains a lone surrogate", async () => {
    const secret = "unit-test-hmac-secret";
    const nowSec = Math.floor(Date.now() / 1000);
    const token = await createTestSessionToken(secret, {
      uid: "U1234567890abcdef1234567890abcdef",
      name: "保護者\uD83Dテスト",
      iat: nowSec,
      exp: nowSec + 3600,
    });

    const payload = {
      teamId: "team-1",
      householdKey: "hh_p_1",
      householdLabel: "山田 家",
      memberEntries: [],
      companions: [],
      dateVotes: [],
      surveyAnswers: { q1: "参加" },
      comment: "よろしくお願いします",
    };

    const req = new Request(
      "https://iscorecloud.com/api/liff/special-events/spev_abc/respond",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-liff-session-token": token,
          "x-liff-user-id": "U1234567890abcdef1234567890abcdef",
          "x-liff-user-name": encodeURIComponent("旧表示名"),
        },
        body: JSON.stringify(payload),
      }
    );

    const fakeEnv = { BETTER_AUTH_SECRET: secret } as unknown as WorkerEnv;
    const { sanitizedRequest } = await sanitizeIncomingApiRequest(req, fakeEnv);

    expect(sanitizedRequest.headers.get("x-liff-user-id")).toBe(
      "U1234567890abcdef1234567890abcdef"
    );
    expect(sanitizedRequest.headers.get("x-liff-user-name")).toBe(
      encodeURIComponent("保護者テスト")
    );

    // ミドルウェアの clone().text() 後にハンドラの json() でも同じボディが欠損なく読めること
    const peeked = await sanitizedRequest.clone().text();
    expect(JSON.parse(peeked)).toEqual(payload);
    const parsed = await sanitizedRequest.json();
    expect(parsed).toEqual(payload);
  });

  it("classifies retryable WebView network errors and idempotent mutations accurately", () => {
    expect(isRetryableMutationNetworkError(new TypeError("Load failed"))).toBe(
      true
    );
    expect(
      isRetryableMutationNetworkError(new TypeError("Failed to fetch"))
    ).toBe(true);
    expect(
      isRetryableMutationNetworkError(
        new TypeError("NetworkError when attempting to fetch resource.")
      )
    ).toBe(true);

    const abortErr = new Error("The operation was aborted.");
    abortErr.name = "AbortError";
    expect(isRetryableMutationNetworkError(abortErr)).toBe(false);

    const timeoutErr = new Error("timeout");
    timeoutErr.name = "TimeoutError";
    expect(isRetryableMutationNetworkError(timeoutErr)).toBe(false);

    expect(
      isIdempotentMutationRequest(
        "POST",
        "/api/liff/special-events/spev_123/respond"
      )
    ).toBe(true);
    expect(isIdempotentMutationRequest("PUT", "/api/liff/special-events/spev_123")).toBe(
      true
    );
    expect(
      isIdempotentMutationRequest("PATCH", "/api/liff/special-events/spev_123/fee-paid")
    ).toBe(true);
    expect(
      isIdempotentMutationRequest("POST", "/api/liff/special-events/spev_123/report-payment")
    ).toBe(true);
    expect(
      isIdempotentMutationRequest("POST", "/api/liff/special-events")
    ).toBe(false);

    expect(normalizeClientFetchErrorMessage(new TypeError("Load failed"))).toContain(
      "ネットワーク通信が途切れました"
    );
  });

  it("parses JSON safely without throwing SyntaxError on plain-text or HTML 500 responses", async () => {
    const okRes = new Response(
      JSON.stringify({ success: true, householdKey: "hh_p_1" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
    const okParsed = await readJsonResponseSafely<{
      success: boolean;
      householdKey: string;
    }>(okRes);
    expect(okParsed.ok).toBe(true);
    expect(okParsed.parseError).toBe(false);
    expect(okParsed.data?.householdKey).toBe("hh_p_1");

    const plainErrRes = new Response("Internal Server Error", {
      status: 500,
      headers: { "Content-Type": "text/plain" },
    });
    const plainParsed = await readJsonResponseSafely<{ error?: string }>(
      plainErrRes
    );
    expect(plainParsed.ok).toBe(false);
    expect(plainParsed.status).toBe(500);
    expect(plainParsed.parseError).toBe(true);
    expect(plainParsed.data).toBeNull();

    const htmlErrRes = new Response("<html><body>502 Bad Gateway</body></html>", {
      status: 502,
      headers: { "Content-Type": "text/html" },
    });
    const htmlParsed = await readJsonResponseSafely<{ error?: string }>(
      htmlErrRes
    );
    expect(htmlParsed.ok).toBe(false);
    expect(htmlParsed.status).toBe(502);
    expect(htmlParsed.parseError).toBe(true);
    expect(htmlParsed.data).toBeNull();
  });
});
