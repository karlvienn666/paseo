import { describe, expect, it } from "vitest";
import type { ProviderInstanceContext } from "@getpaseo/plugin/server/provider";
import { createAntigravityInstanceHooks } from "./instance-hooks.js";

function makeContext(
  overrides: Partial<ProviderInstanceContext<{ configDir?: { mode: "managed" | "custom"; path?: string }; credentialSource: "cli_login" | "api_key" }>> = {},
) {
  return {
    id: "antigravity-work",
    baseProvider: "antigravity",
    directories: {},
    settings: { credentialSource: "cli_login" as const },
    secrets: {},
    env: {},
    ...overrides,
  };
}

describe("antigravityInstanceHooks", () => {
  const hooks = createAntigravityInstanceHooks();

  it("leaves the default ambient OS login untouched", async () => {
    const resolved = await hooks.resolveInstance?.(makeContext());
    expect(resolved).toEqual({ env: {}, unsetEnv: [] });
    expect(await hooks.signInCommand?.(makeContext(), resolved!)).toEqual(["agy", "login"]);
  });

  it("isolates a managed folder with HOME, USERPROFILE, and file-based SSH_CONNECTION auth", async () => {
    const ctx = makeContext({
      directories: { configDir: { mode: "managed", path: "/paseo/instances/agy-work" } },
    });
    const resolved = await hooks.resolveInstance?.(ctx);
    expect(resolved).toEqual({
      env: {
        HOME: "/paseo/instances/agy-work",
        USERPROFILE: "/paseo/instances/agy-work",
        SSH_CONNECTION: "paseo-isolated",
      },
      unsetEnv: ["GEMINI_API_KEY", "GOOGLE_API_KEY", "SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"],
    });
    expect(await hooks.signInCommand?.(ctx, resolved!)).toEqual([
      "HOME=/paseo/instances/agy-work",
      "USERPROFILE=/paseo/instances/agy-work",
      "SSH_CONNECTION=paseo-isolated",
      "agy",
      "login",
    ]);
  });

  it("sets GEMINI_API_KEY and hides the sign-in command in api_key mode", async () => {
    const ctx = makeContext({
      settings: { credentialSource: "api_key" },
      secrets: { apiKey: "test-gemini-key" },
    });
    const resolved = await hooks.resolveInstance?.(ctx);
    expect(resolved).toEqual({
      env: { GEMINI_API_KEY: "test-gemini-key" },
      unsetEnv: ["GEMINI_API_KEY", "GOOGLE_API_KEY", "SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"],
    });
    expect(await hooks.signInCommand?.(ctx, resolved!)).toBeUndefined();
  });

  it("refuses a blank HOME or USERPROFILE override on an isolated instance", async () => {
    const ctx = makeContext({
      directories: { configDir: { mode: "managed", path: "/paseo/instances/agy-work" } },
      env: { HOME: "   " },
    });
    expect(() => hooks.resolveInstance?.(ctx)).toThrow(/blank HOME or USERPROFILE/);
  });

  it("honors an explicit HOME and SSH_CONNECTION override for sign-in", async () => {
    const ctx = makeContext({
      env: { HOME: "/custom/agy-home", SSH_CONNECTION: "custom-ssh" },
    });
    const resolved = await hooks.resolveInstance?.(ctx);
    expect(await hooks.signInCommand?.(ctx, resolved!)).toEqual([
      "HOME=/custom/agy-home",
      "USERPROFILE=/custom/agy-home",
      "SSH_CONNECTION=custom-ssh",
      "agy",
      "login",
    ]);
  });
});
