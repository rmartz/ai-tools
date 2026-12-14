import { describe, it, expect } from 'vitest';
import {
  decideDependabotRefresh,
  isRebaseRefusal,
  isTemporaryRefusal,
  isUntrackedReply,
  type DependabotCommandRequest,
  type DependabotTimeline,
} from '../src/dependabot-refresh.js';

const NOW = new Date('2026-10-26T12:00:00Z');

/** An ISO timestamp `minutes` before NOW. */
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const makeRequest = (over: Partial<DependabotCommandRequest> = {}): DependabotCommandRequest => ({
  command: 'rebase',
  at: ago(2),
  acknowledgedAt: null,
  ...over,
});

const makeTimeline = (over: Partial<DependabotTimeline> = {}): DependabotTimeline => ({
  body: 'Bumps foo from 1.0.0 to 1.1.0.',
  requests: [],
  replies: [],
  lastPushAt: ago(600),
  ...over,
});

const POLICY = {
  pendingMinutes: 10,
  acknowledgedPendingMinutes: 30,
  maxAttempts: 3,
  temporaryRefusalCooldownMinutes: 45,
  maxTemporaryRefusals: 2,
};

const decide = (over: Partial<DependabotTimeline>) =>
  decideDependabotRefresh(makeTimeline(over), NOW, POLICY);

describe('isRebaseRefusal', () => {
  it('matches the edited-by-someone-else refusal', () => {
    expect(
      isRebaseRefusal(
        "This PR has been edited by someone other than Dependabot. That means Dependabot can't rebase it.",
      ),
    ).toBe(true);
  });

  it('matches the false already-up-to-date refusal', () => {
    expect(isRebaseRefusal('Looks like this PR is already up-to-date with main!')).toBe(true);
  });

  it('does not match an unrelated reply', () => {
    expect(isRebaseRefusal('Sorry, only users with push access can use that command.')).toBe(false);
  });
});

describe('decideDependabotRefresh: no request this cycle', () => {
  it('posts rebase when there has never been a request', () => {
    expect(decide({})).toMatchObject({ action: 'post', command: 'rebase' });
  });

  it('posts rebase when the only request predates the last push', () => {
    const requests = [makeRequest({ command: 'recreate', at: ago(700) })];
    expect(decide({ requests })).toMatchObject({ action: 'post', command: 'rebase' });
  });

  it('posts rebase over a failed marker left from an earlier cycle', () => {
    expect(decide({ body: 'Dependabot rebase failed' })).toMatchObject({
      action: 'post',
      command: 'rebase',
    });
  });
});

describe('decideDependabotRefresh: pending', () => {
  it('waits while the body says Dependabot is rebasing', () => {
    const requests = [makeRequest({ at: ago(45) })];
    expect(decide({ requests, body: 'Dependabot is rebasing this PR' }).action).toBe('wait');
  });

  it('waits on a fresh unacknowledged request', () => {
    expect(decide({ requests: [makeRequest({ at: ago(5) })] }).action).toBe('wait');
  });

  it('waits on an acknowledged request inside the longer window', () => {
    const requests = [makeRequest({ at: ago(25), acknowledgedAt: ago(20) })];
    expect(decide({ requests }).action).toBe('wait');
  });
});

