import type { MutableDaemonConfigPatch } from "@getpaseo/protocol/messages";

export const ACCOUNT_BASE_IDS = ["claude", "codex", "opencode"] as const;
export type AccountBaseId = (typeof ACCOUNT_BASE_IDS)[number];

export const ACCOUNT_ID_PATTERN = /^[a-z][a-z0-9-]*$/;
export const ACCOUNT_BUILTIN_IDS: readonly string[] = [
  "claude",
  "codex",
  "copilot",
  "opencode",
  "pi",
  "omp",
];

const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

const INVOCATION: Record<AccountBaseId, string> = {
  claude: "claude",
  codex: "codex login",
  opencode: "opencode auth login",
};

const BRAND_NAMES: Record<AccountBaseId, string> = {
  claude: "Claude",
  codex: "Codex",
  opencode: "OpenCode",
};

const ACCOUNT_KEYWORDS = ["account", "login"];

const POWERSHELL_ESCAPES: Record<string, string> = {
  "`": "``",
  '"': '`"',
  $: "`$",
  "\r": "`r",
  "\n": "`n",
};

const POSIX_ESCAPES: Record<string, string> = {
  "\\": "\\\\",
  '"': '\\"',
  $: "\\$",
  "`": "\\`",
};

export interface AccountFormErrors {
  base?: "unsupportedBase";
  label?: "labelRequired";
  id?: "idRequired" | "idPattern" | "idInUse";
  configDir?: "configDirRequired" | "configDirNotAbsolute";
}

export interface AccountFormValidationInput {
  base: AccountBaseId | string;
  label: string;
  id: string;
  configDir: string;
  existingIds: Iterable<string>;
}

export interface BuildAccountConfigPatchInput {
  base: AccountBaseId;
  id: string;
  label: string;
  description?: string;
  configDir: string;
}

export interface DerivedAccount {
  id: string;
  label: string;
}

export interface ProviderOverrideEntry {
  extends?: unknown;
  label?: unknown;
  [key: string]: unknown;
}

export interface AccountDirectoryEntry {
  path: string;
  kind: string;
}

export interface AccountFormSnapshot {
  base: AccountBaseId;
  homeHint?: string | null;
  existingIds?: readonly string[];
}

export interface AccountFormState {
  base: AccountBaseId;
  label: string;
  id: string;
  description: string;
  configDir: string;
  idEdited: boolean;
  configDirEdited: boolean;
  idResetKey: number;
  folderResetKey: number;
  homeHint: string | null;
  existingIds: readonly string[];
  errors: AccountFormErrors;
  canSubmit: boolean;
}

export interface AccountFormModel {
  getState: () => AccountFormState;
  subscribe: (listener: () => void) => () => void;
  close: () => void;
  setBase: (base: AccountBaseId) => void;
  setLabel: (label: string) => void;
  setId: (id: string) => void;
  setDescription: (description: string) => void;
  setConfigDir: (configDir: string) => void;
  applyHomeHint: (homeHint: string | null | undefined) => void;
  applyExistingIds: (existingIds: readonly string[]) => void;
}

interface FolderResolution {
  configDir: string;
  folderResetKey: number;
}

export function isAccountBaseId(value: unknown): value is AccountBaseId {
  return typeof value === "string" && ACCOUNT_BASE_IDS.some((base) => base === value);
}

export function slugifyProviderId(label: string): string {
  return label
    .trim()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^[^a-z]+/, "");
}

function stripTrailingSeparators(value: string): string {
  if (value === "") {
    return "";
  }
  const stripped = value.replace(/[\\/]+$/, "");
  if (stripped === "") {
    return value.startsWith("/") ? "/" : "\\";
  }
  if (/^[A-Za-z]:$/.test(stripped)) {
    return value.slice(0, 3);
  }
  return stripped;
}

function normalizeHomeHint(homeHint: string | null | undefined): string | null {
  const trimmed = homeHint?.trim() ?? "";
  if (trimmed === "") {
    return null;
  }
  return stripTrailingSeparators(trimmed);
}

function accountFolderLeaf(base: AccountBaseId, id: string): string {
  const safeId = slugifyProviderId(id) || "account";
  if (safeId === base) {
    return `.${base}-account`;
  }
  if (safeId.startsWith(`${base}-`)) {
    return `.${safeId}`;
  }
  return `.${base}-${safeId}`;
}

export function defaultAccountFolder(base: AccountBaseId, id: string, homeHint?: string): string {
  const folderLeaf = accountFolderLeaf(base, id);
  const trimmed = homeHint?.trim() ?? "";
  if (trimmed === "") {
    return `~/${folderLeaf}`;
  }
  const trimmedHome = stripTrailingSeparators(trimmed);
  if (trimmedHome.endsWith("/") || trimmedHome.endsWith("\\")) {
    return `${trimmedHome}${folderLeaf}`;
  }
  const isWindowsStyle = /^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.includes("\\");
  const separator = isWindowsStyle ? "\\" : "/";
  return `${trimmedHome}${separator}${folderLeaf}`;
}

