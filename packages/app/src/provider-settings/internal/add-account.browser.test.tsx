import React, { act, useCallback, useMemo, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { within } from "@testing-library/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { page } from "vitest/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderSnapshotEntry } from "@getpaseo/protocol/agent-types";
import type { MutableDaemonConfigPatch } from "@getpaseo/protocol/messages";
import type { AcpProviderCatalogItem } from "@/hooks/use-acp-provider-catalog";
import { CoreRegistriesProvider } from "@/core-actions/testing";
import { i18n as testI18n } from "@/i18n/i18next";
import { dispatchTopOverlayKeyDown } from "@/keyboard";
import { ViewportProvider } from "@/shell-layout/viewport-provider";
import {
  buildSignInCommand,
  type AccountBaseId,
  type AccountDirectoryEntry,
} from "./account-config";
import { AddAccountSheet } from "./add-account-sheet";
import { AddProviderSheet } from "./add-provider-sheet";
import { ProviderDetail, type ProviderDetailState } from "./provider-detail";
import { ProviderDetailSheet } from "./provider-detail-sheet";
import { useProviderConfigActions } from "./provider-config";

// Load real English translations so controls and hints render real copy.
void testI18n;

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

interface MockProviderConfig {
  extends?: string;
  label?: string;
  env?: Record<string, string>;
}

interface DirectorySuggestionsPayload {
  entries: AccountDirectoryEntry[];
}

const SERVER_ID = "server-add-account-browser";
const WINDOWS_HOME = "C:\\Users\\alex";
const POSIX_HOME = "/home/alex";
const SAFE_AREA = {
  frame: { x: 0, y: 0, width: 1280, height: 800 },
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
};

const AMP_CATALOG_ENTRY: AcpProviderCatalogItem = {
  id: "amp-acp",
  title: "Amp",
  description: "ACP wrapper for Amp",
  version: "0.7.0",
  iconSvg: null,
  installLink: "https://example.com/amp",
  command: ["amp-acp"],
};

const ADDED_CATALOG_ENTRY: AcpProviderCatalogItem = {
  id: "catalog-added-agent",
  title: "Already Added Agent",
  description: "An ACP agent that is already in config",
  version: "1.0.0",
  iconSvg: null,
  installLink: "https://example.com/added",
  command: ["added-agent"],
};

const mocks = vi.hoisted(() => {
  const getDirectorySuggestions = vi.fn<(args: unknown) => Promise<DirectorySuggestionsPayload>>();
  return {
    config: { providers: {} as Record<string, MockProviderConfig> },
    snapshotEntries: [] as ProviderSnapshotEntry[],
    patchConfig: vi.fn<(patch: MutableDaemonConfigPatch) => Promise<unknown>>(),
    refresh: vi.fn<(providers?: string[]) => Promise<void>>(),
    refetchIfStale: vi.fn(),
    refreshInstallation: vi.fn<() => void>(),
    catalogEntries: [] as AcpProviderCatalogItem[],
    refetchCatalog: vi.fn<() => Promise<AcpProviderCatalogItem[]>>(),
    toast: {
      copied: vi.fn<(label?: string) => void>(),
      error: vi.fn<(message: string) => void>(),
      show: vi.fn(),
    },
    getDirectorySuggestions,
    hostClient: { getDirectorySuggestions },
    providerRemoval: true,
    openProviderSettings: vi.fn<(serverId: string, providerId: string) => void>(),
    copyToClipboard: vi.fn<(text: string) => Promise<void>>(),
  };
});

vi.mock("@/utils/copy-to-clipboard", () => ({
  copyToClipboard: mocks.copyToClipboard,
}));

vi.mock("@/hooks/use-daemon-config", () => ({
  useDaemonConfig: () => ({
    config: mocks.config,
    patchConfig: mocks.patchConfig,
    isLoading: false,
  }),
}));

vi.mock("@/hooks/use-providers-snapshot", () => ({
  useProvidersSnapshot: () => ({
    entries: mocks.snapshotEntries,
    refresh: mocks.refresh,
    isLoading: false,
    isFetching: false,
    isRefreshing: false,
    error: null,
    supportsSnapshot: true,
    refetchIfStale: mocks.refetchIfStale,
  }),
}));

vi.mock("@/hooks/use-acp-provider-catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-acp-provider-catalog")>();
  return {
    ...actual,
    useAcpProviderCatalog: () => ({
      entries: mocks.catalogEntries,
      loading: false,
      error: null,
      refetch: mocks.refetchCatalog,
    }),
  };
});

