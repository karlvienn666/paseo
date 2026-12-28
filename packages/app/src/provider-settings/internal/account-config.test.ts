import { describe, expect, it, vi } from "vitest";
import {
  ACCOUNT_BASE_IDS,
  ACCOUNT_BUILTIN_IDS,
  ACCOUNT_ID_PATTERN,
  buildAccountConfigPatch,
  buildAccountEnv,
  buildSignInCommand,
  defaultAccountFolder,
  deriveHomeHintFromDirectoryEntries,
  filterAccountBaseOptions,
  isAbsoluteAccountPath,
  isAccountBaseId,
  isAccountFormValid,
  listDerivedAccountsForBase,
  openAccountForm,
  slugifyProviderId,
  validateAccountForm,
} from "./account-config";

const BASE_LABELS = {
  claude: "Claude account",
  codex: "Codex account",
  opencode: "OpenCode account",
};

function validInput(overrides: Partial<Parameters<typeof validateAccountForm>[0]> = {}) {
  return {
    base: "claude",
    label: "Claude Work",
    id: "claude-work",
    configDir: "/Users/alex/.claude-work",
    existingIds: [] as string[],
    ...overrides,
  };
}

describe("account constants and isAccountBaseId", () => {
  it("exposes only the three supported bases", () => {
    expect(ACCOUNT_BASE_IDS).toEqual(["claude", "codex", "opencode"]);
  });

  it("exposes the protocol provider id pattern and builtin ids", () => {
    expect(ACCOUNT_ID_PATTERN.source).toBe("^[a-z][a-z0-9-]*$");
    expect(ACCOUNT_BUILTIN_IDS).toEqual(["claude", "codex", "copilot", "opencode", "pi", "omp"]);
  });

  it.each(["claude", "codex", "opencode"])("accepts base %s", (value) => {
    expect(isAccountBaseId(value)).toBe(true);
  });

  it.each(["copilot", "pi", "omp", "claude-work", "Claude", "acp", "", undefined, null, 42, {}])(
    "rejects non-base %s",
    (value) => {
      expect(isAccountBaseId(value)).toBe(false);
    },
  );
});

describe("slugifyProviderId", () => {
  it.each([
    ["Claude Work", "claude-work"],
    ["Work Account #2", "work-account-2"],
    ["Café Déjà", "cafe-deja"],
    ["2nd Claude", "nd-claude"],
    ["Claude_2", "claude-2"],
    ["123", ""],
    ["!!!", ""],
    ["", ""],
    ["   ", ""],
  ])("slugifies %j to %j", (input, expected) => {
    expect(slugifyProviderId(input)).toBe(expected);
  });
});

describe("defaultAccountFolder", () => {
  it.each([
    ["claude", "claude-work", "/Users/alex", "/Users/alex/.claude-work"],
    ["claude", "work", "/Users/alex", "/Users/alex/.claude-work"],
    ["claude", "personal", "/Users/alex", "/Users/alex/.claude-personal"],
    ["claude", "", "/Users/alex", "/Users/alex/.claude-account"],
    ["claude", "claude", "/Users/alex", "/Users/alex/.claude-account"],
    ["claude", "claude-work", "/Users/alex/", "/Users/alex/.claude-work"],
    ["claude", "claude-work", "/Users/alex///", "/Users/alex/.claude-work"],
    ["claude", "claude-work", "/", "/.claude-work"],
    ["codex", "codex-work", "/Users/alex", "/Users/alex/.codex-work"],
    ["codex", "work", "/Users/alex", "/Users/alex/.codex-work"],
    ["codex", "codex", "/Users/alex", "/Users/alex/.codex-account"],
    ["opencode", "opencode-work", "/Users/alex", "/Users/alex/.opencode-work"],
    ["opencode", "work", "/Users/alex", "/Users/alex/.opencode-work"],
  ] as const)("defaultAccountFolder(%s, %j, %j) -> %s", (base, id, homeHint, expected) => {
    expect(defaultAccountFolder(base, id, homeHint)).toBe(expected);
  });

  it.each([
    ["claude", "claude-work", "C:\\Users\\alex", "C:\\Users\\alex\\.claude-work"],
    ["claude", "claude-work", "C:\\Users\\alex\\", "C:\\Users\\alex\\.claude-work"],
    ["claude", "claude-work", "C:\\", "C:\\.claude-work"],
    ["claude", "claude-work", "C:/", "C:/.claude-work"],
    ["codex", "codex-work", "C:\\Users\\alex", "C:\\Users\\alex\\.codex-work"],
    ["opencode", "opencode-work", "C:\\Users\\alex\\", "C:\\Users\\alex\\.opencode-work"],
    ["claude", "claude-work", "\\\\server\\share\\", "\\\\server\\share\\.claude-work"],
  ] as const)("windows home %j -> %s", (base, id, homeHint, expected) => {
    expect(defaultAccountFolder(base, id, homeHint)).toBe(expected);
  });

  it("uses ~/<leaf> placeholder only when homeHint is omitted or blank", () => {
    expect(defaultAccountFolder("claude", "claude-work")).toBe("~/.claude-work");
    expect(defaultAccountFolder("claude", "claude-work", undefined)).toBe("~/.claude-work");
    expect(defaultAccountFolder("claude", "claude-work", "")).toBe("~/.claude-work");
    expect(defaultAccountFolder("claude", "claude-work", "   ")).toBe("~/.claude-work");
    expect(defaultAccountFolder("codex", "work")).toBe("~/.codex-work");
    expect(defaultAccountFolder("opencode", "")).toBe("~/.opencode-account");
  });

  it("never produces the primary .claude/.codex/.opencode folder", () => {
    for (const base of ACCOUNT_BASE_IDS) {
      const leaves = ["", base, "123", "!!!", base + "-"].map((id) =>
        defaultAccountFolder(base, id, "/Users/alex"),
      );
      for (const folder of leaves) {
        expect(folder).not.toBe(`/.${base}`);
        expect(folder).not.toBe(`/Users/alex/.${base}`);
      }
    }
  });
});

