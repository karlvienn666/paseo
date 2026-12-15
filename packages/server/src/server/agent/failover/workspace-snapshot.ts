import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { TakeoverWorkspaceSnapshot } from "../provider-switch/index.js";

const execFileAsync = promisify(execFile);
const SNAPSHOT_TIMEOUT_MS = 1_500;
const MAX_SNAPSHOT_FILES = 30;

async function runGit(cwd: string, args: readonly string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", [...args], {
      cwd,
      timeout: SNAPSHOT_TIMEOUT_MS,
      maxBuffer: 256 * 1024,
      windowsHide: true,
    });
    return stdout;
  } catch {
    return null;
  }
}

function parseShortStat(
  raw: string | null,
): { additions: number; deletions: number; filesChanged: number } | null {
  if (!raw || !raw.trim()) return null;
  const filesMatch = raw.match(/(\d+)\s+files?\s+changed/i);
  const insMatch = raw.match(/(\d+)\s+insertions?\(\+\)/i);
  const delMatch = raw.match(/(\d+)\s+deletions?\(-\)/i);
  if (!filesMatch && !insMatch && !delMatch) return null;
  return {
    filesChanged: filesMatch ? Number(filesMatch[1]) : 0,
    additions: insMatch ? Number(insMatch[1]) : 0,
    deletions: delMatch ? Number(delMatch[1]) : 0,
  };
}

/**
 * Deterministically collects live git workspace facts for handoff without spending LLM tokens.
 * Always fast, timeout-bounded, and safe on non-git directories.
 */
export async function collectTakeoverWorkspaceSnapshot(
  cwd: string,
): Promise<TakeoverWorkspaceSnapshot | null> {
  if (!cwd) return null;

  const [branchRaw, porcelainRaw, shortstatRaw] = await Promise.all([
    runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]),
    runGit(cwd, ["status", "--porcelain=v1", "--untracked-files=normal"]),
    runGit(cwd, ["diff", "--shortstat", "HEAD"]),
  ]);

  if (branchRaw === null && porcelainRaw === null) {
    return null;
  }

  const branch = branchRaw?.trim() || null;
  const changedFiles = (porcelainRaw ?? "")
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .slice(0, MAX_SNAPSHOT_FILES);
  const isDirty = changedFiles.length > 0;
  const diffStat = parseShortStat(shortstatRaw);

  return {
    branch,
    isDirty,
    ...(diffStat ? { diffStat } : {}),
    ...(changedFiles.length > 0 ? { changedFiles } : {}),
  };
}
