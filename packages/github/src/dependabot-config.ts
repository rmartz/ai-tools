import { parse } from 'yaml';
import { ghCall, type GhCallOptions } from './gh-call.js';

/**
 * The `updates` entries of a repo's `.github/dependabot.yml`: what a
 * version-update scan is started for. Only the fields a scan needs are read.
 */

export interface DependabotEntry {
  /** `package-ecosystem` as spelled in the file (`github-actions`, with a hyphen). */
  ecosystem: string;
  /** `directory`, or every one of `directories`, normalized by {@link normalizeDirectory}. */
  directories: string[];
  /** `target-branch`, or `null` for the default branch. */
  targetBranch: string | null;
  /** `multi-ecosystem-group`: an entry in one can only be scanned with its group. */
  multiEcosystemGroup: string | null;
}

export type ConfigRead = { entries: DependabotEntry[] } | { error: string };

const CONFIG_PATHS = ['.github/dependabot.yml', '.github/dependabot.yaml'];

/**
 * Normalize a Dependabot directory so the file's spelling and the job API's
 * match: jobs report the root as `/.`, the file says `/`.
 */
export function normalizeDirectory(dir: string): string {
  let d = dir.trim();
  if (!d.startsWith('/')) d = `/${d}`;
  if (d.endsWith('/.')) d = d.slice(0, -1);
  // A loop, not `/\/+$/`: that regex backtracks polynomially on a long run of `/`.
  let end = d.length;
  while (end > 0 && d[end - 1] === '/') end--;
  return end === 0 ? '/' : d.slice(0, end);
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function entryDirectories(raw: Record<string, unknown>): string[] {
  const list = Array.isArray(raw['directories']) ? raw['directories'] : [raw['directory']];
  return list.filter((d): d is string => typeof d === 'string').map(normalizeDirectory);
}

/** Parse a `dependabot.yml` body. Throws when the text is not a config with `updates`. */
export function parseDependabotConfig(text: string): DependabotEntry[] {
  const doc: unknown = parse(text);
  const updates = (doc as { updates?: unknown } | null)?.updates;
  if (!Array.isArray(updates)) throw new Error('no `updates` list');
  const entries: DependabotEntry[] = [];
  for (const item of updates) {
    if (item === null || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const ecosystem = optionalString(raw['package-ecosystem']);
    const directories = entryDirectories(raw);
    if (ecosystem === null || directories.length === 0) continue;
    entries.push({
      ecosystem,
      directories,
      targetBranch: optionalString(raw['target-branch']),
      multiEcosystemGroup: optionalString(raw['multi-ecosystem-group']),
    });
  }
  return entries;
}

/** Read and parse the repo's Dependabot config from its default branch. */
export async function readDependabotConfig(
  repo: string,
  call: GhCallOptions = {},
): Promise<ConfigRead> {
  for (const path of CONFIG_PATHS) {
    const text = await ghCall(
      {
        argv: [
          'gh',
          'api',
          `repos/${repo}/contents/${path}`,
          '-H',
          'Accept: application/vnd.github.raw',
        ],
      },
      null,
      call,
    );
    if (text === null) continue;
    try {
      return { entries: parseDependabotConfig(text) };
    } catch (err) {
      return { error: `${path}: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  return { error: 'no readable .github/dependabot.yml' };
}