describe("isAbsoluteAccountPath", () => {
  it.each([
    "/Users/alex/.claude-work",
    "/home/a",
    "  /home/a  ",
    "C:\\Users\\alex\\.claude-work",
    "C:/Users/alex/.claude-work",
    "c:\\work",
    "C:\\",
    "\\\\server\\share\\claude-work",
    "\\\\server\\share",
  ])("accepts absolute path %j", (value) => {
    expect(isAbsoluteAccountPath(value)).toBe(true);
  });

  it.each([
    "",
    "   ",
    "/",
    "~",
    "~/...",
    "~/.claude-work",
    "~\\...",
    "~\\claude-work",
    "./foo",
    ".\\foo",
    "foo/bar",
    "foo",
    "C:foo",
    "\\\\server",
    "\\\\server\\",
  ])("rejects non-absolute or root-only path %j", (value) => {
    expect(isAbsoluteAccountPath(value)).toBe(false);
  });
});

describe("validateAccountForm and isAccountFormValid", () => {
  it("returns no errors for a valid account and reports valid", () => {
    const errors = validateAccountForm(validInput({ existingIds: new Set(["claude2"]) }));
    expect(errors).toStrictEqual({});
    expect(isAccountFormValid(errors)).toBe(true);
  });

  it("requires a non-blank label", () => {
    expect(validateAccountForm(validInput({ label: "   " }))).toStrictEqual({
      label: "labelRequired",
    });
  });

  it.each(["copilot", "antigravity", "acp", "pi", "omp", "Claude"])(
    "rejects unsupported base %s",
    (base) => {
      expect(validateAccountForm(validInput({ base }))).toStrictEqual({
        base: "unsupportedBase",
      });
    },
  );

  it("reports idRequired for an empty or whitespace id", () => {
    expect(validateAccountForm(validInput({ id: "" }))).toStrictEqual({ id: "idRequired" });
    expect(validateAccountForm(validInput({ id: "   " }))).toStrictEqual({ id: "idRequired" });
  });

  it.each(["Claude_2", "2nd-claude", "my account", "a_b", "-lead", "claude.work", "Éclair"])(
    "reports idPattern for %j",
    (id) => {
      expect(validateAccountForm(validInput({ id }))).toStrictEqual({ id: "idPattern" });
    },
  );

  it("reports idInUse for every builtin id", () => {
    for (const id of ACCOUNT_BUILTIN_IDS) {
      expect(validateAccountForm(validInput({ id, existingIds: [] }))).toStrictEqual({
        id: "idInUse",
      });
    }
  });

  it("reports idInUse for ids already in existingIds, ignoring surrounding spaces", () => {
    expect(
      validateAccountForm(validInput({ id: "claude2", existingIds: ["claude2", "claude3"] })),
    ).toStrictEqual({ id: "idInUse" });
    expect(
      validateAccountForm(validInput({ id: " claude3 ", existingIds: ["claude3"] })),
    ).toStrictEqual({ id: "idInUse" });
    expect(
      validateAccountForm(validInput({ id: "claude-work-2", existingIds: ["claude2", "claude3"] })),
    ).toStrictEqual({});
  });

  it("reports configDirRequired for blank folder and configDirNotAbsolute for ~ or relative", () => {
    expect(validateAccountForm(validInput({ configDir: "" }))).toStrictEqual({
      configDir: "configDirRequired",
    });
    expect(validateAccountForm(validInput({ configDir: "  " }))).toStrictEqual({
      configDir: "configDirRequired",
    });
    for (const configDir of ["~", "~/.claude-work", "~\\work", "foo/bar", "./work", "/"]) {
      expect(validateAccountForm(validInput({ configDir }))).toStrictEqual({
        configDir: "configDirNotAbsolute",
      });
    }
  });

  it("collects all errors at once and never emits undefined-valued keys", () => {
    const errors = validateAccountForm(
      validInput({ base: "acp", label: "", id: "", configDir: "~/.x" }),
    );
    expect(errors).toStrictEqual({
      base: "unsupportedBase",
      label: "labelRequired",
      id: "idRequired",
      configDir: "configDirNotAbsolute",
    });
    expect(isAccountFormValid(errors)).toBe(false);
    expect(isAccountFormValid({})).toBe(true);
    expect(isAccountFormValid({ id: "idInUse" })).toBe(false);
  });
});

