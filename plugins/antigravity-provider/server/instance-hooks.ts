import { z } from "zod";
import {
  DirectoryFieldValueSchema,
  type ProviderConfigField,
  type ProviderInstanceContext,
  type ProviderInstanceHooks,
} from "@getpaseo/plugin/server/provider";

const SettingsSchema = z.object({
  configDir: DirectoryFieldValueSchema.optional(),
  credentialSource: z.enum(["cli_login", "api_key"]).default("cli_login"),
});

type Settings = z.infer<typeof SettingsSchema>;

const FIELDS: readonly ProviderConfigField[] = [
  {
    type: "directory",
    key: "configDir",
    label: "Config folder",
    description:
      "Defaults to your OS Antigravity login. Managed and Custom use a separate file-based login under this folder.",
  },
  {
    type: "select",
    key: "credentialSource",
    label: "Credential source",
    default: "cli_login",
    options: [
      { value: "cli_login", label: "Google sign-in" },
      { value: "api_key", label: "Gemini API key" },
    ],
  },
  {
    type: "secret",
    key: "apiKey",
    label: "API key",
    required: true,
    visibleWhen: { key: "credentialSource", equals: "api_key" },
  },
];

/**
 * Setting SSH_CONNECTION tells agy 1.5.14+ to store and read its Google OAuth token from
 * <home>/.gemini/antigravity-cli/antigravity-oauth-token instead of the single OS keyring entry.
 */
const ISOLATED_SSH_CONNECTION = "paseo-isolated";

/** What would sign a launch in, or redirect its credential store, behind the instance's back. */
const AMBIENT_AUTH_ENV = [
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "SSH_CONNECTION",
  "SSH_CLIENT",
  "SSH_TTY",
];

function resolveIsolatedHome(context: ProviderInstanceContext<Settings>): string | undefined {
  const configured = context.directories.configDir?.path;
  if (Object.hasOwn(context.env, "HOME") || Object.hasOwn(context.env, "USERPROFILE")) {
    const explicit = context.env.HOME ?? context.env.USERPROFILE;
    if (explicit !== undefined && explicit.trim().length === 0) {
      throw new Error(
        `Provider "${context.id}" has a blank HOME or USERPROFILE override; remove it or set a valid directory.`,
      );
    }
    if (explicit && explicit.trim().length > 0) return explicit.trim();
  }
  return configured;
}

function resolveSshConnection(context: ProviderInstanceContext<Settings>): string {
  const explicit = context.env.SSH_CONNECTION;
  return explicit && explicit.trim().length > 0 ? explicit : ISOLATED_SSH_CONNECTION;
}

export function createAntigravityInstanceHooks(): ProviderInstanceHooks<Settings> {
  return {
    instanceSettings: { fields: FIELDS, schema: SettingsSchema },

    resolveInstance(context) {
      const {
        directories: { configDir },
        settings,
        secrets,
      } = context;
      const isolatedHome = resolveIsolatedHome(context);
      const { credentialSource } = settings;
      const env: Record<string, string> = {};

      if (configDir) {
        env.HOME = configDir.path;
        env.USERPROFILE = configDir.path;
        env.SSH_CONNECTION = ISOLATED_SSH_CONNECTION;
      }

      if (credentialSource === "api_key" && secrets.apiKey) {
        env.GEMINI_API_KEY = secrets.apiKey;
      }

      const usesAmbientLogin = !isolatedHome && credentialSource === "cli_login";
      return { env, unsetEnv: usesAmbientLogin ? [] : AMBIENT_AUTH_ENV };
    },

    signInCommand(context) {
      if (context.settings.credentialSource !== "cli_login") return undefined;
      const isolatedHome = resolveIsolatedHome(context);
      if (!isolatedHome) return ["agy", "login"];
      return [
        `HOME=${isolatedHome}`,
        `USERPROFILE=${isolatedHome}`,
        `SSH_CONNECTION=${resolveSshConnection(context)}`,
        "agy",
        "login",
      ];
    },
  };
}

export const antigravityInstanceHooks = createAntigravityInstanceHooks();
