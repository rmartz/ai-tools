import { kebabCaseFilename } from './kebab-case-filename.ts';
import { ruleTester } from './rule-tester.ts';

const code = 'export const x = 1;';

ruleTester.run('kebab-case-filename', kebabCaseFilename, {
  valid: [
    { code, filename: 'src/pr-diff.ts' },
    { code, filename: 'src/bin/pr-diff.ts' },
    { code, filename: 'test/skill-dispatch.test.ts' },
    { code, filename: 'src/index.ts' },
    { code, filename: 'src/v2-client.ts' },
    { code, filename: 'src/.dot-config.ts' },
  ],
  invalid: [
    {
      code,
      filename: 'src/foo_bar.ts',
      errors: [{ messageId: 'notKebab', data: { name: 'foo_bar.ts' } }],
    },
    { code, filename: 'src/fooBar.ts', errors: [{ messageId: 'notKebab' }] },
    { code, filename: 'src/FooBar.test.ts', errors: [{ messageId: 'notKebab' }] },
    { code, filename: 'src/foo--bar.ts', errors: [{ messageId: 'notKebab' }] },
  ],
});
