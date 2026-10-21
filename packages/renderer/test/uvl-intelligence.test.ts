import { describe, expect, it } from 'vitest';
import { loadVisualizations } from '../src/index.js';
import { openProject } from '../../../test-support/harness.js';

interface Span { line: number; column: number; endColumn: number }
interface Intelligence {
  problems(text: string): { line: number; message: string; severity?: string }[];
  hover(text: string, at: { line: number; column: number }): string | undefined;
  definition(text: string, at: { line: number; column: number }): Span | undefined;
  references(text: string, at: { line: number; column: number }): Span[];
  prepareRename(text: string, at: { line: number; column: number }): { span: Span; text: string } | { message: string };
  rename(text: string, at: { line: number; column: number }, name: string): { span: Span; text: string }[];
  symbols(text: string): { name: string; kind: string; children?: unknown[] }[];
  complete(text: string, at: { line: number; column: number }): { label: string }[];
  format(text: string): string;
}

const tools = async () => {
  const { seed } = await openProject('phones');
  return loadVisualizations(seed.visualizations.featuremodel).find(v => v.id === 'uvl')!['uvlTools' as never] as { intelligence: Intelligence };
};

const MODEL = 'features\n\tShop\n\t\tmandatory\n\t\t\tPayment\n\t\t\t\talternative\n\t\t\t\t\tCard\n\t\t\t\t\tCash\n\t\toptional\n\t\t\tGift\n\nconstraints\n\tGift => Card\n';

describe('what the UVL view knows of the text, as a language server would', () => {
  it('finds nothing wrong with a good model, and says what is wrong with a bad one, line by line', async () => {
    const { intelligence: i } = await tools();
    expect(i.problems(MODEL)).toEqual([]);
    const bad = `${MODEL}\tGift & Nope\n\tCard => Card\n`;
    expect(i.problems(bad)).toEqual([expect.objectContaining({ line: 13, severity: 'error', message: expect.stringContaining("'Nope'") })]);
    // a group with one feature is not a choice (a warning); a group with none, and a feature with no group above it, are errors
    expect(i.problems('features\n\tA\n\t\talternative\n\t\t\tB\n')).toEqual([expect.objectContaining({ line: 3, severity: 'warning' })]);
    expect(i.problems('features\n\tA\n\t\tB\n').map(p => p.line)).toEqual([3]);
    expect(i.problems('features\n\tA\n\t\tmandatory\n').map(p => p.line)).toEqual([3]);
    expect(i.problems('features\n\tA\n\t\toptional\n\t\t\tB\n\t\t\tB\n').map(p => p.line)).toEqual([5]);
  });

  it('goes from a use to its declaration, and lists every place a feature is', async () => {
    const { intelligence: i } = await tools();
    expect(i.definition(MODEL, { line: 12, column: 3 })).toEqual({ line: 9, column: 4, endColumn: 8 });
    expect(i.references(MODEL, { line: 6, column: 7 }).map(s => s.line)).toEqual([6, 12]);
  });

  it('renames a feature everywhere, quoting a name that needs it, and refuses one that is taken', async () => {
    const { intelligence: i } = await tools();
    expect(i.prepareRename(MODEL, { line: 6, column: 7 })).toMatchObject({ text: 'Card' });
    expect(i.prepareRename(MODEL, { line: 2, column: 1 })).toHaveProperty('message');
    expect(i.rename(MODEL, { line: 6, column: 7 }, 'Credit Card').map(e => [e.span.line, e.text])).toEqual([[6, '"Credit Card"'], [12, '"Credit Card"']]);
    expect(i.rename(MODEL, { line: 6, column: 7 }, 'Cash')).toEqual([]);
  });

  it('describes what is under the cursor', async () => {
    const { intelligence: i } = await tools();
    expect(i.hover(MODEL, { line: 9, column: 5 })).toContain('optional group of **Shop**');
    expect(i.hover(MODEL, { line: 9, column: 5 })).toContain('Used in 1 constraint');
    expect(i.hover(MODEL, { line: 5, column: 6 })).toContain('exactly one');
    expect(i.hover(MODEL, { line: 12, column: 8 })).toContain('Implies');
  });

  it('makes an outline of the tree, and completes what can come next', async () => {
    const { intelligence: i } = await tools();
    expect(i.symbols(MODEL).map(s => [s.name, s.kind])).toEqual([['Shop', 'symbol'], ['constraints', 'key']]);
    // below a feature a group is written; at the start of the text, the sections; in a constraint, the features and then the operators
    expect(i.complete('features\n\tShop\n\t\t', { line: 3, column: 3 }).map(c => c.label)).toEqual(['mandatory', 'optional', 'alternative', 'or', '[m..n]']);
    expect(i.complete('', { line: 1, column: 1 }).map(c => c.label)).toContain('features');
    expect(i.complete(MODEL, { line: 12, column: 2 }).map(c => c.label)).toEqual(expect.arrayContaining(['Gift', 'Card', '!']));
    expect(i.complete(MODEL, { line: 12, column: 7 }).map(c => c.label)).toEqual(['&', '|', '=>', '<=>']);
  });

  it('tidies the indentation, keeping the comments', async () => {
    const { intelligence: i } = await tools();
    const messy = 'features\n  Shop\n      mandatory\n   // note\n       Payment   \n\n\n\n      optional\n  Gift\n';
    expect(i.format(messy)).toBe('features\n\tShop\n\t\tmandatory\n\t\t\t// note\n\t\t\tPayment\n\n\t\toptional\n\tGift\n');
  });
});
