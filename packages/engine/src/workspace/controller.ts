import type {
  BangoApi, BuildResult, CaseResult, CompositionInfo, ContributedState, GrammarInfo, ImportResult, InstanceState, JsonValue, MetamodelCase, RestartInfo, ScriptRef,
  SelectionCheck
} from '@bango/core';
import { emptyWorkspace, migrateWorkspace, type ProjectData, type WorkspaceData, type WorkspaceStorage } from './data.js';
import { KeyedDebouncer } from './debounce.js';
import { CONSTRAINTS_TEMPLATE, IMPORT_TEMPLATE, SCOPE_TEMPLATE, SPEC_TEMPLATE, grammarTemplate } from './templates.js';
import { validateMetamodelName, validateProjectName } from './validation.js';

/** The scripts a metamodel can own besides its grammar. */
export type ScriptKind = 'constraints' | 'spec' | 'import' | 'scope';

const SCRIPTS: Record<ScriptKind, { files: 'constraints' | 'specs' | 'imports' | 'scopes'; template: string }> = {
  constraints: { files: 'constraints', template: CONSTRAINTS_TEMPLATE },
  spec: { files: 'specs', template: SPEC_TEMPLATE },
  import: { files: 'imports', template: IMPORT_TEMPLATE },
  scope: { files: 'scopes', template: SCOPE_TEMPLATE }
};
const KINDS = Object.keys(SCRIPTS) as ScriptKind[];

/** What is known about the workspace and the open project: the saved data, plus the engine's answers about it. */
export interface WorkspaceState {
  workspace: WorkspaceData;
  activeProject?: string;
  composition?: CompositionInfo;
  /** every grammar of the workspace: the metamodels a project can choose from, plus libraries */
  catalog: GrammarInfo[];
  /** status of the instances of the level being worked on in the open project, mirrored from the engine */
  instances: InstanceState[];
  /** the level being worked on: models are made one level at a time, from the highest down to 0 (see `levelOfGrammar`) */
  level: number;
  /** the levels of the open project, from the highest to 0: the steps it is worked through (just `[0]` when it has one) */
  levels: number[];
  /** the level of each metamodel of the open project */
  metamodelLevels: Record<string, number>;
  /** the models of the levels above this one that the engine offers read-only (with their problems); there are none at the highest level */
  contributed: ContributedState[];
  /** the metamodels of the levels above this one that have no model yet: there is nothing to make this level's models from until they do */
  missing: string[];
  ready: boolean;
  build?: { result: BuildResult; project: string };
  building: boolean;
  /** scripts that are switched off because the engine stopped answering while they were on (see `connectBango`); empty unless that happened */
  quarantined: ScriptRef[];
}

/** Why a project could not be created or changed: the composer's answer, in plain language. */
export type SelectionResult = { ok: true } | { ok: false; errors: string[]; suggested: string[] };
export type Outcome = { ok: true } | { ok: false; error: string };

export interface WorkspaceOptions {
  storage?: WorkspaceStorage;
  /** the workspace of a first visit (and what old saved workspaces are completed from) */
  seed?: () => WorkspaceData;
  /** how long to wait after the last edit before sending it to the engine / re-reading the instances / saving (ms) */
  delays?: { push?: number; refresh?: number; persist?: number };
  /** something that was sent in the background failed */
  onError?: (error: unknown) => void;
}

/**
 * Projects, metamodels and their scripts, on top of one engine. Everything an application needs to be a Bango editor that is not
 * drawing: which metamodels a project uses and whether they fit, keeping the engine in step with what is edited (debounced, per file),
 * the instances of the open project, building, importing, test cases, and saving. It talks to the engine only through `BangoApi`, so
 * the engine can be in the page or in a worker, and it has no UI: an app subscribes and renders `state`.
 */
export class WorkspaceController {
  private current: WorkspaceState = { workspace: emptyWorkspace(), catalog: [], instances: [], level: 0, levels: [0], metamodelLevels: {}, contributed: [], missing: [], ready: false, building: false, quarantined: [] };
  private listeners = new Set<(state: WorkspaceState) => void>();
  private loadedGrammars = new Set<string>();
  private loadedScripts: Record<ScriptKind, Set<string>> = { constraints: new Set(), spec: new Set(), import: new Set(), scope: new Set() };
  private readonly delay: Required<NonNullable<WorkspaceOptions['delays']>>;
  private readonly timers: KeyedDebouncer;
  private unsubscribe?: () => void;
  private offRestart?: () => void;