describe('decideDependabotRefresh: rejection', () => {
  it('escalates a refused rebase to recreate', () => {
    const requests = [makeRequest({ at: ago(5) })];
    const replies = [{ at: ago(4), body: 'Looks like this PR is already up-to-date with main!' }];
    expect(decide({ requests, replies })).toMatchObject({ action: 'post', command: 'recreate' });
  });

  it('escalates to a human when a recreate is refused', () => {
    const requests = [
      makeRequest({ at: ago(9) }),
      makeRequest({ command: 'recreate', at: ago(5) }),
    ];
    const replies = [
      { at: ago(8), body: "edited by someone other than Dependabot. That means Dependabot can't" },
      { at: ago(4), body: "edited by someone other than Dependabot. That means Dependabot can't" },
    ];
    expect(decide({ requests, replies }).action).toBe('escalate');
  });

  it('steps up to recreate when the body reports a failed rebase', () => {
    const requests = [makeRequest({ at: ago(5) })];
    expect(decide({ requests, body: 'Dependabot rebase failed' })).toMatchObject({
      action: 'post',
      command: 'recreate',
    });
  });

  it('escalates on a Dependabot reply it does not recognise', () => {
    const requests = [makeRequest({ at: ago(5) })];
    const replies = [
      { at: ago(4), body: 'Sorry, only users with push access can use that command.' },
    ];
    expect(decide({ requests, replies }).action).toBe('escalate');
  });

  it('ignores a reply that predates the latest request', () => {
    const requests = [makeRequest({ at: ago(5) })];
    const replies = [{ at: ago(6), body: 'Looks like this PR is already up-to-date with main!' }];
    expect(decide({ requests, replies }).action).toBe('wait');
  });
});

describe('decideDependabotRefresh: no response', () => {
  it('re-posts an unacknowledged rebase after the pending window', () => {
    expect(decide({ requests: [makeRequest({ at: ago(15) })] })).toMatchObject({
      action: 'post',
      command: 'rebase',
    });
  });

  it('re-posts the same recreate command, not a rebase', () => {
    const requests = [
      makeRequest({ at: ago(60) }),
      makeRequest({ command: 'recreate', at: ago(15) }),
    ];
    const replies = [{ at: ago(59), body: 'already up-to-date with main' }];
    expect(decide({ requests, replies })).toMatchObject({ action: 'post', command: 'recreate' });
  });

  it('re-posts an acknowledged request once the longer window passes', () => {
    const requests = [makeRequest({ at: ago(40), acknowledgedAt: ago(35) })];
    expect(decide({ requests }).action).toBe('post');
  });

  it('escalates once the retry cap is reached', () => {
    const requests = [ago(50), ago(35), ago(20)].map((at) => makeRequest({ at }));
    expect(decide({ requests }).action).toBe('escalate');
  });
});

const UNTRACKED_REPLY =
  "I can't perform [the requested action](https://github.com/o/r/pull/7#issuecomment-1) because I don't have any knowledge about this pull request.";

describe('isUntrackedReply', () => {
  it('matches the no-knowledge reply', () => {
    expect(isUntrackedReply(UNTRACKED_REPLY)).toBe(true);
  });

  it('does not match a rebase refusal', () => {
    expect(isUntrackedReply('Looks like this PR is already up-to-date with main!')).toBe(false);
  });
});

describe('decideDependabotRefresh: untracked PR', () => {
  it('closes when Dependabot replies it has no knowledge of the PR', () => {
    const requests = [makeRequest({ command: 'recreate', at: ago(5) })];
    const replies = [{ at: ago(4), body: UNTRACKED_REPLY }];
    expect(decide({ requests, replies }).action).toBe('close');
  });

  it('closes on an earlier no-knowledge reply even with a newer unanswered request', () => {
    const requests = [makeRequest({ at: ago(20) }), makeRequest({ at: ago(2) })];
    const replies = [{ at: ago(19), body: UNTRACKED_REPLY }];
    expect(decide({ requests, replies }).action).toBe('close');
  });

  it('ignores a no-knowledge reply that predates the last Dependabot push', () => {
    const replies = [{ at: ago(700), body: UNTRACKED_REPLY }];
    expect(decide({ replies })).toMatchObject({ action: 'post', command: 'rebase' });
  });
});

const TEMPORARY_REPLY =
  "I can't perform [the requested action](https://github.com/o/r/pull/7#issuecomment-1) because this pull request was recently created and I'm still getting up to speed on it. Please try again later.";

describe('isTemporaryRefusal', () => {
  it('matches the still-getting-up-to-speed reply', () => {
    expect(isTemporaryRefusal(TEMPORARY_REPLY)).toBe(true);
  });

  it('does not match another reply that says to try again later', () => {
    expect(isTemporaryRefusal('Something went wrong. Please try again later.')).toBe(false);
  });
});

