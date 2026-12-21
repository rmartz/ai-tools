import { normalizeDirectory, type DependabotEntry } from './dependabot-config.js';
import type { ScanJob, ScanTarget } from './dependabot-scan-api.js';

/**
 * Which scans to start for a repo's `dependabot.yml` entries, and which earlier
 * jobs scanned them. An entry in a multi-ecosystem group can only be scanned with
 * its group, so a group is one target however many entries it has.
 */

/** One scan to start: its target and the entries it covers. */
export interface PlannedScan {
  label: string;
  target: ScanTarget;
  entries: DependabotEntry[];
}

/** Group the entries into scan targets, keeping only those the filters select. */
export function planTargets(
  entries: DependabotEntry[],
  filter: { ecosystem?: string; directory?: string } = {},
): PlannedScan[] {
  const dir = filter.directory === undefined ? null : normalizeDirectory(filter.directory);
  const selected = entries.filter(
    (e) =>
      (filter.ecosystem === undefined || e.ecosystem === filter.ecosystem) &&
      (dir === null || e.directories.includes(dir)),
  );
  const planned: PlannedScan[] = [];
  for (const e of selected) {
    const group = e.multiEcosystemGroup;
    if (group === null) {
      const directory = e.directories.find((d) => !d.includes('*')) ?? e.directories[0] ?? '/';
      planned.push({
        label: `${e.ecosystem} ${directory}`,
        target: { kind: 'entry', ecosystem: e.ecosystem, directory, targetBranch: e.targetBranch },
        entries: [e],
      });
      continue;
    }
    const existing = planned.find((p) => p.target.kind === 'group' && p.target.group === group);
    if (existing) existing.entries.push(e);
    else planned.push({ label: `group ${group}`, target: { kind: 'group', group }, entries: [e] });
  }
  return planned;
}

/** Whether a job scanned the planned target. */
export function jobMatches(p: PlannedScan, job: ScanJob): boolean {
  if (p.target.kind === 'group') return job.multiEcosystemGroup === p.target.group;
  return p.entries.some(
    (e) => e.ecosystem === job.ecosystem && job.directories.some((d) => e.directories.includes(d)),
  );
}