  constructor(private bango: BangoApi, private options: WorkspaceOptions = {}) {
    this.delay = { push: 350, refresh: 120, persist: 400, ...options.delays };
    this.timers = new KeyedDebouncer(options.onError);
  }

  get state(): WorkspaceState {
    return this.current;
  }

  /** The engine this controller drives, for what it does not wrap (typings, queries). */
  get engine(): BangoApi {
    return this.bango;
  }

  subscribe(listener: (state: WorkspaceState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private set(patch: Partial<WorkspaceState>) {
    this.current = { ...this.current, ...patch };
    for (const l of [...this.listeners]) l(this.current);
  }

  /** Send everything that is waiting to the engine now, and wait until it has been absorbed. Called before anything that reads the engine. */
  async flush() {
    await this.timers.flush();
  }

  dispose() {
    this.timers.cancel();
    this.unsubscribe?.();
    this.offRestart?.();
    this.listeners.clear();
  }

  // ---------------------------------------------------------------- internals

  private commit(workspace: WorkspaceData) {
    this.set({ workspace });
    this.timers.schedule('persist', this.delay.persist, async () => { await this.options.storage?.save(this.current.workspace); });
  }

  private selection(): string[] | undefined {
    const { workspace, activeProject } = this.current;
    return activeProject ? workspace.projects[activeProject]?.metamodels : undefined;
  }

  /** The metamodels of a selection, in the order of the catalog. */
  private ordered(names: string[]): string[] {
    return this.current.catalog.filter(g => g.extension && names.includes(g.name)).map(g => g.name);
  }

  /** The level of each metamodel of a selection, and the levels there are from the highest to 0. */
  private levelsOf(names: string[], catalog: GrammarInfo[]): { metamodelLevels: Record<string, number>; levels: number[] } {
    const metamodelLevels = Object.fromEntries(catalog.filter(g => g.extension && names.includes(g.name)).map(g => [g.name, g.level]));
    return { metamodelLevels, levels: [...new Set([0, ...Object.values(metamodelLevels)])].sort((a, b) => b - a) };
  }

  /** The texts a project has at a level (0: its instances). */
  private textsAt(project: ProjectData | undefined, level: number): Record<string, string> {
    return (level === 0 ? project?.instances : project?.levels?.[level]) ?? {};
  }

  /** Pull the instances from the engine, and mirror their texts into the saved project at the level being worked on. */
  private async refreshInstances() {
    const [instances, contributed] = [await this.bango.getInstances(), await this.bango.getContributed()];
    const { workspace, activeProject, level } = this.current;
    const project = activeProject ? workspace.projects[activeProject] : undefined;
    this.set({ instances, contributed });
    if (!project) return;
    const texts = Object.fromEntries(instances.map(i => [i.metamodel, i.text]));
    if (JSON.stringify(texts) !== JSON.stringify(this.textsAt(project, level))) {
      const next = level === 0 ? { ...project, instances: texts } : { ...project, levels: { ...project.levels, [level]: texts } };
      this.commit({ ...workspace, projects: { ...workspace.projects, [project.name]: next } });
    }
    this.set({ missing: this.missingAbove() });
  }

  /** The metamodels of the levels above the one being worked on that have no model yet. */
  private missingAbove(): string[] {
    const { workspace, activeProject, level, metamodelLevels } = this.current;
    const project = activeProject ? workspace.projects[activeProject] : undefined;
    if (!project) return [];
    return Object.entries(metamodelLevels).filter(([name, l]) => l > level && !this.textsAt(project, l)[name]).map(([name]) => name);
  }

  /** Give the engine what is worked on at `level`: the models of that level, and read-only the ones of every level above it. */
  private async loadLevel(project: ProjectData | undefined, level: number, metamodelLevels: Record<string, number>) {
    const above = Object.entries(metamodelLevels).filter(([, l]) => l > level);
    await this.bango.setContributed(above.flatMap(([name, l]) => {
      const text = this.textsAt(project, l)[name];
      return text ? [{ origin: `level-${l}`, metamodel: name, text }] : [];
    }));
    const here = new Set(Object.entries(metamodelLevels).filter(([, l]) => l === level).map(([name]) => name));
    await this.bango.setInstances(Object.fromEntries(Object.entries(this.textsAt(project, level)).filter(([name]) => here.has(name))));
  }

  private async recompose() {
    const [composition, catalog] = [await this.bango.compose(this.selection() ?? []), await this.bango.listMetamodels()];
    this.set({ composition, catalog, ...this.levelsOf(this.selection() ?? [], catalog) });
    await this.refreshInstances();
  }

  private send(kind: ScriptKind, metamodel: string, code: string) {
    switch (kind) {
      case 'constraints': return this.bango.setConstraints(metamodel, code);
      case 'spec': return this.bango.setSpec(metamodel, code);
      case 'import': return this.bango.setImport(metamodel, code);
      case 'scope': return this.bango.setScope(metamodel, code);
    }
  }

  /** Make the engine's grammars, constraints, JSON mappings and import mappings match the workspace. */
  private async syncMetamodels(workspace: WorkspaceData) {
    for (const name of [...this.loadedGrammars]) {
      if (workspace.grammars[name] === undefined) { await this.bango.removeGrammar(name); this.loadedGrammars.delete(name); }
    }
    for (const [name, text] of Object.entries(workspace.grammars)) { await this.bango.setGrammar(name, text); this.loadedGrammars.add(name); }
    for (const kind of KINDS) {
      const files = workspace[SCRIPTS[kind].files];
      for (const name of [...this.loadedScripts[kind]]) {
        if (files[name] === undefined) { await this.send(kind, name, ''); this.loadedScripts[kind].delete(name); }
      }
      for (const [name, code] of Object.entries(files)) { await this.send(kind, name, code); this.loadedScripts[kind].add(name); }
    }
  }

  /** Load a project (or none): compose its metamodels and replace the engine's instances with its own, at the level it opens at. */
  private async open(workspace: WorkspaceData, project: string | undefined, syncGrammars: boolean, level?: number) {
    await this.flush();
    if (syncGrammars) await this.syncMetamodels(workspace);
    const def = project ? workspace.projects[project] : undefined;
    const composition = await this.bango.compose(def?.metamodels ?? []);
    const catalog = await this.bango.listMetamodels();
    const { metamodelLevels, levels } = this.levelsOf(def?.metamodels ?? [], catalog);
    // a project opens at the highest level that is not made yet (the levels below are made from it), or at the products
    const at = level ?? (levels.find(l => l > 0 && Object.entries(metamodelLevels).some(([name, ml]) => ml === l && !this.textsAt(def, l)[name])) ?? 0);
    await this.loadLevel(def, at, metamodelLevels);
    const [instances, contributed] = [await this.bango.getInstances(), await this.bango.getContributed()];
    this.set({ workspace, activeProject: project, composition, catalog, instances, contributed, level: at, levels, metamodelLevels, ready: true, build: undefined });
    this.set({ missing: this.missingAbove() });
  }

  /** The engine was replaced because it stopped answering: show which scripts were switched off, and read everything again. */
  private async engineRestarted(info: RestartInfo) {
    this.set({ quarantined: info.quarantined });
    try { await this.recompose(); } catch (e) { this.options.onError?.(e); }
  }

  // ---------------------------------------------------------------- lifecycle

  /** Load the saved workspace (or the examples) and bring the engine up to date with it. */
  async init() {
    const saved = await this.options.storage?.load();
    const seed = this.options.seed ?? emptyWorkspace;
    const workspace = saved ? migrateWorkspace(saved, seed) : seed();
    // the engine tells when an instance changes (an edit in any view): re-read, a moment after the last one
    this.unsubscribe = undefined;
    const off = await this.bango.subscribe(() => this.timers.schedule('refresh', this.delay.refresh, () => this.refreshInstances()));
    this.unsubscribe = () => { void off(); };
    // an engine that can be restarted (a connection made from a worker factory) says so when it was: what it lost is read again
    const restartable = this.bango as Partial<{ onRestart(listener: (info: RestartInfo) => void): () => void }>;
    this.offRestart = restartable.onRestart?.(info => void this.engineRestarted(info));
    await this.open(workspace, undefined, true);
  }

  /** Back to the examples. */
  async reset() {
    await this.open((this.options.seed ?? emptyWorkspace)(), undefined, true);
    this.timers.schedule('persist', 0, async () => { await this.options.storage?.save(this.current.workspace); });
  }

  // ----------------------------------------------------------------- projects

  checkSelection(selection: string[]): Promise<SelectionCheck> {
    return this.bango.checkSelection(selection);
  }

  /** Create a project and open it. The composer decides whether this combination of metamodels can be a project. */
  async createProject(name: string, selection: string[]): Promise<SelectionResult> {
    const { workspace } = this.current;
    const nameError = validateProjectName(name, Object.keys(workspace.projects));
    if (nameError) return { ok: false, errors: [nameError], suggested: [] };
    await this.flush();
    const check = await this.bango.checkSelection(selection);
    if (!check.ok) return { ok: false, errors: check.errors, suggested: check.suggested };
    const project = name.trim();
    const next = { ...workspace, projects: { ...workspace.projects, [project]: { name: project, metamodels: this.ordered(selection), instances: {} } } };
    await this.open(next, project, false);
    this.commit(next);
    return { ok: true };
  }

  async openProject(name: string) {
    await this.open(this.current.workspace, name, false);
  }

  /** Work on another level of the open project (see `levels`). Saves nothing extra: the models of every level are kept. */
  async setLevel(level: number) {
    const { workspace, activeProject, levels } = this.current;
    if (!activeProject || level === this.current.level || !levels.includes(level)) return;
    await this.open(workspace, activeProject, false, level);
  }

  async deleteProject(name: string) {
    const { workspace, activeProject } = this.current;
    const { [name]: _removed, ...rest } = workspace.projects;
    const next = { ...workspace, projects: rest };
    if (activeProject === name) await this.open(next, undefined, false);
    this.commit(next);
  }

  /** Change the metamodels of the open project, with the same checks as creating one. */
  async setProjectMetamodels(selection: string[]): Promise<SelectionResult> {
    const { workspace, activeProject } = this.current;
    if (!activeProject) return { ok: false, errors: ['No project is open'], suggested: [] };
    await this.flush();
    const check = await this.bango.checkSelection(selection);
    if (!check.ok) return { ok: false, errors: check.errors, suggested: check.suggested };
    const project = workspace.projects[activeProject];
    this.commit({ ...workspace, projects: { ...workspace.projects, [activeProject]: { ...project, metamodels: this.ordered(selection) } } });
    await this.recompose();
    return { ok: true };
  }

  /** The final model of the open project, or the reasons it cannot be built. Sees every edit made before the call. */
  async buildProject() {
    const { activeProject } = this.current;
    if (!activeProject) return;
    this.set({ building: true });
    try {
      await this.flush();
      const result = await this.bango.build(activeProject);
      this.set({ build: { result, project: activeProject }, building: false });
    } catch (e) {
      this.set({ building: false, build: { project: activeProject, result: { ok: false, errors: [(e as Error).message], warnings: [] } } });
    }
  }

  // ---------------------------------------------------------------- instances

  async createInstance(metamodel: string): Promise<Outcome> {
    try {
      await this.flush();
      await this.bango.createInstance(metamodel);
      await this.refreshInstances();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  async removeInstance(metamodel: string) {
    await this.bango.removeInstance(metamodel);
    await this.refreshInstances();
  }

  async undo(metamodel: string) {
    await this.bango.undo(metamodel);
    await this.refreshInstances();
  }

  async redo(metamodel: string) {
    await this.bango.redo(metamodel);
    await this.refreshInstances();
  }

  /** What importing this JSON into the open project would produce. Changes nothing. */
  async previewImport(json: JsonValue): Promise<ImportResult> {
    await this.flush();
    return this.bango.importJson(json);
  }

  /** Replace the instances of the open project with imported ones; instances of metamodels the import did not produce stay. */
  async applyImport(texts: Record<string, string>) {
    const current = Object.fromEntries(this.current.instances.map(i => [i.metamodel, i.text]));
    // only what belongs to the level being worked on: the other levels' models are not loaded now
    const here = Object.fromEntries(Object.entries(texts).filter(([name]) => this.current.metamodelLevels[name] === this.current.level));
    await this.bango.setInstances({ ...current, ...here });
    await this.refreshInstances();
  }

  // --------------------------------------------------------------- metamodels

  editGrammar(name: string, text: string) {
    const { workspace } = this.current;
    this.commit({ ...workspace, grammars: { ...workspace.grammars, [name]: text } });
    this.timers.schedule(`grammar:${name}`, this.delay.push, async () => {
      await this.bango.setGrammar(name, text);
      await this.recompose();
    });
  }

  editScript(kind: ScriptKind, metamodel: string, code: string) {
    const { workspace } = this.current;
    const { files } = SCRIPTS[kind];
    this.commit({ ...workspace, [files]: { ...workspace[files], [metamodel]: code } });
    // sending a script again is a new chance for it
    this.set({ quarantined: this.current.quarantined.filter(q => !(q.kind === kind && q.metamodel === metamodel)) });
    this.timers.schedule(`${kind}:${metamodel}`, this.delay.push, async () => {
      await this.send(kind, metamodel, code);
      await this.recompose();
    });
  }

  /**
   * The views of a metamodel's instances that the metamodel brings. They are code for the page, so they are saved with the workspace and
   * never sent to the engine.
   */
  editVisualizations(metamodel: string, code: string) {
    const { workspace } = this.current;
    this.commit({ ...workspace, visualizations: { ...workspace.visualizations, [metamodel]: code } });
  }

  /** Where a visualization's nodes were left in the open project, by metamodel and view. */
  setLayout(metamodel: string, view: string, positions: Record<string, { x: number; y: number }>) {
    const { workspace, activeProject } = this.current;
    const project = activeProject ? workspace.projects[activeProject] : undefined;
    if (!project) return;
    const layouts = { ...project.layouts, [metamodel]: { ...project.layouts?.[metamodel], [view]: positions } };
    this.commit({ ...workspace, projects: { ...workspace.projects, [project.name]: { ...project, layouts } } });
  }

  /** Which views a metamodel of the open project is offered in, in order; `undefined` gives it every view again. */
  setViews(metamodel: string, views: string[] | undefined) {
    const { workspace, activeProject } = this.current;
    const project = activeProject ? workspace.projects[activeProject] : undefined;
    if (!project) return;
    const { [metamodel]: _dropped, ...rest } = project.views ?? {};
    const next = views ? { ...rest, [metamodel]: views } : rest;
    this.commit({ ...workspace, projects: { ...workspace.projects, [project.name]: { ...project, views: Object.keys(next).length ? next : undefined } } });
  }

  /** Switch a quarantined script back on, as it is: the next time the engine stops answering with it, it is switched off again. */
  reenableScript(kind: ScriptKind, metamodel: string) {
    const code = this.current.workspace[SCRIPTS[kind].files][metamodel];
    if (code !== undefined) this.editScript(kind, metamodel, code);
  }

  /** The first visit to a script creates the metamodel's (template) script. */
  ensureScript(kind: ScriptKind, metamodel: string) {
    const { files, template } = SCRIPTS[kind];
    if (this.current.workspace[files][metamodel] !== undefined) return;
    this.editScript(kind, metamodel, template);
    this.loadedScripts[kind].add(metamodel);
  }

  /** A new metamodel, from the minimal grammar. */
  async addGrammar(name: string): Promise<Outcome> {
    const { workspace } = this.current;
    const error = validateMetamodelName(name, Object.keys(workspace.grammars));
    if (error) return { ok: false, error };
    const text = grammarTemplate(name);
    this.commit({ ...workspace, grammars: { ...workspace.grammars, [name]: text } });
    this.loadedGrammars.add(name);
    await this.flush();
    await this.bango.setGrammar(name, text);
    await this.recompose();
    return { ok: true };
  }

  setCases(metamodel: string, cases: MetamodelCase[]) {
    const { workspace } = this.current;
    this.commit({ ...workspace, cases: { ...workspace.cases, [metamodel]: cases } });
  }

  /** Run the saved test cases of a metamodel against the grammar and scripts as they are now. */
  async runCases(metamodel: string, cases = this.current.workspace.cases[metamodel] ?? []): Promise<CaseResult[]> {
    await this.flush();
    return this.bango.runCases(metamodel, cases);
  }
}
