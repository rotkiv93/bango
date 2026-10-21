import { h } from '../dom/dom.js';
import { codeHost } from '../host/code-host.js';
import type * as Monaco from 'monaco-editor/editor/editor.api';
import { CodeEditor, ensureLanguage } from '../views/text/code-editor.js';
import { languageConfiguration } from '../views/text/monarch.js';

/** How a piece of text is coloured: the first rule that matches at a position wins. `token` is Monaco's token name (comment, keyword, string, number, operator, type.identifier, ...). */
export interface CodeRule {
  match: RegExp;
  token: string;
}

/** Something to say about a line of the text: a mistake in it, shown as a mark in the editor. */
export interface CodeProblem {
  message: string;
  /** 1-based */
  line: number;
  /** 1-based; the whole line when it is missing */
  column?: number;
  endColumn?: number;
  severity?: 'error' | 'warning' | 'info';
}

/** A place in the text: 1-based line and columns; `endLine` is the line itself when it is missing. */
export interface CodeSpan {
  line: number;
  column: number;
  endColumn: number;
  endLine?: number;
}

export interface CodeCompletion {
  label: string;
  /** what is written when it is chosen (the label by default) */
  insert?: string;
  detail?: string;
  kind?: 'keyword' | 'symbol' | 'operator' | 'snippet';
}

export interface CodeSymbol {
  name: string;
  detail?: string;
  kind?: 'symbol' | 'group' | 'key';
  /** where it is declared (its name) */
  span: CodeSpan;
  /** everything it holds, for an outline: its name through its last line */
  extent?: CodeSpan;
  children?: CodeSymbol[];
}

/**
 * What an editor can know about the language it shows, the way a language server tells it: completion, hover, go to definition, find
 * references, rename, the outline, formatting, and marks for what is wrong. Each one is answered from the whole text and a position
 * (1-based line and column). Monaco shows them with its own commands (Ctrl+Space, F12, Shift+F12, F2, Ctrl+Shift+O, Shift+Alt+F); a page
 * without Monaco does not have them.
 */
export interface CodeIntelligence {
  complete?(text: string, at: { line: number; column: number }): CodeCompletion[];
  /** markdown */
  hover?(text: string, at: { line: number; column: number }): string | undefined;
  definition?(text: string, at: { line: number; column: number }): CodeSpan | undefined;
  references?(text: string, at: { line: number; column: number }): CodeSpan[];
  /** the name under the cursor that can be renamed, with a message when it cannot */
  prepareRename?(text: string, at: { line: number; column: number }): { span: CodeSpan; text: string } | { message: string } | undefined;
  /** what to write in each place to give it `name` */
  rename?(text: string, at: { line: number; column: number }, name: string): { span: CodeSpan; text: string }[];
  symbols?(text: string): CodeSymbol[];
  /** the text as it should be written */
  format?(text: string): string | undefined;
  /** what is wrong, worked out at every change (fast, from the text alone) */
  problems?(text: string): CodeProblem[];
  /** characters that open the completion list by themselves */
  triggers?: string[];
}

export type CodeCommand = 'outline' | 'format' | 'rename' | 'definition' | 'references' | 'find' | 'completion';

export interface VizCodeEditorOptions {
  /** the language id: a Monaco one (`xml`, `json`), or the name `rules` define */
  language: string;
  value?: string;
  /** colours for a language Monaco does not have, matched line by line (a block comment over several lines is not one) */
  rules?: CodeRule[];
  readOnly?: boolean;
  /** called a moment after the user typed, with the whole text */
  onChange?(value: string): void | Promise<unknown>;
  debounceMs?: number;
  intelligence?: CodeIntelligence;
  /** a line that matches this opens a deeper level: the next line starts one tab further (a language Monaco does not have) */
  indentAfter?: RegExp;
}

