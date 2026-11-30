// @vitest-environment happy-dom
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelRenderer, VisualizationStore, loadVisualizations } from '../src/index.js';
import { openProject } from '../../../test-support/harness.js';

interface Tree { name: string; root: Feature; constraints: unknown[] }
interface Feature { name: string; abstract?: boolean; groups: { kind: string; min?: number; max?: number; features: Feature[] }[] }
interface Format { print(tree: Tree): string; parse(text: string): Tree }

const seed = openProject('phones').then(o => o.seed);
const formats = async () => {
  const code = (await seed).visualizations.featuremodel;
  return loadVisualizations(code).find(v => v.id === 'uvl')!['formats' as never] as { uvl: Format; xml: Format };
};

const leaf = (name: string, extra: Partial<Feature> = {}): Feature => ({ name, groups: [], ...extra });
const PHONES: Tree = {
  name: 'Phones',
  root: {
    name: 'Phones',
    groups: [
      { kind: 'mandatory', features: [{ name: 'Screen', groups: [{ kind: 'alternative', features: [leaf('Lcd'), leaf('Oled')] }] }, leaf('Battery')] },
      { kind: 'optional', features: [{ name: 'Camera', groups: [{ kind: 'or', features: [leaf('Front'), leaf('Rear')] }] }, leaf('Gps'), leaf('Extras', { abstract: true })] }
    ]
  },
  constraints: [
    { operator: '=>', left: { feature: 'Gps' }, right: { feature: 'Oled' } },
    { not: { operator: '&', left: { feature: 'Front' }, right: { feature: 'Gps' } } }
  ]
};

