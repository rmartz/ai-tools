import { RuleTester } from '@typescript-eslint/rule-tester';
import { afterAll, describe, it } from 'vitest';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

/**
 * A RuleTester that parses each case as TypeScript, matching the root config.
 * The rules here are syntax-only (the root config is not type-aware), so no
 * project or fixture tsconfig is needed.
 */
export const ruleTester = new RuleTester();