export interface CodeEditorHandle {
  getValue(): string;
  /** replace the text from outside; ignored while there is typing that was not sent yet */
  setValue(text: string): void;
  setProblems(problems: CodeProblem[]): void;
  hasFocus(): boolean;
  /** one of the commands of the editor (the outline, rename...); nothing in an editor that does not have them */
  run(command: CodeCommand): void;
  /** put the cursor there and bring it into view */
  reveal(span: CodeSpan): void;
  dispose(): void;
}

let counter = 0;
const languages = new WeakMap<object, Map<string, 'builtin' | 'ours'>>();
const tokenized = new Set<string>();

/**
 * A text editor for a visualization. With Monaco registered by the page (`registerTextRenderer(monaco)`) it is a Monaco editor, with the
 * language's `rules` as its colours, marks for the problems, undo and search; without it, a plain text area with the same colours.
 */
export function codeEditor(el: HTMLElement, options: VizCodeEditorOptions): CodeEditorHandle {
  const monaco = codeHost();
  return monaco ? monacoEditor(monaco, el, options) : plainEditor(el, options);
}

function monacoEditor(monaco: NonNullable<ReturnType<typeof codeHost>>, el: HTMLElement, options: VizCodeEditorOptions): CodeEditorHandle {
  const { language, rules } = options;
  // a language Monaco already has (xml, json) keeps its own colours; `rules` are for the ones it does not
  const known = languages.get(monaco) ?? languages.set(monaco, new Map()).get(monaco)!;
  if (!known.has(language)) known.set(language, monaco.languages.getLanguages().some(l => l.id === language) ? 'builtin' : 'ours');
  if (rules && known.get(language) === 'ours' && !tokenized.has(language)) {
    tokenized.add(language);
    ensureLanguage(monaco, language);
    monaco.languages.setMonarchTokensProvider(language, { tokenizer: { root: rules.map(r => [new RegExp(r.match.source, r.match.flags.replace(/[gy]/g, '')), r.token]) } });
    if (options.indentAfter) {
      monaco.languages.setLanguageConfiguration(language, {
        ...languageConfiguration,
        onEnterRules: [{ beforeText: options.indentAfter, action: { indentAction: monaco.languages.IndentAction.Indent } }]
      });
    }
  }
  if (options.intelligence) registerIntelligence(monaco, language);
  const theme = el.ownerDocument.documentElement.dataset.theme === 'light' ? 'vs' : 'vs-dark';
  const editor = new CodeEditor(monaco, el, {
    uri: `bango-viz:///${language}/${++counter}.${language}`,
    language,
    disposeModel: true,
    theme,
    ...(options.value !== undefined ? { value: options.value } : {}),
    ...(options.onChange ? { onChange: options.onChange } : {}),
    ...(options.debounceMs !== undefined ? { debounceMs: options.debounceMs } : {}),
    editorOptions: {
      readOnly: options.readOnly ?? false, scrollBeyondLastLine: false, tabSize: 4, insertSpaces: false,
      // Enter is a new line, as it is when writing a tree by indentation; Tab takes a suggestion
      ...(options.intelligence ? { acceptSuggestionOnEnter: 'off' as const } : {})
    }
  });
  let stopIntelligence = () => {};
  if (options.intelligence) stopIntelligence = attachIntelligence(monaco, editor, options.intelligence);
  return {
    getValue: () => editor.getValue(),
    setValue: text => editor.setValue(text),
    run: command => {
      const action = { outline: 'editor.action.quickOutline', format: 'editor.action.formatDocument', rename: 'editor.action.rename', definition: 'editor.action.revealDefinition', references: 'editor.action.referenceSearch.trigger', find: 'actions.find', completion: 'editor.action.triggerSuggest' }[command];
      editor.editor.focus();
      void editor.editor.getAction(action)?.run();
    },
    reveal: span => {
      const range = { startLineNumber: span.line, startColumn: span.column, endLineNumber: span.endLine ?? span.line, endColumn: span.endColumn };
      editor.editor.setSelection(range);
      editor.editor.revealRangeInCenter(range);
      editor.editor.focus();
    },
    setProblems: problems => {
      const severity = { error: monaco.MarkerSeverity.Error, warning: monaco.MarkerSeverity.Warning, info: monaco.MarkerSeverity.Info };
      monaco.editor.setModelMarkers(editor.model, 'bango-viz', problems.map(p => ({
        severity: severity[p.severity ?? 'error'],
        message: p.message,
        startLineNumber: p.line,
        startColumn: p.column ?? 1,
        endLineNumber: p.line,
        endColumn: p.endColumn ?? editor.model.getLineMaxColumn(Math.min(p.line, editor.model.getLineCount()))
      })));
    },
    hasFocus: () => editor.editor.hasTextFocus(),
    dispose: () => { stopIntelligence(); editor.dispose(); }
  };
}

