import { describe, it, expect, vi, beforeEach } from 'vitest';

// `gh` is a real-world boundary — mock the runtime so the test is hermetic.
const boundedRun = vi.fn();
vi.mock('@rmartz/agent-runtime', () => ({ boundedRun }));

const { normalizeDirectory, parseDependabotConfig, readDependabotConfig } =
  await import('../src/dependabot-config.js');

const noWait = { sleep: async () => {} };
const ok = (stdout: string) => ({ stdout, stderr: '', code: 0, timedOut: false });
const fail = { stdout: '', stderr: 'HTTP 404', code: 1, timedOut: false };

beforeEach(() => {
  boundedRun.mockReset();
});

describe('normalizeDirectory', () => {
  it('reads the job API root `/.` as `/`', () => {
    expect(normalizeDirectory('/.')).toBe('/');
  });

  it('adds a leading slash and drops trailing ones', () => {
    expect(normalizeDirectory('app//')).toBe('/app');
  });

  it('keeps the root when the path is only slashes', () => {
    expect(normalizeDirectory('///')).toBe('/');
  });
});

describe('parseDependabotConfig', () => {
  it('reads ecosystem, directories, target branch and group', () => {
    const yml = [
      'version: 2',
      'updates:',
      '  - package-ecosystem: npm',
      '    directories: ["/", "/web"]',
      '    target-branch: develop',
      '  - package-ecosystem: github-actions',
      '    directory: /',
      '    multi-ecosystem-group: infra',
    ].join('\n');
    expect(parseDependabotConfig(yml)).toEqual([
      {
        ecosystem: 'npm',
        directories: ['/', '/web'],
        targetBranch: 'develop',
        multiEcosystemGroup: null,
      },
      {
        ecosystem: 'github-actions',
        directories: ['/'],
        targetBranch: null,
        multiEcosystemGroup: 'infra',
      },
    ]);
  });

  it('skips an entry with no ecosystem', () => {
    expect(parseDependabotConfig('updates:\n  - directory: /\n')).toEqual([]);
  });

  it('throws when there is no updates list', () => {
    expect(() => parseDependabotConfig('version: 2\n')).toThrow('no `updates` list');
  });
});

describe('readDependabotConfig', () => {
  it('falls back to dependabot.yaml when dependabot.yml is missing', async () => {
    boundedRun.mockImplementation(async (_cmd: string, argv: string[]) =>
      argv.some((a) => a.endsWith('dependabot.yaml'))
        ? ok('updates:\n  - package-ecosystem: pip\n    directory: /\n')
        : fail,
    );
    const read = await readDependabotConfig('o/r', noWait);
    expect(read).toEqual({
      entries: [
        { ecosystem: 'pip', directories: ['/'], targetBranch: null, multiEcosystemGroup: null },
      ],
    });
  });

  it('reports an error when neither file can be read', async () => {
    boundedRun.mockResolvedValue(fail);
    expect(await readDependabotConfig('o/r', noWait)).toEqual({
      error: 'no readable .github/dependabot.yml',
    });
  });
});