export function isAbsoluteAccountPath(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.startsWith("/")) {
    return trimmed.length > 1;
  }
  if (/^[A-Za-z]:[\\/]/.test(trimmed)) {
    return true;
  }
  return /^\\\\[^\\]+\\[^\\]+/.test(trimmed);
}

function validateAccountId(id: string, existingIds: Iterable<string>): AccountFormErrors["id"] {
  const trimmedId = id.trim();
  if (trimmedId === "") {
    return "idRequired";
  }
  if (!ACCOUNT_ID_PATTERN.test(trimmedId)) {
    return "idPattern";
  }
  if (ACCOUNT_BUILTIN_IDS.includes(trimmedId) || new Set(existingIds).has(trimmedId)) {
    return "idInUse";
  }
  return undefined;
}

function validateConfigDir(configDir: string): AccountFormErrors["configDir"] {
  const trimmedDir = configDir.trim();
  if (trimmedDir === "") {
    return "configDirRequired";
  }
  if (!isAbsoluteAccountPath(trimmedDir)) {
    return "configDirNotAbsolute";
  }
  return undefined;
}

export function validateAccountForm(input: AccountFormValidationInput): AccountFormErrors {
  const errors: AccountFormErrors = {};
  if (!isAccountBaseId(input.base)) {
    errors.base = "unsupportedBase";
  }
  if (input.label.trim() === "") {
    errors.label = "labelRequired";
  }
  const idError = validateAccountId(input.id, input.existingIds);
  if (idError) {
    errors.id = idError;
  }
  const configDirError = validateConfigDir(input.configDir);
  if (configDirError) {
    errors.configDir = configDirError;
  }
  return errors;
}

export function isAccountFormValid(errors: AccountFormErrors): boolean {
  return Object.keys(errors).length === 0;
}

function joinSubdirectory(dir: string, sub: string): string {
  if (dir.endsWith("/") || dir.endsWith("\\")) {
    return `${dir}${sub}`;
  }
  const isWindowsStyle = dir.includes("\\") || /^[A-Za-z]:/.test(dir);
  const separator = isWindowsStyle ? "\\" : "/";
  return `${dir}${separator}${sub}`;
}

export function buildAccountEnv(base: AccountBaseId, configDir: string): Record<string, string> {
  const dir = stripTrailingSeparators(configDir.trim());
  if (base === "claude") {
    return { CLAUDE_CONFIG_DIR: dir };
  }
  if (base === "codex") {
    return { CODEX_HOME: dir };
  }
  return {
    XDG_CONFIG_HOME: joinSubdirectory(dir, "config"),
    XDG_DATA_HOME: joinSubdirectory(dir, "data"),
    XDG_STATE_HOME: joinSubdirectory(dir, "state"),
  };
}

export function buildAccountConfigPatch(
  input: BuildAccountConfigPatchInput,
): MutableDaemonConfigPatch {
  const description = input.description?.trim() ?? "";
  const entry = {
    extends: input.base,
    label: input.label.trim(),
    ...(description ? { description } : {}),
    env: buildAccountEnv(input.base, input.configDir),
  };
  return { providers: { [input.id.trim()]: entry } };
}

function escapePowerShell(value: string): string {
  return value.replace(/[`"\r\n$]/g, (char) => POWERSHELL_ESCAPES[char] ?? char);
}

function escapePosixDoubleQuoted(value: string): string {
  return value.replace(/[\\"$`]/g, (char) => POSIX_ESCAPES[char] ?? char);
}

export function buildSignInCommand(
  base: AccountBaseId,
  env: Record<string, string>,
  shell: "powershell" | "posix",
): string {
  const pairs: Array<[string, string]> = [];
  for (const key of Object.keys(buildAccountEnv(base, "x"))) {
    const value = env[key];
    if (ENV_NAME_PATTERN.test(key) && typeof value === "string") {
      pairs.push([key, value]);
    }
  }
  if (shell === "powershell") {
    const assignments = pairs.map(([key, value]) => `$env:${key} = "${escapePowerShell(value)}"`);
    return `${assignments.join("; ")}; ${INVOCATION[base]}`;
  }
  const assignments = pairs.map(([key, value]) => `${key}="${escapePosixDoubleQuoted(value)}"`);
  return `${assignments.join(" ")} ${INVOCATION[base]}`;
}

export function listDerivedAccountsForBase(
  providers: Record<string, ProviderOverrideEntry | undefined> | null | undefined,
  base: AccountBaseId,
): DerivedAccount[] {
  if (!providers) {
    return [];
  }
  const result: DerivedAccount[] = [];
  for (const [id, value] of Object.entries(providers)) {
    if (!value || value.extends !== base || id === base) {
      continue;
    }
    let label = id;
    if (typeof value.label === "string" && value.label.trim() !== "") {
      label = value.label;
    }
    result.push({ id, label });
  }
  return result;
}