vi.mock("@/contexts/toast-api-context", () => ({
  useToast: () => mocks.toast,
  useOptionalToast: () => mocks.toast,
  ToastApiProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@/runtime/host-runtime", () => {
  const store = {
    getHosts: () => [],
    getSnapshot: () => null,
    subscribeAll: () => () => {},
  };
  return {
    isHostRuntimeConnected: () => false,
    isHostRuntimeDirectoryLoading: () => false,
    buildRoutedProbeClientConfig: async () => ({}),
    HostRuntimeController: class {
      readonly isMock = true;
    },
    readInitialDaemonConnectionHint: () => null,
    hasConfiguredLocalDaemonOverride: () => false,
    HostRuntimeStore: class {
      readonly isMock = true;
    },
    getHostRuntimeStore: () => store,
    getHostRuntimeConnectionStatusSince: () => null,
    HostRuntimeStoreProvider: ({ children }: { children: ReactNode }) => children,
    useHostRuntimeStore: () => store,
    useHostRuntimeSnapshot: () => null,
    useHostRuntimeClient: () => mocks.hostClient,
    useHostRuntimeIsConnected: () => true,
    useHostRuntimeConnectionStatus: () => "online",
    useHostRuntimeConnectionStatuses: (serverIds: readonly string[]) =>
      new Map(serverIds.map((serverId) => [serverId, "online"] as const)),
    useHostsOnFirstConnection: () => new Set<string>(),
    useHostRuntimeLastError: () => null,
    useHostRuntimeHelloRejection: () => null,
    useHostRuntimeAgentDirectoryStatus: () => "ready",
    useHostRuntimeIsDirectoryLoading: () => false,
    useHosts: () => [],
    useHostRegistryStatus: () => "ready",
    useHostRegistryLoaded: () => true,
    useHostConfirmation: () => ({}),
    useHostMutations: () => ({}),
  };
});

vi.mock("@/runtime/host-features", () => {
  interface MockServerInfo {
    features?: Record<string, boolean>;
  }
  interface MockFeatureState {
    sessions: Record<string, { serverInfo?: MockServerInfo | null } | undefined>;
  }
  const hostSupportsFeature = (
    serverInfo: MockServerInfo | null | undefined,
    feature: string,
  ): boolean => serverInfo?.features?.[feature] === true;
  const selectHostFeature = (state: MockFeatureState, serverId: string, feature: string): boolean =>
    feature === "providerRemoval"
      ? mocks.providerRemoval
      : hostSupportsFeature(state.sessions[serverId]?.serverInfo, feature);
  return {
    hostSupportsFeature,
    selectHostFeature,
    useHostFeature: (_serverId: string | null | undefined, feature: string) =>
      feature === "providerRemoval" ? mocks.providerRemoval : false,
    useHostFeatureAvailability: () => null,
    useHostFeatureMap: (serverIds: readonly string[]) =>
      new Map(serverIds.map((serverId) => [serverId, false] as const)),
    useHostFeatureAvailabilityMap: (serverIds: readonly string[]) =>
      new Map(serverIds.map((serverId) => [serverId, null] as const)),
    onOnlineHostFeaturesChange: () => () => {},
  };
});

vi.mock("@/navigation/settings-navigation", () => ({
  openProviderSettings: mocks.openProviderSettings,
}));

vi.mock("./provider-glyph", () => ({
  ProviderGlyph: () => null,
}));

vi.mock("@/components/provider-installation", () => ({
  useProviderInstallation: () => ({
    state: { status: "unsupported" },
    updates: { status: "hidden" },
    action: undefined,
    refresh: mocks.refreshInstallation,
    refreshing: false,
  }),
}));

vi.mock("./provider-models", () => ({
  ProviderModels: () => null,
}));

vi.mock("./diagnostic-sheet", () => ({
  DiagnosticSheet: () => null,
}));

interface MountedSurface {
  root: Root;
  container: HTMLDivElement;
  queryClient: QueryClient;
}

const mounted: MountedSurface[] = [];

function wrapProviders(children: ReactNode, queryClient: QueryClient): ReactNode {
  return (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={testI18n}>
        <SafeAreaProvider initialMetrics={SAFE_AREA}>
          <ViewportProvider>
            <CoreRegistriesProvider>{children}</CoreRegistriesProvider>
          </ViewportProvider>
        </SafeAreaProvider>
      </I18nextProvider>
    </QueryClientProvider>
  );
}

function mount(node: ReactNode): MountedSurface & { rerender: (next: ReactNode) => void } {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(wrapProviders(node, queryClient));
  });
  const entry: MountedSurface = { root, container, queryClient };
  mounted.push(entry);
  return {
    ...entry,
    rerender: (next: ReactNode) => {
      act(() => {
        root.render(wrapProviders(next, queryClient));
      });
    },
  };
}

