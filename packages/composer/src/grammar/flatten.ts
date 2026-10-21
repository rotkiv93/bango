import type { Grammar, LangiumDocuments } from 'langium';
import { resolveTransitiveImports } from 'langium/grammar';

/**
 * Langium's parser/lexer builders only look at `grammar.rules`, so `import`s must be inlined
 * (what `langium generate` does at build time). An imported entry rule stays as an ordinary rule (there is one entry per language, and it
 * is this grammar's), so that a cross-reference to the root of another metamodel (`model=[FeatureTree:ID]`) has a type; it is dropped when
 * a rule of the same name is already there, as the grammar's own rules win.
 * Declared `interface`s and `type`s are merged too, so the inferred AST types stay complete.
 */
export function flatten(grammar: Grammar, documents: LangiumDocuments): Grammar {
  const rules = new Set(grammar.rules);
  const interfaces = new Set(grammar.interfaces);
  const types = new Set(grammar.types);
  const names = new Set(grammar.rules.map(r => r.name));
  for (const imported of resolveTransitiveImports(documents, grammar)) {
    for (const rule of imported.rules) {
      if (rule.$type === 'ParserRule' && rule.entry) {
        if (names.has(rule.name)) continue;
        names.add(rule.name);
        rules.add({ ...rule, entry: false });
        continue;
      }
      rules.add(rule);
    }
    imported.interfaces.forEach(i => interfaces.add(i));
    imported.types.forEach(t => types.add(t));
  }
  return { ...grammar, rules: [...rules], interfaces: [...interfaces], types: [...types], imports: [] } as Grammar;
}

export const hasEntryRule = (g: Grammar) => g.rules.some(r => r.$type === 'ParserRule' && r.entry);

/** One self-contained `.langium` text for an already flattened grammar (valid input for `langium generate`). */
export function bundleText(flat: Grammar): string {
  // a rule that was an entry in the grammar it came from is no longer one here: its text must not say so
  const textOf = (n: { $type: string; $cstNode?: { text: string }; entry?: boolean }) =>
    n.$type === 'ParserRule' && !n.entry ? (n.$cstNode?.text ?? '').replace(/^entry\s+/, '') : (n.$cstNode?.text ?? '');
  const parts = [...flat.interfaces, ...flat.types, ...flat.rules].map(textOf).filter(Boolean);
  return `grammar ${flat.name ?? 'Bundle'}\n\n${parts.join('\n\n')}\n`;
}