describe("buildAccountEnv", () => {
  it("sets only CLAUDE_CONFIG_DIR for Claude, never HOME", () => {
    const env = buildAccountEnv("claude", "/example/claude-work");
    expect(env).toEqual({ CLAUDE_CONFIG_DIR: "/example/claude-work" });
    expect(Object.keys(env)).toEqual(["CLAUDE_CONFIG_DIR"]);
    expect(env).not.toHaveProperty("HOME");
  });

  it("sets only CODEX_HOME for Codex, preserving POSIX and Windows paths verbatim", () => {
    expect(buildAccountEnv("codex", "/example/codex-work")).toEqual({
      CODEX_HOME: "/example/codex-work",
    });
    expect(buildAccountEnv("codex", "C:\\Users\\alex\\.codex-work")).toEqual({
      CODEX_HOME: "C:\\Users\\alex\\.codex-work",
    });
    expect(buildAccountEnv("codex", "C:\\Users\\alex\\.codex-work\\")).toEqual({
      CODEX_HOME: "C:\\Users\\alex\\.codex-work",
    });
  });

  it("sets the three XDG directories for OpenCode and never OPENCODE_CONFIG_DIR", () => {
    const posix = buildAccountEnv("opencode", "/Users/alex/.opencode-work");
    expect(posix).toEqual({
      XDG_CONFIG_HOME: "/Users/alex/.opencode-work/config",
      XDG_DATA_HOME: "/Users/alex/.opencode-work/data",
      XDG_STATE_HOME: "/Users/alex/.opencode-work/state",
    });
    expect(Object.keys(posix)).toEqual(["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"]);
    expect(posix).not.toHaveProperty("OPENCODE_CONFIG_DIR");

    const windows = buildAccountEnv("opencode", "C:\\Users\\alex\\.opencode-work");
    expect(windows).toEqual({
      XDG_CONFIG_HOME: "C:\\Users\\alex\\.opencode-work\\config",
      XDG_DATA_HOME: "C:\\Users\\alex\\.opencode-work\\data",
      XDG_STATE_HOME: "C:\\Users\\alex\\.opencode-work\\state",
    });
  });

  it("strips trailing slashes except root / and drive root C:\\", () => {
    expect(buildAccountEnv("claude", "/Users/alex/.claude-work///")).toEqual({
      CLAUDE_CONFIG_DIR: "/Users/alex/.claude-work",
    });
    expect(buildAccountEnv("opencode", "/Users/alex/.opencode-work/")).toEqual({
      XDG_CONFIG_HOME: "/Users/alex/.opencode-work/config",
      XDG_DATA_HOME: "/Users/alex/.opencode-work/data",
      XDG_STATE_HOME: "/Users/alex/.opencode-work/state",
    });
    expect(buildAccountEnv("opencode", "C:\\Users\\alex\\.opencode-work\\")).toEqual({
      XDG_CONFIG_HOME: "C:\\Users\\alex\\.opencode-work\\config",
      XDG_DATA_HOME: "C:\\Users\\alex\\.opencode-work\\data",
      XDG_STATE_HOME: "C:\\Users\\alex\\.opencode-work\\state",
    });
    expect(buildAccountEnv("opencode", "/")).toEqual({
      XDG_CONFIG_HOME: "/config",
      XDG_DATA_HOME: "/data",
      XDG_STATE_HOME: "/state",
    });
    expect(buildAccountEnv("opencode", "C:\\")).toEqual({
      XDG_CONFIG_HOME: "C:\\config",
      XDG_DATA_HOME: "C:\\data",
      XDG_STATE_HOME: "C:\\state",
    });
    expect(buildAccountEnv("opencode", "\\\\server\\share\\oc")).toEqual({
      XDG_CONFIG_HOME: "\\\\server\\share\\oc\\config",
      XDG_DATA_HOME: "\\\\server\\share\\oc\\data",
      XDG_STATE_HOME: "\\\\server\\share\\oc\\state",
    });
  });

  it("emits only non-secret directory locator keys and unique paths per account (AC11/AC12)", () => {
    const allowed: Record<string, string[]> = {
      claude: ["CLAUDE_CONFIG_DIR"],
      codex: ["CODEX_HOME"],
      opencode: ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"],
    };
    for (const base of ACCOUNT_BASE_IDS) {
      const a = buildAccountEnv(base, `/home/alex/.${base}-a`);
      const b = buildAccountEnv(base, `/home/alex/.${base}-b`);
      expect(Object.keys(a)).toEqual(allowed[base]);
      for (const value of Object.values(a)) {
        expect(value).toContain(`${base}-a`);
      }
      expect(a).not.toEqual(b);
    }
  });
});