// ------------------------------------------------------------------------------------------- language intelligence

type MonacoApi = NonNullable<ReturnType<typeof codeHost>>;
const intelligences = new WeakMap<object, Map<string, CodeIntelligence>>();
const providers = new WeakMap<object, Set<string>>();

const rangeOf = (span: CodeSpan) => ({ startLineNumber: span.line, startColumn: span.column, endLineNumber: span.endLine ?? span.line, endColumn: span.endColumn });

/** The providers Monaco asks, once for a language: each one finds the intelligence of the model it was asked about. */
function registerIntelligence(monaco: MonacoApi, language: string) {
  const done = providers.get(monaco) ?? providers.set(monaco, new Set()).get(monaco)!;
  if (done.has(language)) return;
  done.add(language);
  const byModel = intelligences.get(monaco) ?? intelligences.set(monaco, new Map()).get(monaco)!;
  const of = (model: Monaco.editor.ITextModel) => byModel.get(model.uri.toString());
  const kinds = monaco.languages.CompletionItemKind;
  const symbolKinds = monaco.languages.SymbolKind;
  const at = (position: Monaco.Position) => ({ line: position.lineNumber, column: position.column });

  monaco.languages.registerCompletionItemProvider(language, {
    triggerCharacters: [' ', '!', '&', '|', '('],
    provideCompletionItems(model, position) {
      const intel = of(model);
      if (!intel?.complete) return { suggestions: [] };
      const word = model.getWordUntilPosition(position);
      const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
      const kind = { keyword: kinds.Keyword, symbol: kinds.Class, operator: kinds.Operator, snippet: kinds.Snippet };
      return {
        suggestions: intel.complete(model.getValue(), at(position)).map((c, i) => ({
          label: c.label,
          kind: kind[c.kind ?? 'symbol'],
          insertText: c.insert ?? c.label,
          ...(c.kind === 'snippet' ? { insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet } : {}),
          detail: c.detail,
          sortText: String(i).padStart(4, '0'),
          range
        }))
      };
    }
  });
  monaco.languages.registerHoverProvider(language, {
    provideHover(model, position) {
      const text = of(model)?.hover?.(model.getValue(), at(position));
      if (!text) return null;
      const word = model.getWordAtPosition(position);
      return { contents: [{ value: text }], ...(word ? { range: { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn } } : {}) };
    }
  });
  monaco.languages.registerDefinitionProvider(language, {
    provideDefinition(model, position) {
      const span = of(model)?.definition?.(model.getValue(), at(position));
      return span ? { uri: model.uri, range: rangeOf(span) } : null;
    }
  });
  monaco.languages.registerReferenceProvider(language, {
    provideReferences(model, position) {
      return (of(model)?.references?.(model.getValue(), at(position)) ?? []).map(span => ({ uri: model.uri, range: rangeOf(span) }));
    }
  });
  monaco.languages.registerRenameProvider(language, {
    resolveRenameLocation(model, position) {
      const found = of(model)?.prepareRename?.(model.getValue(), at(position));
      if (!found) return { rejectReason: 'There is nothing here to rename.', range: rangeOf({ line: position.lineNumber, column: position.column, endColumn: position.column }), text: '' } as never;
      if ('message' in found) return { rejectReason: found.message, range: rangeOf({ line: position.lineNumber, column: position.column, endColumn: position.column }), text: '' } as never;
      return { range: rangeOf(found.span), text: found.text };
    },
    provideRenameEdits(model, position, newName) {
      const edits = of(model)?.rename?.(model.getValue(), at(position), newName) ?? [];
      return { edits: edits.map(e => ({ resource: model.uri, versionId: undefined, textEdit: { range: rangeOf(e.span), text: e.text } })) };
    }
  });
  monaco.languages.registerDocumentSymbolProvider(language, {
    provideDocumentSymbols(model) {
      const convert = (symbol: CodeSymbol): Monaco.languages.DocumentSymbol => ({
        name: symbol.name,
        detail: symbol.detail ?? '',
        kind: symbol.kind === 'group' ? symbolKinds.Namespace : symbol.kind === 'key' ? symbolKinds.Key : symbolKinds.Class,
        tags: [],
        range: rangeOf(symbol.extent ?? symbol.span),
        selectionRange: rangeOf(symbol.span),
        children: (symbol.children ?? []).map(convert)
      });
      return (of(model)?.symbols?.(model.getValue()) ?? []).map(convert);
    }
  });
  monaco.languages.registerDocumentFormattingEditProvider(language, {
    provideDocumentFormattingEdits(model) {
      const text = of(model)?.format?.(model.getValue());
      return text === undefined || text === model.getValue() ? [] : [{ range: model.getFullModelRange(), text }];
    }
  });
}

