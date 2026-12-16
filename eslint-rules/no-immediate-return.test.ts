import { noImmediateReturn } from './no-immediate-return.ts';
import { ruleTester } from './rule-tester.ts';

ruleTester.run('no-immediate-return', noImmediateReturn, {
  valid: [
    'function f() { return 1 + 2; }',
    'function f() { const x = 1; console.log(x); return x; }',
    'function f() { const x: number = 1; return x; }',
    'function f() { const x = 1; return x + 1; }',
    'function f() { const x = 1, y = 2; return x; }',
    'function f() { const x = () => x; return x; }',
    'function f() { const { a } = { a: 1 }; return a; }',
    'function f() { var x = 1; return x; }',
  ],
  invalid: [
    {
      code: 'function f() { const total = 1 + 2; return total; }',
      errors: [{ messageId: 'immediate', data: { name: 'total' } }],
      output: 'function f() { return 1 + 2; }',
    },
    {
      code: 'async function f() { const res = await run(); return res; }',
      errors: [{ messageId: 'immediate' }],
      output: 'async function f() { return await run(); }',
    },
    {
      code: 'function f(n: number) { switch (n) { case 1: { let x = n * 2; return x; } } return 0; }',
      errors: [{ messageId: 'immediate' }],
      output: 'function f(n: number) { switch (n) { case 1: { return n * 2; } } return 0; }',
    },
    {
      // Returned directly, an object literal would face excess-property
      // checks against the return type: reported, not fixed.
      code: 'interface Foo { a: number } function f(): Foo {\n  const x = { a: 1, extra: 2 };\n  return x;\n}',
      errors: [{ messageId: 'immediate' }],
      output: null,
    },
    {
      // Also when the object literal is nested in the initializer.
      code: 'interface Foo { a: number } function f(flag: boolean, o: Foo): Foo {\n  const v = flag ? { a: 1, extra: 2 } : o;\n  return v;\n}',
      errors: [{ messageId: 'immediate' }],
      output: null,
    },
    {
      // A comment inside the initializer survives the fix.
      code: 'function f() { const x = 1 + /* keep */ 2; return x; }',
      errors: [{ messageId: 'immediate' }],
      output: 'function f() { return 1 + /* keep */ 2; }',
    },
    {
      // An anonymous function takes its name from the variable: reported, not fixed.
      code: 'function f() { const handler = () => 1; return handler; }',
      errors: [{ messageId: 'immediate' }],
      output: null,
    },
    {
      code: 'function f() { const handler = function () { return 1; }; return handler; }',
      errors: [{ messageId: 'immediate' }],
      output: null,
    },
    {
      code: 'function f() { const Cls = class {}; return Cls; }',
      errors: [{ messageId: 'immediate' }],
      output: null,
    },
    {
      // A type assertion is erased, so the function is still named by the variable.
      code: 'type Fn = () => number; function f() { const handler = (() => 1) as Fn; return handler; }',
      errors: [{ messageId: 'immediate' }],
      output: null,
    },
    {
      code: 'type Fn = () => number; function f() { const h = (() => 1) satisfies Fn; return h; }',
      errors: [{ messageId: 'immediate' }],
      output: null,
    },
    {
      code: 'function f() { const h = (() => 1)!; return h; }',
      errors: [{ messageId: 'immediate' }],
      output: null,
    },
    {
      // An unbraced case body is checked through its SwitchCase.
      code: 'function f(n: number) { switch (n) { case 1: const x = n * 2; return x; } return 0; }',
      errors: [{ messageId: 'immediate' }],
      output: 'function f(n: number) { switch (n) { case 1: return n * 2; } return 0; }',
    },
    {
      // A comment inside the return statement would be lost: reported, not fixed.
      code: 'function f() { const x = 1 + 2; return /* c */ x; }',
      errors: [{ messageId: 'immediate' }],
      output: null,
    },
    {
      // A named function expression keeps its own name, so the fix is safe.
      code: 'function f() { const handler = function named() { return 1; }; return handler; }',
      errors: [{ messageId: 'immediate' }],
      output: 'function f() { return function named() { return 1; }; }',
    },
    {
      // A comment outside the expression would be lost: reported, not fixed.
      code: 'function f() {\n  // the sum\n  const x = 1 + 2;\n  // done\n  return x;\n}',
      errors: [{ messageId: 'immediate' }],
      output: null,
    },
  ],
});