describe("buildAccountConfigPatch", () => {
  it("builds the exact Claude patch with description and never sets HOME (AC7)", () => {
    const patch = buildAccountConfigPatch({
      base: "claude",
      id: "claude-work",
      label: "Claude Work",
      description: "Work login",
      configDir: "/example/claude-work",
    });
    expect(patch).toEqual({
      providers: {
        "claude-work": {
          extends: "claude",
          label: "Claude Work",
          description: "Work login",
          env: { CLAUDE_CONFIG_DIR: "/example/claude-work" },
        },
      },
    });
    expect(patch.providers?.["claude-work"]?.env).not.toHaveProperty("HOME");
  });

  it("omits description when omitted or whitespace-only and trims id/label/description", () => {
    const without = buildAccountConfigPatch({
      base: "claude",
      id: " claude-work ",
      label: " Claude Work ",
      configDir: "/example/claude-work",
    });
    expect(without).toEqual({
      providers: {
        "claude-work": {
          extends: "claude",
          label: "Claude Work",
          env: { CLAUDE_CONFIG_DIR: "/example/claude-work" },
        },
      },
    });
    const entry = without.providers?.["claude-work"];
    expect(entry).not.toHaveProperty("description");
    expect(entry).not.toHaveProperty("params");
    expect(entry).not.toHaveProperty("models");

    const blank = buildAccountConfigPatch({
      base: "claude",
      id: "claude-work",
      label: "Claude Work",
      description: "   ",
      configDir: "/example/claude-work",
    });
    expect(blank.providers?.["claude-work"]).not.toHaveProperty("description");

    const padded = buildAccountConfigPatch({
      base: "claude",
      id: "claude-work",
      label: "Claude Work",
      description: "  Work login  ",
      configDir: "/example/claude-work",
    });
    expect(padded.providers?.["claude-work"]).toHaveProperty("description", "Work login");
  });

  it("contains only the new provider key so existing claude2/claude3 are never rewritten (AC15)", () => {
    const patch = buildAccountConfigPatch({
      base: "claude",
      id: "claude-new",
      label: "New",
      configDir: "/home/alex/.claude-new",
    });
    expect(Object.keys(patch.providers ?? {})).toEqual(["claude-new"]);
  });

  it("builds exact Codex and OpenCode patches (AC8/AC9)", () => {
    expect(
      buildAccountConfigPatch({
        base: "codex",
        id: "codex-work",
        label: "Codex Work",
        configDir: "/example/codex-work",
      }),
    ).toEqual({
      providers: {
        "codex-work": {
          extends: "codex",
          label: "Codex Work",
          env: { CODEX_HOME: "/example/codex-work" },
        },
      },
    });

    expect(
      buildAccountConfigPatch({
        base: "codex",
        id: "codex-win",
        label: "Codex Win",
        configDir: "C:\\Users\\alex\\.codex-work",
      }).providers?.["codex-win"],
    ).toMatchObject({ env: { CODEX_HOME: "C:\\Users\\alex\\.codex-work" } });

    expect(
      buildAccountConfigPatch({
        base: "opencode",
        id: "opencode-work",
        label: "OpenCode Work",
        configDir: "C:\\Users\\alex\\.opencode-work",
      }),
    ).toEqual({
      providers: {
        "opencode-work": {
          extends: "opencode",
          label: "OpenCode Work",
          env: {
            XDG_CONFIG_HOME: "C:\\Users\\alex\\.opencode-work\\config",
            XDG_DATA_HOME: "C:\\Users\\alex\\.opencode-work\\data",
            XDG_STATE_HOME: "C:\\Users\\alex\\.opencode-work\\state",
          },
        },
      },
    });
  });
});

