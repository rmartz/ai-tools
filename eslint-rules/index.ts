import { kebabCaseFilename } from './kebab-case-filename.ts';
import { noImmediateReturn } from './no-immediate-return.ts';

/** This repository's own ESLint rules, registered as the `local` plugin. */
export const localPlugin = {
  meta: { name: 'local' },
  rules: {
    'kebab-case-filename': kebabCaseFilename,
    'no-immediate-return': noImmediateReturn,
  },
};
