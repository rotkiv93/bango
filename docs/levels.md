# Levels

Bango works with models at several **levels**. This page says what they are, why there is more than the usual two, how they relate to what is
written about multilevel modelling, and how a metamodel says where its models live.

## The levels of bango

```
 level of the language   the grammar language (Langium)                          fixed: what every grammar is written in
 level of the metamodel  datamodel.langium, featuremodel.langium, ...             what can be said
 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
 level 2   models        a family's feature model                                  (when there is one)
 level 1   models        an SPL's feature model                                    what its products choose from
 level 0   models        a product: its feature selection, data model, map, ...    final: nothing is made from them
```

- A **metamodel** (a grammar) has no level of its own: it is the type of its models. What it does say is **the level of its models**, with a
  comment line `// @level n` (n is 0 or more; without it, 0). The feature model says `// @level 1`; the feature selection, a product's, says
  nothing.
- A **model** is an instance of a metamodel, and so lives at that metamodel's level. A model at level n > 0 is itself the type of the models one level
  below: the feature `Gps` of an SPL's feature model (level 1) is what a product's selection (level 0) selects.
- **Level 0** is where models are final. Everything the platform generates comes from the level 0 models of a project, merged (`toProjectJson`,
  `build`).

A project is worked through from the highest level down: the models of level 2 first, then those of level 1 made *from* them, then level 0. The
playground shows one step for each level the project has (a project whose metamodels are all at level 0 has no steps, as before).

### Rules

1. **A model refers to models of its own level or a higher one, never a lower one.** A selection (0) refers to the features of its feature model (1); a
   feature model may not refer to a selection. A metamodel whose grammar imports one with its models at a lower level is reported
   (`'x' has its instances at level 1, but imports 'y', whose are at level 0`). Libraries, grammars without an entry rule, have no models and no level.
2. **Working at level k, the models of the levels above are offered, read-only.** They are indexed with the project's, so what is at level k can refer to
   them, and are never part of its JSON. At the highest level there is nothing above. (`ContributedInstance`, with the origin `level-n`.)
3. **The levels below are not loaded.** The models of level k − 1 do not exist for the engine while level k is worked on: a feature model cannot see the
   selections made from it.
4. **The JSON of a project is the JSON of its level 0 models.** The configuration of an SPL is not in its products' specifications.

In code: `levelOfGrammar(text)` (in `@bango/core`), `GrammarInfo.level`, `CompositionInfo.levels` (the levels of a selection, highest first, 0
always there), `WorkspaceController` with `state.level`, `state.levels`, `state.metamodelLevels`, `state.missing` (what the levels above still lack)
and `setLevel(level)`, and `ProjectData.levels` (the saved models above 0, by level; the level 0 ones stay in `instances`).

## Where this comes from

The idea that a model can itself be the type of other models, beyond the two of "metamodel and model", is **multilevel modelling** (also called
deep metamodelling). Two lines of work in it matter here. What follows says what bango takes from each, and where it does something different.

### Potency (Atkinson & Kühne)

In potency-based *deep instantiation* an element carries a number, its **potency**, which says how many times it can still be instantiated: potency 2
can be instantiated into elements of potency 1, which can be instantiated into elements of potency 0, which cannot be instantiated any more
([Atkinson & Kühne, *Reducing accidental complexity in domain models*, SoSyM 7(3), 2008](https://doi.org/10.1007/s10270-007-0061-0); the
approach and the criticisms made of it are summarized in
[*Misconceptions about potency-based deep instantiation*, 2024](https://doi.org/10.1145/3652620.3688213)). It exists so that one concept
("a feature", "a product type") does not have to be modelled twice, once as a type and once as an instance, as two-level modelling forces. For
catalogues of when the extra levels are worth it see
[de Lara, Guerra & Sánchez Cuadrado, *When and how to use multilevel modelling*, ACM TOSEM 24(2), 2014](https://doi.org/10.1145/2685615).

The **level of bango** is this number, on the whole model instead of on each element: a model at level n has potency n. `Feature` is a potency 2
concept: written into a feature model it is a feature of an SPL (potency 1), selected in a product it is a selected feature (potency 0).

### Staged configuration (Czarnecki, Helsen & Eisenecker)

Product line engineering met the same need from the other side: configuration happens in **stages**, by different people at different times, and
[Czarnecki, Helsen & Eisenecker, *Staged configuration through specialization and multilevel configuration of feature models*, Software Process:
Improvement and Practice 10(2), 2005](https://gsd.uwaterloo.ca/publications/view/65.html) offers two ways: step-by-step *specialization* of one
feature model, or **multilevel configuration**, where *the choices of each stage are defined by a separate feature model*. Bango's levels are the
second: the feature model of level 1 defines what a product (level 0) can choose, and a feature model at level 2 could in turn define what an SPL
can choose. Multilevel modelling has also been proposed for product line configuration against plain feature models, for flexibility, reuse and
integrity ([Clark, Frank, Reinhartz-Berger & Sturm, 2017](https://shura.shu.ac.uk/17357/)).

> What was read: the abstracts of these papers, from their publishers' and authors' pages. The definitions of potency above, and the
> distinction below between linguistic and ontological instantiation (Kühne, *Matters of (meta-)modeling*, SoSyM 2006), are from the literature as
> known, not quoted from the full texts.

### Where bango differs

- **Two kinds of instantiation.** Potency describes *ontological* instantiation (a feature of an SPL instantiated into a selected feature of a
  product). The *linguistic* one, a text instantiating its grammar, is what bango already did between a grammar and its models. Bango has no
  clabjects (an element that is at once a type and an instance): **each level has its own notation, its own grammar**, and the lower level's grammar
  *refers* to the models above it (`feature=[Feature:Name]`), which is the ontological relation. That is why the feature model has two grammars,
  `featuremodel` (level 1) and `featureselection` (level 0), and not one with potency.
- **Levels are per model, not per element.** A model cannot have an element at level 1 and another at level 2. The cost is that a concept that
  is "type and instance" (a feature) is written in two grammars; the gain is that every level is an ordinary Langium grammar, with its own
  syntax, constraints, JSON mapping and views, and that nothing in the engine changes: levels above 0 are offered as read-only instances.
- **The level of the language is not a level you can use.** The grammar language is fixed (Langium); bango does not offer models of it beyond the
  `grammar` view of a metamodel.

## Using it

```langium
grammar FeatureModel
import './common'

// Feature model: the features of an SPL, and the constraints between them.
// @level 1
entry FeatureTree: 'featuremodel' name=Name root=Feature ...;
```

```langium
grammar FeatureSelection
import './common'
import './featuremodel'

// Feature selection: the features a product selects from the feature model of its SPL.
entry Selection: 'selection' 'of' model=[FeatureTree:Name] '{' (choices+=Choice)* '}';
Choice: (selected?='select' | 'deselect') feature=[Feature:Name];
```

The first line of comment is still the description. A project with these two metamodels has two steps: *Configure* (level 1: the feature model) and
*Instantiate* (level 0: the selection, with the feature model offered to it). Add a `// @level 2` metamodel whose models the feature model refers to, and
a third step appears above them.

Seed and example projects keep every model of a project as `<metamodel>.instance`: the level of each comes from its grammar.