describe("buildSignInCommand", () => {
  it("formats Claude for PowerShell and POSIX", () => {
    const winEnv = buildAccountEnv("claude", "C:\\Users\\alex\\.claude-work");
    const posixEnv = buildAccountEnv("claude", "/Users/alex/.claude-work");
    expect(buildSignInCommand("claude", winEnv, "powershell")).toBe(
      '$env:CLAUDE_CONFIG_DIR = "C:\\Users\\alex\\.claude-work"; claude',
    );
    expect(buildSignInCommand("claude", posixEnv, "posix")).toBe(
      'CLAUDE_CONFIG_DIR="/Users/alex/.claude-work" claude',
    );
    expect(buildSignInCommand("claude", posixEnv, "powershell")).toBe(
      '$env:CLAUDE_CONFIG_DIR = "/Users/alex/.claude-work"; claude',
    );
  });

  it("formats Codex for PowerShell and POSIX", () => {
    const winEnv = buildAccountEnv("codex", "C:\\Users\\alex\\.codex-work");
    const posixEnv = buildAccountEnv("codex", "/example/codex-work");
    expect(buildSignInCommand("codex", winEnv, "powershell")).toBe(
      '$env:CODEX_HOME = "C:\\Users\\alex\\.codex-work"; codex login',
    );
    expect(buildSignInCommand("codex", posixEnv, "posix")).toBe(
      'CODEX_HOME="/example/codex-work" codex login',
    );
  });

  it("formats OpenCode XDG trio in canonical order for PowerShell and POSIX", () => {
    const winEnv = buildAccountEnv("opencode", "C:\\Users\\alex\\.opencode-work");
    const posixEnv = buildAccountEnv("opencode", "/Users/alex/.opencode-work");
    expect(buildSignInCommand("opencode", winEnv, "powershell")).toBe(
      '$env:XDG_CONFIG_HOME = "C:\\Users\\alex\\.opencode-work\\config"; $env:XDG_DATA_HOME = "C:\\Users\\alex\\.opencode-work\\data"; $env:XDG_STATE_HOME = "C:\\Users\\alex\\.opencode-work\\state"; opencode auth login',
    );
    expect(buildSignInCommand("opencode", posixEnv, "posix")).toBe(
      'XDG_CONFIG_HOME="/Users/alex/.opencode-work/config" XDG_DATA_HOME="/Users/alex/.opencode-work/data" XDG_STATE_HOME="/Users/alex/.opencode-work/state" opencode auth login',
    );
  });

  it("emits only canonical keys in canonical order regardless of input key order or extras", () => {
    const shuffled = {
      HOME: "/Users/alex",
      XDG_STATE_HOME: "/s",
      OPENCODE_CONFIG_DIR: "/evil",
      XDG_DATA_HOME: "/d",
      XDG_CONFIG_HOME: "/c",
    };
    expect(buildSignInCommand("opencode", shuffled, "posix")).toBe(
      'XDG_CONFIG_HOME="/c" XDG_DATA_HOME="/d" XDG_STATE_HOME="/s" opencode auth login',
    );
    expect(buildSignInCommand("opencode", shuffled, "powershell")).toBe(
      '$env:XDG_CONFIG_HOME = "/c"; $env:XDG_DATA_HOME = "/d"; $env:XDG_STATE_HOME = "/s"; opencode auth login',
    );
  });

  it("escapes PowerShell backtick, quote, dollar, CR and LF with backtick escaped first", () => {
    expect(
      buildSignInCommand(
        "claude",
        { CLAUDE_CONFIG_DIR: "C:\\Users\\O'Brien $home\\.claude-work" },
        "powershell",
      ),
    ).toBe('$env:CLAUDE_CONFIG_DIR = "C:\\Users\\O\'Brien `$home\\.claude-work"; claude');

    expect(
      buildSignInCommand("claude", { CLAUDE_CONFIG_DIR: 'a`b"c$d  e\r\nf\\g' }, "powershell"),
    ).toBe('$env:CLAUDE_CONFIG_DIR = "a``b`"c`$d  e`r`nf\\g"; claude');

    expect(buildSignInCommand("claude", { CLAUDE_CONFIG_DIR: "`$" }, "powershell")).toBe(
      '$env:CLAUDE_CONFIG_DIR = "```$"; claude',
    );
  });

  it("escapes POSIX double-quoted values in a single pass", () => {
    expect(buildSignInCommand("claude", { CLAUDE_CONFIG_DIR: '/home/a b/"q"$x' }, "posix")).toBe(
      'CLAUDE_CONFIG_DIR="/home/a b/\\"q\\"\\$x" claude',
    );
    expect(buildSignInCommand("claude", { CLAUDE_CONFIG_DIR: 'a\\b"c$d`e' }, "posix")).toBe(
      'CLAUDE_CONFIG_DIR="a\\\\b\\"c\\$d\\`e" claude',
    );
    expect(buildSignInCommand("claude", { CLAUDE_CONFIG_DIR: "`\\" }, "posix")).toBe(
      'CLAUDE_CONFIG_DIR="\\`\\\\" claude',
    );
  });
});

