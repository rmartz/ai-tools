/**
 * Group pull requests into **conflict lanes**: connected components of the
 * "shares a changed file" relation. Two PRs in different lanes touch disjoint
 * files, so they can merge in either order without one going stale on the
 * other. Two PRs in one lane cannot both stay current, so a lane is worked one
 * PR (its leader) at a time.
 *
 * Pure: the caller supplies each PR's changed paths, so the grouping is
 * deterministic and testable without `gh`.
 */

export interface LaneMember {
  number: number;
  paths: readonly string[];
}

/** A lane's member PR numbers, ascending, plus the files that join them. */
export interface ConflictLane {
  members: number[];
  sharedPaths: string[];
}

function find(parent: Map<number, number>, n: number): number {
  let root = n;
  while (parent.get(root) !== root) root = parent.get(root) ?? root;
  // Path compression: point every node on the walk straight at the root.
  let node = n;
  while (node !== root) {
    const next = parent.get(node) ?? root;
    parent.set(node, root);
    node = next;
  }
  return root;
}

/**
 * Partition `prs` into conflict lanes. A PR that shares no path with any other
 * is a lane of one. Lanes are ordered by their lowest PR number.
 */
export function buildConflictLanes(prs: readonly LaneMember[]): ConflictLane[] {
  const parent = new Map(prs.map((pr) => [pr.number, pr.number]));
  const owners = new Map<string, number[]>();
  for (const pr of prs) {
    for (const path of new Set(pr.paths))
      owners.set(path, [...(owners.get(path) ?? []), pr.number]);
  }
  for (const nums of owners.values()) {
    const [first, ...rest] = nums;
    if (first === undefined) continue;
    for (const n of rest) parent.set(find(parent, n), find(parent, first));
  }

  const groups = new Map<number, number[]>();
  for (const pr of prs) {
    const root = find(parent, pr.number);
    groups.set(root, [...(groups.get(root) ?? []), pr.number]);
  }
  return [...groups.values()]
    .map((members) => {
      const set = new Set(members);
      const sharedPaths = [...owners.entries()]
        .filter(([, nums]) => nums.filter((n) => set.has(n)).length > 1)
        .map(([path]) => path)
        .sort();
      return { members: [...members].sort((a, b) => a - b), sharedPaths };
    })
    .sort((a, b) => (a.members[0] ?? 0) - (b.members[0] ?? 0));
}

/**
 * Pick a lane's leader: the member with the lowest `rank` (lower is better),
 * ties broken by the lowest PR number so the oldest bump lands first. Returns
 * `undefined` for an empty lane.
 */
export function pickLeader(lane: ConflictLane, rank: (pr: number) => number): number | undefined {
  return [...lane.members].sort((a, b) => rank(a) - rank(b) || a - b)[0];
}
