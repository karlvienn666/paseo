import { describe, expect, it } from "vitest";
import { classifyFailoverError, formatFailoverReasonLabel } from "./error-classifier.js";

describe("classifyFailoverError", () => {
  it("classifies quota exhaustion errors", () => {
    expect(classifyFailoverError("You exceeded your current quota, please check your plan")).toBe(
      "quota_exhausted",
    );
    expect(classifyFailoverError("5-hour usage limit reached for Claude")).toBe("quota_exhausted");
    expect(classifyFailoverError("Out of tokens for this billing cycle")).toBe("quota_exhausted");
    expect(classifyFailoverError("HTTP 402 payment required")).toBe("quota_exhausted");
  });

  it("classifies token / credential expiration errors", () => {
    expect(classifyFailoverError("OAuth token has expired, please re-authenticate")).toBe(
      "token_expired",
    );
    expect(classifyFailoverError("401 Unauthorized: invalid_api_key")).toBe("token_expired");
    expect(classifyFailoverError("Authentication error: expired credentials")).toBe(
      "token_expired",
    );
  });

  it("classifies rate limit errors", () => {
    expect(classifyFailoverError("Error 429 Too Many Requests")).toBe("rate_limited");
    expect(classifyFailoverError("Rate limit exceeded: requests per minute")).toBe("rate_limited");
    expect(classifyFailoverError("Try again at 3:00 PM")).toBe("rate_limited");
  });

  it("classifies overloaded errors", () => {
    expect(classifyFailoverError("overloaded_error: API is temporarily overloaded")).toBe(
      "overloaded",
    );
    expect(classifyFailoverError("HTTP 529 service at capacity")).toBe("overloaded");
  });

  it("returns null for ordinary non-failover errors", () => {
    expect(classifyFailoverError("TypeError: Cannot read properties of undefined")).toBeNull();
    expect(classifyFailoverError("User cancelled turn")).toBeNull();
    expect(classifyFailoverError(null)).toBeNull();
  });

  it("formats readable labels", () => {
    expect(formatFailoverReasonLabel("quota_exhausted")).toBe("quota exhausted");
    expect(formatFailoverReasonLabel("token_expired")).toBe("token expired");
    expect(formatFailoverReasonLabel("rate_limited")).toBe("rate limited");
    expect(formatFailoverReasonLabel("manual")).toBe("manual takeover");
  });
});
