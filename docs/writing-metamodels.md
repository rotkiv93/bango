# Writing metamodels

A metamodel is a folder with one file per kind of thing it says, each in a folder of its kind and named after the grammar. Only the grammar is required.

| File | What it is | Loaded with |
|---|---|---|
| `grammars/<name>.langium` | the grammar: what instances look like | `bango.setGrammar(name, text)` |
| `constraints/<name>.js` | validation the grammar cannot express | `bango.setConstraints(name, code)` |
| `specs/<name>.js` | how an instance becomes JSON | `bango.setSpec(name, code)` |
| `imports/<name>.js` | how JSON becomes an instance | `bango.setImport(name, code)` |
| `scopes/<name>.js` | which nodes each reference can point at | `bango.setScope(name, code)` |
| `visualizations/<name>.js` | views of its instances that only it can draw | the renderer's `VisualizationStore` (bango's engine never runs it) |
| `cases/<name>.json` | sample instances and what they must report | `bango.runCases(name, cases)` |

(The scripts are still called by their old file names in messages: `datamodel.constraints.js: ...`.) The LINEA `metamodels` repository has one such folder per metamodel, and `examples/seed` here has the same kind folders with every metamodel's files side by side.

In the playground, they are edited on the **Metamodels** page (*Grammar*, *Constraints*, *Scope*, *JSON mapping*, *JSON import*), and every project that uses the metamodel revalidates as you type.

## 1. The grammar

```langium
grammar DataModel
import './common'

// Data model: entities made of property fields and relationship fields
entry Model: 'datamodel' name=ID? (entities+=Entity)*;

Entity: 'entity' name=ID ('display' displayString=STRING)? '{' (fields+=Field)+ '}';
Field: PropertyField | RelationshipField;
PropertyField: 'property' name=ID ':' class=ID (pk?='pk')?;
RelationshipField: 'relation' name=ID '->' target=[Entity:ID];
```

How Bango reads it:

- **The entry rule makes it a metamodel.** A grammar without an `entry` rule is a *library* (like `common`, with the shared terminals) and cannot be selected for a project.
- **Instances use the extension `.<grammar name lowercased>`**: `grammar DataModel` gives `.datamodel`. Two grammars with the same declared name would share an extension, which the composer reports as an error.
- **The first `//` comment is the description** shown when choosing metamodels for a project. Make it one clear line.
- **`// @level n` says at which level its models are** (n is 0 or more; without it, 0). A model of level n > 0 is the type of the models one level below: the feature model of an SPL is level 1, and a product's feature selection, level 0, selects from it. A project is worked through level by level, from the highest, and a metamodel may only import metamodels whose models are at its own level or a higher one. See [Levels](levels.md).
- **`import` is plain Langium**: `import './datamodel'` is the file of the same project, written the way Langium writes any relative import (no extension: Langium itself warns about one). The bare `import 'datamodel'` older grammars use is read the same way. Imports are transitive, and an import of something that does not exist, or a cycle, is reported on the grammar.
- **`import` is how metamodels depend on each other.** Importing `datamodel` makes `gismodel` *require* it: a project that selects `gismodel` without `datamodel` is rejected, with the message `'gismodel' needs 'datamodel': add 'datamodel' to this project`.
- **A cross-reference to an imported type is a cross-metamodel reference.** `entity=[Entity:ID]` in `gismodel` resolves to an entity in the *data-model instance*. Nothing else is needed.
- **Import `common` for terminals.** It defines `ID` (letters, digits, `_`, and `-` after the first character), `INT`, `FLOAT`, `STRING`, the `Double` and `SignedNumber` data types, whitespace and comments.

### Conventions that make the tooling better