describe("listDerivedAccountsForBase", () => {
  it("lists only matching derived accounts in key order with label fallback, without mutating input", () => {
    const accounts = Object.freeze({
      claude: Object.freeze({ label: "Claude" }),
      "claude-work": Object.freeze({
        extends: "claude",
        label: "Claude Work",
        env: Object.freeze({ CLAUDE_CONFIG_DIR: "/w" }),
      }),
      "codex-work": Object.freeze({ extends: "codex", label: "Codex Work" }),
      "claude-personal": Object.freeze({ extends: "claude" }),
      "claude-blank": Object.freeze({ extends: "claude", label: "   " }),
      "claude-nonstring": Object.freeze({ extends: "claude", label: 42 }),
      "acp-custom": Object.freeze({ extends: "acp", label: "ACP" }),
      plain: Object.freeze({ label: "Plain" }),
      missing: undefined,
    });
    const snapshotBefore = JSON.parse(JSON.stringify(accounts));

    expect(listDerivedAccountsForBase(accounts, "claude")).toEqual([
      { id: "claude-work", label: "Claude Work" },
      { id: "claude-personal", label: "claude-personal" },
      { id: "claude-blank", label: "claude-blank" },
      { id: "claude-nonstring", label: "claude-nonstring" },
    ]);
    expect(listDerivedAccountsForBase(accounts, "codex")).toEqual([
      { id: "codex-work", label: "Codex Work" },
    ]);
    expect(accounts).toEqual(snapshotBefore);
  });

  it("excludes base id itself even if config declares extends on it", () => {
    const providers = {
      claude: { extends: "claude", label: "Self" },
      "claude-work": { extends: "claude", label: "Work" },
    };
    expect(listDerivedAccountsForBase(providers, "claude")).toEqual([
      { id: "claude-work", label: "Work" },
    ]);
  });

  it("handles null/undefined providers", () => {
    expect(listDerivedAccountsForBase(undefined, "claude")).toEqual([]);
    expect(listDerivedAccountsForBase(null, "codex")).toEqual([]);
  });
});

describe("filterAccountBaseOptions", () => {
  it.each([
    ["", ["claude", "codex", "opencode"]],
    ["   ", ["claude", "codex", "opencode"]],
    ["claude", ["claude"]],
    ["  CLAUDE  ", ["claude"]],
    ["codex", ["codex"]],
    ["OpenCode", ["opencode"]],
    ["account", ["claude", "codex", "opencode"]],
    ["Account", ["claude", "codex", "opencode"]],
    ["login", ["claude", "codex", "opencode"]],
    ["LOGIN", ["claude", "codex", "opencode"]],
    ["zzz-no-match-123", []],
  ])("query %j -> %j", (query, expected) => {
    expect(filterAccountBaseOptions(query, BASE_LABELS)).toEqual(expected);
  });

  it("matches localized row labels alongside base ids and brand names", () => {
    const labels = {
      claude: "Compte professionnel",
      codex: "Compte Codex",
      opencode: "Compte OpenCode",
    };
    expect(filterAccountBaseOptions("professionnel", labels)).toEqual(["claude"]);
    expect(filterAccountBaseOptions("compte", labels)).toEqual(["claude", "codex", "opencode"]);
    expect(filterAccountBaseOptions("claude", labels)).toEqual(["claude"]);
  });
});

describe("deriveHomeHintFromDirectoryEntries", () => {
  it("returns the parent of the first absolute directory entry", () => {
    expect(
      deriveHomeHintFromDirectoryEntries([
        { path: "/Users/alex/.claude", kind: "directory" },
        { path: "/Users/alex/.codex", kind: "directory" },
      ]),
    ).toBe("/Users/alex");
  });

  it("skips files and non-absolute paths before the first valid directory", () => {
    expect(
      deriveHomeHintFromDirectoryEntries([
        { path: "/Users/alex/file.txt", kind: "file" },
        { path: "~/.config", kind: "directory" },
        { path: "relative/.config", kind: "directory" },
        { path: "C:\\Users\\alex\\.codex", kind: "directory" },
      ]),
    ).toBe("C:\\Users\\alex");
  });

  it("preserves Windows drive root C:\\ and POSIX root /", () => {
    expect(deriveHomeHintFromDirectoryEntries([{ path: "C:\\Users", kind: "directory" }])).toBe(
      "C:\\",
    );
    expect(deriveHomeHintFromDirectoryEntries([{ path: "C:/Users", kind: "directory" }])).toBe(
      "C:/",
    );
    expect(deriveHomeHintFromDirectoryEntries([{ path: "/Users", kind: "directory" }])).toBe("/");
    expect(
      deriveHomeHintFromDirectoryEntries([{ path: "C:\\Users\\alex", kind: "directory" }]),
    ).toBe("C:\\Users");
  });

  it("returns null when no directory entry resolves", () => {
    expect(deriveHomeHintFromDirectoryEntries(undefined)).toBeNull();
    expect(deriveHomeHintFromDirectoryEntries([])).toBeNull();
    expect(
      deriveHomeHintFromDirectoryEntries([
        { path: "/Users/alex/file.txt", kind: "file" },
        { path: "~/.config", kind: "directory" },
      ]),
    ).toBeNull();
  });
});

