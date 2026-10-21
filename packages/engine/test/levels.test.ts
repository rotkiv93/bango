import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { levelOfGrammar } from '@bango/core';
import { ModelComposer } from '@bango/composer';
import { Bango } from '../src/index.js';
import { MemoryStorage, WorkspaceController, emptyWorkspace, type WorkspaceData } from '../src/workspace/index.js';
import { errors } from '../../../test-support/harness.js';

const DELAYS = { push: 5, refresh: 5, persist: 5 };
const common = readFileSync(new URL('../../../examples/seed/grammars/common.langium', import.meta.url), 'utf8');

// level 2: what a whole family of shops has; level 1: what one shop sells; level 0: what a customer orders
const FAMILY = `grammar Family
import './common'
// What every shop of the family can sell
// @level 2
entry Range: 'family' name=ID (kinds+=Kind)*;
Kind: 'kind' name=ID;
`;
const CATALOG = `grammar Catalog
import './common'
import './family'
// What a shop sells
// @level 1
entry Shop: 'catalog' name=ID 'of' range=[Range:ID] (items+=Item)*;
Item: 'item' name=ID 'is' kind=[Kind:ID];
`;
const ORDER = `grammar Order
import './common'
import './catalog'
// What a customer picks
entry Purchase: 'order' 'from' shop=[Shop:ID] (picks+=Pick)*;
Pick: 'pick' item=[Item:ID];
`;

const seed = (): WorkspaceData => ({
  ...emptyWorkspace(),
  grammars: { common, family: FAMILY, catalog: CATALOG, order: ORDER },
  projects: { shopping: { name: 'shopping', metamodels: ['family', 'catalog', 'order'], instances: {} } }
});

async function ready(workspace = seed()) {
  const controller = new WorkspaceController(new Bango(), { storage: new MemoryStorage(), seed: () => workspace, delays: DELAYS });
  await controller.init();
  return controller;
}
const settle = () => new Promise(r => setTimeout(r, 40));

describe('the level of a metamodel', () => {
  it('is said in a comment of its grammar, and is 0 without it', () => {
    expect(levelOfGrammar(FAMILY)).toBe(2);
    expect(levelOfGrammar(CATALOG)).toBe(1);
    expect(levelOfGrammar(ORDER)).toBe(0);
    expect(levelOfGrammar('grammar X\n// @level  12\n')).toBe(12);
    expect(levelOfGrammar('grammar X\n// level 3\n')).toBe(0);
  });

  it('is told with each metamodel, and the project knows its levels from the highest to 0', async () => {
    const controller = await ready();
    expect(Object.fromEntries(controller.state.catalog.filter(g => g.extension).map(g => [g.name, g.level]))).toEqual({ family: 2, catalog: 1, order: 0 });
    expect(controller.state.catalog.find(g => g.name === 'family')!.description).toBe('What every shop of the family can sell');
    await controller.openProject('shopping');
    expect(controller.state.levels).toEqual([2, 1, 0]);
    expect(controller.state.composition!.levels).toEqual([2, 1, 0]);
    expect(controller.state.metamodelLevels).toEqual({ family: 2, catalog: 1, order: 0 });
  });

  it('a metamodel cannot import one whose models are at a lower level', async () => {
    const composer = new ModelComposer();
    composer.setGrammar('common', common);
    composer.setGrammar('order', ORDER);
    composer.setGrammar('family', FAMILY);
    composer.setGrammar('catalog', CATALOG);
    // a level 2 metamodel that wants to refer to the level 0 one
    composer.setGrammar('backwards', `grammar Backwards\nimport './common'\nimport './order'\n// @level 2\nentry Back: 'back' name=ID;\n`);
    const grammars = await composer.metamodels();
    const messages = grammars.find(g => g.name === 'backwards')!.problems.map(p => p.message);
    expect(messages).toEqual([expect.stringMatching(/level 2.*imports 'order'.*level 0/)]);
    // the ones that follow the rule have no such problem
    expect(grammars.find(g => g.name === 'catalog')!.problems.filter(p => p.severity === 'error')).toEqual([]);
  });
});