describe('UVL', () => {
  it('prints the feature model the way UVL writes it', async () => {
    const { uvl } = await formats();
    expect(uvl.print(PHONES)).toBe([
      'features', '\tPhones', '\t\tmandatory', '\t\t\tScreen', '\t\t\t\talternative', '\t\t\t\t\tLcd', '\t\t\t\t\tOled', '\t\t\tBattery',
      '\t\toptional', '\t\t\tCamera', '\t\t\t\tor', '\t\t\t\t\tFront', '\t\t\t\t\tRear', '\t\t\tGps', '\t\t\tExtras {abstract}',
      '', 'constraints', '\tGps => Oled', '\t!(Front & Gps)', ''
    ].join('\n'));
  });

  it('reads back what it prints', async () => {
    const { uvl } = await formats();
    expect(uvl.parse(uvl.print(PHONES))).toEqual(PHONES);
  });

  it('quotes the names UVL does not write plain, and reads them back', async () => {
    const { uvl } = await formats();
    const tree: Tree = { name: 'M', root: { name: 'M', groups: [{ kind: 'optional', features: [leaf('Dual sim'), leaf('Web-App'), leaf('or'), leaf('_x'), leaf('Étoile')] }] }, constraints: [] };
    const text = uvl.print(tree);
    expect(text).toContain('"Dual sim"');
    expect(text).toContain('"Web-App"');
    expect(text).toContain('"or"');
    expect(text).toContain('"_x"');
    expect(uvl.parse(text)).toEqual(tree);
  });

  it('leaves empty groups out, as UVL has none', async () => {
    const { uvl } = await formats();
    const tree: Tree = { name: 'M', root: { name: 'M', groups: [{ kind: 'optional', features: [] }, { kind: 'mandatory', features: [leaf('A')] }] }, constraints: [] };
    expect(uvl.print(tree)).toBe('features\n\tM\n\t\tmandatory\n\t\t\tA\n');
  });

  it('writes group cardinalities as UVL does', async () => {
    const { uvl } = await formats();
    const group = (min: number, max: number | undefined) => ({ kind: 'cardinality', min, ...(max === undefined ? {} : { max }), features: [leaf('A'), leaf('B')] });
    const tree: Tree = { name: 'M', root: { name: 'M', groups: [group(1, 2), group(1, undefined), group(2, 2)] }, constraints: [] };
    const text = uvl.print(tree);
    expect(text).toContain('[1..2]');
    expect(text).toContain('[1..*]');
    expect(text).toContain('\t\t[2]\n');
    expect(uvl.parse(text)).toEqual(tree);
  });

  it('groups all the operators to the left, as the UVL grammar does, and & before | before => before <=>', async () => {
    const { uvl } = await formats();
    const read = (c: string) => uvl.parse(`features\n\tR\n\t\toptional\n\t\t\tA\n\t\t\tB\n\t\t\tC\nconstraints\n\t${c}\n`).constraints[0];
    const [a, b, c] = [{ feature: 'A' }, { feature: 'B' }, { feature: 'C' }];
    expect(read('A => B => C')).toEqual({ operator: '=>', left: { operator: '=>', left: a, right: b }, right: c });
    expect(read('A | B & C')).toEqual({ operator: '|', left: a, right: { operator: '&', left: b, right: c } });
    expect(read('A <=> B => C')).toEqual({ operator: '<=>', left: a, right: { operator: '=>', left: b, right: c } });
    expect(read('!A & B')).toEqual({ operator: '&', left: { not: a }, right: b });
  });

  it('skips comments, the namespace and the imports', async () => {
    const { uvl } = await formats();
    const tree = uvl.parse('namespace Phones\n// a comment\ninclude\nimports\n\tOther as o\n/* a\nblock */\nfeatures\n\tPhones // the root\n\t\toptional\n\t\t\tGps\n');
    expect(tree.root.groups[0].features.map(f => f.name)).toEqual(['Gps']);
  });

  it.each([
    ['typed features', 'features\n\tR\n\t\toptional\n\t\t\tInteger A\n', /line 4: typed features \(Integer\)/],
    ['feature cardinalities', 'features\n\tR\n\t\toptional\n\t\t\tA cardinality [1..2]\n', /feature cardinalities/],
    ['an unknown group', 'features\n\tR\n\t\tmaybe\n\t\t\tA\n', /expected mandatory, optional/],
    ['arithmetic constraints', 'features\n\tR\n\t\toptional\n\t\t\tA\nconstraints\n\tA > 1\n', /unexpected '>'/],
    ['two roots', 'features\n\tR\n\tS\n', /one root feature/],
    ['a group without features', 'features\n\tR\n\t\toptional\n', /needs its features/],
    ['a missing parenthesis', 'features\n\tR\n\t\toptional\n\t\t\tA\nconstraints\n\t(A\n', /not closed/],
    ['no features section', 'constraints\n', /no 'features' section/]
  ])('says what is wrong with %s', async (_what, text, message) => {
    const { uvl } = await formats();
    expect(() => uvl.parse(text)).toThrow(message);
  });

  const MODULES = join(import.meta.dirname, '../../../../modules');
  const models = existsSync(MODULES) ? readdirSync(MODULES).map(m => join(MODULES, m, 'model.uvl')).filter(existsSync) : [];
  it.skipIf(!models.length).each(models.map(m => [m.split('/').at(-2)!, m]))('reads the model of the module %s and prints it back the same', async (_n, file) => {
    const { uvl } = await formats();
    const tree = uvl.parse(readFileSync(file, 'utf8'));
    expect(tree.root.name.length).toBeGreaterThan(0);
    expect(uvl.parse(uvl.print(tree))).toEqual(tree);
  });
});

