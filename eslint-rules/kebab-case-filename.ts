import path from 'node:path';

import { createRule } from './create-rule.ts';

/** One kebab-case segment: lowercase letters and digits, single hyphens between words. */
const KEBAB_SEGMENT = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * File names are kebab-case everywhere (`pr-diff.ts`, `skill-dispatch.test.ts`).
 * A `snake_case` or `camelCase` stem splits one concept across two spellings and
 * breaks the shared-stem pairing of a module and its CLI (`pr-diff.ts` +
 * `bin/pr-diff.ts`). Each dot-separated segment of the base name is checked, so
 * suffixes like `.test` and `.d` stay allowed; a leading dot (`.eslintrc.ts`)
 * is ignored. Not auto-fixed: a rename touches
 * every importer.
 */
export const kebabCaseFilename = createRule({
  name: 'kebab-case-filename',
  meta: {
    type: 'suggestion',
    docs: { description: 'Require kebab-case file names.' },
    messages: {
      notKebab:
        'File name `{{name}}` is not kebab-case. Rename it to lowercase words joined by `-`.',
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    return {
      Program(node) {
        const name = path.basename(context.filename);
        const segments = name.replace(/^\./, '').split('.').slice(0, -1);
        if (segments.every((segment) => KEBAB_SEGMENT.test(segment))) return;
        context.report({ node, messageId: 'notKebab', data: { name } });
      },
    };
  },
});