describe('decideDependabotRefresh: temporary refusal', () => {
  it('cools down until the cooldown since the reply has passed', () => {
    // The request itself is already older than the cooldown; only the reply is not.
    const requests = [makeRequest({ at: ago(50) })];
    const replies = [{ at: ago(44), body: TEMPORARY_REPLY }];
    expect(decide({ requests, replies }).action).toBe('cool-down');
  });

  it('re-posts rebase, not recreate, once the cooldown has passed', () => {
    const requests = [makeRequest({ at: ago(47) })];
    const replies = [{ at: ago(46), body: TEMPORARY_REPLY }];
    expect(decide({ requests, replies })).toMatchObject({ action: 'post', command: 'rebase' });
  });

  it('re-posts recreate when recreate was the refused command', () => {
    const requests = [makeRequest({ command: 'recreate', at: ago(47) })];
    const replies = [{ at: ago(46), body: TEMPORARY_REPLY }];
    expect(decide({ requests, replies })).toMatchObject({ action: 'post', command: 'recreate' });
  });

  it('escalates once the limit of refusals in a row is reached', () => {
    const requests = [makeRequest({ at: ago(120) }), makeRequest({ at: ago(5) })];
    const replies = [
      { at: ago(119), body: TEMPORARY_REPLY },
      { at: ago(4), body: TEMPORARY_REPLY },
    ];
    expect(decide({ requests, replies }).action).toBe('escalate');
  });

  it('counts a request once when two refusals follow it', () => {
    const requests = [makeRequest({ at: ago(20) }), makeRequest({ at: ago(5) })];
    const replies = [
      { at: ago(4), body: TEMPORARY_REPLY },
      { at: ago(3), body: TEMPORARY_REPLY },
    ];
    expect(decide({ requests, replies }).action).toBe('cool-down');
  });

  it('keeps the refusal count across an unanswered post', () => {
    const requests = [ago(120), ago(60), ago(5)].map((at) => makeRequest({ at }));
    const replies = [
      { at: ago(119), body: TEMPORARY_REPLY },
      { at: ago(4), body: TEMPORARY_REPLY },
    ];
    expect(decide({ requests, replies }).action).toBe('escalate');
  });

  it('restarts the refusal count after a different reply', () => {
    const requests = [
      makeRequest({ at: ago(120) }),
      makeRequest({ at: ago(70) }),
      makeRequest({ command: 'recreate', at: ago(5) }),
    ];
    const replies = [
      { at: ago(119), body: TEMPORARY_REPLY },
      { at: ago(69), body: 'Looks like this PR is already up-to-date with main!' },
      { at: ago(4), body: TEMPORARY_REPLY },
    ];
    expect(decide({ requests, replies }).action).toBe('cool-down');
  });

  it('retries even when unanswered posts plus the refused one reach maxAttempts', () => {
    const requests = [ago(90), ago(75), ago(60)].map((at) => makeRequest({ at }));
    const replies = [{ at: ago(59), body: TEMPORARY_REPLY }];
    expect(decide({ requests, replies }).action).toBe('post');
  });

  it('leaves a refused post out of the unanswered attempts', () => {
    const requests = [ago(90), ago(75), ago(15)].map((at) => makeRequest({ at }));
    const replies = [{ at: ago(74), body: TEMPORARY_REPLY }];
    expect(decide({ requests, replies }).action).toBe('post');
  });

  it('still caps unanswered posts made around a refused one', () => {
    const requests = [ago(120), ago(105), ago(40), ago(15)].map((at) => makeRequest({ at }));
    const replies = [{ at: ago(104), body: TEMPORARY_REPLY }];
    expect(decide({ requests, replies }).action).toBe('escalate');
  });

  it('acts on another reply to the same request over a temporary refusal', () => {
    const requests = [makeRequest({ at: ago(5) })];
    const replies = [
      { at: ago(4), body: TEMPORARY_REPLY },
      { at: ago(3), body: 'Looks like this PR is already up-to-date with main!' },
    ];
    expect(decide({ requests, replies })).toMatchObject({ action: 'post', command: 'recreate' });
  });
});