describe('XML (FeatureIDE)', () => {
  it('reads back what it prints', async () => {
    const { xml } = await formats();
    expect(xml.parse(xml.print(PHONES))).toEqual(PHONES);
  });

  it('prints the usual FeatureIDE elements', async () => {
    const { xml } = await formats();
    const text = xml.print(PHONES);
    expect(text).toContain('<and name="Phones">');
    expect(text).toContain('<alt mandatory="true" name="Screen">');
    expect(text).toContain('<or name="Camera">');
    expect(text).toContain('<feature abstract="true" name="Extras"/>');
    expect(text).toContain('<imp>');
    expect(text).toContain('<not>');
  });

  it('keeps a feature with an alternative and something else by giving the choice a feature of its own', async () => {
    const { xml } = await formats();
    const tree: Tree = { name: 'M', root: { name: 'M', groups: [{ kind: 'mandatory', features: [leaf('A')] }, { kind: 'alternative', features: [leaf('X'), leaf('Y')] }] }, constraints: [] };
    const back = xml.parse(xml.print(tree));
    // A stays mandatory; the alternative is now an abstract feature M_alt that is always there
    expect(back.root.groups[0].features.map(f => f.name)).toEqual(['A', 'M_alt']);
    expect(back.root.groups[0].features[1]).toMatchObject({ abstract: true, groups: [{ kind: 'alternative' }] });
  });

  it('says a cardinality other than the ones FeatureIDE has cannot be written', async () => {
    const { xml } = await formats();
    const tree: Tree = { name: 'M', root: { name: 'M', groups: [{ kind: 'cardinality', min: 2, max: 3, features: [leaf('A'), leaf('B'), leaf('C')] }] }, constraints: [] };
    expect(() => xml.print(tree)).toThrow(/cardinality \[2\.\.3\]/);
  });

  it('says what is wrong with text that is not a feature model', async () => {
    const { xml } = await formats();
    expect(() => xml.parse('<featureModel><struct></struct></featureModel>')).toThrow(/one root feature/);
    expect(() => xml.parse('<featureModel><struct><feature/></struct></featureModel>')).toThrow(/has no name/);
  });
});

// ---------------------------------------------------------------------------------------------------------- the views
let mounted: ModelRenderer[] = [];
afterEach(() => {
  mounted.forEach(m => m.dispose());
  mounted = [];
  document.body.innerHTML = '';
});

/** The SPL's side of phones: the feature model is the instance being edited. */
async function configuring(view: string) {
  const opened = await openProject('phones');
  await opened.bango.setContributed([]);
  await opened.bango.setInstances({ featuremodel: opened.seed.projects.phones.instances.featuremodel });
  const visualizations = new VisualizationStore();
  visualizations.load(opened.seed.visualizations);
  const el = document.createElement('div');
  document.body.appendChild(el);
  const renderer = new ModelRenderer(opened.bango, { visualizations });
  mounted.push(renderer);
  await renderer.mount(el, 'featuremodel', view);
  return { ...opened, el };
}

describe.each([['uvl', 'Front'], ['xml', '<feature name="Front"/>']])('the %s view', (view, shows) => {
  it('shows the feature model as text', async () => {
    const { el } = await configuring(`viz:${view}`);
    const area = await vi.waitFor(() => {
      const a = el.querySelector('textarea') as HTMLTextAreaElement;
      expect(a.value).toContain(shows);
      return a;
    });
    expect(area.value).toContain('Oled');
  });

  it('applies what is typed when it is a feature model, and the other views follow', async () => {
    const { el, bango } = await configuring(`viz:${view}`);
    const area = await vi.waitFor(() => {
      const a = el.querySelector('textarea') as HTMLTextAreaElement;
      expect(a.value).not.toBe('');
      return a;
    });
    area.value = area.value.replace(/Gps/g, 'Radar');
    area.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(async () => {
      const text = (await bango.getInstance('featuremodel')).text;
      expect(text).toContain('Radar');
      expect(text).not.toContain('Gps');
    }, { timeout: 4000 });
    expect((await bango.getInstance('featuremodel')).problems.filter(p => p.severity === 'error')).toEqual([]);
  });

  it('says what is wrong with text that is not valid, and changes nothing', async () => {
    const { el, bango } = await configuring(`viz:${view}`);
    const area = await vi.waitFor(() => {
      const a = el.querySelector('textarea') as HTMLTextAreaElement;
      expect(a.value).not.toBe('');
      return a;
    });
    const before = (await bango.getInstance('featuremodel')).text;
    area.value = 'this is not a feature model';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(el.textContent).toMatch(/line 1|not well-formed|no 'features'|expected/), { timeout: 4000 });
    expect((await bango.getInstance('featuremodel')).text).toBe(before);
  });
});