/** Gives the editor's model its intelligence, and keeps the marks of `problems` up to date as the text changes. */
function attachIntelligence(monaco: MonacoApi, editor: CodeEditor, intel: CodeIntelligence): () => void {
  const byModel = intelligences.get(monaco) ?? intelligences.set(monaco, new Map()).get(monaco)!;
  const key = editor.model.uri.toString();
  byModel.set(key, intel);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mark = () => {
    if (!intel.problems) return;
    const severity = { error: monaco.MarkerSeverity.Error, warning: monaco.MarkerSeverity.Warning, info: monaco.MarkerSeverity.Info };
    monaco.editor.setModelMarkers(editor.model, 'bango-viz-intel', intel.problems(editor.model.getValue()).map(p => ({
      severity: severity[p.severity ?? 'error'],
      message: p.message,
      startLineNumber: p.line,
      startColumn: p.column ?? 1,
      endLineNumber: p.line,
      endColumn: p.endColumn ?? editor.model.getLineMaxColumn(Math.min(p.line, editor.model.getLineCount()))
    })));
  };
  const subscription = editor.model.onDidChangeContent(() => { clearTimeout(timer); timer = setTimeout(mark, 150); });
  mark();
  return () => { clearTimeout(timer); subscription.dispose(); byModel.delete(key); monaco.editor.setModelMarkers(editor.model, 'bango-viz-intel', []); };
}

// ------------------------------------------------------------------------------------------- without Monaco

const TOKEN_CSS = `
.bango-code { position: relative; height: 100%; min-height: 120px; overflow: hidden; border: 1px solid var(--bango-line, #444); border-radius: 6px; background: var(--bango-panel, #252526); }
.bango-code pre, .bango-code textarea { position: absolute; inset: 0; margin: 0; padding: 8px; border: 0; box-sizing: border-box; font: 13px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; tab-size: 4; white-space: pre; letter-spacing: 0; }
.bango-code pre { overflow: hidden; pointer-events: none; color: var(--bango-fg, inherit); }
.bango-code pre > div { will-change: transform; }
.bango-code textarea { resize: none; overflow: auto; background: transparent; color: transparent; caret-color: var(--bango-fg, #ddd); outline: none; }
.bango-code .tk-comment { color: #6a9955; font-style: italic; }
.bango-code .tk-keyword { color: #569cd6; font-weight: 600; }
.bango-code .tk-string, .bango-code .tk-attribute\\.value { color: #ce9178; }
.bango-code .tk-number { color: #b5cea8; }
.bango-code .tk-operator, .bango-code .tk-delimiter { color: #d4a017; }
.bango-code .tk-type\\.identifier, .bango-code .tk-tag { color: #4ec9b0; }
.bango-code .tk-attribute\\.name { color: #9cdcfe; }
.bango-code .bad { text-decoration: underline wavy #f14c4c; }
`;

