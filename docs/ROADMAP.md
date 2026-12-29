# Carboy — Roadmap

Public summary of the plan: what Carboy is for, the principles every change
keeps, the release boundaries, and the phases. Detailed planning notes are
kept by the maintainer. Contracts and architecture decisions are public in
[`architecture/`](architecture/) and the [ADRs](architecture/adr/README.md).

## Current focus

**Phase 3, library, catalog, equipment profiles, recovery** (since
2026-11-05). First slice: the ingredient catalog model
([`packages/ingredient-catalog/`](../packages/ingredient-catalog/),
[INGREDIENT_CATALOG §9](architecture/INGREDIENT_CATALOG.md#9-implementation-status-phase-3-2026-11-05))
and equipment profiles with snapshots
([`packages/equipment-profiles/`](../packages/equipment-profiles/),
[EQUIPMENT_PROFILES.md](architecture/EQUIPMENT_PROFILES.md)), both data
models with no interface yet. No catalog data ships until D-009 is decided. The
Recipe Library ([`packages/recipe-library/`](../packages/recipe-library/),
[RECIPE_LIBRARY.md](architecture/RECIPE_LIBRARY.md)) has its repository contract
and in-memory and SQLite stores, now with draft storage for autosave (unsaved
work kept apart from revisions, with its undo history), and
[`packages/recipe-session/`](../packages/recipe-session/) implements the
headless editing session, crash recovery offer, and schema-version preservation
on save, with its contract for interfaces in
[SESSION_LIFECYCLE.md](architecture/SESSION_LIFECYCLE.md); none of it is wired
into an editor UI yet. **Editor screens, recipe
list, and the recovery dialog are not started** (waiting on the UI direction,
UD1).

**Phase 2, Recipe Core, is complete** (2026-11-05): decimal arithmetic, units,
canonical JSON and revision hashing, the formula registry and provenance,
complete content validation, Editor Commands with semantic diffs, scaling,
ingredient replacement, native save and reopen with verification, schema
versions and migrations, and the Lumina mapping with parity fixtures that pass
in TypeScript and Python
([RECIPE_CORE.md](architecture/RECIPE_CORE.md),
[RECIPE_FORMAT.md](architecture/RECIPE_FORMAT.md),
[EDITOR_COMMANDS.md](architecture/EDITOR_COMMANDS.md)). Complete means the
exit criteria are met. Deliberately later: statistics whose sources aren't
accepted stay unavailable per D-006 (colour in SRM, IBU, ABV, wine
chemistry; FG has been an estimate since 2026-12-02, FQ6), proposals and rebasing come with the review queue, and brewconvert
parity comes with the BeerXML port in Phase 4.

**Phase 1, platform proof** continues alongside it: the throwaway spikes
under [`spikes/phase1/`](../spikes/phase1/README.md)
([SPIKE_PLAN.md](../spikes/phase1/SPIKE_PLAN.md)). The shell now runs in the iOS
Simulator and starts on an Android emulator, and stages are spoken by Orca once
exposed as buttons ([GRAPH_REPORT](../spikes/phase1/GRAPH_REPORT.md)). The
shell ([ADR 0003](architecture/adr/0003-application-shell.md)) is accepted for
development (2026-11-25), with a signed, notarized macOS build as a Phase 6
release gate. Still open:

- **touch on real devices:** no touch check has been run on a physical phone,
  tablet or touch screen yet (ADR 0003 item 1);
- **the phone caveats** recorded in ADR 0003
  ([Evidence, item 2](architecture/adr/0003-application-shell.md#evidence-2026-11-25)):
  the iPhone ran its check outside the app's usual data folder and ended with
  an abort at exit, and neither phone has had a kill test;
- persistence (ADR 0006, including the macOS kill-test hang);
- the graph library;
- checks that need a person listening.

## Goal

A free, open-source, offline-first application for designing, improving, and
brewing beer, wine, mead, cider, and sake recipes, released desktop first,
then Android and iOS. Useful without an account, AI, hardware, a shop, or a
network. Optional: local or bring-your-own-key AI, BrewIO hardware monitoring
and verified control, local homebrew shop connections, and — the one paid
piece — a hosted connector for cloud AI assistants.

## Principles

1. **One authoritative recipe model.** Ingredient list, process list, and
   graph are views of it. Edits are typed, validated commands.
2. **Deterministic calculations own the numbers.** AI proposes; Recipe Core
   validates and calculates; the user accepts.
3. **Provenance everywhere.** Declared, imported, calculated, measured, and
   AI-proposed values stay distinguishable. Unknown stays unknown.
4. **Batches are history.** Recipe edits never rewrite batches; learning
   from batches produces an explicit new revision.
5. **Honest support claims.** A beverage calculation, platform, or device is
   "supported" only with verification evidence.
6. **Free core, optional paid connector** ([ADR 0002](architecture/adr/0002-open-core-boundary.md)).
7. **Accessible by default.** WCAG 2.1 AA minimum, WCAG 2.2 AA target.
8. **Usable in the user's language and units.** Every string externalized;
   language, number format, and units are separate settings; display never
   changes data ([USABILITY.md](architecture/USABILITY.md)).

## Release boundaries

**Desktop 1.0.** Offline recipe editor: ingredient catalog with custom
ingredients, equipment profiles, list and graph process editing, undo/redo,
autosave and recovery, revisions, native import/export, BeerXML with loss
reports, Lumina exchange via files, preview and printable summary. Beverage
calculations per [BEVERAGE_SCOPE.md](product/BEVERAGE_SCOPE.md) (D-006),
including the foundational mead nutrient model and basic wine/cider sulfite
management. Guided recipe creation, plain-text/Markdown export, and light,
dark, and high-contrast themes; English only, with localization built in
([USABILITY.md](architecture/USABILITY.md)). BeerJSON is a target, not a
blocker (may move to 1.1). If the graph slips, 1.0 may ship with the list editor and the graph follows
in 1.1 (D-015).

**Later releases.** Batches and recipe improvement, AI tiers 1–2, hardware
monitoring and control, shop connections, a personal ingredient inventory,
mobile, and the paid cloud connector. Their interfaces are anticipated early; none delays 1.0.

**Deferred unless separately approved.** See non-goals in the
[product brief](product/PRODUCT_BRIEF.md#non-goals-unless-separately-approved).

## Phases

| Phase | Outcome | Depends on |
|---|---|---|
| 0 | Discovery, reuse matrix, decisions, contracts | — |
| 1 | Platform proof: shell, core on mobile, graph spike, packaging | 0 |
| 2 | Recipe Core, native format, Lumina mapping, fixture parity | 0, 1 |
| 3 | Library, catalog, equipment profiles, recovery | 2 |
| 4 | Direct editing, BeerXML port, import review, printing | 2, 3 |
| 5 | Interactive process graph | 4 |
| 6 | Desktop 1.0 and open-source launch; release gate: a signed, notarized macOS build (ADR 0003) | 1–5 |
| 7 | Batches, guided brewing, recipe improvement | 6 |
| 8 | AI tiers 1–2: in-app assistant and local AI connector | 4, 6 |
| 9 | BrewIO host integration and monitoring | 1, 7 |
| 10 | Verified equipment control | 9 |
| 11 | Local homebrew shop connector ([Shop Bridge](architecture/SHOP_BRIDGE.md), open and retailer-neutral); extended Lumina exchange | 6 |
| 12 | Mobile: Android, then iOS | 1, 6 |
| 13 | Carboy AI Bridge (paid, optional; separate private service) | 8; D-011a |
| 14 | Maintenance and extensions | 6 |

Phases are milestones, not calendar estimates. Phases 8, 9, 11, and 12 can
be scheduled independently once prerequisites are met.

## Accepted decisions

Identifiers (D-nnn, Q-n, …) are referenced throughout the documentation.
Architecture decisions with lasting consequences also have an
[ADR](architecture/adr/README.md).

| ID | Decision | Record |
|---|---|---|
| — | Scope: beer, wine, mead, cider, sake; recipe design and improvement; optional AI, hardware, and homebrew-shop connections | [Product brief](product/PRODUCT_BRIEF.md) |
| — | Modular monolith; offline-first; no mandatory account | [ADR 0001](architecture/adr/0001-modular-monolith.md) |
| — | Free and open source, with one optional paid hosted connector for cloud AI assistants | [ADR 0002](architecture/adr/0002-open-core-boundary.md) |
| — | Desktop first, then mobile | This page |
| D-001 / D-002 | Apache-2.0; the maintainer's earlier recipe code and fixtures may be ported in under Apache-2.0 | [LICENSE](../LICENSE) |
| D-004 | This public repository holds the application; the hosted connector is a separate private repository that depends on this one, never the reverse | [Boundary](architecture/PUBLIC_PRIVATE_BOUNDARY.md) |
| D-006 | Beverage launch staging per BEVERAGE_SCOPE, gated per statistic: a statistic is enabled only when its formula has an accepted source and its fixtures pass | [BEVERAGE_SCOPE](product/BEVERAGE_SCOPE.md), [FORMULA_COVERAGE](architecture/FORMULA_COVERAGE.md#decisions) |
| D-008 | macOS and iOS builds use hosted macOS CI runners | — |
| ADR 0008 | Extension model: data-only packs, external integrations through published contracts, build-time modules later, no runtime code plugins; themes are data-only design tokens (light, dark, high contrast) | [ADR 0008](architecture/adr/0008-extension-model.md) |
| D-010 | UI framework: React, for the first UI work (owner, 2026-11-24). Limited evidence: both candidates passed the same graph checks, 7/7; Svelte Flow exposed 16 focusable "Handle" controls, React Flow none. Doesn't decide the UI direction (D-035, UD1 after T12–T14) or the graph library (D-017) | [GRAPH_REPORT](../spikes/phase1/GRAPH_REPORT.md) |
| D-023 | Usability rules U1–U12 are product requirements; UQ1–UQ11 decided (English first with localization built in; unit preferences independent of language; guided creation in 1.0; plain-text export; assistive-technology testers before 1.0) | [USABILITY.md §6](architecture/USABILITY.md#6-decisions-owner-2026-10-13) |
| D-028 | CQ1 personal inventory deferred past the first release (contracts leave room); CQ2 BeerJSON a 1.0 target, not a blocker; CQ3 mead nutrients and CQ4 wine/cider sulfite in 1.0 | [BEVERAGE_SCOPE](product/BEVERAGE_SCOPE.md#launch-staging-d-006-cq3cq4-decided-2026-10-13), [INGREDIENT_CATALOG §5](architecture/INGREDIENT_CATALOG.md#5a-inventory-cq1-deferred) |
| D-029 | RQ1: additional unit tokens `fraction`, `%`, `tbsp`, `tsp`, `Brix`, `degL`, `SRM`, `EBC`, `IBU`, `pH`; empirical scale conversions are formulas | [RECIPE_CORE §3](architecture/RECIPE_CORE.md#3-units) |
| D-030 | Cultures as organism → strain → product with separate functional groups and lineage; evidence with kind, certainty, stance; first-class negative relations, non-transitive equivalence; research data staged as unreviewed claims; no identity inferred from names or function | [INGREDIENT_CATALOG §8](architecture/INGREDIENT_CATALOG.md#8-culture-catalog-decisions-d-030-owner-2026-10-13) |
| IQ1–IQ4 | Ingredient catalog: group/product hierarchy with `group_ref`; display; curated catalog plus data packs; start with cultures, hops, malt | [INGREDIENT_CATALOG §7](architecture/INGREDIENT_CATALOG.md#7-decisions-owner-2026-10-13) |
| — | SHA-256 from `@noble/hashes` (vetted dependency), never implemented in-house; the content hash is integrity, not authentication | [RECIPE_CORE §5](architecture/RECIPE_CORE.md#5-canonical-json-and-the-content-hash) |
| ADR 0003 | Tauri 2 shell with a web UI, accepted for development (2026-11-25); a signed, notarized macOS build is a Phase 6 release gate | [ADR 0003](architecture/adr/0003-application-shell.md) |
| — | SQLite durability default: WAL with `synchronous=FULL`, pending measurement | [ADR 0006](architecture/adr/0006-local-persistence.md) |
| ADR 0004 | Recipe Core and Recipe Format in pure TypeScript, kept in agreement with the Python implementations by a shared fixture suite (accepted 2026-10-13) | [ADR 0004](architecture/adr/0004-typescript-recipe-core.md) |
| D-013 | "Carboy" is a permanent codename; the user-facing brand is configurable | [NAMING.md](architecture/NAMING.md) |
| ADR 0009 | The official build connects only to the official hosted service: no endpoint in public source, the official release configuration supplies it, no runtime override in official release builds; in-app AI provider addresses stay configurable; forks make their own choices (accepted 2026-12-03; Phase 13 implementation checks pending) | [ADR 0009](architecture/adr/0009-official-build-bridge-endpoint.md) |
| D-021 | The hosted connector is a separate lightweight service that runs the public Recipe Core in-process | [ADR 0002](architecture/adr/0002-open-core-boundary.md) |
| D-022 | Schema version negotiation between devices and services | [RECIPE_SCHEMA §4](architecture/RECIPE_SCHEMA.md#4-schema-versioning) |
| Q1, Q2, Q5, Q5b, Q9 | UUIDv7 identifiers; unit tokens and exact factors; timing points; stage per vessel; closed ingredient property table | [RECIPE_SCHEMA](architecture/RECIPE_SCHEMA.md) |
| E1–E6 | Editor command decisions | [EDITOR_COMMANDS](architecture/EDITOR_COMMANDS.md#decisions) |
| EQ1 | Editor command implementation choices accepted | [EDITOR_COMMANDS](architecture/EDITOR_COMMANDS.md#implementation-status-phase-2-2026-10-14) |
| RQ2 | `mg` is a unit token | [RECIPE_CORE §3](architecture/RECIPE_CORE.md#rq2-mg-approved-2026-11-05) |
| FQ5, FQ6 | Molecular SO₂ stays unavailable until a wine-condition source is read; FG may be predicted from stated attenuation as a labelled estimate (enabled 2026-12-02 as `fermentation.fg.apparent-attenuation`) | [FORMULA_COVERAGE](architecture/FORMULA_COVERAGE.md#decisions) |
| D-014 | AI proposals never auto-apply to unsaved drafts; `create_recipe` and assistant-submitted `import_recipe` land in a reviewable inbox and enter the active library only after explicit user acceptance; assistant-submitted imports preserve both Recipe Format source provenance and assistant submission attribution (decided 2026-12-04) | [AI_TOOLS](architecture/AI_TOOLS.md#decisions), [ADR 0007](architecture/adr/0007-ai-integration-tiers.md) |
| SQ1–SQ4 | Sync protocol decisions | [SYNC_PROTOCOL](architecture/SYNC_PROTOCOL.md#decisions) |
| TQ1–TQ5 | AI tool surface decisions (TQ2 resolved by D-014 above) | [AI_TOOLS](architecture/AI_TOOLS.md#decisions) |
| TQ6 | Read-only catalog lookup tools (`search_catalog`, `get_catalog_item`) in the shared AI tool surface, separate from D-014 (decided 2026-12-04) | [AI_TOOLS](architecture/AI_TOOLS.md#decisions) |
| D-041 | Beer, wine, mead, cider and sake stay the five first-class beverages; the architecture accommodates more. Kombucha is the first expansion candidate (formulation, process recording, measured results first); others follow by implementation complexity, available scientific models and domain validation, earlier than Phase 14 when that doesn't disrupt existing commitments (owner, 2026-12-13) | [Multi-beverage design §10](product/MULTI_BEVERAGE_FERMENTATION_DESIGN.md#10-integration-and-staging-recommendations-only) |
| D-042, D-043 | A versioned statistic table (identifiers, dimensions, units, beverages, layers, methods, bases), and a distinct target layer kept apart from declared, imported, measured and calculated values; both by a schema migration with compatibility fixtures that keeps unknown statistics losslessly and never reinterprets declared values (owner, 2026-12-13; not implemented) | [RECIPE_SCHEMA §8](architecture/RECIPE_SCHEMA.md#8-statistics-layers) |
| D-048 | Unsaved work: an explicit save tries a failed draft write again; a write whose outcome is unknown is checked against storage before anything else is written; undo back to the saved recipe removes the draft (undo and redo last as long as the session); a stale session offers *Open Current* and *Keep as a Copy* until rebasing exists; a draft with damaged undo history still offers its content; a closed session writes nothing (owner, 2026-12-28) | [RECIPE_LIBRARY](architecture/RECIPE_LIBRARY.md#sessions) |
| D-049 | Details of D-048: *Keep as a Copy* saves a new recipe at once, keeps everything readable, and is named in the user's language ("Name (Copy)" by default, or a chosen name); the source draft isn't removed before the copy is confirmed; discarding in a stale session opens the current revision; opening a recipe closes its earlier session safely, or is refused; an older version never reinterprets or changes a newer version's draft. (owner, 2026-12-28) | [SESSION_LIFECYCLE](architecture/SESSION_LIFECYCLE.md) |
| D-050 | Discarding unsaved work needs the user's confirmation until *Undo discard* exists; a clean session isn't asked. An opaque, versioned draft backup is approved, offered but not required before discarding a newer version's draft: `.recipedraft`, `application/vnd.recipe-draft+json`, never replacing a recipe or draft when restored (owner, 2026-12-29) | [SESSION_LIFECYCLE](architecture/SESSION_LIFECYCLE.md) §5, §7, [DRAFT_BACKUP](architecture/DRAFT_BACKUP.md) |
| D-052 | A new recipe name can't contain control characters. The rule is for new edits: existing files, drafts and undo histories stay readable and editable (owner, 2026-12-29) | [EDITOR_COMMANDS](architecture/EDITOR_COMMANDS.md) §3 |
| D-044 | Single-target adjustment starts as pure Recipe Core functions beside `scaleRecipe`, behind a beverage-independent request/result contract; OG through permitted fermentable amounts first; proposals carry expanded absolute commands with the request as rationale, and stale ones are recalculated; atomic and undoable (owner, 2026-12-13; not implemented) | [RECIPE_OPTIMIZATION §1a](architecture/RECIPE_OPTIMIZATION.md#1a-relation-to-existing-contracts-checked-and-decided-2026-12-13) |
| D-045, D-046 | Transparent arithmetic needs dimensional checks, stated assumptions and independent fixtures, but no published brewing source; empirical, nonlinear and safety-related calculations stay under D-006/FQ1. Experimental models need their own evidence pathway before enabling; eIBU is shorthand for "Hop-equivalent sensory bitterness (experimental)", never the `IBU` token (owner, 2026-12-13) | [FORMULA_COVERAGE](architecture/FORMULA_COVERAGE.md#decisions) |
| D-047 | Research packs are local, freely distributable and usable offline; the hosted connector may help with contributions and curation but is never the only way to get or use a pack; research participation needs its own explicit consent; licensing, attribution, privacy, withdrawal, deletion and redistribution policies come before any contribution service (owner, 2026-12-13) | [ADR 0008](architecture/adr/0008-extension-model.md), [Botanical bitterness](product/BOTANICAL_BITTERNESS_DESIGN.md) |
| UD11–UD13 | UI design directions: edit values where they're shown, with list and inspector equivalents; adjust calculated results only through previewed, atomic, undoable target-driven changes; a process temperature timeline beside the process graph, click and keyboard editing in Phase 4, optional dragging in Phase 5 (owner, 2026-12-13; not implemented; UD1 still waits on T12–T14) | [UI_DESIGN §8](product/UI_DESIGN.md#8-open-decisions) |
| FQ1–FQ4 | Formula sourcing rules | [FORMULA_COVERAGE](architecture/FORMULA_COVERAGE.md#decisions) |

Proposed directions (not binding until accepted) are the Proposed ADRs and
the open questions listed in each document.