describe('working through the levels of a project', () => {
  it('opens at the highest level that is not made yet, and says what the levels below are waiting for', async () => {
    const controller = await ready();
    await controller.openProject('shopping');
    expect(controller.state.level).toBe(2);
    expect(controller.state.missing).toEqual([]);
    await controller.setLevel(0);
    expect(controller.state.missing.sort()).toEqual(['catalog', 'family']);
    await controller.setLevel(1);
    expect(controller.state.missing).toEqual(['family']);
  });

  it('offers the models of every level above, read-only, to the one being worked on', async () => {
    const controller = await ready();
    await controller.openProject('shopping');
    await controller.engine.setText('family', 'family Food kind Drink kind Snack');
    await settle();
    expect(controller.state.workspace.projects.shopping.levels).toEqual({ 2: { family: 'family Food kind Drink kind Snack' } });

    await controller.setLevel(1);
    expect(controller.state.contributed.map(c => [c.origin, c.metamodel, c.available])).toEqual([['level-2', 'family', true]]);
    expect(controller.state.missing).toEqual([]);
    await controller.engine.setText('catalog', 'catalog Kiosk of Food item Cola is Drink item Chips is Snack');
    await settle();
    expect(errors((await controller.engine.getInstance('catalog')).problems)).toEqual([]);
    // a kind the family does not have is not found
    await controller.engine.setText('catalog', 'catalog Kiosk of Food item Cola is Tea');
    expect(errors((await controller.engine.getInstance('catalog')).problems).length).toBeGreaterThan(0);
    await controller.engine.setText('catalog', 'catalog Kiosk of Food item Cola is Drink item Chips is Snack');
    await settle();

    await controller.setLevel(0);
    // both levels above are offered
    expect(controller.state.contributed.map(c => c.metamodel).sort()).toEqual(['catalog', 'family']);
    expect(controller.state.missing).toEqual([]);
    await controller.engine.setText('order', 'order from Kiosk pick Cola');
    expect(errors((await controller.engine.getInstance('order')).problems)).toEqual([]);
    await controller.engine.setText('order', 'order from Kiosk pick Tea');
    expect(errors((await controller.engine.getInstance('order')).problems).length).toBeGreaterThan(0);
  });

  it('keeps the models of every level when switching back and forth', async () => {
    const controller = await ready();
    await controller.openProject('shopping');
    await controller.engine.setText('family', 'family Food kind Drink');
    await settle();
    await controller.setLevel(1);
    await controller.engine.setText('catalog', 'catalog Kiosk of Food item Cola is Drink');
    await settle();
    await controller.setLevel(0);
    await controller.engine.setText('order', 'order from Kiosk pick Cola');
    await settle();
    await controller.setLevel(2);
    expect(controller.state.instances.map(i => [i.metamodel, i.text])).toEqual([['family', 'family Food kind Drink']]);
    const project = controller.state.workspace.projects.shopping;
    expect(project.instances).toEqual({ order: 'order from Kiosk pick Cola' });
    expect(project.levels).toEqual({ 2: { family: 'family Food kind Drink' }, 1: { catalog: 'catalog Kiosk of Food item Cola is Drink' } });
  });

  it('builds the product from level 0, without the levels above in its JSON', async () => {
    const workspace = seed();
    workspace.projects.shopping = {
      ...workspace.projects.shopping,
      levels: { 2: { family: 'family Food kind Drink' }, 1: { catalog: 'catalog Kiosk of Food item Cola is Drink' } },
      instances: { order: 'order from Kiosk pick Cola' }
    };
    const controller = await ready(workspace);
    await controller.openProject('shopping');
    expect(controller.state.level).toBe(0);
    await controller.buildProject();
    const build = controller.state.build!.result;
    expect(build.ok).toBe(true);
    if (build.ok) expect(build.model!.instances.map(i => i.metamodel)).toEqual(['order']);
  });

  it('only goes to the levels the project has', async () => {
    const controller = await ready();
    await controller.openProject('shopping');
    await controller.setLevel(7);
    expect(controller.state.level).toBe(2);
  });

  it('a project of one level has one step', async () => {
    const workspace = seed();
    workspace.projects.plain = { name: 'plain', metamodels: ['order', 'catalog', 'family'].slice(0, 0), instances: {} };
    const controller = await ready(workspace);
    await controller.openProject('plain');
    expect(controller.state.levels).toEqual([0]);
    expect(controller.state.level).toBe(0);
  });

  it('keeps which views a metamodel is offered in, with the project', async () => {
    const controller = await ready();
    await controller.openProject('shopping');
    controller.setViews('catalog', ['viz:uvl', 'viz:xml']);
    controller.setViews('order', ['form']);
    expect(controller.state.workspace.projects.shopping.views).toEqual({ catalog: ['viz:uvl', 'viz:xml'], order: ['form'] });
    controller.setViews('order', undefined);
    expect(controller.state.workspace.projects.shopping.views).toEqual({ catalog: ['viz:uvl', 'viz:xml'] });
    controller.setViews('catalog', undefined);
    expect(controller.state.workspace.projects.shopping.views).toBeUndefined();
  });
});
