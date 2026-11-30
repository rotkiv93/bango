// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelRenderer, VisualizationStore, type ModelRendererOptions } from '../src/index.js';
import { openProject } from '../../../test-support/harness.js';

let mounted: ModelRenderer[] = [];
afterEach(() => { mounted.forEach(m => m.dispose()); mounted = []; document.body.innerHTML = ''; });

async function open(options: ModelRendererOptions, view?: string) {
  const opened = await openProject('phones');
  await opened.bango.setContributed([]);
  await opened.bango.setInstances({ featuremodel: opened.seed.projects.phones.instances.featuremodel });
  const visualizations = new VisualizationStore();
  visualizations.load(opened.seed.visualizations);
  const el = document.createElement('div');
  document.body.appendChild(el);
  const r = new ModelRenderer(opened.bango, { visualizations, ...options });
  mounted.push(r);
  await r.mount(el, 'featuremodel', view);
  return { r, el };
}

describe('view labels, defaults and configure', () => {
  it('renames tabs and leaves the others with their own label', async () => {
    const { r } = await open({ labels: { 'viz:uvl': 'UVL text' } }, 'viz:uvl');
    const labels = Object.fromEntries(r.views().map(v => [v.id, v.label]));
    expect(labels['viz:uvl']).toBe('UVL text');
    expect(labels.form).toBe('Form');
  });

  it('labels can depend on the metamodel', async () => {
    const { r } = await open({ labels: m => (m === 'featuremodel' ? { form: 'Editor' } : undefined) }, 'form');
    expect(r.views().find(v => v.id === 'form')!.label).toBe('Editor');
  });

  it('opens on the default view of the metamodel when mount is not told', async () => {
    const { r } = await open({ defaultViews: { featuremodel: 'viz:xml' } });
    expect(r.view).toBe('viz:xml');
  });

  it('falls back to the first offered view when the default is hidden', async () => {
    const { r } = await open({ views: { featuremodel: ['viz:uvl', 'form'] }, defaultViews: { featuremodel: 'viz:xml' } });
    expect(r.defaultView()).toBe('viz:uvl');
    expect(r.view).toBe('viz:uvl');
  });

  it('configure changes what is offered and leaves a view that was hidden', async () => {
    const { r } = await open({}, 'viz:xml');
    await r.configure({ views: { featuremodel: { exclude: ['viz:xml'] } }, defaultViews: { featuremodel: 'viz:uvl' } });
    expect(r.views().map(v => v.id)).not.toContain('viz:xml');
    expect(r.view).toBe('viz:uvl');
  });
});

describe('read-only', () => {
  it('is in the context of a visualization and can change', async () => {
    const seen: boolean[] = [];
    const opened = await openProject('phones');
    const visualizations = new VisualizationStore();
    visualizations.load({
      featuremodel: `return [{ id: 'probe', label: 'Probe', create(ctx) {
        return { mount() { window.__ro = [ctx.readOnly]; }, update() {}, setReadOnly(v) { window.__ro.push(ctx.readOnly, v); }, dispose() {} };
      } }];`
    } as never);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const r = new ModelRenderer(opened.bango, { visualizations, readOnly: true });
    mounted.push(r);
    await r.mount(el, 'featuremodel', 'viz:probe');
    await vi.waitFor(() => expect((window as never as { __ro: boolean[] }).__ro).toEqual([true]));
    r.setReadOnly(false);
    seen.push(...(window as never as { __ro: boolean[] }).__ro);
    expect(seen).toEqual([true, false, false]);
  });
});