| In the grammar | What you get |
|---|---|
| `name=ID` on a rule | its nodes are references targets, and appear as nodes in the diagram |
| `flag?='keyword'` | a checkbox in the form, a `true`/`false` in the instance |
| `kind=('A' \| 'B' \| 'C')` (inline keywords) | a drop-down in the form |
| `x=[Type:ID]` | a drop-down of every `Type` in the project, across metamodels, and completion in the text |
| `items+=Item` | a list with *add* and *remove* in the form |
| `Layer: A \| B \| C` (a rule that only picks) | the form offers *+ A*, *+ B*, *+ C* |
| `STRING` for text, `INT`/`Double` for numbers | a text or number input |

### Pitfalls

- **Keywords are reserved words.** `'entity'` in a grammar means no instance can have an identifier called `entity`. Prefer specific keywords (`baseLayer` rather than `base`) so ordinary names stay free. This includes the keywords of every grammar you import, and of your own values: a menu called `side` fails to parse when `side` is one of the `position` keywords (`Expecting token of type 'ID' but found 'side'`).
- **A union that is only used by a cross-reference is a `type`, not a rule.** `type Resource = Entity | FormDef | ListDef;` (Langium's own recommendation: a rule that nothing parses is flagged). The members may come from different grammars: `security` does exactly that, and the composer keeps `Entity ⊂ Resource` true even when other metamodels, that know nothing of `Resource`, are composed with it.
- **Type names are global within a project** (the metamodels share one index), but you do not have to avoid clashes: see [When two metamodels use the same type name](#when-two-metamodels-use-the-same-type-name).
- **Reference names are looked up globally by type.** Two `Entity` nodes with the same name in one project collide. Fields nested inside an entity are not global, so `id` in every entity is fine.
- **A `?=` flag that is not written is `false`, but may be absent from the node.** In constraints and mappings, use `!!node.flag`.
- **Whitespace is insignificant.** Use blocks (`{ ... }`) or keywords to delimit lists, not newlines.

## 2. Constraints

Constraints report what the grammar cannot: uniqueness, "this default must be one of those", and anything that needs two metamodels to be said. The file is a function body that returns an object whose keys are **AST type names** (the rule names) and whose values check one node:

```js
// datamodel.constraints.js
/** @type {Constraints} */
const constraints = {
  Entity(entity, accept) {
    const pks = entity.fields.filter(f => f.$type === 'PropertyField' && f.pk);
    if (pks.length !== 1) {
      accept('warning', `entity '${entity.name}' should have exactly one pk property (found ${pks.length})`, {
        node: entity,
        property: 'name'
      });
    }
    for (const { item, index } of duplicates(entity.fields, f => f.name)) {
      accept('error', `duplicate field '${item.name}'`, { node: entity, property: 'fields', index });
    }
  }
};

return constraints;
```

The `/** @type {Constraints} */` line is what gives the editor the types: `Constraints` (and one interface per AST type, with its properties) is generated from the grammar, so `entity.` completes to `fields`, `name`, ... and a misspelled property is underlined. It is optional: without it the file works the same, just without help. A few things that help the checker follow what you mean:

- Narrow a union with `filter` before `find`: `entity.fields.filter(f => f.$type === 'PropertyField').find(f => f.name === n)` is typed as a `PropertyField`, while `find(f => f.$type === '...' && ...)` is not.
- References are `Ref<T>`: `ref.ref` is the target or `undefined`.

`accept(severity, message, { node, property, index })`:

- `severity`: `'error'`, `'warning'`, `'info'` or `'hint'`. Errors fail a build; warnings are reported but do not.
- `node` is the node to mark; `property` narrows it to one feature (and `index` to one item of a list).

Helpers you can call without importing anything:

| | |
|---|---|
| `duplicates(items, key?)` | the items that repeat the key of an earlier one, as `{ item, index }`: the usual "names must be unique" check |
| `refName(ref)` | the name a reference points at, or the text as written when it does not resolve |
| `typeName(node)` | the type of a node as its author wrote it (see [type name clashes](#when-two-metamodels-use-the-same-type-name)) |

Inside a check:

- Children are plain properties (`entity.fields`); `$type` is the rule name.
- A reference is an object: `ref.ref` is the target node (or `undefined` if it does not resolve) and `ref.$refText` the text that was written. Cross-metamodel references need no special handling: `sensor.entity.ref.fields` reaches into the data model.
- Check for `undefined` before using a reference target: while someone is typing, references do not resolve.

### Constraints are Langium validation checks

What a constraints file holds is exactly what Langium's `ValidationRegistry.register(checks, thisObj, category)` takes: checks keyed by AST type name, called with `(node, accept, cancelToken)`. The simple form above is `checks`. A file may also return a **validator** the way a Langium project writes one, when it needs shared helpers, settings or a category:

```js
// a validator: its checks run with `this` bound to it
/** @type {ConstraintModule} */
const validator = {
  limit: 10,
  describe(item) { return `${item.name} is over ${this.limit}`; },
  category: 'slow',            // 'fast' (default), 'slow' or 'built-in': when Langium runs them
  checks: {
    Item(item, accept) {
      if (item.size > this.limit) accept('error', this.describe(item), { node: item, property: 'size' });
    }
  }
};
return validator;
```

- A **class instance** with a `checks` map works the same (`return new ThingsValidator()`), and so does returning the **class** itself; `this` is the instance.
- An **array** registers several validators from one file: `return [ { checks: {...}, category: 'fast' }, { Model(model, accept) {...} } ]`.
- `cancelToken` is Langium's `CancellationToken`: a long check can stop when `cancelToken.isCancellationRequested`.
- A wrong category, a check that is not a function, or something that is not a validator is reported as a problem of the metamodel (`<name>.constraints.js: ...`); the other metamodels keep working.
- When a type name is renamed for a project, the checks follow the new name and the validator keeps its `this`.

This is not a look-alike: a test builds ordinary Langium services (no Bango engine) from each metamodel's composed grammar, registers the constraint modules through Langium's own registry, and checks that Langium reports exactly what Bango reports for every shipped instance.

A metamodel's constraints apply to its own instances and to the instances of any **composite** metamodel that imports it (a grammar that imports `datamodel` and `gismodel` and mixes their rules in one document, say). If the file has a syntax error, or does not return an object of functions, the problem is reported on the metamodel (`<name>.constraints.js: ...`) and the other metamodels keep working.

Example of a rule that crosses metamodels (`sensors`, which needs the data model and the GIS model):

```js
// the layer that shows a sensor must show the entity the sensor stores into
SensorDef(sensor, accept) {
  const entity = sensor.entity?.ref;
  const layer = sensor.defaultLayer?.ref;
  if (entity && layer?.entity?.ref && layer.entity.ref !== entity) {
    accept('error', `layer '${layer.name}' shows entity '${layer.entity.ref.name}', but sensor '${sensor.name}' stores in '${entity.name}'`, {
      node: sensor,
      property: 'defaultLayer'
    });
  }
}
```

### What scripts can reach, and what happens when one never finishes

Constraints, scopes, JSON mappings and import mappings run in the engine (in a worker, in the playground). Three things to know:

- **They are strict function bodies** (`this` is undefined, a typo does not make a global), and what could take them out of the engine is not there: `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts`, `postMessage`, `self`, `globalThis`, `window`, `document`, `indexedDB`, `localStorage`, `Function`, `eval` and the timers are `undefined`. The helpers they are given are frozen. This is **defence in depth, not a sandbox**: a script is the code of whoever writes the metamodel, and the global object can still be reached through a function's `constructor`. Do not run metamodels from people you do not trust.
- **A script that never finishes does not freeze the app.** With the engine in a worker made by a function (as the playground does), an engine that stops answering for 10 s is replaced, the scripts are switched back on one at a time, and the one that makes it stop again is switched off and reported (a banner in the playground, `bango.quarantined()` in code). Edit it, or switch it back on as it is. A loop in a *check* (that runs for every node) or at the top of a script (that runs when the project is composed) are both caught.
- An in-process `Bango` cannot interrupt synchronous code from its own thread: use a worker for anything that runs scripts you did not just write.

## Scope: what a reference can point at

By default a reference `entity=[Entity:ID]` can point at any top-level node of that type, anywhere in the project. That is not enough when the target belongs to something else: the fields of a form are the fields of **its** entity, not of every entity. Langium's answer is the `ScopeProvider`; in Bango it is `<name>.scope.js`: for a reference feature of a node type, the nodes that are visible from where it is written.

```js
// browser.scope.js  (the grammar says: FormField: 'field' property=[Field:FieldName] ...)
/** @type {Scope} */
const scope = {
  FormField: {
    property: field => field.$container.entity?.ref?.fields ?? []
  }
};
return scope;
```

- **The function gets the node that holds the reference** (a `FormField`) and a second argument `{ property, index }`. It returns a list of nodes, which are matched by name against what is written; a node of the wrong type is ignored. Follow other references with `.ref`, as in a constraint.
- **`undefined` means "no opinion"**: the default scope (every exported node of the right type) is used. Returning a list is final: what it does not list does not resolve, with Langium's usual *Could not resolve reference to Field named 'x'*.
- **Nested nodes are not exported**, so a reference to one (a field of an entity) needs a scope to be found at all. That is why the fields of the shipped forms and lists are references now, not text: renaming a property updates every form, list and sensor that uses it, completion offers the properties of the entity, and a form's drop-down lists only those.
- **A broken entity breaks its fields**: when the reference a scope depends on does not resolve (`entity Nope`), the fields that are looked up through it do not resolve either. That is Langium's normal cascade, and the messages say which references were lost.
- Keys can name a supertype (`Dimension`), and apply to its subtypes. The file is typed (`/** @type {Scope} */`): only the reference features of the grammar are accepted, and `node` is typed with its container.
- It is **Langium**: the engine installs a `ScopeProvider` that asks these functions and falls back to `DefaultScopeProvider`. `MetamodelScopeProvider` (in `@bango/engine`'s sources) works in plain Langium services too; a test builds one without the Bango engine.
- From code: `bango.setScope(name, code)`; `bango.getRefCandidates('Field', { metamodel: 'browser', path, feature: 'property' })` answers with what is visible at that place (without the context: every node of the type), and the form schema marks such fields with `scoped: true`.

## When two metamodels use the same type name

Independent metamodels tend to pick the same names (`Entity`, `Layer`, `Field`, `Model`). The metamodels of one project share one index and one merged type reflection, both keyed by type name, so two different `Entity` types would mix their scopes and overwrite each other's properties. **The composer works around it, so you don't have to coordinate names.**

When a selection of metamodels declares the same type name in different grammar files, one keeps the name and the others get a new one:

- **Who keeps it**: the grammar included by the most metamodels of the project (the data model that others import, say). Ties go to the first by name.
- **The new name** is the grammar's name in PascalCase in front of the old one: `other`'s `Entity` becomes `OtherEntity` (`OtherEntity2` if that is taken too).
- **What counts as a type**: parser rules (or the name they `infer`), `interface` and `type` declarations. Terminals, data type rules (`returns number`) and fragments declare no AST type, and a rule that `returns` an existing type does not declare one either.
- **Everywhere in the composition**: the declaration and every reference to it, including in grammars that import it (`[Entity:ID]` in an importer becomes `[OtherEntity:ID]`). Only identifiers change, so the grammar means the same thing.
- **Only when both are in the project.** A metamodel alone, or with metamodels it does not clash with, keeps the names it was written with, and a project's names do not leak into another.

What does **not** change: the text of your grammars and instances (you keep writing `e Foo`, not `OtherEntity`), their error positions, and the keywords. What does: the `$type` of the renamed nodes (`OtherEntity`), which shows in the form view, the generic JSON and the AST view.

In constraints and JSON mappings:

- **Constraint keys** are translated for you: `Entity(node, accept) { ... }` in `other.constraints.js` checks `other`'s `Entity` (now `OtherEntity`), and never the data model's.
- **`typeName(node)`** returns the name of a node's type as its author wrote it. Use it instead of `node.$type` when you test the type (`typeName(field) === 'PropertyField'`), so your code does not care whether a name was changed.

It is reported, not hidden: the grammar that was renamed gets an *info* (`Type 'Entity' is also declared by 'datamodel': in a project that uses both it is called 'OtherEntity'`), the composition lists them in `renames`, and the playground's project overview shows a notice.

## 3. The JSON mapping

The mapping turns an instance into the piece of the project's JSON that the metamodel owns. See [The JSON specification](json-spec.md) for the whole picture; the file itself is a function:

```js
// datamodel.spec.js
/** @type {Spec} */
const spec = function (model, { refName }) {
  return {
    data: {
      dataModel: {
        entities: model.entities.map(entity => ({
          name: entity.name,
          properties: entity.fields.map(field => ({ name: field.name, class: field.class }))
        }))
      }
    }
  };
};

return spec;
```

`Spec` is typed from the grammar too: `model` is the type of the entry rule.

- `model` is the root node of the instance (the entry rule's node).
- `typeName(node)` is available too (see [type name clashes](#when-two-metamodels-use-the-same-type-name)).
- `refName(ref)` returns the name a reference points at (or the written text when it does not resolve). Use it instead of `ref.ref.name`.
- Return plain JSON. The result goes through `JSON.stringify`, so functions and `undefined` values disappear and nothing else can leak out.
- Throwing is fine: the failure is reported as `The JSON mapping of '<name>' failed: ...` in the JSON views and fails a build.
- Write `return { root: true, map(model, { refName }) { ... } }` (typed as `Spec` as well) instead of a bare function for the mapping that lays out the whole document: it is merged first, so its key order becomes the document's (see [Key order](json-spec.md#key-order)). `basic` does this.
- Without a mapping file, a metamodel's JSON is the generic tree (and it is left out of the merged project document).

## 4. The import mapping (optional)

The JSON mapping goes one way: instances to JSON. The **import mapping** goes back: it turns the JSON of a whole project into this metamodel's instance, so a specification that already exists (written by hand, or by another tool) can become instances you edit as text, forms or diagrams. It is `<metamodel>.import.js`, a function of the whole document that describes the instance with `n(type, features)`:

```js
// datamodel.import.js
/** @type {Import} */
const importer = function (json, { n }) {
  const property = p => n('PropertyField', { name: p.name, class: p.class, pk: p.pk, required: p.required });
  return n('Model', {
    entities: json.data.dataModel.entities.map(e => n('Entity', { name: e.name, fields: e.properties.map(property) }))
  });
};

return importer;
```

- `n('Entity', { name: 'Road', fields: [...] })` says *which node* and *which features are set*. The feature names are the ones of the grammar; the engine looks at the grammar to know what each is: text, numbers and flags (`true` writes the keyword) as they are, **a reference as the name it points at** (`target: 'Road'`), **a child node as another `n(...)`**. Leave a feature out, or give it `undefined`, and it is not written. A mistake (an unknown node type, a misspelled feature, a list where one value goes) is reported with where it happened.
- You do **not** write any text: the engine prints the tree with the grammar, the same way the form view does, so it always parses back.
- Leave out what the JSON mapping would fill in anyway (`label` when it is the name, a default `srid`), so the text reads like one a person wrote. `basic.import.js` shows it.
- It is the **inverse** of `spec.js`, and the shipped ones are exact inverses: importing `examples/seed/expected/sensors_gresint.json` and exporting the result gives that file back, byte for byte (a test checks it). A metamodel without an import mapping is skipped: its instance is left as it is.
- Same types as the other scripts: `Import` and `n` come from the grammar, so `n('Entity', { fields: ... })` completes the feature names and a wrong one is underlined.

In code, `bango.importJson(json)` returns `{ texts, skipped, errors, problems }` and **changes nothing**: `problems` is what each new instance reports once they are loaded together, and `await bango.setInstances(texts)` makes them the instances. In the playground, **Import JSON** on a project page does both, after showing the preview.

## 5. Views of its own (optional)

The built-in views (text, form, diagram, JSON) work for every metamodel. When yours has a natural picture, a metamodel can bring its own: `visualizations/<name>.js`. The data model brings a **class diagram** (entities as UML classes, enumerations, inheritance, relationships with their multiplicities), and the sensors a **sensor diagram** (sensors, ranges, groups, and the entities and map they point at). bango offers each as a view called `viz:<id>`, and knows nothing of what it draws.

The file is the body of a function that returns the list. Each visualization creates a view over the engine, with a canvas and tree edits to draw and change the instance; selecting a node opens a form for it at the side. See [Visualizations](../packages/renderer/README.md#visualizations-views-a-metamodel-brings) for the contract and the kit, and `metamodels/datamodel/visualizations/datamodel.js` for a complete one. It runs in the page, not in the engine, so keep to the kit and the instance the engine gives it, and treat it like the scripts above: it is as trusted as the package it comes from.

## 6. Trying it

1. Open the playground, go to **Metamodels**, and create one (*+ New metamodel*): it starts from a minimal grammar that imports `common`.
2. Edit the grammar; the problems list shows grammar errors as you type.
3. Add it to a project (*Manage metamodels*), create its instance and write some text. Completion offers the keywords and the references that exist in the project.
4. Add constraints and a mapping (the *Constraints* and *JSON mapping* tabs create a starting file). The *Visualizations* tab is where its own views are written; they show up beside *Form* and *Diagram* on an instance of it.
5. *JSON import* is the inverse mapping: with it, *Import JSON* on a project fills this metamodel's instance from a whole project's JSON.
6. *Composed* shows the grammar exactly as the composer builds it, with every import inlined.
7. *Tests* keeps sample instances and what they must report (below), so you can keep changing the grammar and the constraints with a safety net.

## 7. Testing a metamodel

A **test case** is a sample instance and the problems it must have:

```json
{
  "name": "a field name cannot repeat",
  "text": "datamodel shop\nentity Road {\n  property name: String pk\n  property name: String\n}\n",
  "expect": { "errors": ["duplicate field 'name'"] }
}
```

- `expect.errors` are the errors the sample must report, each a piece of the message, **no more and no fewer**. Leave it out and the sample must have no errors at all.
- `expect.warnings` works the same way, but only when you list it: without it, warnings are not checked. `"warnings": []` says there must be none.
- `with` gives instances of the metamodels this one needs, by name, for samples that refer to them: `"with": { "datamodel": "datamodel d\nentity Road { ... }" }`.

The **Tests** tab of a metamodel lists its cases, reruns them as you edit the grammar, constraints or mapping, and offers *Expect what it reports* on a failing case, to turn what you see into the expectation. In code it is `bango.runCases(metamodel, cases)`: it composes the metamodel with what it requires in an engine of its own, so the project you have open is not touched. The shipped metamodels keep theirs in `examples/seed/grammars/<name>.cases.json`, and a test runs all of them.

## Checklist

- [ ] one `entry` rule, and a one-line `//` description
- [ ] every node you want to point at has `name=ID`
- [ ] rule names are unique across all metamodels
- [ ] each metamodel it needs is `import`ed (that is what makes it a requirement)
- [ ] constraints for what only a person would notice
- [ ] a scope for every reference to something nested (a field of an entity)
- [ ] a few test cases: one valid sample, and one for each rule
- [ ] a mapping, if the metamodel contributes to the JSON specification, and its import mapping if you want to start from existing JSON