describe('the feature diagram', () => {
  it('draws every feature, and lists the constraints as they are written', async () => {
    const { el } = await configuring('viz:feature-diagram');
    await vi.waitFor(() => expect(el.querySelectorAll('.bango-cnode').length).toBe(11));
    expect(el.textContent).not.toMatch(/failed/);
    expect([...el.querySelectorAll('.bango-constraints li')].map(li => li.textContent)).toEqual(['Gps => Oled', 'Front => Camera', '!(Nfc & Lcd)']);
    expect(el.querySelector('.bango-constraints summary')!.textContent).toBe('Constraints (3)');
  });

  it('draws a feature model as FeatureIDE does: top to bottom, dots on the features, an arc across each group', async () => {
    const { el } = await configuring('viz:feature-diagram');
    await vi.waitFor(() => expect(el.querySelectorAll('.bango-cnode').length).toBe(11));
    const at = (id: string) => /translate\(([-\d.]+) ([-\d.]+)\)/.exec(el.querySelector(`.bango-cnode[data-id="${id}"]`)!.getAttribute('transform')!)!.slice(1).map(Number);
    expect(at('Screen')[1]).toBeGreaterThan(at('Phones')[1]);
    expect(at('Lcd')[1]).toBeGreaterThan(at('Screen')[1]);
    // straight lines, no elbows
    expect([...el.querySelectorAll('.bango-cedge')].every(e => /^M[-\d.]+,[-\d.]+ L[-\d.]+,[-\d.]+$/.test(e.getAttribute('d')!))).toBe(true);
    // Screen and Battery are mandatory (filled dot), Camera, Gps and Extras optional (hollow); the members of a group have neither
    const ends = [...el.querySelectorAll('.bango-cedge')].map(e => e.getAttribute('marker-end') ?? '');
    expect(ends.filter(m => m.includes('-dot-'))).toHaveLength(2);
    expect(ends.filter(m => m.includes('-circle-'))).toHaveLength(4);
    // alternative (Lcd/Oled): a hollow arc; or (Front/Rear): a filled one
    const arcs = [...el.querySelectorAll('.bango-canvas > svg path')].filter(p => /A\d/.test(p.getAttribute('d') ?? ''));
    expect(arcs.filter(p => /fill:none/.test(p.getAttribute('style') ?? ''))).toHaveLength(1);
    expect(arcs.filter(p => /fill:currentColor/.test(p.getAttribute('style') ?? ''))).toHaveLength(1);
  });

  it('can be turned left to right or bottom to top, and the choice is kept', async () => {
    const { el } = await configuring('viz:feature-diagram');
    await vi.waitFor(() => expect(el.querySelectorAll('.bango-cnode').length).toBe(11));
    const at = (id: string) => /translate\(([-\d.]+) ([-\d.]+)\)/.exec(el.querySelector(`.bango-cnode[data-id="${id}"]`)!.getAttribute('transform')!)!.slice(1).map(Number);
    const select = el.querySelector<HTMLSelectElement>('.bango-ctoolbar select[aria-label="Orientation"]')!;
    select.value = 'right';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(at('Screen')[0]).toBeGreaterThan(at('Phones')[0]);
    select.value = 'up';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(at('Screen')[1]).toBeLessThan(at('Phones')[1]);
    expect(localStorage.getItem('bango.featureDiagram.orientation')).toBe('up');
    localStorage.removeItem('bango.featureDiagram.orientation');
  });

  it('hides what edits when the host says the model is read-only, and shows it again', async () => {
    const opened = await openProject('phones');
    await opened.bango.setContributed([]);
    await opened.bango.setInstances({ featuremodel: opened.seed.projects.phones.instances.featuremodel });
    const visualizations = new VisualizationStore();
    visualizations.load(opened.seed.visualizations);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const r = new ModelRenderer(opened.bango, { visualizations, readOnly: true });
    mounted.push(r);
    await r.mount(el, 'featuremodel', 'viz:feature-diagram');
    await vi.waitFor(() => expect(el.querySelectorAll('.bango-cnode').length).toBe(11));
    const editing = () => [...el.querySelectorAll<HTMLElement>('.bango-ctoolbar button')].find(b => b.textContent === '+ Optional')!.parentElement!;
    expect(editing().style.display).toBe('none');
    expect(el.querySelector('.bango-canvas')!.classList.contains('bango-readonly')).toBe(true);
    // selecting a feature does not open the panel that edits it
    (el.querySelector('.bango-cnode') as SVGElement).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect((el.querySelector('.bango-inspector') as HTMLElement).style.display).toBe('none');
    r.setReadOnly(false);
    expect(editing().style.display).toBe('contents');
    expect(el.querySelector('.bango-canvas')!.classList.contains('bango-readonly')).toBe(false);
  });

  it('shows a feature by name when asked (an analysis result)', async () => {
    const { el } = await configuring('viz:feature-diagram');
    await vi.waitFor(() => expect(el.querySelectorAll('.bango-cnode').length).toBe(11));
    const input = el.querySelector<HTMLInputElement>('.bango-ctoolbar input[type="search"]')!;
    input.value = 'oled';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el.querySelector('.bango-cnode[data-id="Oled"]')!.classList.contains('bango-found')).toBe(true);
  });
});

