// @vitest-environment jsdom
import type { MutableDaemonConfigPatch } from "@getpaseo/protocol/messages";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ProviderEntry, useProviderConfigActions } from "./provider-config";

const mocks = vi.hoisted(() => {
  const config: { providers: Record<string, { extends?: string }> } = { providers: {} };
  return {
    config,
    patchConfig: vi.fn<(patch: MutableDaemonConfigPatch) => Promise<void>>(),
    refresh: vi.fn<(providers?: string[]) => Promise<void>>(),
    toastError: vi.fn<(message: string) => void>(),
    providerRemoval: true,
  };
});

vi.mock("@/hooks/use-daemon-config", () => ({
  useDaemonConfig: () => ({
    config: mocks.config,
    patchConfig: mocks.patchConfig,
  }),
}));

vi.mock("@/hooks/use-providers-snapshot", () => ({
  useProvidersSnapshot: () => ({
    entries: [],
    refresh: mocks.refresh,
  }),
}));

vi.mock("@/runtime/host-features", () => ({
  useHostFeature: (_serverId: string | null | undefined, feature: string) =>
    feature === "providerRemoval" ? mocks.providerRemoval : false,
  selectHostFeature: () => false,
}));

vi.mock("@/contexts/toast-api-context", () => ({
  useToast: () => ({
    error: mocks.toastError,
  }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve: ((value: T) => void) | undefined;
  let reject: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  if (!resolve || !reject) throw new Error("Deferred callbacks were not initialized");
  return { promise, resolve, reject };
}

function providerEntry(provider: string, source: "builtin" | "custom"): ProviderEntry {
  return { provider, source, status: "ready", enabled: true };
}

const CLAUDE_ACCOUNT_PATCH: MutableDaemonConfigPatch = {
  providers: {
    "claude-work": {
      extends: "claude",
      label: "Claude Work",
      description: "Work login",
      env: { CLAUDE_CONFIG_DIR: "/example/claude-work" },
    },
  },
};

describe("useProviderConfigActions", () => {
  beforeEach(() => {
    mocks.config = { providers: {} };
    mocks.patchConfig.mockReset();
    mocks.patchConfig.mockResolvedValue(undefined);
    mocks.refresh.mockReset();
    mocks.refresh.mockResolvedValue(undefined);
    mocks.toastError.mockReset();
    mocks.providerRemoval = true;
  });

  afterEach(() => {
    cleanup();
  });

  it("writes the Claude account patch, refreshes the new provider, and tracks addingProviderId", async () => {
    const gate = createDeferred<void>();
    mocks.patchConfig.mockImplementation(() => gate.promise);
    const { result } = renderHook(() => useProviderConfigActions("server-1"));
    expect(result.current.addingProviderId).toBeNull();

    const started: { promise?: Promise<boolean> } = {};
    act(() => {
      started.promise = result.current.addAccount(CLAUDE_ACCOUNT_PATCH, "claude-work");
    });
    const addPromise = started.promise;
    if (!addPromise) throw new Error("Expected addAccount to start");

    expect(result.current.addingProviderId).toBe("claude-work");
    expect(mocks.patchConfig).toHaveBeenCalledOnce();
    expect(mocks.patchConfig).toHaveBeenCalledWith({
      providers: {
        "claude-work": {
          extends: "claude",
          label: "Claude Work",
          description: "Work login",
          env: { CLAUDE_CONFIG_DIR: "/example/claude-work" },
        },
      },
    });
    const sentEnv = mocks.patchConfig.mock.calls[0]?.[0]?.providers?.["claude-work"]?.env;
    expect(sentEnv).toEqual({ CLAUDE_CONFIG_DIR: "/example/claude-work" });
    expect(sentEnv).not.toHaveProperty("HOME");
    expect(mocks.refresh).not.toHaveBeenCalled();

    await act(async () => {
      gate.resolve();
      await expect(addPromise).resolves.toBe(true);
    });

    expect(mocks.patchConfig).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledWith(["claude-work"]);
    expect(result.current.addingProviderId).toBeNull();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("returns false for a concurrent addAccount while one is in flight without patching twice", async () => {
    const gate = createDeferred<void>();
    mocks.patchConfig.mockImplementationOnce(() => gate.promise);
    const { result } = renderHook(() => useProviderConfigActions("server-1"));

    const started: { promise?: Promise<boolean> } = {};
    act(() => {
      started.promise = result.current.addAccount(CLAUDE_ACCOUNT_PATCH, "claude-work");
    });
    const firstPromise = started.promise;
    if (!firstPromise) throw new Error("Expected first addAccount to start");
    expect(result.current.addingProviderId).toBe("claude-work");

    let concurrentResult: boolean | undefined;
    await act(async () => {
      concurrentResult = await result.current.addAccount(
        {
          providers: {
            "claude-personal": {
              extends: "claude",
              label: "Claude Personal",
              env: { CLAUDE_CONFIG_DIR: "/example/claude-personal" },
            },
          },
        },
        "claude-personal",
      );
    });

    expect(concurrentResult).toBe(false);
    expect(mocks.patchConfig).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(result.current.addingProviderId).toBe("claude-work");

    await act(async () => {
      gate.resolve();
      await expect(firstPromise).resolves.toBe(true);
    });

    expect(mocks.patchConfig).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledWith(["claude-work"]);
    expect(result.current.addingProviderId).toBeNull();
  });

  it("toasts, resolves false, and resets addingProviderId when patchConfig rejects", async () => {
    mocks.patchConfig.mockRejectedValue(new Error("config write failed"));
    const { result } = renderHook(() => useProviderConfigActions("server-1"));

    await act(async () => {
      await expect(result.current.addAccount(CLAUDE_ACCOUNT_PATCH, "claude-work")).resolves.toBe(
        false,
      );
    });

    expect(mocks.toastError).toHaveBeenCalledOnce();
    expect(mocks.toastError).toHaveBeenCalledWith("config write failed");
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(result.current.addingProviderId).toBeNull();
  });

  it("toasts, resolves false, and resets addingProviderId when refresh rejects", async () => {
    mocks.refresh.mockRejectedValue(new Error("snapshot refresh failed"));
    const { result } = renderHook(() => useProviderConfigActions("server-1"));

    await act(async () => {
      await expect(result.current.addAccount(CLAUDE_ACCOUNT_PATCH, "claude-work")).resolves.toBe(
        false,
      );
    });

    expect(mocks.patchConfig).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledWith(["claude-work"]);
    expect(mocks.toastError).toHaveBeenCalledOnce();
    expect(mocks.toastError).toHaveBeenCalledWith("snapshot refresh failed");
    expect(result.current.addingProviderId).toBeNull();
  });

  it("allows removing custom derived accounts only when providerRemoval is supported", () => {
    mocks.config = {
      providers: {
        "claude-work": { extends: "claude" },
        claude: { extends: "claude" },
      },
    };
    const { result, rerender } = renderHook(() => useProviderConfigActions("server-1"));

    expect(result.current.canRemove(providerEntry("claude-work", "custom"))).toBe(true);
    expect(result.current.canRemove(providerEntry("claude", "builtin"))).toBe(false);

    mocks.providerRemoval = false;
    rerender();
    expect(result.current.canRemove(providerEntry("claude-work", "custom"))).toBe(false);

    mocks.providerRemoval = true;
    mocks.config = { providers: { "claude-work": {} } };
    rerender();
    expect(result.current.canRemove(providerEntry("claude-work", "custom"))).toBe(false);
  });
});
