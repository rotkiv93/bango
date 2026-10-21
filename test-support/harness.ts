import { ModelComposer } from '@bango/composer';
import { messagesOf, levelOfGrammar, type BangoApi, type Problem } from '@bango/core';
import { Bango } from '@bango/engine';
import { loadSeed, type Seed, type SeedProject } from './seed.js';

/** The messages of the problems of one severity. */
export const errors = (ps: Problem[]) => messagesOf(ps, 'error');
export const warnings = (ps: Problem[]) => messagesOf(ps, 'warning');
export const infos = (ps: Problem[]) => messagesOf(ps, 'info');

/** Gives an engine (a `Bango`, or a client of one) every grammar and script of the seed. */
export async function feedSeed(api: Pick<BangoApi, 'setGrammar' | 'setConstraints' | 'setSpec' | 'setImport' | 'setScope'>, seed: Seed) {
  for (const [n, text] of Object.entries(seed.grammars)) await api.setGrammar(n, text);
  for (const [n, code] of Object.entries(seed.constraints)) await api.setConstraints(n, code);
  for (const [n, code] of Object.entries(seed.specs)) await api.setSpec(n, code);
  for (const [n, code] of Object.entries(seed.imports)) await api.setImport(n, code);
  for (const [n, code] of Object.entries(seed.scopes)) await api.setScope(n, code);
}

/** A composer with every seed grammar and constraint loaded, plus `extra` grammars. */
export function composerWith(extra: Record<string, string> = {}) {
  const seed = loadSeed();
  const composer = new ModelComposer();
  for (const [name, text] of Object.entries({ ...seed.grammars, ...extra })) composer.setGrammar(name, text);
  for (const [name, code] of Object.entries(seed.constraints)) composer.setConstraints(name, code);
  for (const [name, code] of Object.entries(seed.imports)) composer.setImport(name, code);
  for (const [name, code] of Object.entries(seed.scopes)) composer.setScope(name, code);
  return { composer, seed };
}

export interface Opened {
  bango: Bango;
  seed: Seed;
  project: SeedProject;
}

/** A Bango with every seed grammar loaded, the project's metamodels composed and its instances set. */
export async function openProject(name: string, bango = new Bango()): Promise<Opened> {
  // a project that only the tests have (built on the `security` metamodel) brings its fixtures along
  let seed = loadSeed();
  if (!seed.projects[name]) seed = loadSeed({ fixtures: true });
  const project = seed.projects[name];
  await feedSeed(bango, seed);
  await bango.compose(project.metamodels);
  // the models of the levels above 0 (a feature model) are offered to the product read-only, as a controller does at level 0
  const above = Object.entries(project.instances).filter(([metamodel]) => levelOfGrammar(seed.grammars[metamodel] ?? '') > 0);
  await bango.setContributed(above.map(([metamodel, text]) => ({ origin: `level-${levelOfGrammar(seed.grammars[metamodel] ?? '')}`, metamodel, text })));
  for (const [metamodel, text] of Object.entries(project.instances)) {
    if (!above.some(([m]) => m === metamodel)) await bango.setText(metamodel, text);
  }
  return { bango, seed, project: { ...project, instances: Object.fromEntries(Object.entries(project.instances).filter(([m]) => !above.some(([c]) => c === m))) } };
}