describe('the text views', () => {
  it('colour the text: keywords, operators and names in quotes', async () => {
    const { el } = await configuring('viz:uvl');
    await vi.waitFor(() => expect(el.querySelectorAll('.tk-keyword').length).toBeGreaterThan(3));
    const spans = (token: string) => [...el.querySelectorAll(`.tk-${token}`)].map(s => s.textContent);
    expect(spans('keyword')).toEqual(expect.arrayContaining(['features', 'mandatory', 'alternative', 'constraints']));
    expect(spans('operator')).toContain('=>');
  });

  it('mark the line a mistake is on', async () => {
    const { el } = await configuring('viz:uvl');
    const area = await vi.waitFor(() => { const a = el.querySelector('textarea') as HTMLTextAreaElement; expect(a.value).not.toBe(''); return a; });
    area.value = 'features\n\tR\n\t\tmaybe\n\t\t\tA\n';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(el.querySelectorAll('.bad').length).toBe(1), { timeout: 4000 });
    expect(el.querySelector('.bad')!.textContent).toContain('maybe');
  });
});

describe('choosing the views a host offers', () => {
  async function renderer(views: ModelRenderer['views'] extends never ? never : Record<string, string[] | { include?: string[]; exclude?: string[] }>, view: string) {
    const opened = await openProject('phones');
    await opened.bango.setContributed([]);
    await opened.bango.setInstances({ featuremodel: opened.seed.projects.phones.instances.featuremodel });
    const visualizations = new VisualizationStore();
    visualizations.load(opened.seed.visualizations);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const r = new ModelRenderer(opened.bango, { visualizations, views });
    mounted.push(r);
    await r.mount(el, 'featuremodel', view);
    return { r, el };
  }

  it('offers only the views asked for, in the order asked', async () => {
    const { r } = await renderer({ featuremodel: ['viz:uvl', 'viz:xml'] }, 'viz:uvl');
    expect(r.views().map(v => v.id)).toEqual(['viz:uvl', 'viz:xml']);
  });

  it('can take views out instead, and applies to every metamodel with *', async () => {
    const { r } = await renderer({ '*': { exclude: ['viz:feature-diagram', 'ast', 'json'] } }, 'viz:uvl');
    expect(r.views().map(v => v.id)).not.toContain('viz:feature-diagram');
    expect(r.views().map(v => v.id)).toContain('viz:uvl');
  });

  it('starts at the first view it offers when the one asked for is not among them', async () => {
    const { r, el } = await renderer({ featuremodel: ['viz:xml'] }, 'text');
    expect(r.view).toBe('viz:xml');
    await vi.waitFor(() => expect((el.querySelector('textarea') as HTMLTextAreaElement).value).toContain('<featureModel>'));
  });

  it('does not touch the other metamodels', async () => {
    const { r } = await renderer({ featuremodel: ['viz:uvl'] }, 'viz:uvl');
    expect(r.views('featureselection').length).toBeGreaterThan(1);
  });
});
