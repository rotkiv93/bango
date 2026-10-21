import { useEffect, useState } from 'react';
import type { InstanceState } from '@bango/core';
import { applySelection, visualizationViews, type ViewInfo, type ViewKind } from '@bango/renderer';
import { InstanceView } from './InstanceView.js';
import { ImportDialog } from './ImportDialog.js';
import { MetamodelPicker, SelectionVerdict, useSelectionCheck } from './MetamodelPicker.js';
import { ProblemList } from './ProblemList.js';
import { useWorkspace, type OverviewView } from './store.js';
import { Banner, Chip, Dialog, EmptyState, Segmented, Status } from './ui.js';

const VIEWS: { value: ViewKind; label: string; title: string }[] = [
  { value: 'text', label: 'Text', title: 'Write the instance in its own syntax' },
  { value: 'form', label: 'Form', title: 'Edit it with a form generated from the grammar' },
  { value: 'diagram', label: 'Diagram', title: 'See the whole project as a diagram' },
  { value: 'json', label: 'JSON', title: 'The instance as a JSON spec' },
  { value: 'ast', label: 'AST', title: 'The parsed tree, with resolved references' }
];

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

// ----------------------------------------------------------------------------- which views

/** Choose which views a metamodel is offered in (and in what order): the others are hidden, not gone. */
function ViewsDialog({ metamodel, all, onClose }: { metamodel: string; all: { value: ViewKind; label: string; title: string }[]; onClose(): void }) {
  const project = useWorkspace(s => (s.activeProject ? s.workspace.projects[s.activeProject] : undefined))!;
  const setViews = useWorkspace(s => s.setViews);
  // the rows keep their places while views are ticked: the order only changes with the arrows
  const saved = project.views?.[metamodel];
  const [order, setOrder] = useState<string[]>(() => (saved ? [...saved, ...all.map(v => v.value).filter(id => !saved.includes(id))] : all.map(v => v.value)));
  const [on, setOn] = useState<Set<string>>(() => new Set(saved ?? all.map(v => v.value)));
  const toggle = (id: string) => setOn(c => { const next = new Set(c); if (!next.delete(id)) next.add(id); return next; });
  const move = (id: string, by: -1 | 1) => setOrder(c => {
    const i = c.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= c.length) return c;
    const next = [...c];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
  const chosen = order.filter(id => on.has(id));
  const rows = order.flatMap(id => all.filter(v => v.value === id));
  return (
    <Dialog
      title={`Views of ${metamodel}`}
      onClose={onClose}
      footer={<>
        <button onClick={() => { setViews(metamodel, undefined); onClose(); }} title="Offer every view again">Show all</button>
        <button className="primary" disabled={!chosen.length} onClick={() => { setViews(metamodel, chosen); onClose(); }}>Apply</button>
      </>}
    >
      <p className="muted">Choose how this metamodel can be looked at, and in what order. A feature model configured in one format only, say, needs just that view.</p>
      <ul className="views-list">
        {rows.map(v => (
          <li key={v.value}>
            <label title={v.title}><input type="checkbox" checked={on.has(v.value)} onChange={() => toggle(v.value)} /> {v.label}</label>
            <span><button className="icon" aria-label={`Move ${v.label} up`} onClick={() => move(v.value, -1)}>↑</button><button className="icon" aria-label={`Move ${v.label} down`} onClick={() => move(v.value, 1)}>↓</button></span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

// ---------------------------------------------------------------- manage metamodels

function ManageDialog({ onClose }: { onClose(): void }) {
  const project = useWorkspace(s => (s.activeProject ? s.workspace.projects[s.activeProject] : undefined))!;
  const setProjectMetamodels = useWorkspace(s => s.setProjectMetamodels);
  const toast = useWorkspace(s => s.toast);
  const [selected, setSelected] = useState(project.metamodels);
  const [errors, setErrors] = useState<string[]>([]);
  const check = useSelectionCheck(selected);
  const dropped = project.metamodels.filter(m => !selected.includes(m) && project.instances[m] !== undefined);

  const apply = async () => {
    const result = await setProjectMetamodels(selected);
    if (result.ok) { toast('success', 'Metamodels updated'); onClose(); } else setErrors(result.errors);
  };

  return (
    <Dialog
      title={`Metamodels of ${project.name}`}
      onClose={onClose}
      footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={() => void apply()}>Apply</button></>}
    >
      <MetamodelPicker selected={selected} onChange={s => { setSelected(s); setErrors([]); }} />
      <SelectionVerdict check={check} show selected={selected} onChange={s => { setSelected(s); setErrors([]); }} extraErrors={errors.filter(e => !check?.errors.includes(e))} />
      {dropped.length > 0 && <Banner tone="warn">The instances of {dropped.join(', ')} are kept, but they will not be part of the project until the metamodel is selected again.</Banner>}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------------------- levels

/** Is `metamodel` worked on at the level that is open? */
const atLevel = (s: { level: number; metamodelLevels: Record<string, number> }, metamodel: string) => (s.metamodelLevels[metamodel] ?? 0) === s.level;

/** What a level is for, in the words of a project: 0 is where the final models are made, and the levels above are what they are made from. */
const levelLabel = (level: number) => (level === 0 ? 'Instantiate' : level === 1 ? 'Configure' : `Configure (level ${level})`);
const levelTitle = (level: number) => (level === 0
  ? 'Level 0: make the final models (a product), picking from the models of the levels above'
  : `Level ${level}: make the models that the models of level ${level - 1} are made from`);

/** One step for each level of the project, from the highest to 0. Shown when there is more than one. */
function LevelSteps() {
  const s = useWorkspace();
  if (s.levels.length < 2) return null;
  const problems = s.contributed.flatMap(c => c.problems.filter(p => p.severity === 'error'));
  return (
    <div className="stages">
      <Segmented<string>
        value={String(s.level)}
        items={s.levels.map((l, i) => ({ value: String(l), label: `${i + 1} · ${levelLabel(l)}`, title: levelTitle(l) }))}
        onChange={l => void s.setLevel(Number(l))}
      />
      {s.missing.length > 0 && (
        <Banner tone="warn" actions={<button onClick={() => void s.setLevel(Math.max(...s.missing.map(m => s.metamodelLevels[m] ?? 0)))}>Go there</button>}>
          {s.missing.join(', ')} {s.missing.length > 1 ? 'have' : 'has'} no model yet at {s.missing.length > 1 ? 'their levels' : 'its level'} above: there is nothing to make this level's models from.
        </Banner>
      )}
      {problems.length > 0 && (
        <Banner tone="err">
          The models of the levels above have {problems.length} error(s); what is made from them may be wrong.
        </Banner>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------- overview

function Overview() {
  const s = useWorkspace();
  const project = s.workspace.projects[s.activeProject!];
  const build = s.build && s.build.project === s.activeProject ? s.build.result : undefined;
  const [showModel, setShowModel] = useState(false);
  const shown = project.metamodels.filter(m => atLevel(s, m));
  const host = shown[0];
  const grammar = (name: string) => s.catalog.find(g => g.name === name);

  return (
    <div className="overview">
      {s.composition?.problems.map((p, i) => (
        <Banner key={i} tone="err" actions={<button onClick={() => void s.setProjectMetamodels([...project.metamodels, p.missing])}>Add '{p.missing}'</button>}>{p.message}</Banner>
      ))}

      {s.composition && s.composition.renames.length > 0 && (
        <Banner tone="info">
          <strong>Some type names clash between the metamodels of this project</strong>, so the composer renamed them here:
          <ul>
            {s.composition.renames.map(r => (
              <li key={`${r.file}.${r.original}`}>
                <code>{r.file}</code>'s <code>{r.original}</code> is called <code>{r.renamed}</code> ({r.keeper} keeps <code>{r.original}</code>)
              </li>
            ))}
          </ul>
          Instances are written the same way; only type names change. In constraints and JSON mappings use <code>typeName(node)</code> for the name the author wrote.
        </Banner>
      )}

      <div className="cards">
        {shown.map(m => {
          const inst = s.instances.find(i => i.metamodel === m);
          const g = grammar(m);
          return (
            <article key={m} className="card" onClick={() => s.selectTab(m)}>
              <div className="card-head"><h3>{m}</h3><Status none={!inst} problems={inst?.problems} /></div>
              <p className="muted">{g?.description ?? ''}</p>
              <div className="card-foot">
                {inst
                  ? <button onClick={e => { e.stopPropagation(); s.selectTab(m); }}>Open</button>
                  : <button className="primary" onClick={e => { e.stopPropagation(); void s.createInstance(m); }}>Create instance</button>}
                {inst?.stale && <Chip tone="warn" title="The grammar currently has errors; the last version that compiled is used">stale</Chip>}
              </div>
            </article>
          );
        })}
        {!shown.length && <EmptyState title="This project has no metamodels">Use “Manage metamodels” to choose some.</EmptyState>}
      </div>

      {build && (
        <Banner
          tone={build.ok ? 'ok' : 'err'}
          actions={build.ok && <>
            <button onClick={() => setShowModel(v => !v)}>{showModel ? 'Hide' : 'View'} model</button>
            <button onClick={() => download(`${build.model!.project}.json`, JSON.stringify(build.model!.spec, null, 2))} title="The merged JSON specification of the project">Download JSON spec</button>
            <button onClick={() => download(`${build.model!.project}.model.json`, JSON.stringify(build.model, null, 2))}>Download model</button>
          </>}
        >
          <strong>{build.ok ? `Build succeeded: ${build.model!.instances.length} instance(s) in ${build.model!.metamodels.length} metamodel(s)` : `Build failed: ${build.errors.length} error(s)`}</strong>
          {build.errors.length > 0 && <ul className="build-errors">{build.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
          {build.warnings.length > 0 && <ul className="build-warnings">{build.warnings.map((e, i) => <li key={i}>⚠ {e}</li>)}</ul>}
          {build.ok && showModel && <pre className="model-json">{JSON.stringify(build.model, null, 2)}</pre>}
        </Banner>
      )}

      {host && (
        <section className="project-views">
          <div className="section-head">
            <h2>The whole project</h2>
            <Segmented<OverviewView>
              small
              value={s.overviewView}
              onChange={s.setOverviewView}
              items={[{ value: 'diagram', label: 'Diagram' }, { value: 'project-json', label: 'JSON' }, { value: 'project-ast', label: 'AST' }]}
            />
          </div>
          <div className="view-area"><InstanceView metamodel={host} view={s.overviewView} /></div>
        </section>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ one metamodel

function MetamodelWorkspace({ metamodel }: { metamodel: string }) {
  const s = useWorkspace();
  const inst: InstanceState | undefined = s.instances.find(i => i.metamodel === metamodel);
  const blocked = s.composition?.problems.find(p => p.metamodel === metamodel);
  const g = s.catalog.find(x => x.name === metamodel);
  // beside the text, a view of the same instance; the text itself cannot be its own neighbour
  // the views the metamodel brings come after the usual ones; if the one on screen is gone (its file changed), fall back to the text
  const everyView = [...VIEWS, ...visualizationViews(s.workspace.visualizations[metamodel]).map(v => ({ value: v.id as ViewKind, label: v.label, title: v.error ?? v.description ?? v.label }))];
  const [choosing, setChoosing] = useState(false);
  // the views the project offers for this metamodel (all of them unless it was asked otherwise)
  const chosenViews = s.activeProject ? s.workspace.projects[s.activeProject]?.views?.[metamodel] : undefined;
  const views = chosenViews
    ? applySelection(everyView.map((v): ViewInfo => ({ id: v.value, label: v.label, kind: 'builtin' })), chosenViews).map(v => everyView.find(x => x.value === v.id)!)
    : everyView;
  const current: ViewKind = views.some(v => v.value === s.instanceView) ? s.instanceView : views[0]?.value ?? 'text';
  const side: ViewKind = current === 'text' ? 'form' : current;

  // Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) outside the text editors, which have their own history
  const { undo, redo } = s;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as Element | null)?.closest?.('.monaco-editor, input, textarea, select')) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) { e.preventDefault(); void undo(metamodel); }
      else if ((key === 'z' && e.shiftKey) || key === 'y') { e.preventDefault(); void redo(metamodel); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [metamodel, undo, redo]);

  if (!inst) {
    return (
      <EmptyState
        title={`No ${metamodel} instance yet`}
        action={blocked ? undefined : <button className="primary" onClick={() => void s.createInstance(metamodel)}>Create {metamodel} instance</button>}
      >
        {blocked ? blocked.message : (g?.description ?? 'Start from the smallest valid instance and build on it.')}
      </EmptyState>
    );
  }

  return (
    <div className="workspace">
      <div className="toolbar">
        <div className="title">
          <h2>{metamodel}</h2>
          <Status problems={inst.problems} />
          {inst.stale && <Chip tone="warn">stale</Chip>}
          {!inst.available && <Chip tone="err">not available</Chip>}
        </div>
        <div className="tools">
          <span className="history">
            <button className="icon" disabled={!inst.canUndo} title="Undo the last change (Ctrl+Z)" aria-label="Undo" onClick={() => void s.undo(metamodel)}>↶</button>
            <button className="icon" disabled={!inst.canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo" onClick={() => void s.redo(metamodel)}>↷</button>
          </span>
          <Segmented<ViewKind> value={s.split && current === 'text' ? 'form' : current} items={views} onChange={s.setInstanceView} />
          <button className="link" onClick={() => setChoosing(true)} title="Choose which views this metamodel is offered in">Views…</button>
          <label className="toggle" title="Show the text next to the view">
            <input type="checkbox" checked={s.split} onChange={e => s.setSplit(e.target.checked)} /> Split with text
          </label>
        </div>
      </div>
      <div className={`view-area${s.split ? ' split' : ''}`}>
        {s.split ? (
          <>
            <div className="pane"><InstanceView key={`${metamodel}-text`} metamodel={metamodel} view="text" /></div>
            <div className="pane"><InstanceView key={`${metamodel}-side`} metamodel={metamodel} view={side} acceptReveal={false} /></div>
          </>
        ) : (
          <InstanceView key={metamodel} metamodel={metamodel} view={current} />
        )}
      </div>
      <div className="footer">
        <ProblemList problems={inst.problems} metamodel={metamodel} />
        <button className="danger-text" onClick={() => { if (window.confirm(`Remove the ${metamodel} instance?`)) void s.removeInstance(metamodel); }}>Remove instance</button>
      </div>
      {choosing && <ViewsDialog metamodel={metamodel} all={everyView} onClose={() => setChoosing(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------------- the page

export function ProjectPage() {
  const s = useWorkspace();
  const [managing, setManaging] = useState(false);
  const [importing, setImporting] = useState(false);
  const project = s.activeProject ? s.workspace.projects[s.activeProject] : undefined;

  if (!project) {
    return (
      <div className="page">
        <EmptyState title="No project open" action={<button className="primary" onClick={() => s.go('projects')}>Choose a project</button>}>
          Open one from the Projects page, or create a new one.
        </EmptyState>
      </div>
    );
  }

  // one tab per metamodel of the project, plus instances left over from a metamodel that was deselected
  const tabs = [...new Set([...project.metamodels.filter(m => atLevel(s, m)), ...s.instances.map(i => i.metamodel)])];

  return (
    <div className="page project">
      <div className="project-head">
        <div className="project-title">
          <h1>{project.name}</h1>
          <div className="chips">{project.metamodels.map(m => <Chip key={m} tone="accent">{m}</Chip>)}</div>
          <button className="link" onClick={() => setManaging(true)}>Manage metamodels</button>
          <button className="link" onClick={() => setImporting(true)} title="Fill the instances from the JSON of a whole project">Import JSON</button>
        </div>
        <button className="primary large" disabled={s.building} onClick={() => void s.buildProject()}>{s.building ? 'Building…' : 'Build model'}</button>
      </div>

      <LevelSteps />

      <nav className="tabbar" role="tablist">
        <button role="tab" aria-selected={s.activeTab === 'overview'} className={s.activeTab === 'overview' ? 'on' : ''} onClick={() => s.selectTab('overview')}>Overview</button>
        {tabs.map(m => {
          const inst = s.instances.find(i => i.metamodel === m);
          return (
            <button key={m} role="tab" aria-selected={s.activeTab === m} className={s.activeTab === m ? 'on' : ''} onClick={() => s.selectTab(m)}>
              {m} <Status none={!inst} problems={inst?.problems} />
            </button>
          );
        })}
      </nav>

      <div className="tabbody">
        {s.activeTab === 'overview' ? <Overview /> : <MetamodelWorkspace metamodel={s.activeTab} />}
      </div>

      {managing && <ManageDialog onClose={() => setManaging(false)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </div>
  );
}
