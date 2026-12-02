import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { JsonValue } from '../src/index.js';
import { errors, openProject } from '../../../test-support/harness.js';

type Obj = { [key: string]: JsonValue };
const golden = (name: string) => JSON.parse(readFileSync(new URL(`../../../examples/seed/expected/${name}.json`, import.meta.url), 'utf8')) as JsonValue;

describe('feature model and feature selection (phones)', () => {
  it('the product has the features it chose and the ones the model implies, in the model order', async () => {
    const { bango } = await openProject('phones');
    expect(await bango.toProjectJson()).toEqual(golden('phones'));
    for (const s of await bango.getInstances()) expect(errors(s.problems), s.metamodel).toEqual([]);
    const [offered] = await bango.getContributed();
    expect(offered).toMatchObject({ origin: 'level-1', metamodel: 'featuremodel', available: true });
    expect(errors(offered.problems)).toEqual([]);
  });

  it('a constraint of the model pulls in what a feature needs: choosing only Gps brings Oled', async () => {
    const { bango } = await openProject('phones');
    await bango.setText('featureselection', 'selection of Phones {\n  select Gps\n}\n');
    expect(errors((await bango.getInstance('featureselection')).problems)).toEqual([]);
    const json = (await bango.toProjectJson()) as Obj;
    expect(json.features).toEqual(['Phones', 'Screen', 'Oled', 'Battery', 'Gps']);
  });

  it('the configuration is not part of the product', async () => {
    const { bango } = await openProject('phones');
    const json = (await bango.toProjectJson()) as Obj;
    expect(Object.keys(json)).toEqual(['features', 'data']);
    const built = await bango.build('phones');
    expect(built.ok).toBe(true);
    expect(built.model!.instances.map(i => i.metamodel)).toEqual(['basic', 'featureselection']);
  });

  /** The SPL's side: the model is the instance being edited, and nothing is offered. */
  async function configuring() {
    const { bango, seed } = await openProject('phones');
    await bango.setContributed([]);
    await bango.setInstances({ featuremodel: seed.projects.phones.instances.featuremodel });
    return bango;
  }

  it('a group added from the diagram is written with a keyword the grammar accepts, not a placeholder that breaks the text', async () => {
    const bango = await configuring();
    const state = await bango.applyEdit('featuremodel', { kind: 'add', path: [{ feature: 'root' }], feature: 'groups', type: 'Group' });
    expect(state.text).not.toContain('TODO');
    expect(errors(state.problems).filter(m => /Expecting|token of type/i.test(m))).toEqual([]);
    // and it can be given its kind, which is what the diagram does next
    const kinded = await bango.applyEdit('featuremodel', { kind: 'set', path: [{ feature: 'root' }, { feature: 'groups', index: 2 }], feature: 'kind', value: 'alternative' });
    expect(kinded.text).toContain('alternative');
  });

  it('the feature model has a JSON of its own: the tree and its formulas', async () => {
    const bango = await configuring();
    const json = (await bango.toJson('featuremodel')) as { featureModel: { name: string; root: Obj; constraints: Obj[] } };
    expect(json.featureModel.name).toBe('Phones');
    expect((json.featureModel.root.groups as Obj[]).map(g => g.kind)).toEqual(['mandatory', 'optional']);
    expect(json.featureModel.constraints[0]).toEqual({ operator: '=>', left: { feature: 'Gps' }, right: { feature: 'Oled' } });
    expect(json.featureModel.constraints[2]).toEqual({ not: { operator: '&', left: { feature: 'Nfc' }, right: { feature: 'Lcd' } } });
  });

  it('a feature model comes back from its JSON, with the same meaning', async () => {
    const bango = await configuring();
    const json = (await bango.toJson('featuremodel')) as JsonValue;
    const back = await bango.importJson(json);
    expect(back.errors.filter(e => e.includes('featuremodel'))).toEqual([]);
    expect(back.texts.featuremodel).toBeDefined();
    // (the other metamodels have nothing of their own in this JSON)
    expect(errors(back.problems.featuremodel ?? [])).toEqual([]);
    await bango.setInstances({ featuremodel: back.texts.featuremodel });
    expect(await bango.toJson('featuremodel')).toEqual(json);
  });

  it('a selection comes back from the JSON that carries its feature model', async () => {
    const { bango } = await openProject('phones');
    const product = (await bango.toProjectJson()) as Obj;
    await bango.setContributed([]);
    const model = (await bango.getContributed()).length;
    expect(model).toBe(0);
    const back = await bango.importJson({ ...product, featureModel: { name: 'Phones' } });
    expect(back.texts.featureselection).toContain('selection of Phones');
    expect(back.texts.featureselection).toContain('select Oled');
  });
});
