import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { OrchestrationPreset, OrchestrationPresetMember } from "@getpaseo/protocol/messages";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { CombinedModelSelector } from "@/components/combined-model-selector";
import { Button } from "@/components/ui/button";
import { FormTextInput } from "@/components/ui/form-field";
import { formatThinkingOptionLabel } from "@/agent-controls/labels";
import { SelectField } from "@/components/ui/select-field";
import { useIsCompactFormFactor } from "@/constants/layout";
import {
  getProviderModelRows,
  type ProviderSelectorProvider,
} from "@/provider-selection/provider-selection";
import { newPresetId, validatePreset } from "./model";

interface EditorMember extends OrchestrationPresetMember {
  /** Stable row key while editing. */
  rowId: string;
}

function emptyPreset(): OrchestrationPreset {
  return {
    id: newPresetId(),
    name: "",
    orchestrator: { provider: "" },
    members: [{ kind: "model" }],
  };
}

let rowCounter = 0;
function withRowIds(members: readonly OrchestrationPresetMember[]): EditorMember[] {
  return members.map((member) => ({ ...member, rowId: `row_${(rowCounter += 1)}` }));
}

/** Create or edit an orchestration preset: name, orchestrator, and a team with "use for" notes. */
export function OrchestrationPresetEditor({
  preset,
  presets,
  providers,
  serverId,
  isLoading,
  onSave,
  onDelete,
  onClose,
}: {
  /** The preset to edit, or null for a new one. */
  preset: OrchestrationPreset | null;
  presets: readonly OrchestrationPreset[];
  providers: ProviderSelectorProvider[];
  serverId: string | null;
  isLoading: boolean;
  onSave: (preset: OrchestrationPreset) => Promise<void>;
  onDelete: (presetId: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const initial = useMemo(() => preset ?? emptyPreset(), [preset]);
  const [name, setName] = useState(initial.name);
  const [orchestrator, setOrchestrator] = useState(initial.orchestrator);
  const [members, setMembers] = useState<EditorMember[]>(() => withRowIds(initial.members));
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const draft = useMemo<OrchestrationPreset>(
    () => ({
      id: initial.id,
      name: name.trim(),
      orchestrator,
      members: members.map(({ rowId: _rowId, ...member }) => member),
    }),
    [initial.id, members, name, orchestrator],
  );
  const otherPresets = useMemo(
    () => presets.filter((entry) => entry.id !== initial.id),
    [initial.id, presets],
  );

  const updateMember = useCallback((rowId: string, patch: Partial<OrchestrationPresetMember>) => {
    setMembers((current) =>
      current.map((member) => (member.rowId === rowId ? { ...member, ...patch } : member)),
    );
  }, []);
  const removeMember = useCallback((rowId: string) => {
    setMembers((current) => current.filter((member) => member.rowId !== rowId));
  }, []);
  const addModel = useCallback(() => {
    setMembers((current) => [...current, ...withRowIds([{ kind: "model" }])]);
  }, []);
  const addPreset = useCallback((presetId: string) => {
    setMembers((current) => [...current, ...withRowIds([{ kind: "preset", presetId }])]);
  }, []);
  const handleSave = useCallback(async () => {
    const problem = validatePreset(draft, [...otherPresets, draft]);
    if (problem) {
      setError(t(`modelSelector.orchestration.${problem}`));
      return;
    }
    setIsSaving(true);
    try {
      await onSave(draft);
      onClose();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setIsSaving(false);
    }
  }, [draft, onClose, onSave, otherPresets, t]);
  const handleDelete = useCallback(async () => {
    if (!preset) return;
    setIsSaving(true);
    try {
      await onDelete(preset.id);
      onClose();
    } finally {
      setIsSaving(false);
    }
  }, [onClose, onDelete, preset]);

  const header = useMemo<SheetHeader>(
    () => ({
      title: t(
        preset
          ? "modelSelector.orchestration.editorEditTitle"
          : "modelSelector.orchestration.editorNewTitle",
      ),
    }),
    [preset, t],
  );
  const footer = useMemo(
    () => (
      <View style={styles.footer}>
        {preset ? (
          <Button variant="destructive" onPress={handleDelete} disabled={isSaving}>
            {t("modelSelector.orchestration.delete")}
          </Button>
        ) : null}
        <View style={styles.footerSpacer} />
        <Button variant="ghost" onPress={onClose} disabled={isSaving}>
          {t("modelSelector.orchestration.cancel")}
        </Button>
        <Button
          variant="default"
          onPress={handleSave}
          loading={isSaving}
          testID="orchestration-save"
        >
          {t("modelSelector.orchestration.save")}
        </Button>
      </View>
    ),
    [handleDelete, handleSave, isSaving, onClose, preset, t],
  );

  return (
    <AdaptiveModalSheet
      header={header}
      visible
      onClose={onClose}
      footer={footer}
      desktopMaxWidth={640}
      testID="orchestration-preset-editor"
    >
      <View style={styles.body}>
        <Field label={t("modelSelector.orchestration.name")}>
          <FormTextInput
            initialValue={initial.name}
            onChangeText={setName}
            placeholder={t("modelSelector.orchestration.namePlaceholder")}
            testID="orchestration-name"
          />
        </Field>
        <Field
          label={t("modelSelector.orchestration.orchestrator")}
          hint={t("modelSelector.orchestration.orchestratorHint")}
        >
          <View style={styles.roleCard}>
            <RoleModel
              providers={providers}
              target={orchestrator}
              onChange={setOrchestrator}
              isLoading={isLoading}
              serverId={serverId}
            />
          </View>
        </Field>
        <Field
          label={t("modelSelector.orchestration.team")}
          hint={t("modelSelector.orchestration.teamHint")}
        >
          <View style={styles.members}>
            {members.map((member) => (
              <MemberRow
                key={member.rowId}
                member={member}
                presets={otherPresets}
                providers={providers}
                serverId={serverId}
                isLoading={isLoading}
                onChange={updateMember}
                onRemove={removeMember}
              />
            ))}
          </View>
          <View style={styles.addRow}>
            <Button variant="outline" size="sm" onPress={addModel} testID="orchestration-add-model">
              {t("modelSelector.orchestration.addModel")}
            </Button>
            {otherPresets.map((entry) => (
              <AddPresetButton key={entry.id} preset={entry} onAdd={addPreset} />
            ))}
          </View>
        </Field>
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    </AdaptiveModalSheet>
  );
}

function AddPresetButton({
  preset,
  onAdd,
}: {
  preset: OrchestrationPreset;
  onAdd: (presetId: string) => void;
}) {
  const { t } = useTranslation();
  const handlePress = useCallback(() => onAdd(preset.id), [onAdd, preset.id]);
  return (
    <Button variant="outline" size="sm" onPress={handlePress}>
      {`${t("modelSelector.orchestration.addOrchestration")}: ✦ ${preset.name}`}
    </Button>
  );
}

function RoleModel({
  providers,
  target,
  onChange,
  isLoading,
  serverId,
}: {
  providers: ProviderSelectorProvider[];
  target: Pick<OrchestrationPresetMember, "provider" | "model" | "thinkingOptionId">;
  onChange: (target: OrchestrationPreset["orchestrator"]) => void;
  isLoading: boolean;
  serverId: string | null;
}) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const { provider = "", model = "", thinkingOptionId } = target;
  const entry = providers.find((candidate) => candidate.id === provider);
  const levels =
    entry && getProviderModelRows(entry).find((row) => row.modelId === model)?.thinkingOptions;
  const selectModel = useCallback(
    (nextProvider: string, nextModel: string) => {
      if (provider !== nextProvider || model !== nextModel) {
        onChange({ provider: nextProvider, model: nextModel, thinkingOptionId: undefined });
      }
    },
    [model, onChange, provider],
  );
  const selectLevel = useCallback(
    (value: string) => {
      onChange({ provider, model, thinkingOptionId: value || undefined });
    },
    [model, onChange, provider],
  );
  const label = t("agentControls.thinking.title");
  const options = useMemo(
    () => [
      { id: "inherit", value: "", label: t("providerSelection.defaultModel") },
      ...(levels ?? []).map((level) => ({
        id: "level-" + level.id,
        value: level.id,
        label: formatThinkingOptionLabel(level),
      })),
    ],
    [levels, t],
  );
  const selectedDisplay = useMemo(
    () =>
      options.find((option) => option.value === (thinkingOptionId ?? "")) ?? {
        label: thinkingOptionId ?? label,
      },
    [label, options, thinkingOptionId],
  );
  return (
    <View style={[styles.roleRow, isCompact && styles.roleRowCompact]}>
      <View style={[styles.modelSlot, isCompact && styles.modelSlotCompact]}>
        <CombinedModelSelector
          providers={providers}
          selectedProvider={provider}
          selectedModel={model}
          onSelect={selectModel}
          isLoading={isLoading}
          serverId={serverId}
          desktopPlacement="bottom-start"
        />
      </View>
      {levels?.length ? (
        <View style={styles.thinkingSlot}>
          <SelectField
            label={label}
            title={label}
            value={thinkingOptionId ?? ""}
            selectedDisplay={selectedDisplay}
            options={options}
            onChange={selectLevel}
            placeholder={label}
            emptyText={t("settings.host.agentProfiles.noThinkingOptions")}
            size="sm"
            field={false}
          />
        </View>
      ) : null}
    </View>
  );
}

function MemberRow({
  member,
  presets,
  providers,
  serverId,
  isLoading,
  onChange,
  onRemove,
}: {
  member: EditorMember;
  presets: readonly OrchestrationPreset[];
  providers: ProviderSelectorProvider[];
  serverId: string | null;
  isLoading: boolean;
  onChange: (rowId: string, patch: Partial<OrchestrationPresetMember>) => void;
  onRemove: (rowId: string) => void;
}) {
  const { t } = useTranslation();
  const handleModel = useCallback(
    (target: OrchestrationPreset["orchestrator"]) => onChange(member.rowId, target),
    [member.rowId, onChange],
  );
  const handleNote = useCallback(
    (note: string) => onChange(member.rowId, { note }),
    [member.rowId, onChange],
  );
  const handleRemove = useCallback(() => onRemove(member.rowId), [member.rowId, onRemove]);
  const presetName = presets.find((entry) => entry.id === member.presetId)?.name ?? "?";
  return (
    <View style={styles.memberCard}>
      <View style={styles.memberTopRow}>
        <View style={styles.memberTarget}>
          {member.kind === "preset" ? (
            <Text style={styles.presetMember} numberOfLines={1}>{`✦ ${presetName}`}</Text>
          ) : (
            <RoleModel
              providers={providers}
              target={member}
              onChange={handleModel}
              isLoading={isLoading}
              serverId={serverId}
            />
          )}
        </View>
        <View style={styles.memberRemove}>
          <Button variant="ghost" size="sm" onPress={handleRemove}>
            {t("modelSelector.orchestration.remove")}
          </Button>
        </View>
      </View>
      <FormTextInput
        initialValue={member.note ?? ""}
        onChangeText={handleNote}
        placeholder={t("modelSelector.orchestration.useForPlaceholder")}
        accessibilityLabel={t("modelSelector.orchestration.useFor")}
      />
    </View>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: {
    gap: theme.spacing[4],
    paddingBottom: theme.spacing[2],
  },
  field: {
    gap: theme.spacing[1],
  },
  label: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  hint: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  roleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  roleRowCompact: {
    flexWrap: "wrap",
    rowGap: theme.spacing[2],
  },
  modelSlot: {
    flex: 1,
    minWidth: 0,
  },
  modelSlotCompact: {
    flexBasis: 160,
    minWidth: 160,
  },
  thinkingSlot: {
    flexShrink: 0,
    minWidth: 112,
  },
  roleCard: {
    backgroundColor: theme.colors.surface1,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.borderRadius.lg,
    padding: theme.spacing[3],
  },
  members: {
    gap: theme.spacing[2],
  },
  memberCard: {
    backgroundColor: theme.colors.surface1,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.borderRadius.lg,
    padding: theme.spacing[3],
    gap: theme.spacing[2],
  },
  memberTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  memberTarget: {
    flex: 1,
    minWidth: 0,
  },
  memberRemove: {
    flexShrink: 0,
  },
  presetMember: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foreground,
  },
  addRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[2],
    paddingTop: theme.spacing[1],
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  footerSpacer: {
    flex: 1,
  },
  error: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.destructive,
  },
}));
