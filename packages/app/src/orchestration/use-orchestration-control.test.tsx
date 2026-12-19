// @vitest-environment jsdom

import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { OrchestrationPreset } from "@getpaseo/protocol/messages";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useDraftOrchestrationControl,
  useLiveOrchestrationControl,
} from "./use-orchestration-control";

const presets: OrchestrationPreset[] = [
  {
    id: "leveled",
    name: "Leveled",
    orchestrator: { provider: "claude", model: "opus", thinkingOptionId: "high" },
    members: [],
  },
  {
    id: "plain",
    name: "Plain",
    orchestrator: { provider: "codex", model: "sol" },
    members: [],
  },
];

vi.mock("@/runtime/host-features", () => ({ useHostFeature: () => true }));
vi.mock("@/hooks/use-daemon-config", () => ({
  useDaemonConfig: () => ({
    config: { orchestration: { enabled: true, presets } },
    patchConfig: vi.fn(),
  }),
}));

afterEach(cleanup);

describe("orchestration preset selection", () => {
  it("passes the saved thinking level for draft presets, and none when unset", () => {
    const selectProviderAndModel = vi.fn();
    const { result } = renderHook(() =>
      useDraftOrchestrationControl({ serverId: "s", draftId: "d", selectProviderAndModel }),
    );

    result.current?.onSelectPreset("leveled");
    expect(selectProviderAndModel).toHaveBeenLastCalledWith("claude", "opus", "high");

    result.current?.onSelectPreset("plain");
    expect(selectProviderAndModel).toHaveBeenLastCalledWith("codex", "sol", undefined);
  });

  it("passes the saved thinking level for live presets, and none when unset", async () => {
    const selectProviderAndModel = vi.fn();
    const client = { updateAgent: vi.fn().mockResolvedValue(undefined) };
    const { result } = renderHook(() =>
      useLiveOrchestrationControl({
        serverId: "s",
        agentId: "a",
        client: client as unknown as DaemonClient,
        labels: undefined,
        selectProviderAndModel,
        onError: vi.fn(),
      }),
    );

    result.current?.onSelectPreset("leveled");
    await waitFor(() =>
      expect(selectProviderAndModel).toHaveBeenLastCalledWith("claude", "opus", "high"),
    );

    result.current?.onSelectPreset("plain");
    await waitFor(() =>
      expect(selectProviderAndModel).toHaveBeenLastCalledWith("codex", "sol", undefined),
    );
  });
});
