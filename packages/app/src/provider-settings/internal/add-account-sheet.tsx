import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import {
  AdaptiveModalSheet,
  SheetFooter,
  type SheetHeader,
} from "@/components/adaptive-modal-sheet";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormTextInput } from "@/components/ui/form-field";
import { SegmentedControl, type SegmentedControlOption } from "@/components/ui/segmented-control";
import { useToast } from "@/contexts/toast-api-context";
import { useFetchQuery } from "@/data/query";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { openProviderSettings } from "@/navigation/settings-navigation";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { copyToClipboard } from "@/utils/copy-to-clipboard";
import {
  buildAccountConfigPatch,
  buildAccountEnv,
  buildSignInCommand,
  deriveHomeHintFromDirectoryEntries,
  openAccountForm,
  type AccountBaseId,
  type AccountFormModel,
  type AccountFormState,
} from "./account-config";
import { useProviderConfigActions } from "./provider-config";
import { OVERLAY_SHEET_FRAME } from "./sheet-frame";

type ShellKind = "powershell" | "posix";

interface SavedAccount {
  base: AccountBaseId;
  id: string;
  label: string;
  configDir: string;
  env: Record<string, string>;
}

export interface AddAccountFlowBodyProps {
  serverId: string;
  initialBase: AccountBaseId;
  onCancel: () => void;
  onDone: () => void;
  onOpenAccount: (providerId: string) => void;
  onSavedChange?: (saved: boolean) => void;
}

export interface AddAccountSheetProps {
  serverId: string;
  visible: boolean;
  initialBase: AccountBaseId;
  onClose: () => void;
  onOpenAccount?: (providerId: string) => void;
}

function isWindowsStylePath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\") || path.includes("\\");
}

function defaultShellForPath(path: string): ShellKind {
  return isWindowsStylePath(path) ? "powershell" : "posix";
}

/** Shared form + post-save body hosted inside an AdaptiveModalSheet by AddAccountSheet or AddProviderSheet. */
export function AddAccountFlowBody({
  serverId,
  initialBase,
  onCancel,
  onDone,
  onOpenAccount,
  onSavedChange,
}: AddAccountFlowBodyProps) {
  const [model] = useState(() => openAccountForm({ base: initialBase }));
  const state = useSyncExternalStore(model.subscribe, model.getState);
  const { config } = useDaemonConfig(serverId);
  const { entries } = useProvidersSnapshot(serverId);
  const { addAccount, addingProviderId } = useProviderConfigActions(serverId);

  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const homeQuery = useFetchQuery({
    queryKey: ["account-home-hint", serverId],
    queryFn: async () => {
      if (!client) {
        return [];
      }
      const payload = await client.getDirectorySuggestions({
        query: "~/",
        includeDirectories: true,
        includeFiles: false,
        limit: 50,
      });
      return payload.entries ?? [];
    },
    enabled: Boolean(client && isConnected),
    dataShape: "value",
    staleTimeMs: 60_000,
    retry: false,
  });

  const [saved, setSaved] = useState<SavedAccount | null>(null);
  const [shell, setShell] = useState<ShellKind>(() =>
    defaultShellForPath(state.configDir || state.homeHint || ""),
  );
  const mountedRef = useRef(true);
  const shellTouchedRef = useRef(false);
  const shellAutoUpdatedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      model.close();
    };
  }, [model]);

  const configProviders = config?.providers;
  const existingIds = useMemo(
    () =>
      Array.from(
        new Set([
          ...Object.keys(configProviders ?? {}),
          ...(entries ?? []).map((entry) => entry.provider),
        ]),
      ),
    [configProviders, entries],
  );
  useEffect(() => {
    model.applyExistingIds(existingIds);
  }, [existingIds, model]);

  const homeHint = deriveHomeHintFromDirectoryEntries(homeQuery.data);
  useEffect(() => {
    if (homeHint) {
      model.applyHomeHint(homeHint);
    }
  }, [homeHint, model]);

  const shellCandidate = saved?.configDir || state.configDir || state.homeHint || "";
  useEffect(() => {
    if (shellTouchedRef.current || shellAutoUpdatedRef.current) {
      return;
    }
    if (!shellCandidate || shellCandidate.startsWith("~")) {
      return;
    }
    shellAutoUpdatedRef.current = true;
    setShell(defaultShellForPath(shellCandidate));
  }, [shellCandidate]);

  const handleShellChange = useCallback((next: ShellKind) => {
    shellTouchedRef.current = true;
    setShell(next);
  }, []);

  const handleSave = useCallback(async () => {
    const current = model.getState();
    if (!current.canSubmit || addingProviderId !== null || !mountedRef.current) {
      return;
    }
    const patch = buildAccountConfigPatch({
      base: current.base,
      id: current.id,
      label: current.label,
      description: current.description,
      configDir: current.configDir,
    });
    const added = await addAccount(patch, current.id.trim());
    if (!added || !mountedRef.current) {
      return;
    }
    setSaved({
      base: current.base,
      id: current.id.trim(),
      label: current.label.trim(),
      configDir: current.configDir.trim(),
      env: buildAccountEnv(current.base, current.configDir),
    });
    onSavedChange?.(true);
  }, [addAccount, addingProviderId, model, onSavedChange]);

  const handleSavePress = useCallback(() => {
    void handleSave();
  }, [handleSave]);

  if (saved) {
    return (
      <AddAccountPostSavePhase
        saved={saved}
        shell={shell}
        onShellChange={handleShellChange}
        onDone={onDone}
        onOpenAccount={onOpenAccount}
      />
    );
  }

  return (
    <AddAccountFormPhase
      state={state}
      model={model}
      addingProviderId={addingProviderId}
      onCancel={onCancel}
      onSave={handleSavePress}
    />
  );
}