function queryTestId(testID: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
}

function byTestId(testID: string): HTMLElement {
  const found = queryTestId(testID);
  if (!found) throw new Error(`Expected element [data-testid="${testID}"]`);
  return found;
}

function inputByTestId(testID: string): HTMLInputElement {
  const found = byTestId(testID);
  if (!(found instanceof HTMLInputElement)) {
    throw new Error(`Expected <input> for ${testID}`);
  }
  return found;
}

function pressElement(target: Element): void {
  if (!(target instanceof HTMLElement)) throw new Error("Expected HTMLElement to press");
  act(() => {
    target.click();
  });
}

async function settle(): Promise<void> {
  for (let frame = 0; frame < 3; frame++) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function pressAndSettle(testID: string): Promise<void> {
  pressElement(byTestId(testID));
  await settle();
}

function typeText(testID: string, value: string): void {
  const target = byTestId(testID);
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
    throw new Error(`Expected text input for ${testID}`);
  }
  const proto =
    target instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (!setter) throw new Error("Expected native value setter");
  act(() => {
    setter.call(target, value);
    target.dispatchEvent(new InputEvent("input", { bubbles: true, data: value }));
  });
}

function pressDetailRow(testID: string): void {
  pressElement(within(byTestId(testID)).getByRole("button"));
}

function expectSelected(testID: string, selected: boolean): void {
  expect(byTestId(testID).getAttribute("aria-selected")).toBe(String(selected));
}

function expectSaveEnabled(enabled: boolean): void {
  const ariaDisabled = byTestId("add-account-save").getAttribute("aria-disabled");
  if (enabled) {
    expect(ariaDisabled).not.toBe("true");
  } else {
    expect(ariaDisabled).toBe("true");
  }
}

function homeChildDirectories(homeRoot: string): AccountDirectoryEntry[] {
  const separator = homeRoot.includes("\\") ? "\\" : "/";
  return [
    { path: `${homeRoot}${separator}.claude`, kind: "directory" },
    { path: `${homeRoot}${separator}Documents`, kind: "directory" },
  ];
}

function snapshotEntry(overrides: Partial<ProviderSnapshotEntry> = {}): ProviderSnapshotEntry {
  return {
    provider: "claude",
    label: "Claude",
    status: "ready",
    enabled: true,
    source: "builtin",
    modes: [],
    models: [],
    ...overrides,
  };
}

interface RealActionsDetailProps {
  entry: ProviderSnapshotEntry;
  onOpenProvider: (providerId: string) => void;
}

function RealActionsDetail({ entry, onOpenProvider }: RealActionsDetailProps) {
  const { canRemove, remove, removing } = useProviderConfigActions(SERVER_ID);
  const label = entry.label ?? entry.provider;
  const handleRemove = useCallback(() => {
    void remove(entry, label);
  }, [entry, label, remove]);
  const detail = useMemo<ProviderDetailState>(
    () => ({
      provider: entry.provider,
      label,
      presence: { kind: "found", entry },
      canRemove,
      removing: removing?.provider === entry.provider,
      remove: handleRemove,
    }),
    [canRemove, entry, handleRemove, label, removing],
  );
  return <ProviderDetail serverId={SERVER_ID} detail={detail} onOpenProvider={onOpenProvider} />;
}

function mountAddProviderSheet() {
  const onClose = vi.fn<() => void>();
  const onAdded = vi.fn<(providerId: string) => void>();
  const surface = mount(
    <AddProviderSheet serverId={SERVER_ID} visible onClose={onClose} onAdded={onAdded} />,
  );
  return { ...surface, onClose, onAdded };
}

function mountStandaloneAddAccountSheet(initialBase: AccountBaseId = "claude") {
  const onClose = vi.fn<() => void>();
  const onOpenAccount = vi.fn<(providerId: string) => void>();
  const surface = mount(
    <AddAccountSheet
      serverId={SERVER_ID}
      visible
      initialBase={initialBase}
      onClose={onClose}
      onOpenAccount={onOpenAccount}
    />,
  );
  return { ...surface, onClose, onOpenAccount };
}

