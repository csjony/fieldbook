import { GraphQLError, type FragmentDefinitionNode, type SelectionSetNode, type ValidationRule } from 'graphql';

/**
 * Refuses queries nested deeper than limit. Customers have jobs and jobs have a customer, so without
 * this one small request could ask for the whole company over and over.
 */
export function maxDepth(limit: number): ValidationRule {
  return (context) => ({
    Document(doc) {
      const fragments = new Map(doc.definitions.flatMap((d) => (d.kind === 'FragmentDefinition' ? [[d.name.value, d] as [string, FragmentDefinitionNode]] : [])));
      const measure = (set: SelectionSetNode | undefined, open: string[]): number =>
        Math.max(0, ...(set?.selections ?? []).map((s) => {
          if (s.kind === 'Field') return s.name.value.startsWith('__') ? 0 : 1 + measure(s.selectionSet, open);
          if (s.kind === 'InlineFragment') return measure(s.selectionSet, open);
          // A fragment that contains itself is refused by GraphQL's own rules.
          const name = s.name.value;
          return open.includes(name) ? 0 : measure(fragments.get(name)?.selectionSet, [...open, name]);
        }));
      for (const d of doc.definitions) {
        if (d.kind === 'OperationDefinition' && measure(d.selectionSet, []) > limit) {
          context.reportError(new GraphQLError(`This query is nested more than ${limit} levels deep.`, { nodes: d, extensions: { code: 'BAD_USER_INPUT' } }));
        }
      }
    },
  });
}
