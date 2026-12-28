import PackagePlus from "lucide-react-native/icons/package-plus";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SvgXml } from "react-native-svg";
import { withUnistyles } from "react-native-unistyles";
import {
  AdaptiveModalSheet,
  type SheetHeader,
  type SheetKeyboard,
} from "@/components/adaptive-modal-sheet";
import { rankProviderCatalog } from "@/components/provider-catalog-search";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { Button } from "@/components/ui/button";
import type { EditingTextInputHandle } from "@/components/ui/text-input";
import {
  useAcpProviderCatalog,
  type AcpProviderCatalogItem,
} from "@/hooks/use-acp-provider-catalog";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import type { KeyboardInputEvent } from "@/keyboard";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { filterAccountBaseOptions, type AccountBaseId } from "./account-config";
import { AddAccountFlowBody } from "./add-account-sheet";
import { useProviderConfigActions } from "./provider-config";
import { ProviderGlyph } from "./provider-glyph";
import { OVERLAY_SHEET_FRAME, type ProviderSheetFrame } from "./sheet-frame";

const ThemedPackagePlus = withUnistyles(PackagePlus);
const ThemedSvgXml = withUnistyles(SvgXml);
const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });

type AddProviderStep = "catalog" | "account";

const ESCAPE_KEYS = ["Escape"] as const;

const ACCOUNT_BRAND_LABELS: Record<AccountBaseId, string> = {
  claude: "Claude",
  codex: "Codex",
  opencode: "OpenCode",
};

export interface AddProviderSheetProps {
  serverId: string;
  visible: boolean;
  onClose: () => void;
  /** The provider is in config and listed; open its detail. */
  onAdded: (providerId: string) => void;
  frame?: ProviderSheetFrame;
}

/** The catalog of providers not added yet, searchable, each with Add, plus account creation. */
export function AddProviderSheet({
  serverId,
  visible,
  onClose,
  onAdded,
  frame = OVERLAY_SHEET_FRAME,
}: AddProviderSheetProps) {
  const { t } = useTranslation();
  const { entries: catalog } = useAcpProviderCatalog();
  const { entries: providers } = useProvidersSnapshot(serverId);
  const { add, addingProviderId } = useProviderConfigActions(serverId);
  const [search, setSearch] = useState("");
  // Each opening starts from an empty search; the field clears when this changes.
  const [session, setSession] = useState(0);
  const [step, setStep] = useState<AddProviderStep>("catalog");
  const [selectedBase, setSelectedBase] = useState<AccountBaseId>("claude");
  const [accountNonce, setAccountNonce] = useState(0);
  const [accountSaved, setAccountSaved] = useState(false);
  const searchInputRef = useRef<EditingTextInputHandle | null>(null);
  // Read when an add finishes, to tell whether the sheet it started in is still open.
  const sessionRef = useRef(0);
  const endSession = useCallback(() => {
    setSearch("");
    sessionRef.current += 1;
    setSession(sessionRef.current);
  }, []);
  const handleClose = useCallback(() => {
    setStep("catalog");
    setAccountSaved(false);
    endSession();
    onClose();
  }, [endSession, onClose]);
  const openAccount = useCallback((base: AccountBaseId) => {
    setSelectedBase(base);
    setAccountSaved(false);
    setAccountNonce((nonce) => nonce + 1);
    setStep("account");
  }, []);
  const returnToCatalog = useCallback(() => {
    setStep("catalog");
    setAccountSaved(false);
  }, []);
  const handleOpenAccount = useCallback(
    (id: string) => {
      setStep("catalog");
      setAccountSaved(false);
      endSession();
      onAdded(id);
    },
    [endSession, onAdded],
  );

  // The header search field unmounts on the account step; restore its buffer on return.
  useEffect(() => {
    if (step !== "catalog") return;
    const input = searchInputRef.current;
    if (input && input.getText() !== search) {
      input.replaceText(search);
    }
  }, [search, session, step]);

  const available = useMemo(() => {
    const added = new Set(providers?.map((entry) => entry.provider) ?? []);
    return rankProviderCatalog(
      catalog.filter((entry) => !added.has(entry.id)),
      search,
    );
  }, [catalog, providers, search]);

  const baseLabels = useMemo<Record<AccountBaseId, string>>(
    () => ({
      claude: t("settings.providers.addAccount.claudeRowLabel"),
      codex: t("settings.providers.addAccount.codexRowLabel"),
      opencode: t("settings.providers.addAccount.opencodeRowLabel"),
    }),
    [t],
  );
  const baseHints = useMemo<Record<AccountBaseId, string>>(
    () => ({
      claude: t("settings.providers.addAccount.claudeRowHint"),
      codex: t("settings.providers.addAccount.codexRowHint"),
      opencode: t("settings.providers.addAccount.opencodeRowHint"),
    }),
    [t],
  );
  const matchingBases = useMemo(
    () => filterAccountBaseOptions(search, baseLabels),
    [baseLabels, search],
  );

  const handleAdd = useCallback(
    (entry: AcpProviderCatalogItem) => {
      const startedIn = sessionRef.current;
      void add(entry).then((added) => {
        // Closed before the add finished: the provider is added, but the user has moved on.
        if (!added || sessionRef.current !== startedIn) return added;
        endSession();
        onAdded(entry.id);
        return added;
      });
    },
    [add, endSession, onAdded],
  );

  const header = useMemo<SheetHeader>(() => {
    if (step === "account") {
      return {
        title: t(
          accountSaved
            ? "settings.providers.addAccount.addedTitle"
            : "settings.providers.addAccount.title",
        ),
        back: accountSaved
          ? undefined
          : {
              onPress: returnToCatalog,
              accessibilityLabel: t("settings.providers.detail.backToProviders"),
            },
        search: undefined,
      };
    }
    return {
      title: t("settings.providers.addProvider"),
      back: frame.returns
        ? {
            onPress: handleClose,
            accessibilityLabel: t("settings.providers.detail.backToProviders"),
          }
        : undefined,
      search: {
        onChange: setSearch,
        placeholder: t("providerCatalog.search"),
        resetKey: session,
        inputRef: searchInputRef,
        testID: "provider-catalog-search",
      },
    };
  }, [accountSaved, frame.returns, handleClose, returnToCatalog, session, step, t]);

  const keyboard = useMemo<SheetKeyboard | undefined>(() => {
    if (step !== "account" || accountSaved) return undefined;
    return {
      keys: ESCAPE_KEYS,
      onKeyDown: (event: KeyboardInputEvent) => {
        if (event.key !== "Escape") return false;
        returnToCatalog();
        return true;
      },
    };
  }, [accountSaved, returnToCatalog, step]);

  return (
    <AdaptiveModalSheet
      header={header}
      visible={visible}
      onClose={handleClose}
      showCloseButton={step === "account" || !frame.returns}
      desktopMaxWidth={frame.desktopMaxWidth}
      desktopHeight={step === "account" ? undefined : frame.desktopHeight}
      snapPoints={frame.snapPoints}
      keyboard={keyboard}
      testID="add-provider-sheet"
    >
      {step === "account" ? (
        <AddAccountFlowBody
          key={`${session}-${accountNonce}`}
          serverId={serverId}
          initialBase={selectedBase}
          onCancel={returnToCatalog}
          onDone={handleClose}
          onOpenAccount={handleOpenAccount}
          onSavedChange={setAccountSaved}
        />
      ) : (
        <>
          {matchingBases.length > 0 ? (
            <SettingsSection
              title={t("settings.providers.addAccount.sectionTitle")}
              testID="add-account-section"
              flush
            >
              <SettingsCard>
                {matchingBases.map((base) => (
                  <AddAccountBaseRow
                    key={base}
                    serverId={serverId}
                    base={base}
                    label={baseLabels[base]}
                    hint={baseHints[base]}
                    onOpen={openAccount}
                  />
                ))}
              </SettingsCard>
            </SettingsSection>
          ) : null}
          {available.length > 0 ? (
            <SettingsSection title={t("settings.providers.addAccount.catalogSectionTitle")} flush>
              <SettingsCard>
                {available.map((entry) => (
                  <CatalogRow
                    key={entry.id}
                    entry={entry}
                    adding={addingProviderId === entry.id}
                    disabled={addingProviderId !== null}
                    onAdd={handleAdd}
                  />
                ))}
              </SettingsCard>
            </SettingsSection>
          ) : null}
          {matchingBases.length === 0 && available.length === 0 ? (
            <SettingsCard>
              <SettingsRow
                hint={t("settings.providers.addAccount.noMatchingEntries")}
                testID="add-provider-empty"
              />
            </SettingsCard>
          ) : null}
        </>
      )}
    </AdaptiveModalSheet>
  );
}