function AddAccountFormPhase({
  state,
  model,
  addingProviderId,
  onCancel,
  onSave,
}: {
  state: AccountFormState;
  model: AccountFormModel;
  addingProviderId: string | null;
  onCancel: () => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const labelError = state.errors.label
    ? t(`settings.providers.addAccount.errors.${state.errors.label}`, { id: state.id.trim() })
    : undefined;
  const idError = state.errors.id
    ? t(`settings.providers.addAccount.errors.${state.errors.id}`, { id: state.id.trim() })
    : undefined;
  const configDirError = state.errors.configDir
    ? t(`settings.providers.addAccount.errors.${state.errors.configDir}`, {
        id: state.id.trim(),
      })
    : undefined;

  const baseOptions = useMemo<SegmentedControlOption<AccountBaseId>[]>(
    () => [
      { value: "claude", label: "Claude", testID: "add-account-base-option-claude" },
      { value: "codex", label: "Codex", testID: "add-account-base-option-codex" },
      { value: "opencode", label: "OpenCode", testID: "add-account-base-option-opencode" },
    ],
    [],
  );

  const isSaving = addingProviderId !== null;
  const labelFieldLabel = t("settings.providers.addAccount.labelField");
  const idFieldLabel = t("settings.providers.addAccount.idField");
  const descriptionFieldLabel = t("settings.providers.addAccount.descriptionField");
  const configDirFieldLabel = t("settings.providers.addAccount.configDirField");

  return (
    <View style={styles.flow}>
      <SettingsSection title={t("settings.providers.addAccount.baseProviderSection")} flush>
        <SettingsCard>
          <View style={styles.cardContent}>
            <SegmentedControl
              options={baseOptions}
              value={state.base}
              onValueChange={model.setBase}
              fill
              testID="add-account-base-picker"
            />
          </View>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.providers.addAccount.accountSection")} flush>
        <SettingsCard>
          <SettingsRow
            label={labelFieldLabel}
            error={labelError}
            errorTestID="add-account-label-error"
            controlLayout="fill"
          >
            <FormTextInput
              initialValue={state.label}
              onChangeText={model.setLabel}
              placeholder={t("settings.providers.addAccount.labelPlaceholder")}
              accessibilityLabel={labelFieldLabel}
              invalid={Boolean(labelError)}
              testID="add-account-label-input"
            />
          </SettingsRow>
          <SettingsRow
            label={idFieldLabel}
            hint={idError ? undefined : t("settings.providers.addAccount.idHint")}
            error={idError}
            errorTestID="add-account-id-error"
            controlLayout="fill"
          >
            <FormTextInput
              initialValue={state.id}
              resetKey={state.idResetKey}
              onChangeText={model.setId}
              monospace
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={idFieldLabel}
              invalid={Boolean(idError)}
              testID="add-account-id-input"
            />
          </SettingsRow>
          <SettingsRow label={descriptionFieldLabel} controlLayout="fill">
            <FormTextInput
              initialValue={state.description}
              onChangeText={model.setDescription}
              placeholder={t("settings.providers.addAccount.descriptionPlaceholder")}
              accessibilityLabel={descriptionFieldLabel}
              testID="add-account-description-input"
            />
          </SettingsRow>
          <SettingsRow
            label={configDirFieldLabel}
            hint={configDirError ? undefined : t("settings.providers.addAccount.configDirHint")}
            error={configDirError}
            errorTestID="add-account-config-dir-error"
            controlLayout="fill"
          >
            <FormTextInput
              initialValue={state.configDir}
              resetKey={state.folderResetKey}
              onChangeText={model.setConfigDir}
              monospace
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={configDirFieldLabel}
              invalid={Boolean(configDirError)}
              testID="add-account-config-dir-input"
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <EnvPreviewSection base={state.base} configDir={state.configDir} />

      <SheetFooter style={styles.footer}>
        <Button variant="outline" onPress={onCancel} testID="add-account-cancel">
          {t("common.actions.cancel")}
        </Button>
        <Button
          variant="default"
          onPress={onSave}
          loading={isSaving}
          disabled={!state.canSubmit || isSaving}
          testID="add-account-save"
        >
          {isSaving
            ? t("settings.providers.addAccount.saving")
            : t("settings.providers.addAccount.saveAccount")}
        </Button>
      </SheetFooter>
    </View>
  );
}

function EnvPreviewSection({ base, configDir }: { base: AccountBaseId; configDir: string }) {
  const { t } = useTranslation();
  const env = buildAccountEnv(base, configDir);
  const lines = [`extends: "${base}"`];
  for (const [key, value] of Object.entries(env)) {
    lines.push(`${key} = ${value}`);
  }
  let hint: string | null = null;
  if (base === "claude") {
    hint = t("settings.providers.addAccount.homeUntouchedHint");
  } else if (base === "opencode") {
    hint = t("settings.providers.addAccount.opencodeOwnedHint");
  }

  return (
    <SettingsSection title={t("settings.providers.addAccount.envPreviewSection")} flush>
      <SettingsCard>
        <View style={styles.cardContent}>
          <Text selectable style={styles.monoText} testID="add-account-env-preview">
            {lines.join("\n")}
          </Text>
          {hint ? <Text style={styles.hintText}>{hint}</Text> : null}
        </View>
      </SettingsCard>
    </SettingsSection>
  );
}

function AddAccountPostSavePhase({
  saved,
  shell,
  onShellChange,
  onDone,
  onOpenAccount,
}: {
  saved: SavedAccount;
  shell: ShellKind;
  onShellChange: (shell: ShellKind) => void;
  onDone: () => void;
  onOpenAccount: (providerId: string) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const command = buildSignInCommand(saved.base, saved.env, shell);

  const shellOptions = useMemo<SegmentedControlOption<ShellKind>[]>(
    () => [
      {
        value: "powershell",
        label: t("settings.providers.addAccount.shellPowerShell"),
        testID: "sign-in-shell-powershell",
      },
      {
        value: "posix",
        label: t("settings.providers.addAccount.shellPosix"),
        testID: "sign-in-shell-posix",
      },
    ],
    [t],
  );

  const handleCopy = useCallback(() => {
    void copyToClipboard(command)
      .then(() => toast.copied())
      .catch(() => toast.error(t("common.errors.unableToCopy")));
  }, [command, t, toast]);

  const handleOpenPress = useCallback(() => {
    onOpenAccount(saved.id);
  }, [onOpenAccount, saved.id]);

  return (
    <View style={styles.flow}>
      <Alert
        variant="success"
        title={t("settings.providers.addAccount.readyTitle", {
          label: saved.label,
          id: saved.id,
        })}
        description={t("settings.providers.addAccount.readyDescription")}
        testID="add-account-ready-alert"
      />

      <SettingsSection title={t("settings.providers.addAccount.signInSection")} flush>
        <SettingsCard>
          <View style={styles.cardContent}>
            <Text style={styles.hintText}>
              {t("settings.providers.addAccount.signInHint", { folder: saved.configDir })}
            </Text>
            <SegmentedControl
              options={shellOptions}
              value={shell}
              onValueChange={onShellChange}
              fill
              testID="sign-in-shell-picker"
            />
            <Text selectable style={styles.commandText} testID="sign-in-command">
              {command}
            </Text>
            <View style={styles.actionRow}>
              <Button variant="outline" onPress={handleCopy} testID="sign-in-copy-command">
                {t("settings.providers.addAccount.copyCommand")}
              </Button>
            </View>
          </View>
        </SettingsCard>
      </SettingsSection>

      <SheetFooter style={styles.footer}>
        <Button variant="outline" onPress={onDone} testID="add-account-done">
          {t("settings.shortcuts.actions.done")}
        </Button>
        <Button variant="default" onPress={handleOpenPress} testID="add-account-open">
          {t("settings.providers.addAccount.openAccount")}
        </Button>
      </SheetFooter>
    </View>
  );
}

export function AddAccountSheet({
  serverId,
  visible,
  initialBase,
  onClose,
  onOpenAccount,
}: AddAccountSheetProps) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState(false);
  const [sessionKey, setSessionKey] = useState(0);
  const [wasVisible, setWasVisible] = useState(visible);

  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setSaved(false);
      setSessionKey((key) => key + 1);
    }
  }

  const handleClose = useCallback(() => {
    setSaved(false);
    setSessionKey((key) => key + 1);
    onClose();
  }, [onClose]);

  const handleOpenAccount = useCallback(
    (id: string) => {
      handleClose();
      if (onOpenAccount) {
        onOpenAccount(id);
      } else {
        openProviderSettings(serverId, id);
      }
    },
    [handleClose, onOpenAccount, serverId],
  );

  const header = useMemo<SheetHeader>(
    () => ({
      title: t(
        saved ? "settings.providers.addAccount.addedTitle" : "settings.providers.addAccount.title",
      ),
    }),
    [saved, t],
  );

  return (
    <AdaptiveModalSheet
      header={header}
      visible={visible}
      onClose={handleClose}
      showCloseButton
      snapPoints={OVERLAY_SHEET_FRAME.snapPoints}
      desktopMaxWidth={OVERLAY_SHEET_FRAME.desktopMaxWidth}
      desktopHeight={undefined}
      testID="add-account-sheet"
    >
      <AddAccountFlowBody
        key={sessionKey}
        serverId={serverId}
        initialBase={initialBase}
        onCancel={handleClose}
        onDone={handleClose}
        onOpenAccount={handleOpenAccount}
        onSavedChange={setSaved}
      />
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  flow: {
    flexDirection: "column",
    gap: theme.spacing[4],
  },
  cardContent: {
    padding: theme.spacing[4],
    gap: theme.spacing[3],
  },
  footer: {
    paddingHorizontal: 0,
    paddingBottom: 0,
    borderTopWidth: 0,
  },
  monoText: {
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.sm,
    lineHeight: Math.round(theme.fontSize.sm * 1.5),
    color: theme.colors.foreground,
  },
  hintText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: Math.round(theme.fontSize.sm * 1.4),
  },
  commandText: {
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.sm,
    lineHeight: Math.round(theme.fontSize.sm * 1.5),
    color: theme.colors.foreground,
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.lg,
    padding: theme.spacing[3],
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
  },
}));