export function filterAccountBaseOptions(
  query: string,
  labels: Record<AccountBaseId, string>,
): AccountBaseId[] {
  const normalizedQuery = query.trim().toLowerCase();
  const bases = [...ACCOUNT_BASE_IDS];
  if (normalizedQuery === "") {
    return bases;
  }
  return bases.filter((base) => {
    const candidates = [base, BRAND_NAMES[base], labels[base], ...ACCOUNT_KEYWORDS];
    return candidates.some((candidate) => candidate.toLowerCase().includes(normalizedQuery));
  });
}

function parentDirectoryOf(path: string): string | null {
  const trimmedPath = stripTrailingSeparators(path);
  const separatorIndex = Math.max(trimmedPath.lastIndexOf("/"), trimmedPath.lastIndexOf("\\"));
  if (separatorIndex < 0) {
    return null;
  }
  if (separatorIndex === 0) {
    return "/";
  }
  const parent = trimmedPath.slice(0, separatorIndex);
  if (/^[A-Za-z]:$/.test(parent)) {
    return trimmedPath.slice(0, separatorIndex + 1);
  }
  return parent;
}

export function deriveHomeHintFromDirectoryEntries(
  entries: readonly AccountDirectoryEntry[] | null | undefined,
): string | null {
  if (!entries) {
    return null;
  }
  for (const entry of entries) {
    if (entry.kind !== "directory" || !isAbsoluteAccountPath(entry.path)) {
      continue;
    }
    const parent = parentDirectoryOf(entry.path.trim());
    if (parent !== null) {
      return parent;
    }
  }
  return null;
}

function resolveAutoFolder(
  current: AccountFormState,
  base: AccountBaseId,
  id: string,
  homeHint: string | null,
): FolderResolution {
  if (current.configDirEdited) {
    return { configDir: current.configDir, folderResetKey: current.folderResetKey };
  }
  const configDir = defaultAccountFolder(base, id, homeHint ?? undefined);
  const folderResetKey =
    configDir !== current.configDir ? current.folderResetKey + 1 : current.folderResetKey;
  return { configDir, folderResetKey };
}

function withValidation(next: AccountFormState): AccountFormState {
  const errors = validateAccountForm({
    base: next.base,
    label: next.label,
    id: next.id,
    configDir: next.configDir,
    existingIds: next.existingIds,
  });
  return { ...next, errors, canSubmit: isAccountFormValid(errors) };
}

function areStringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((value, index) => value === b[index]);
}

export function openAccountForm(snapshot: AccountFormSnapshot): AccountFormModel {
  const listeners = new Set<() => void>();
  let closed = false;
  const homeHint = normalizeHomeHint(snapshot.homeHint);
  const initialExistingIds = snapshot.existingIds ? [...snapshot.existingIds] : [];
  let state: AccountFormState = withValidation({
    base: snapshot.base,
    label: "",
    id: "",
    description: "",
    configDir: defaultAccountFolder(snapshot.base, "", homeHint ?? undefined),
    idEdited: false,
    configDirEdited: false,
    idResetKey: 0,
    folderResetKey: 0,
    homeHint,
    existingIds: initialExistingIds,
    errors: {},
    canSubmit: false,
  });

  function publish(patch: Partial<AccountFormState>): void {
    if (closed) {
      return;
    }
    state = withValidation({ ...state, ...patch });
    for (const listener of listeners) {
      listener();
    }
  }

  return {
    getState() {
      return state;
    },
    subscribe(listener) {
      if (closed) {
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close() {
      closed = true;
      listeners.clear();
    },
    setBase(base) {
      publish({ base, ...resolveAutoFolder(state, base, state.id, state.homeHint) });
    },
    setLabel(label) {
      const id = state.idEdited ? state.id : slugifyProviderId(label);
      const idResetKey = id !== state.id ? state.idResetKey + 1 : state.idResetKey;
      publish({
        label,
        id,
        idResetKey,
        ...resolveAutoFolder(state, state.base, id, state.homeHint),
      });
    },
    setId(id) {
      publish({
        id,
        idEdited: true,
        ...resolveAutoFolder(state, state.base, id, state.homeHint),
      });
    },
    setDescription(description) {
      publish({ description });
    },
    setConfigDir(configDir) {
      publish({ configDir, configDirEdited: true });
    },
    applyHomeHint(nextHomeHint) {
      const normalized = normalizeHomeHint(nextHomeHint);
      if (normalized === null) {
        publish({ homeHint: null });
        return;
      }
      publish({
        homeHint: normalized,
        ...resolveAutoFolder(state, state.base, state.id, normalized),
      });
    },
    applyExistingIds(existingIds) {
      if (areStringArraysEqual(state.existingIds, existingIds)) {
        return;
      }
      publish({ existingIds: [...existingIds] });
    },
  };
}
