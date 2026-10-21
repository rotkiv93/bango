/**
 * The level of the instances of a metamodel, from a `// @level n` comment line in its grammar (n is 0 or more; without it, 0).
 *
 * A model at level 0 is final: nothing is made from it (a product). A model at level n > 0 is in turn the type of models one level below, n
 * times over (the feature model of an SPL is level 1: the selections of its products are level 0; the feature model of a whole family of
 * SPLs would be level 2). It is what multilevel modelling calls the potency of an element, kept on the whole instance.
 */
export function levelOfGrammar(text: string): number {
  const m = /^\s*\/\/\s*@level\s+(\d+)\b/m.exec(text);
  return m ? Number(m[1]) : 0;
}