function injectTokenStyles(doc: Document) {
  if (doc.getElementById('bango-code-styles')) return;
  const style = doc.createElement('style');
  style.id = 'bango-code-styles';
  style.textContent = TOKEN_CSS;
  doc.head.appendChild(style);
}

/** The text of one line as spans, coloured by the first rule that matches where each piece starts. */
export function highlightLine(line: string, rules: CodeRule[]): (Node | string)[] {
  const sticky = rules.map(r => ({ re: new RegExp(r.match.source, `${r.match.flags.replace(/[gy]/g, '')}y`), token: r.token }));
  const out: (Node | string)[] = [];
  let plain = '';
  for (let at = 0; at < line.length;) {
    let hit: { text: string; token: string } | undefined;
    for (const { re, token } of sticky) {
      re.lastIndex = at;
      const m = re.exec(line);
      if (m && m[0].length) { hit = { text: m[0], token }; break; }
    }
    if (!hit) { plain += line[at++]; continue; }
    if (plain) { out.push(plain); plain = ''; }
    out.push(h('span', { class: `tk-${hit.token}` }, hit.text));
    at += hit.text.length;
  }
  if (plain) out.push(plain);
  return out;
}

function plainEditor(el: HTMLElement, options: VizCodeEditorOptions): CodeEditorHandle {
  injectTokenStyles(el.ownerDocument);
  const rules = options.rules ?? [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: string | undefined;
  let inflight = 0;
  let problems: CodeProblem[] = [];

  const inner = h('div');
  const mirror = h('pre', { 'aria-hidden': 'true' }, inner);
  const area = h('textarea', { spellcheck: 'false', wrap: 'off', ...(options.readOnly ? { readonly: '' } : {}) }) as HTMLTextAreaElement;
  const root = h('div', { class: 'bango-code' }, mirror, area);
  el.appendChild(root);

  const paint = () => {
    const lines = area.value.split('\n');
    inner.replaceChildren(...lines.flatMap((line, i) => {
      const bad = problems.some(p => p.line === i + 1);
      const cell = h('div', { class: bad ? 'bad' : '' }, ...highlightLine(line, rules), '​');
      return [cell];
    }));
  };
  const scroll = () => { inner.style.transform = `translate(${-area.scrollLeft}px, ${-area.scrollTop}px)`; };
  const flush = () => {
    clearTimeout(timer);
    const value = pending;
    if (value === undefined) return;
    pending = undefined;
    inflight++;
    Promise.resolve(options.onChange?.(value)).catch(() => undefined).finally(() => { inflight--; });
  };

  area.value = options.value ?? '';
  paint();
  area.addEventListener('input', () => {
    paint();
    pending = area.value;
    clearTimeout(timer);
    timer = setTimeout(flush, options.debounceMs ?? 250);
  });
  area.addEventListener('scroll', scroll);
  area.addEventListener('blur', flush);
  // Tab writes a tab, as in a code editor, instead of leaving the field
  area.addEventListener('keydown', e => {
    if (e.key !== 'Tab' || e.shiftKey || options.readOnly) return;
    e.preventDefault();
    area.setRangeText('\t', area.selectionStart, area.selectionEnd, 'end');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });

  return {
    getValue: () => area.value,
    setValue: text => {
      if (pending !== undefined || inflight > 0 || area.value === text) return;
      area.value = text;
      paint();
    },
    setProblems: next => { problems = next; paint(); },
    hasFocus: () => el.ownerDocument.activeElement === area,
    run: () => {},
    reveal: span => {
      const lines = area.value.split('\n');
      const start = lines.slice(0, span.line - 1).reduce((n, l) => n + l.length + 1, 0) + span.column - 1;
      area.focus();
      area.setSelectionRange(start, start + (span.endColumn - span.column));
    },
    dispose: () => { clearTimeout(timer); root.remove(); }
  };
}