function mountDetailSheet() {
  const onClose = vi.fn<() => void>();
  const surface = mount(
    <ProviderDetailSheet serverId={SERVER_ID} provider="claude" visible onClose={onClose} />,
  );
  return { ...surface, onClose };
}

beforeEach(async () => {
  await page.viewport(1280, 800);
  vi.stubGlobal("React", React);
  mocks.config.providers = {};
  mocks.snapshotEntries = [];
  mocks.catalogEntries = [AMP_CATALOG_ENTRY, ADDED_CATALOG_ENTRY];
  mocks.providerRemoval = true;

  mocks.patchConfig.mockReset();
  mocks.patchConfig.mockResolvedValue({});
  mocks.refresh.mockReset();
  mocks.refresh.mockResolvedValue(undefined);
  mocks.refetchIfStale.mockReset();
  mocks.refreshInstallation.mockReset();
  mocks.refetchCatalog.mockReset();
  mocks.refetchCatalog.mockResolvedValue([AMP_CATALOG_ENTRY]);
  mocks.toast.copied.mockReset();
  mocks.toast.error.mockReset();
  mocks.toast.show.mockReset();
  mocks.openProviderSettings.mockReset();
  mocks.copyToClipboard.mockReset();
  mocks.copyToClipboard.mockResolvedValue(undefined);
  mocks.getDirectorySuggestions.mockReset();
  mocks.getDirectorySuggestions.mockImplementation(async () => ({
    entries: homeChildDirectories(WINDOWS_HOME),
  }));
});

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
    entry.queryClient.clear();
  }
  document.getElementById("overlay-root")?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AddProviderSheet account catalog and step navigation (AC1/AC2)", () => {
  it("renders add-account-section with Claude/Codex/OpenCode rows alongside unadded Catalog rows", () => {
    mocks.snapshotEntries = [
      snapshotEntry({
        provider: "catalog-added-agent",
        label: "Already Added Agent",
        source: "custom",
      }),
    ];
    const { onClose } = mountAddProviderSheet();

    const sheet = byTestId("add-provider-sheet");
    expect(within(sheet).getByRole("dialog")).toBeTruthy();
    const section = byTestId("add-account-section");
    expect(section.textContent).toContain("Add account");
    expect(section.contains(byTestId("add-account-base-claude"))).toBe(true);
    expect(section.contains(byTestId("add-account-base-codex"))).toBe(true);
    expect(section.contains(byTestId("add-account-base-opencode"))).toBe(true);
    expect(section.textContent).toContain("Claude account");
    expect(section.textContent).toContain("Codex account");
    expect(section.textContent).toContain("OpenCode account");

    expect(byTestId("add-provider-sheet").textContent).toContain("Catalog");
    expect(byTestId("provider-catalog-row-amp-acp")).toBeTruthy();
    expect(byTestId("install-provider-amp-acp")).toBeTruthy();
    expect(queryTestId("provider-catalog-row-catalog-added-agent")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("swaps to codex form on add-account-open-codex, and back button and Escape preserve search", () => {
    const { onClose } = mountAddProviderSheet();

    typeText("provider-catalog-search", "Codex");
    expect(queryTestId("add-account-base-codex")).not.toBeNull();
    expect(queryTestId("add-account-base-claude")).toBeNull();

    pressElement(byTestId("add-account-open-codex"));

    expect(queryTestId("add-account-section")).toBeNull();
    expect(queryTestId("provider-catalog-search")).toBeNull();
    const basePicker = byTestId("add-account-base-picker");
    expect(basePicker.querySelectorAll('[data-testid^="add-account-base-option-"]')).toHaveLength(
      3,
    );
    expect(within(basePicker).getAllByRole("button")).toHaveLength(3);
    expectSelected("add-account-base-option-codex", true);
    expectSelected("add-account-base-option-claude", false);
    expectSelected("add-account-base-option-opencode", false);
    expect(byTestId("add-account-label-input")).toBeTruthy();

    pressElement(byTestId("sheet-header-back"));
    expect(queryTestId("add-account-section")).not.toBeNull();
    expect(inputByTestId("provider-catalog-search").value).toBe("Codex");
    expect(onClose).not.toHaveBeenCalled();

    pressElement(byTestId("add-account-open-codex"));
    expectSelected("add-account-base-option-codex", true);
    let escapeHandled = false;
    act(() => {
      escapeHandled = dispatchTopOverlayKeyDown(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(escapeHandled).toBe(true);

    expect(queryTestId("add-account-base-picker")).toBeNull();
    expect(queryTestId("add-account-section")).not.toBeNull();
    expect(inputByTestId("provider-catalog-search").value).toBe("Codex");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("filters account rows on Claude search and shows one combined hint for nonsense search", () => {
    mountAddProviderSheet();

    typeText("provider-catalog-search", "Claude");
    expect(byTestId("add-account-section")).toBeTruthy();
    expect(queryTestId("add-account-base-claude")).not.toBeNull();
    expect(queryTestId("add-account-base-codex")).toBeNull();
    expect(queryTestId("add-account-base-opencode")).toBeNull();
    expect(queryTestId("provider-catalog-row-amp-acp")).toBeNull();
    expect(queryTestId("add-provider-empty")).toBeNull();

    typeText("provider-catalog-search", "qqqzzzjjj999");
    expect(document.querySelectorAll('[data-testid="add-provider-empty"]')).toHaveLength(1);
    expect(byTestId("add-provider-empty").textContent).toContain(
      "No matching accounts or providers to add.",
    );
    expect(queryTestId("add-account-section")).toBeNull();
    expect(queryTestId("provider-catalog-row-amp-acp")).toBeNull();
  });

  it("keeps ACP catalog install-provider Add unchanged", async () => {
    const { onAdded, onClose } = mountAddProviderSheet();

    await pressAndSettle("install-provider-amp-acp");

    expect(mocks.patchConfig).toHaveBeenCalledTimes(1);
    expect(mocks.patchConfig).toHaveBeenCalledWith({
      providers: {
        "amp-acp": {
          extends: "acp",
          label: "Amp",
          description: "ACP wrapper for Amp",
          command: ["amp-acp"],
          env: {},
        },
      },
    });
    expect(mocks.refresh).toHaveBeenCalledWith(["amp-acp"]);
    expect(onAdded).toHaveBeenCalledTimes(1);
    expect(onAdded).toHaveBeenCalledWith("amp-acp");
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("ProviderDetail Accounts section (AC1/AC14/AC15)", () => {
  it("shows base-accounts-section with derived row and Add row, and derived row opens claude2", () => {
    mocks.config.providers = { claude2: { extends: "claude", label: "Claude Two" } };
    mocks.snapshotEntries = [
      snapshotEntry({ provider: "claude" }),
      snapshotEntry({ provider: "claude2", label: "Claude Two", source: "custom" }),
    ];
    const onOpenProvider = vi.fn<(providerId: string) => void>();
    mount(
      <RealActionsDetail
        entry={snapshotEntry({ provider: "claude" })}
        onOpenProvider={onOpenProvider}
      />,
    );

    const section = byTestId("base-accounts-section");
    expect(section.textContent).toContain("Accounts");
    expect(section.contains(byTestId("derived-account-row-claude2"))).toBe(true);
    expect(section.contains(byTestId("provider-detail-add-account"))).toBe(true);
    expect(byTestId("derived-account-row-claude2").textContent).toContain("Claude Two");

    pressDetailRow("derived-account-row-claude2");
    expect(onOpenProvider).toHaveBeenCalledTimes(1);
    expect(onOpenProvider).toHaveBeenCalledWith("claude2");
  });

  it("opens standalone AddAccountSheet with claude preselected when provider-detail-add-account is clicked", () => {
    mocks.snapshotEntries = [snapshotEntry({ provider: "claude" })];
    const onOpenProvider = vi.fn<(providerId: string) => void>();
    const { container } = mount(
      <RealActionsDetail
        entry={snapshotEntry({ provider: "claude" })}
        onOpenProvider={onOpenProvider}
      />,
    );

    expect(queryTestId("add-account-sheet")).toBeNull();
    pressElement(byTestId("provider-detail-add-account"));

    const standaloneSheet = byTestId("add-account-sheet");
    expect(container.contains(standaloneSheet)).toBe(false);
    expect(within(standaloneSheet).getByRole("dialog")).toBeTruthy();
    expectSelected("add-account-base-option-claude", true);
    expectSelected("add-account-base-option-codex", false);
    expectSelected("add-account-base-option-opencode", false);
    expect(inputByTestId("add-account-id-input").value).toBe("");

    pressElement(byTestId("add-account-cancel"));
    expect(onOpenProvider).not.toHaveBeenCalled();
  });

  it("hides base-accounts-section on derived claude-work and keeps Remove rendered when canRemove is true", () => {
    mocks.config.providers = {
      "claude-work": { extends: "claude", label: "Claude Work" },
    };
    const derivedEntry = snapshotEntry({
      provider: "claude-work",
      label: "Claude Work",
      source: "custom",
    });
    mocks.snapshotEntries = [snapshotEntry({ provider: "claude" }), derivedEntry];
    const onOpenProvider = vi.fn<(providerId: string) => void>();
    const { rerender } = mount(
      <RealActionsDetail entry={derivedEntry} onOpenProvider={onOpenProvider} />,
    );

    expect(queryTestId("base-accounts-section")).toBeNull();
    expect(queryTestId("provider-detail-add-account")).toBeNull();
    const removeButton = byTestId("provider-remove");
    expect(removeButton.textContent).toContain("Remove");
    expect(removeButton.getAttribute("aria-disabled")).not.toBe("true");

    mocks.providerRemoval = false;
    rerender(<RealActionsDetail entry={derivedEntry} onOpenProvider={onOpenProvider} />);
    expect(queryTestId("provider-remove")).toBeNull();
  });

  it("ProviderDetailSheet closes itself and opens derived provider settings on row press", () => {
    mocks.config.providers = {
      "claude-work": { extends: "claude", label: "Claude Work" },
    };
    mocks.snapshotEntries = [
      snapshotEntry({ provider: "claude" }),
      snapshotEntry({ provider: "claude-work", label: "Claude Work", source: "custom" }),
    ];
    const { onClose } = mountDetailSheet();

    expect(byTestId("base-accounts-section")).toBeTruthy();
    pressDetailRow("derived-account-row-claude-work");

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.openProviderSettings).toHaveBeenCalledTimes(1);
    expect(mocks.openProviderSettings).toHaveBeenCalledWith(SERVER_ID, "claude-work");
  });
});

describe("AddAccount form validation and home folder hint (AC3/AC4/AC5/AC6)", () => {
  it("auto-fills claude-work ID and absolute <home>/.claude-work folder when label is Claude Work", async () => {
    mountStandaloneAddAccountSheet("claude");
    await settle();

    expect(inputByTestId("add-account-config-dir-input").value).toBe(
      `${WINDOWS_HOME}\\.claude-account`,
    );

    typeText("add-account-label-input", "Claude Work");

    expect(inputByTestId("add-account-id-input").value).toBe("claude-work");
    expect(inputByTestId("add-account-config-dir-input").value).toBe(
      `${WINDOWS_HOME}\\.claude-work`,
    );
    expect(queryTestId("add-account-id-error")).toBeNull();
    expect(queryTestId("add-account-config-dir-error")).toBeNull();
    expectSaveEnabled(true);

    const envPreview = byTestId("add-account-env-preview").textContent ?? "";
    expect(envPreview).toContain('extends: "claude"');
    expect(envPreview).toContain(`CLAUDE_CONFIG_DIR = ${WINDOWS_HOME}\\.claude-work`);
    expect(envPreview).not.toContain("HOME =");
    expect(mocks.getDirectorySuggestions).toHaveBeenCalledWith({
      query: "~/",
      includeDirectories: true,
      includeFiles: false,
      limit: 50,
    });
  });

  it("shows role=alert inline error and disables Save for invalid ID Claude_2", async () => {
    mountStandaloneAddAccountSheet("claude");
    await settle();
    typeText("add-account-label-input", "Claude Work");
    expectSaveEnabled(true);

    typeText("add-account-id-input", "Claude_2");

    expect(inputByTestId("add-account-id-input").value).toBe("Claude_2");
    const idError = byTestId("add-account-id-error");
    expect(idError.getAttribute("role")).toBe("alert");
    expect(idError.textContent).toContain("Invalid ID");
    expectSaveEnabled(false);

    pressElement(byTestId("add-account-save"));
    await settle();
    expect(mocks.patchConfig).not.toHaveBeenCalled();
  });

  it("shows in-use error and disables Save for existing claude2 and built-in claude", async () => {
    mocks.config.providers = { claude2: { extends: "claude", label: "Claude Two" } };
    mocks.snapshotEntries = [
      snapshotEntry({ provider: "claude2", label: "Claude Two", source: "custom" }),
      snapshotEntry({ provider: "claude-snap", label: "Snapshot Account", source: "custom" }),
    ];
    mountStandaloneAddAccountSheet("claude");
    await settle();
    typeText("add-account-label-input", "Claude Work");
    expectSaveEnabled(true);

    typeText("add-account-id-input", "claude2");
    let idError = byTestId("add-account-id-error");
    expect(idError.getAttribute("role")).toBe("alert");
    expect(idError.textContent).toContain('"claude2" is already a provider ID.');
    expect(queryTestId("add-account-config-dir-error")).toBeNull();
    expectSaveEnabled(false);

    typeText("add-account-id-input", "claude");
    idError = byTestId("add-account-id-error");
    expect(idError.getAttribute("role")).toBe("alert");
    expect(idError.textContent).toContain('"claude" is already a provider ID.');
    expectSaveEnabled(false);

    typeText("add-account-id-input", "claude-snap");
    idError = byTestId("add-account-id-error");
    expect(idError.textContent).toContain('"claude-snap" is already a provider ID.');
    expectSaveEnabled(false);
  });

  it("disables Save when folder is cleared or non-absolute and re-enables once absolute", async () => {
    mountStandaloneAddAccountSheet("claude");
    await settle();
    typeText("add-account-label-input", "Claude Work");
    expectSaveEnabled(true);

    typeText("add-account-config-dir-input", "");
    let folderError = byTestId("add-account-config-dir-error");
    expect(folderError.getAttribute("role")).toBe("alert");
    expect(folderError.textContent).toContain("Enter an isolated config folder path.");
    expectSaveEnabled(false);

    typeText("add-account-config-dir-input", "~/claude-work");
    folderError = byTestId("add-account-config-dir-error");
    expect(folderError.getAttribute("role")).toBe("alert");
    expect(folderError.textContent).toContain("The daemon does not expand ~ in provider env.");
    expectSaveEnabled(false);

    typeText("add-account-config-dir-input", `${WINDOWS_HOME}\\custom-claude`);
    expect(queryTestId("add-account-config-dir-error")).toBeNull();
    expectSaveEnabled(true);
  });

  it("keeps unresolved ~ placeholder non-savable when home directory suggestions are empty", async () => {
    mocks.getDirectorySuggestions.mockResolvedValue({ entries: [] });
    mountStandaloneAddAccountSheet("claude");
    await settle();

    expect(inputByTestId("add-account-config-dir-input").value).toBe("~/.claude-account");
    typeText("add-account-label-input", "Claude Work");

    expect(inputByTestId("add-account-config-dir-input").value).toBe("~/.claude-work");
    const folderError = byTestId("add-account-config-dir-error");
    expect(folderError.getAttribute("role")).toBe("alert");
    expect(folderError.textContent).toContain("The daemon does not expand ~ in provider env.");
    expectSaveEnabled(false);

    pressElement(byTestId("add-account-save"));
    await settle();
    expect(mocks.patchConfig).not.toHaveBeenCalled();
  });
});

describe("AddAccount save and post-save sign-in (AC7/AC10/AC13)", () => {
  it("patches only claude-work CLAUDE_CONFIG_DIR, shows Account added with PowerShell command, shell switching, copy toasts, and Open account", async () => {
    mocks.config.providers = {
      claude2: { extends: "claude", label: "Claude Two" },
      claude3: { extends: "claude", label: "Claude Three" },
    };
    mocks.snapshotEntries = [
      snapshotEntry({ provider: "claude" }),
      snapshotEntry({ provider: "claude2", label: "Claude Two", source: "custom" }),
      snapshotEntry({ provider: "claude3", label: "Claude Three", source: "custom" }),
    ];
    const { onAdded, onClose } = mountAddProviderSheet();

    pressElement(byTestId("add-account-open-claude"));
    await settle();
    typeText("add-account-label-input", "Claude Work");
    expect(inputByTestId("add-account-id-input").value).toBe("claude-work");
    expect(inputByTestId("add-account-config-dir-input").value).toBe(
      `${WINDOWS_HOME}\\.claude-work`,
    );
    expectSaveEnabled(true);

    await pressAndSettle("add-account-save");

    expect(mocks.patchConfig).toHaveBeenCalledTimes(1);
    expect(mocks.patchConfig).toHaveBeenCalledWith({
      providers: {
        "claude-work": {
          extends: "claude",
          label: "Claude Work",
          env: { CLAUDE_CONFIG_DIR: `${WINDOWS_HOME}\\.claude-work` },
        },
      },
    });
    const patch = mocks.patchConfig.mock.calls[0]?.[0];
    expect(Object.keys(patch?.providers ?? {})).toEqual(["claude-work"]);
    expect(patch?.providers?.claude2).toBeUndefined();
    expect(patch?.providers?.claude3).toBeUndefined();
    expect(Object.keys(patch?.providers?.["claude-work"]?.env ?? {})).toEqual([
      "CLAUDE_CONFIG_DIR",
    ]);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledWith(["claude-work"]);

    expect(byTestId("add-provider-sheet").textContent).toContain("Account added");
    const alert = byTestId("add-account-ready-alert");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain('"Claude Work" (claude-work) is ready.');
    expect(alert.textContent).toContain("no daemon restart needed");

    const env = { CLAUDE_CONFIG_DIR: `${WINDOWS_HOME}\\.claude-work` };
    expectSelected("sign-in-shell-powershell", true);
    expectSelected("sign-in-shell-posix", false);
    expect(byTestId("sign-in-command").textContent).toBe(
      `$env:CLAUDE_CONFIG_DIR = "${WINDOWS_HOME}\\.claude-work"; claude`,
    );
    expect(byTestId("sign-in-command").textContent).toBe(
      buildSignInCommand("claude", env, "powershell"),
    );

    pressElement(byTestId("sign-in-shell-posix"));
    expectSelected("sign-in-shell-posix", true);
    expectSelected("sign-in-shell-powershell", false);
    const posixCommand = `CLAUDE_CONFIG_DIR="${WINDOWS_HOME.replace(/\\/g, "\\\\")}\\\\.claude-work" claude`;
    expect(byTestId("sign-in-command").textContent).toBe(posixCommand);
    expect(byTestId("sign-in-command").textContent).toBe(
      buildSignInCommand("claude", env, "posix"),
    );

    const displayedCommand = byTestId("sign-in-command").textContent ?? "";
    await pressAndSettle("sign-in-copy-command");
    expect(mocks.copyToClipboard).toHaveBeenCalledTimes(1);
    expect(mocks.copyToClipboard).toHaveBeenCalledWith(displayedCommand);
    expect(mocks.toast.copied).toHaveBeenCalledTimes(1);
    expect(mocks.toast.error).not.toHaveBeenCalled();

    mocks.copyToClipboard.mockRejectedValueOnce(new Error("Clipboard permission denied"));
    await pressAndSettle("sign-in-copy-command");
    expect(mocks.copyToClipboard).toHaveBeenCalledTimes(2);
    expect(mocks.copyToClipboard).toHaveBeenLastCalledWith(displayedCommand);
    expect(mocks.toast.copied).toHaveBeenCalledTimes(1);
    expect(mocks.toast.error).toHaveBeenCalledTimes(1);
    expect(mocks.toast.error).toHaveBeenCalledWith("Unable to copy");

    const view = within(document.body);
    expect(view.queryByRole("button", { name: /open sign-in terminal/i })).toBeNull();
    expect(document.body.textContent ?? "").not.toContain("Open sign-in terminal");

    pressElement(byTestId("add-account-open"));
    expect(onAdded).toHaveBeenCalledTimes(1);
    expect(onAdded).toHaveBeenCalledWith("claude-work");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("defaults sign-in shell to POSIX for POSIX home folders and switches to PowerShell", async () => {
    mocks.getDirectorySuggestions.mockResolvedValue({
      entries: homeChildDirectories(POSIX_HOME),
    });
    mountStandaloneAddAccountSheet("claude");
    await settle();
    typeText("add-account-label-input", "Claude Work");
    expect(inputByTestId("add-account-config-dir-input").value).toBe(`${POSIX_HOME}/.claude-work`);

    await pressAndSettle("add-account-save");

    expectSelected("sign-in-shell-posix", true);
    expectSelected("sign-in-shell-powershell", false);
    expect(byTestId("sign-in-command").textContent).toBe(
      `CLAUDE_CONFIG_DIR="${POSIX_HOME}/.claude-work" claude`,
    );

    pressElement(byTestId("sign-in-shell-powershell"));
    expectSelected("sign-in-shell-powershell", true);
    expect(byTestId("sign-in-command").textContent).toBe(
      `$env:CLAUDE_CONFIG_DIR = "${POSIX_HOME}/.claude-work"; claude`,
    );
  });

  it("stays on form with toast.error when patchConfig rejects through real useProviderConfigActions", async () => {
    mocks.patchConfig.mockRejectedValueOnce(new Error("Daemon config write failed"));
    mountStandaloneAddAccountSheet("claude");
    await settle();
    typeText("add-account-label-input", "Claude Work");
    expectSaveEnabled(true);

    await pressAndSettle("add-account-save");

    expect(mocks.patchConfig).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalledTimes(1);
    expect(mocks.toast.error).toHaveBeenCalledWith("Daemon config write failed");
    expect(queryTestId("add-account-ready-alert")).toBeNull();
    expect(byTestId("add-account-save")).toBeTruthy();
    expectSaveEnabled(true);
  });
});