describe("openAccountForm", () => {
  it("seeds initial state from snapshot and validates immediately", () => {
    const model = openAccountForm({ base: "claude" });
    expect(model.getState()).toStrictEqual({
      base: "claude",
      label: "",
      id: "",
      description: "",
      configDir: "~/.claude-account",
      idEdited: false,
      configDirEdited: false,
      idResetKey: 0,
      folderResetKey: 0,
      homeHint: null,
      existingIds: [],
      errors: {
        label: "labelRequired",
        id: "idRequired",
        configDir: "configDirNotAbsolute",
      },
      canSubmit: false,
    });
    model.close();

    const ids = ["codex2"];
    const seeded = openAccountForm({ base: "codex", homeHint: " /Users/alex/ ", existingIds: ids });
    const state = seeded.getState();
    expect(state.homeHint).toBe("/Users/alex");
    expect(state.configDir).toBe("/Users/alex/.codex-account");
    expect(state.existingIds).toEqual(["codex2"]);
    expect(state.existingIds).not.toBe(ids);
    seeded.close();
  });

  it("keeps getState() reference identical between mutations and replaces it on publish", () => {
    const model = openAccountForm({ base: "claude", homeHint: "/Users/alex" });
    const initial = model.getState();
    expect(model.getState()).toBe(initial);
    expect(model.getState()).toBe(initial);

    model.setLabel("Claude Work");
    const afterLabel = model.getState();
    expect(afterLabel).not.toBe(initial);
    expect(model.getState()).toBe(afterLabel);

    model.setDescription("Work login");
    expect(model.getState()).not.toBe(afterLabel);
    model.close();
  });

  it("notifies subscribers synchronously, supports unsubscribe, and close() is idempotent", () => {
    const model = openAccountForm({ base: "claude", homeHint: "/Users/alex" });
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribeFirst = model.subscribe(first);
    model.subscribe(second);

    model.setLabel("Work");
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    unsubscribeFirst();
    unsubscribeFirst();
    model.setDescription("Notes");
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);

    model.close();
    model.close();
    model.setLabel("After Close");
    expect(second).toHaveBeenCalledTimes(2);

    const late = vi.fn();
    const unsubscribeLate = model.subscribe(late);
    model.setLabel("Still Closed");
    expect(late).not.toHaveBeenCalled();
    unsubscribeLate();
  });

  it("auto-fills id and folder from label and bumps reset keys only on string changes", () => {
    const model = openAccountForm({ base: "claude", homeHint: "/Users/alex" });

    model.setLabel("Claude Work");
    let state = model.getState();
    expect(state.label).toBe("Claude Work");
    expect(state.id).toBe("claude-work");
    expect(state.idEdited).toBe(false);
    expect(state.configDir).toBe("/Users/alex/.claude-work");
    expect(state.idResetKey).toBe(1);
    expect(state.folderResetKey).toBe(1);
    expect(state.errors).toStrictEqual({});
    expect(state.canSubmit).toBe(true);

    model.setLabel("Claude  Work!");
    state = model.getState();
    expect(state.label).toBe("Claude  Work!");
    expect(state.id).toBe("claude-work");
    expect(state.idResetKey).toBe(1);
    expect(state.folderResetKey).toBe(1);

    model.setLabel("Work");
    state = model.getState();
    expect(state.id).toBe("work");
    expect(state.configDir).toBe("/Users/alex/.claude-work");
    expect(state.idResetKey).toBe(2);
    expect(state.folderResetKey).toBe(1);

    model.close();
  });

  it("setId marks idEdited without bumping idResetKey and still drives folder until configDirEdited", () => {
    const model = openAccountForm({ base: "claude", homeHint: "/Users/alex" });
    model.setLabel("Claude Work");
    model.setId("custom-id");
    let state = model.getState();
    expect(state.id).toBe("custom-id");
    expect(state.idEdited).toBe(true);
    expect(state.idResetKey).toBe(1);
    expect(state.configDir).toBe("/Users/alex/.claude-custom-id");
    expect(state.folderResetKey).toBe(2);

    model.setLabel("Another Label");
    state = model.getState();
    expect(state.label).toBe("Another Label");
    expect(state.id).toBe("custom-id");
    expect(state.idResetKey).toBe(1);

    model.setId("Claude_2");
    state = model.getState();
    expect(state.id).toBe("Claude_2");
    expect(state.idEdited).toBe(true);
    expect(state.idResetKey).toBe(1);
    expect(state.errors.id).toBe("idPattern");
    expect(state.canSubmit).toBe(false);

    model.setConfigDir("/manual/folder");
    const folderKeyAfterManual = model.getState().folderResetKey;
    model.setId("other-id");
    model.setLabel("Third Label");
    model.setBase("codex");
    model.applyHomeHint("C:\\Users\\other");
    state = model.getState();
    expect(state.configDir).toBe("/manual/folder");
    expect(state.configDirEdited).toBe(true);
    expect(state.folderResetKey).toBe(folderKeyAfterManual);

    model.close();
  });

  it("setBase recomputes folder from current id while !configDirEdited and leaves label/id alone", () => {
    const model = openAccountForm({ base: "claude", homeHint: "/Users/alex" });
    model.setLabel("Work");
    model.setBase("codex");
    let state = model.getState();
    expect(state.base).toBe("codex");
    expect(state.label).toBe("Work");
    expect(state.id).toBe("work");
    expect(state.configDir).toBe("/Users/alex/.codex-work");
    expect(state.folderResetKey).toBe(2);
    expect(state.idResetKey).toBe(1);

    model.setConfigDir("/manual/codex");
    model.setBase("opencode");
    state = model.getState();
    expect(state.base).toBe("opencode");
    expect(state.configDir).toBe("/manual/codex");
    expect(state.folderResetKey).toBe(2);

    model.close();
  });

  it("setConfigDir sets configDirEdited, never bumps folderResetKey, and gates canSubmit on absolute paths", () => {
    const model = openAccountForm({ base: "claude", homeHint: "/Users/alex" });
    model.setLabel("Work");
    const keyBefore = model.getState().folderResetKey;

    model.setConfigDir("~/.claude-custom");
    let state = model.getState();
    expect(state.configDir).toBe("~/.claude-custom");
    expect(state.configDirEdited).toBe(true);
    expect(state.folderResetKey).toBe(keyBefore);
    expect(state.errors.configDir).toBe("configDirNotAbsolute");
    expect(state.canSubmit).toBe(false);

    model.setConfigDir("");
    expect(model.getState().errors.configDir).toBe("configDirRequired");
    expect(model.getState().canSubmit).toBe(false);

    model.setConfigDir("C:\\Users\\alex\\.claude-custom");
    state = model.getState();
    expect(state.errors).toStrictEqual({});
    expect(state.canSubmit).toBe(true);
    expect(state.folderResetKey).toBe(keyBefore);

    model.close();
  });

  it("applyHomeHint upgrades ~ placeholder once and leaves manual folder edits alone", () => {
    const model = openAccountForm({ base: "claude" });
    model.setLabel("Claude Work");
    expect(model.getState().configDir).toBe("~/.claude-work");
    expect(model.getState().canSubmit).toBe(false);

    const listener = vi.fn();
    model.subscribe(listener);
    model.applyHomeHint(" /Users/alex/ ");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(model.getState().homeHint).toBe("/Users/alex");
    expect(model.getState().configDir).toBe("/Users/alex/.claude-work");
    expect(model.getState().folderResetKey).toBe(2);
    expect(model.getState().canSubmit).toBe(true);

    model.applyHomeHint("/Users/alex");
    expect(model.getState().folderResetKey).toBe(2);
    expect(model.getState().configDir).toBe("/Users/alex/.claude-work");

    model.applyHomeHint(null);
    expect(model.getState().homeHint).toBeNull();
    expect(model.getState().configDir).toBe("/Users/alex/.claude-work");

    model.setConfigDir("/manual/dir");
    model.applyHomeHint("C:\\Users\\alex");
    expect(model.getState().homeHint).toBe("C:\\Users\\alex");
    expect(model.getState().configDir).toBe("/manual/dir");
    model.close();
  });

  it("applyHomeHint initial value is used at open when provided", () => {
    const model = openAccountForm({ base: "opencode", homeHint: "C:\\Users\\alex" });
    expect(model.getState().configDir).toBe("C:\\Users\\alex\\.opencode-account");
    model.setLabel("OpenCode Work");
    expect(model.getState().id).toBe("opencode-work");
    expect(model.getState().configDir).toBe("C:\\Users\\alex\\.opencode-work");
    model.close();
  });

  it("applyExistingIds revalidates without resetting input and skips redundant publishes on equal arrays", () => {
    const model = openAccountForm({
      base: "claude",
      homeHint: "/Users/alex",
      existingIds: ["claude"],
    });
    model.setLabel("Claude Work");
    const listener = vi.fn();
    model.subscribe(listener);

    model.applyExistingIds(["claude-work", "claude2"]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(model.getState().errors.id).toBe("idInUse");
    expect(model.getState().canSubmit).toBe(false);

    const beforeEqualCall = model.getState();
    model.applyExistingIds(["claude-work", "claude2"]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(model.getState()).toBe(beforeEqualCall);

    model.applyExistingIds([]);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(model.getState().errors).toStrictEqual({});
    expect(model.getState().canSubmit).toBe(true);

    model.setId("claude2");
    model.applyExistingIds(["other"]);
    expect(model.getState().id).toBe("claude2");
    expect(model.getState().idEdited).toBe(true);
    model.close();
  });

  it("setDescription updates description and preserves reset keys", () => {
    const model = openAccountForm({ base: "codex", homeHint: "/Users/alex" });
    model.setLabel("Codex Work");
    const before = model.getState();
    model.setDescription("Second login");
    const after = model.getState();
    expect(after.description).toBe("Second login");
    expect(after.idResetKey).toBe(before.idResetKey);
    expect(after.folderResetKey).toBe(before.folderResetKey);
    expect(after.canSubmit).toBe(true);
    model.close();
  });
});