function AddAccountBaseRow({
  serverId,
  base,
  label,
  hint,
  onOpen,
}: {
  serverId: string;
  base: AccountBaseId;
  label: string;
  hint: string;
  onOpen: (base: AccountBaseId) => void;
}) {
  const { t } = useTranslation();
  const leading = useMemo(
    () => <ProviderGlyph serverId={serverId} provider={base} />,
    [base, serverId],
  );
  const handlePress = useCallback(() => onOpen(base), [base, onOpen]);
  return (
    <SettingsRow testID={`add-account-base-${base}`} leading={leading} label={label} hint={hint}>
      <Button
        variant="outline"
        onPress={handlePress}
        accessibilityLabel={t("settings.providers.addAccount.addBaseAccount", {
          base: ACCOUNT_BRAND_LABELS[base],
        })}
        testID={`add-account-open-${base}`}
      >
        {t("providerCatalog.actions.add")}
      </Button>
    </SettingsRow>
  );
}

function CatalogRow({
  entry,
  adding,
  disabled,
  onAdd,
}: {
  entry: AcpProviderCatalogItem;
  adding: boolean;
  disabled: boolean;
  onAdd: (entry: AcpProviderCatalogItem) => void;
}) {
  const { t } = useTranslation();
  const handleAdd = useCallback(() => onAdd(entry), [entry, onAdd]);
  const icon = useMemo(
    () =>
      entry.iconSvg ? (
        <ThemedSvgXml
          xml={entry.iconSvg}
          width={ICON_SIZE.md}
          height={ICON_SIZE.md}
          uniProps={foregroundColorMapping}
        />
      ) : (
        <ThemedPackagePlus size={ICON_SIZE.md} uniProps={foregroundColorMapping} />
      ),
    [entry.iconSvg],
  );
  return (
    <SettingsRow
      leading={icon}
      label={entry.title}
      hint={entry.description}
      testID={`provider-catalog-row-${entry.id}`}
    >
      <Button
        variant="outline"
        onPress={handleAdd}
        loading={adding}
        disabled={disabled}
        accessibilityLabel={t("providerCatalog.actions.addProvider", { provider: entry.title })}
        testID={`install-provider-${entry.id}`}
      >
        {adding ? t("providerCatalog.actions.adding") : t("providerCatalog.actions.add")}
      </Button>
    </SettingsRow>
  );
}
