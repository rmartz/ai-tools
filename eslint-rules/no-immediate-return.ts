import type { TSESTree } from '@typescript-eslint/utils';
import { AST_NODE_TYPES } from '@typescript-eslint/utils';

import { createRule } from './create-rule.ts';

type VisitorKeys = Readonly<Record<string, readonly string[] | undefined>>;

/** Narrows an AST child slot's value to a node. */
function isNode(value: unknown): value is TSESTree.Node {
  return typeof value === 'object' && value !== null && 'type' in value;
}

/** True when `node` is or contains an object literal (`[{ a: 1 }]`, `f ? { a: 1 } : o`). */
function containsObjectLiteral(node: TSESTree.Node, visitorKeys: VisitorKeys): boolean {
  if (node.type === AST_NODE_TYPES.ObjectExpression) return true;
  const keys = visitorKeys[node.type] ?? [];
  return Object.entries(node)
    .filter(([key]) => keys.includes(key))
    .flatMap(([, child]: [string, unknown]) => (Array.isArray(child) ? child : [child]))
    .some((item: unknown) => isNode(item) && containsObjectLiteral(item, visitorKeys));
}

/**
 * True when `init` is an anonymous function or class, which takes its `.name`
 * from the binding (`const handler = () => 1` names it `handler`). Returning it
 * directly would leave it unnamed. Type-only wrappers are erased at runtime, so
 * they don't block the naming and are looked through.
 */
function takesBindingName(init: TSESTree.Expression): boolean {
  if (
    init.type === AST_NODE_TYPES.TSAsExpression ||
    init.type === AST_NODE_TYPES.TSSatisfiesExpression ||
    init.type === AST_NODE_TYPES.TSNonNullExpression
  )
    return takesBindingName(init.expression);
  return (
    init.type === AST_NODE_TYPES.ArrowFunctionExpression ||
    ((init.type === AST_NODE_TYPES.FunctionExpression ||
      init.type === AST_NODE_TYPES.ClassExpression) &&
      init.id === null)
  );
}

/**
 * "No spurious variables": a variable bound only to be returned on the next
 * line is noise — return the expression directly. Leaves an annotated variable
 * alone (`const x: Foo = …` can be there for its type check), and auto-fixes
 * only when no comment would be lost. An initializer containing an object
 * literal is reported but not fixed: returned directly, the literal becomes
 * subject to excess-property checks against the return type, which the
 * variable avoided. An anonymous function or class is also reported but not
 * fixed, since it takes its `.name` from the variable.
 */
export const noImmediateReturn = createRule({
  name: 'no-immediate-return',
  meta: {
    type: 'suggestion',
    fixable: 'code',
    docs: {
      description: 'Disallow binding a variable only to return it on the next line.',
    },
    messages: {
      immediate: '`{{name}}` is only returned on the next line. Return the expression directly.',
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    const { sourceCode } = context;

    function check(statements: TSESTree.Statement[]): void {
      statements.forEach((statement, index) => {
        const next = statements[index + 1];
        if (
          statement.type !== AST_NODE_TYPES.VariableDeclaration ||
          (statement.kind !== 'const' && statement.kind !== 'let') ||
          statement.declarations.length !== 1 ||
          next?.type !== AST_NODE_TYPES.ReturnStatement
        )
          return;
        const [declarator] = statement.declarations;
        if (
          declarator?.id.type !== AST_NODE_TYPES.Identifier ||
          declarator.id.typeAnnotation !== undefined ||
          declarator.init === null ||
          next.argument?.type !== AST_NODE_TYPES.Identifier ||
          next.argument.name !== declarator.id.name
        )
          return;
        const [variable] = sourceCode.getDeclaredVariables(declarator);
        const reads = variable?.references.filter((ref) => ref.isRead()) ?? [];
        if (reads.length !== 1) return;
        const { init } = declarator;
        const lostComments = sourceCode
          .getCommentsInside(statement)
          .concat(sourceCode.getCommentsInside(next))
          .concat(sourceCode.getCommentsBefore(next))
          .filter(
            (comment) => comment.range[0] < init.range[0] || comment.range[1] > init.range[1],
          );
        context.report({
          node: declarator.id,
          messageId: 'immediate',
          data: { name: declarator.id.name },
          fix:
            lostComments.length > 0 ||
            containsObjectLiteral(init, sourceCode.visitorKeys) ||
            takesBindingName(init)
              ? undefined
              : (fixer) =>
                  fixer.replaceTextRange(
                    [statement.range[0], next.range[1]],
                    `return ${sourceCode.getText(init)};`,
                  ),
        });
      });
    }

    return {
      BlockStatement(node) {
        check(node.body);
      },
      SwitchCase(node) {
        check(node.consequent);
      },
    };
  },
});
