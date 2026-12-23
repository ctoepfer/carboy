# Themes and Print Publishing — Architecture Specification

- Status: **Proposed, 2026-12-22.** Not yet accepted or implemented. No `themes/` directory, SVG icon pack, or print-rendering package exists in the repository yet.
- Related: [Roadmap](ROADMAP.md), [Architecture Overview](architecture/OVERVIEW.md), [Invariants](architecture/INVARIANTS.md), [Naming Policy](architecture/NAMING.md), [Recipe Schema](architecture/RECIPE_SCHEMA.md), [Recipe Core](architecture/RECIPE_CORE.md), [Recipe Format](architecture/RECIPE_FORMAT.md), [Equipment Profiles](architecture/EQUIPMENT_PROFILES.md), [Usability](architecture/USABILITY.md), [UI Design](product/UI_DESIGN.md), [Shop Bridge](architecture/SHOP_BRIDGE.md), [ADR 0003](architecture/adr/0003-application-shell.md), [ADR 0008](architecture/adr/0008-extension-model.md).

## 1. Overview & Decoupled Three-Layer Architecture

Carboy separates **what a beverage recipe contains** from **the physical geometry it is printed onto** and **the visual semiotics applied to that output**. Decoupling these three layers allows one immutable recipe revision to render as a multi-column brew-day sheet, a bottle label, a can wrap, a festival tap card, a competition neck tag, or a chapter in a club anthology booklet without duplicating recipe data or coupling presentation to calculation logic.

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ Layer 1: Canonical Recipe Payload (Data Layer)                             │
│   Recipe Revision (envelope + content + derived) · optional Batch Snapshot │
│   Publishing Context (brewer byline, lot/date) · 1-bit monochrome SVGs     │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ Layer 2: Output Geometry (Print Format Layer)                              │
│   letter-recipe-sheet · bottle-label-4x3 · can-wrap-12oz / can-wrap-16oz   │
│   tap-card-5x7 · neck-tag-2in · anthology-booklet                          │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ Layer 3: Theme Package (Presentation & Semiotics Layer)                    │
│   theme.json (tokens, publisher, assets) + style.css + vector ornaments    │
└────────────────────────────────────────────────────────────────────────────┘
```

### 1.1 Alignment with Existing Contracts and Repository State

| Existing contract / state | What it requires | How this specification aligns |
|---|---|---|
| [INVARIANTS.md](architecture/INVARIANTS.md) (#1, #5, #6, #7, #10, #12) | Offline-first, no mandatory internet, deterministic calculations, explainable provenance (unknown stays unknown), vendor-neutral shops, configurable branding | Rendering, PDF export, and QR generation run 100% offline. Print outputs display provenance honestly, omit or label unknown stats (never `0`), include no default shop, and keep all identifiers brand-neutral |
| [NAMING.md](architecture/NAMING.md) & [`identity/identity.json`](../identity/identity.json) | No product brand in code, directories, theme IDs, CSS tokens, or serialized data; user-facing brand lives only in `identity/identity.json` | Canonical base theme uses the brand-neutral ID `print-core` (`themes/print-core/`). Default app chrome/attribution reads `brand.displayName` from `identity/identity.json` only at UI/display time |
| [ADR 0008](architecture/adr/0008-extension-model.md) (Tier A data-only packs) | App UI themes are data-only design tokens (`spikes/ui-prototype/tokens.css`), with no arbitrary CSS, scripts, templates, or formulas, and must preserve WCAG AA contrast | Print theme bundles carry no scripts, templates, or formulas and never touch canonical recipe state. Whether user-installed `.zip` print bundles may ship a constrained `style.css` subset beyond `theme.json` tokens is tracked as an open decision (§7) |
| [RECIPE_SCHEMA.md](architecture/RECIPE_SCHEMA.md) (schema `0.4`, [`packages/recipe-core/src/`](../packages/recipe-core/src/)) | Closed member sets on `content`; `derived` holds `calculated` stats; personal/account/publisher fields stay out of hashed revisions | Publishing metadata (brewer byline, publisher block, print layout choices) lives in a separate publishing context or theme bundle—never in `content` and never affecting `content_hash` |
| [USABILITY.md](architecture/USABILITY.md) (U1, U4, U8–U10, U12, UQ4a) | Keyboard-first controls, no color-only meaning, message catalogs for chrome, display-only unit preferences (`≈`), user recipe text kept verbatim with `lang` | Print labels come from message catalogs; amounts respect user display units without altering data; SRM swatches always pair with numeric/text labels; recipe names/notes carry `lang` from `content.language` |
| SVG glassware & icon assets (checked 2026-12-22) | No `.svg` glassware or ingredient icons exist yet in `packages/`, `identity/`, or `spikes/` (`identity.json` has `logo: null`) | §1.2 defines the target 1-bit monochrome SVG contract (`currentColor`) to be authored when the Phase 4+ print/asset module is created |

### 1.2 Layer 1 — Canonical Recipe Payload (Data Layer)

The print engine consumes an immutable read-only projection built from existing `@carboy/recipe-core` types ([`revision.ts`](../packages/recipe-core/src/revision.ts), [`content.ts`](../packages/recipe-core/src/content.ts), [`statistics.ts`](../packages/recipe-core/src/statistics.ts), [`calculate.ts`](../packages/recipe-core/src/calculate.ts), [`equipment.ts`](../packages/recipe-core/src/equipment.ts), [`stage-kinds.ts`](../packages/recipe-core/src/stage-kinds.ts)):

- **Core metadata:**
  - From `envelope`: `recipe_id`, `revision_id`, `schema_version`, `content_hash`, `created_at`.
  - From `content`: `name`, optional `language` (BCP 47, schema `0.3`), `beverage.type` (`beer`, `wine`, `mead`, `cider`, `sake`; expandable per D-041), optional `beverage.style` (`{ system, code, name }`) and `beverage.style_text`, `targets` (such as `batch_volume`, `efficiency`), optional `equipment` snapshot (`based_on`, `fields`, `notes`), and `notes[]`.
- **Calculated, stated, and measured metrics:**
  - Resolved per statistic using `displayedStatistic()` across `content.statistics` (`declared`, `imported_estimate`, `measured`, plus future `target` per D-043) and `derived.statistics` (`calculated`), preserving value provenance and unit tokens (`SG`, `Plato`, `Brix`, `IBU`, `SRM`, `EBC`, `degL`, `pH`, `%`).
  - **Formula availability note (D-006 / FQ6):** Recipe Core currently computes `mcu`, `extract_mass`, `og`, and estimated `fg` (`fermentation.fg.apparent-attenuation`). `abv`, `ibu`, `srm`, and `pH` appear today when supplied in `declared`, `imported_estimate`, or `measured` layers and will populate `calculated` as their formulas pass D-006. Any unavailable statistic renders as omitted or explicitly marked unknown—never `0`.
  - **SRM display color (hex):** Derived strictly in the presentation layer from an available `srm` (or converted `ebc`) value via a documented color lookup (see §7). It is never written back to recipe `content`, is omitted for beverages without color data, and always includes a text label (U4).
- **Structured ingredients and process:**
  - `content.ingredients[]` grouped by `kind` (`fermentable`, `hop`, `culture`, `water_agent`, `fruit`, `honey`, `sugar`, `adjunct`, `nutrient`, `acid`, `fining`, `other`), carrying snapshot `properties`, optional `catalog_ref`, `group_ref`, `alternatives[]`, and `requirements[]`.
  - `content.process.stages[]` (`mash`, `sparge`, `boil`, `whirlpool`, `chilling`, `fermentation`, `conditioning`, `stabilization`, `packaging`) with `parameters`, `steps[]`, and `content.process.flows[]`.
  - `content.additions[]` linking `ingredient` × `stage` × typed `amount` × `timing` (`basis`: `at_start | after_start | before_end | at_end`, optional `offset`, `point`: `first_wort | flameout | dry_hop`, `contact`).
- **Process logs (Phase 7 batch integration):**
  - Pre-brew sheets derive blank measurement log boxes from the recipe's planned stages and targets (strike/mash temps, pre-boil/post-boil gravity, pitch temp, pH, FG, packaging date).
  - Post-brew outputs may bind an optional Batch snapshot (`{ recipe_id, revision_id, content_hash }`, [RECIPE_SCHEMA §10](architecture/RECIPE_SCHEMA.md#10-batch-snapshot-outline)) to display measured actuals, lot numbers, and actual products alongside planned values without mutating the recipe revision.
- **1-bit monochrome SVG glassware & ingredient assets (proposed contract):**
  - Since no SVG icon library currently ships in this repository, Phase 4+ introduces a curated monochrome vector set keyed by `beverage.type` / style family (e.g., pint, tulip, flute, coupe, weizen, wine glass, horn/snifter, ochoko) and by `INGREDIENT_KINDS` (grain, hop cone, yeast flask, fruit, honey, water drop).
  - Every icon is authored as clean 1-bit monochrome SVG with explicit `viewBox`, using `fill="currentColor"` and/or `stroke="currentColor"`, zero hardcoded colors, no embedded `<script>` or external references, and appropriate accessibility attributes (`aria-hidden="true"` when decorative alongside text, or `<title>` when informative).
- **Publishing context (sidecar / ephemeral):**
  - Optional creator byline (brewer name, brew/packaging date, batch number, competition entry ID) and output options (unit system override, crop marks toggle, QR target URL) supplied at print time so personal or publisher details never enter hashed revisions.

### 1.3 Layer 2 — Output Geometry (Print Format Layer)

Each output format defines physical page dimensions, trim/bleed boxes, safe-zone margins, grid regions, and required vs. optional data slots using CSS `@page` rules in physical units (`in`, `mm`, `pt`).

| Format ID | Physical Dimensions | Target Use | Key Layout Regions & Print Mechanics |
|---|---|---|---|
| `letter-recipe-sheet` | US Letter (`8.5in × 11in`) or ISO A4 (`210mm × 297mm`), adaptive | Brew-day reference & kit instructions | Multi-column grid: header (title, style, glassware SVG, stat bar with provenance tags), grouped ingredient tables (`kind`) with brew-day checkboxes, stage/step schedule, equipment snapshot box, blank or populated gravity/temp/pH log fields, notes, and optional publisher/QR footer |
| `bottle-label-4x3` | `4in × 3in` trim (+ `0.125in` / `3mm` bleed) | Standard front bottle label | Bleed box, crop-mark guides, `0.1875in` safe-zone inset, centerpiece title & style banner, monochrome glassware/ornament slot, ABV/IBU/volume/packaging-date strip, brewer or publisher footer |
| `can-wrap-12oz` | `8in × 3.75in` default trim (stock-configurable, + `0.125in` bleed) | 12 fl oz (355 mL) wrap-around can label | Three-panel safe-zone grid (left tasting/stats panel, center hero panel, right brewer/ingredients/QR panel) with seam-overlap safe margins (`0.25in`) and crop guides |
| `can-wrap-16oz` | `8in × 5in` default trim (stock-configurable, + `0.125in` bleed) | 16 fl oz (473 mL) tallboy wrap-around can label | Expanded vertical hero artwork/typography slot and taller side panels with the same seam-overlap safe margins, bleed, and crop guides as `can-wrap-12oz` |
| `tap-card-5x7` | `5in × 7in` (with `4in × 6in` compact variant) | Festival, jockey-box, or taproom pour card | High-distance-legibility card: bold beverage name, style, prominent glassware SVG, headline ABV/IBU/SRM badges (with text labels), short tasting note, and brewer/club attribution bar |
| `neck-tag-2in` | `2in × 2in` circular die-cut (+ `0.125in` bleed) | Competition entries & bottle conditioning collar/cap tag | Circular safe-zone ring (`1.75in` inner diameter), curved or stacked recipe name, style code (`beverage.style.code`), ABV, packaging/conditioning date, optional compact QR or entry ID box |
| `anthology-booklet` | US Letter / A4 or half-letter / A5 multi-page compilation | Club recipe books, seasonal catalogs, kit binders | Multi-recipe compilation mode: cover page, auto-generated table of contents, section dividers by beverage/style, running headers/footers (`@page :left` / `:right`), page numbering (`counter(page)`), consistent publisher chrome + per-recipe brewer byline |

### 1.4 Layer 3 — Theme Package (Presentation & Semiotics Layer)

A theme package controls typography, paper and ink palette, border grammar, optional vector ornaments/watermarks, and optional publisher chrome—without modifying layout semantics or data:

- **Manifest (`theme.json`):** Declares metadata, semiotic intent, publisher settings, CSS custom property token values, optional bundled asset paths, and supported format IDs.
- **Stylesheet (`style.css`):** Maps theme tokens onto the canonical print format classes and optional typographic/ornamental refinements (see §7 for ADR 0008 scoping).
- **Automatic `currentColor` adaptation:** Because every glassware SVG, ingredient icon, monochrome publisher logo, and vector ornament uses `currentColor`, switching themes immediately re-inks all vector graphics to `--ink-primary`, `--ink-secondary`, or `--accent-primary` with no asset duplication.

---

## 2. Theme Bundle Directory Structure

When print theming is implemented (Phase 4+), bundled themes live under a top-level `themes/` directory (not created until real theme assets land, per repository conventions). User-cloned and imported themes live in the application's local user-data directory using the exact same bundle layout.

```text
themes/
├── print-core/              # Canonical base stylesheet & fallback grid (brand-neutral)
│   ├── theme.json
│   └── style.css
├── sample-reserve-gold/     # Sample preset: Prestige / Cellar
│   ├── theme.json
│   ├── style.css
│   └── assets/
├── sample-heritage-crate/   # Sample preset: Provenance / Traditional
│   ├── theme.json
│   ├── style.css
│   └── assets/
├── sample-botanical-kraft/  # Sample preset: Organic / Clean-Label
│   ├── theme.json
│   ├── style.css
│   └── assets/
├── sample-taproom-pop/      # Sample preset: Playful / Modern Craft
│   ├── theme.json
│   └── style.css
└── sample-club-anthology/   # Sample preset: Organization / Multi-Recipe
    ├── theme.json
    ├── style.css
    └── assets/
```

**Naming note ([NAMING.md](architecture/NAMING.md)):** The canonical default theme uses the brand-neutral ID `print-core` rather than embedding the provisional display name from [`identity/identity.json`](../identity/identity.json). Any user-facing reference to the application brand is injected at render time from `identity/identity.json` through the message catalog.

**Portable `.zip` theme bundles:** A shareable theme archive packages a single theme directory's contents (`theme.json`, optional `style.css`, and relative files under `assets/`) at the archive root. On import, the archive is unpacked into a sandboxed staging area, validated against the `theme.json` schema, checked for path traversal, size limits, SVG sanitization, and offline-only references, and registered only if all checks pass.

---

## 3. `theme.json` Schema Specification

Every theme bundle includes a `theme.json` manifest validated before preview or export. Member sets are closed per schema version; unknown required features fail with structured diagnostics rather than silent fallback.

### 3.1 Complete Example

```json
{
  "schema_version": "0.1",
  "theme_id": "sample-club-anthology",
  "name": "Club Anthology",
  "is_sample": true,
  "semiotic_profile": "organization-multi-recipe",
  "publisher": {
    "enabled": true,
    "display_name": "Cascade Fermenters Guild",
    "tagline": "Regional Homebrewing & Fermentation Collective",
    "website_url": "https://example.org/guild",
    "logo_svg": "assets/publisher-logo.svg",
    "show_qr_code": true
  },
  "tokens": {
    "--bg-paper": "#fbfaf7",
    "--ink-primary": "#172033",
    "--ink-secondary": "#4a5568",
    "--accent-primary": "#8c3b14",
    "--accent-srm-override": false,
    "--border-style": "1pt solid #cad2dd",
    "--font-display": "\"Source Serif 4\", Georgia, \"Noto Serif\", serif",
    "--font-body": "system-ui, -apple-system, \"Segoe UI\", \"Noto Sans\", sans-serif",
    "--font-mono": "ui-monospace, \"SF Mono\", \"DejaVu Sans Mono\", monospace"
  },
  "assets": {
    "background_texture": "assets/paper-grain.svg",
    "corner_ornament_svg": "assets/corner-rule.svg"
  },
  "supported_formats": [
    "letter-recipe-sheet",
    "tap-card-5x7",
    "neck-tag-2in",
    "anthology-booklet"
  ]
}
```

### 3.2 Field Reference & Validation Rules

| Field | Type | Required | Rules & Behavior |
|---|---|---|---|
| `schema_version` | string (`"MAJOR.MINOR"`) | Yes | Versioned like `RECIPE_SCHEMA` (§4). Newer unknown MAJOR versions are rejected; newer MINOR versions warn and open read-only |
| `theme_id` | string (kebab-case) | Yes | Stable brand-neutral identifier (`^[a-z0-9]+(?:-[a-z0-9]+)*$`). Cloned themes receive a distinct user-chosen or generated ID |
| `name` | string | Yes | Non-empty display title shown in the theme gallery. Bundled presets resolve localized names via message keys; user clones store the user's string |
| `is_sample` | boolean | Yes | `true` for bundled read-only gallery starters; always `false` for user-created or cloned themes |
| `semiotic_profile` | string | Yes | Descriptive visual category tag (e.g., `technical-utility`, `prestige-cellar`, `provenance-traditional`, `organic-clean-label`, `playful-modern-craft`, `organization-multi-recipe`) used for gallery filtering |
| `publisher` | object | Yes | Organizational chrome configuration: `enabled` (boolean), `display_name` (string), `tagline` (string), `website_url` (optional `https://` URL rendered as text and/or QR payload, never fetched), `logo_svg` (optional relative path to a sanitized SVG in `assets/`), `show_qr_code` (boolean) |
| `tokens` | object | Yes | Declarative design tokens applied at the print root: `--bg-paper` (CSS hex/color), `--ink-primary`, `--ink-secondary`, `--accent-primary`, `--accent-srm-override` (boolean: when `true` and recipe color is known, substitutes a display-only SRM-derived accent with automatic contrast fallback; falls back to `--accent-primary` when color is unknown), `--border-style` (constrained border shorthand), `--font-display`, `--font-body`, `--font-mono` (font stacks with system fallbacks for non-Latin scripts per [USABILITY §2.5](architecture/USABILITY.md#25-scripts-and-direction)) |
| `assets` | object | No | Optional relative paths inside the bundle (`assets/...`): `background_texture` (subtle vector/raster paper pattern, omitted in ink-saver print mode) and `corner_ornament_svg` (sanitized 1-bit SVG inheriting `currentColor`). No `http://`, `https://`, `data:`, or `..` traversal paths |
| `supported_formats` | array of format IDs | Yes | Non-empty subset of the registered Layer 2 format IDs (`letter-recipe-sheet`, `bottle-label-4x3`, `can-wrap-12oz`, `can-wrap-16oz`, `tap-card-5x7`, `neck-tag-2in`, `anthology-booklet`). Selecting an unsupported format falls back to `print-core` layout rules with a clear UI notice |

---

## 4. Built-In Sample Semiotic Presets

Carboy ships six bundled presets (`is_sample: true` for the five styled starters, plus `print-core` as the canonical default). All bundled themes are **read-only**: users can preview any recipe across supported print formats and click **Customize Copy** to clone a preset into an editable user theme (`is_sample: false`).

| Theme ID | Semiotic Role | Visual Grammar & Token Direction | Primary Formats |
|---|---|---|---|
| `print-core` | **Technical precision, brew-day utility** *(default)* | Crisp white paper (`#ffffff`), high-contrast slate ink, tabular numerals, structured checkboxes, measurement log grids, minimal ink usage; inherits the workbench token discipline of [`spikes/ui-prototype/tokens.css`](../spikes/ui-prototype/tokens.css) | All formats (canonical fallback grid) |
| `sample-reserve-gold` | **High-end prestige, cellar-worthy rarity** | Deep matte black/charcoal paper ground, brushed gold/ochre accents (`--accent-primary`), classical serif display headings, fine hairline borders and corner ornaments; ideal for imperial stouts, barleywines, reserve wines, and aged meads | `bottle-label-4x3`, `tap-card-5x7`, `neck-tag-2in` |
| `sample-heritage-crate` | **Craft authenticity, regional provenance** | Warm parchment ground, deep navy or burgundy primary ink, slab/woodblock display typography, framed batch-stamp and provenance box (`batch #`, `brewed`, `bottled`) | `bottle-label-4x3`, `letter-recipe-sheet`, `tap-card-5x7`, `neck-tag-2in` |
| `sample-botanical-kraft` | **Organic, natural, clean-label wellness** | Unbleached kraft paper tone, forest and sage green ink, generous whitespace, delicate botanical ornament slots; well suited to ciders, meads, farmhouse ales, wines, and botanical ferments | `bottle-label-4x3`, `can-wrap-12oz`, `can-wrap-16oz`, `tap-card-5x7` |
| `sample-taproom-pop` | **Playful, bold, modern impulse appeal** | High-saturation primary accents, heavy black outlines, geometric display type, high-impact ABV/IBU/fruit callout badges designed to read across a crowded bar or festival table | `can-wrap-12oz`, `can-wrap-16oz`, `tap-card-5x7`, `bottle-label-4x3` |
| `sample-club-anthology` | **Organizational branding & co-attribution** | Clean editorial paper ground, structured club/shop header and footer chrome (`publisher.enabled: true`), paired with dedicated per-recipe individual brewer byline slots and running book headers | `anthology-booklet`, `letter-recipe-sheet`, `tap-card-5x7`, `neck-tag-2in` |

---

## 5. Homebrew Shop & Club Publishing Workflows

### 5.1 Retail Recipe Kit Sheets (Vendor-Neutral)

Consistent with Invariant 10 and [SHOP_BRIDGE.md](architecture/SHOP_BRIDGE.md), Carboy ships no default shop and no shop-specific code paths. Any homebrew retailer can publish branded kit sheets using standard data bundles:

1. **Shop theme bundle:** A shop clones `print-core` or `sample-club-anthology`, enables `publisher` (`display_name`, `tagline`, `website_url`, monochrome `logo_svg`, `show_qr_code: true`), sets its brand tokens, and exports a portable `.zip` theme bundle for staff workstations or customers.
2. **Kit recipe & equipment snapshot:** Each kit recipe is a standard native revision (`format: "recipe-revision"`) carrying the shop's kit assumptions in `content.equipment` (e.g., extract partial-boil or all-grain 5 US gal / 19 L defaults) and ingredient `catalog_ref` / `alternatives[]` matching the kit's packed ingredients.
3. **Offline QR codes for reorder & digital import:** When `publisher.show_qr_code` is `true`, the print engine generates crisp vector SVG QR codes locally (zero network dependency) encoding either:
   - the shop's kit product/reorder page URL (or Shop Bridge catalog descriptor URL in Phase 11), or
   - a digital recipe import link for opening the native revision directly in Carboy (exact URI scheme and file extension follow D-016 and [NAMING.md](architecture/NAMING.md)).

### 5.2 Homebrew Club Publishing

Clubs distribute one portable `.zip` theme bundle to members or competition organizers:

- **Festival & jockey-box pour cards (`tap-card-5x7`):** Uniform club header/logo across every tap while each brewer's recipe supplies style, glassware SVG, ABV/IBU/SRM, tasting notes, and brewer credit.
- **Competition entries & bottle conditioning (`neck-tag-2in`):** Printable sheet layouts tiling multiple 2" circular tags per US Letter / A4 page with cut guides, style codes (`beverage.style.code`), packaging dates, and optional competition entry numbers.
- **Club recipe books (`anthology-booklet`):** Select multiple recipes from the local library (Phase 3/4), sort by beverage type or style, and export a single paginated PDF with cover page, table of contents, running club headers, and page numbers.

### 5.3 Co-Branded Attribution Model

Print layouts keep **publisher** and **creator** slots strictly distinct so organizational branding never erases the brewer:

| Slot | Source | Typical Placement | Stored in Recipe Hash? |
|---|---|---|---|
| **Publisher** (`display_name`, `tagline`, `logo_svg`, `website_url`) | `theme.json` `publisher` block | Top running header or bottom chrome bar + QR footer | No (theme bundle) |
| **Creator** (`brewer_name`, `brew_date`, `batch_label`, `club_role`) | Ephemeral publishing context (or Phase 7 Batch metadata) | Dedicated byline directly beneath recipe title / style | No (outside `content`) |

When `publisher.enabled` is `false`, publisher chrome collapses cleanly so personal brew sheets and labels use full page area without dead space.

---

## 6. Rendering & Export Pipeline

### 6.1 Unified HTML/SVG + CSS Print Engine

Both the live in-app preview and final print/PDF output are generated from a **single deterministic document builder**:

```text
(Revision, DerivedStats, BatchSnapshot?, UserPrefs, FormatId, ResolvedTheme, PublishingContext)
        │
        ▼
  Print Document Builder (pure TypeScript; no network, no recipe mutation)
        │  - Applies user unit display preferences (U9, U10; marks conversions ≈)
        │  - Resolves localized chrome strings from message catalog (U8)
        │  - Preserves recipe text verbatim with lang=content.language (U12)
        │  - Embeds sanitized 1-bit monochrome SVGs & locally generated SVG QR codes
        │  - Validates contrast & maps theme.json tokens to CSS custom properties
        ▼
  Semantic HTML + Inline SVG + Scoped Print CSS (@page, @media print, in/mm/pt)
        ├──▶ Live In-App Preview (scaled canvas in Tauri webview + bleed/safe-zone overlay toggle)
        └──▶ Print / Vector PDF Export (native print dialog / vector-sharp PDF preserving selectable text)
```

Key guarantees:
- **Vector-sharp output:** Typography, borders, QR codes, glassware icons, and logos stay vector from preview through PDF—never rasterized to bitmaps.
- **Accessible semantic HTML:** Brew-day sheets and anthology pages use real headings (`<h1>`–`<h3>`), `<table scope="col|row">`, and explicit text alongside every swatch or icon, keeping exported HTML and tagged PDFs readable by screen readers ([USABILITY §1.4](architecture/USABILITY.md#14-working-with-other-software-beyond-assistive-technology)).
- **Physical print units:** Format geometry uses physical CSS units (`in`, `mm`, `pt`) inside `@page` and `@media print`; screen preview scales the physical page frame proportionally without altering internal typography or layout wrap points.
- **Ink-saver toggle:** Users can suppress `background_texture` and dark `--bg-paper` fills on home printers while preserving typography and layout structure.

### 6.2 Safe-Zone Artwork Slots, Bleed Guides & Contrast Checks

1. **Geometry guides:** Label, can-wrap, and neck-tag formats define three nested CSS boxes: **bleed box** (background color/texture extends to outer edge, default `+0.125in` / `3mm`), **trim box** (final cut edge, marked with optional corner crop marks), and **safe zone** (inner inset bounding all text, QR codes, and critical iconography). Preview mode offers a keyboard-accessible toggle to overlay bleed, trim, and safe-zone guides; export mode prints only crop marks when requested.
2. **Legibility & WCAG contrast validation:** Before previewing or exporting a theme, the validator computes WCAG 2.x relative luminance contrast for every critical pair:
   - `--ink-primary` on `--bg-paper` (≥ 4.5:1 normal text, ≥ 3:1 large display text),
   - `--ink-secondary` on `--bg-paper` (≥ 4.5:1 for labels/captions),
   - badge/callout text on `--accent-primary` (and on SRM-derived fills when `--accent-srm-override: true`),
   - QR code foreground on quiet-zone background (enforced high contrast, ≥ 7:1 recommended for reliable camera scanning under dim taproom lighting).
   - If `--accent-srm-override: true` produces an SRM fill with insufficient contrast for the theme's default badge ink, the engine automatically selects high-contrast light or dark ink for the badge text and surfaces a non-blocking contrast warning in the theme customizer.

### 6.3 One-Click "Clone & Customize" Workflow

Bundled sample presets (`is_sample: true`) are immutable starters. Customizing any preset follows a keyboard-operable workflow (U1):

1. **Preview in gallery:** User switches across built-in presets and supported formats (`letter-recipe-sheet`, `bottle-label-4x3`, `can-wrap-12oz`, `can-wrap-16oz`, `tap-card-5x7`, `neck-tag-2in`, `anthology-booklet`) using the currently open recipe.
2. **Customize Copy (one click / command):** Duplicates the selected preset into the user's local themes store with `is_sample: false` and a new `theme_id`.
3. **Structured customization:**
   - **Colors & tokens:** Pickers and hex inputs for `--bg-paper`, `--ink-primary`, `--ink-secondary`, `--accent-primary`, `--border-style`, and `--accent-srm-override`, with live WCAG contrast ratio readouts beside each pair.
   - **Typography:** Curated font-pairing presets (serif/sans/slab/display + tabular mono) backed by localized system font fallbacks.
   - **Publisher & logo:** Toggle `publisher.enabled`, edit `display_name`, `tagline`, `website_url`, `show_qr_code`, and upload a local `.svg` logo (automatically sanitized, checked for file size, and optionally normalized to `currentColor` monochrome).
4. **Portable sharing:** Export the customized theme as a `.zip` bundle or import a club/shop `.zip` bundle offline. Deleting or disabling a theme never affects any saved recipe revision (ADR 0008 control rule 3).

---

## 7. Open Decisions & Phasing

Nothing in this specification is frozen until the decisions below are settled.

| # | Open Question | Context / Constraint | Target Gate |
|---|---|---|---|
| PT1 | **CSS scope in user-imported `.zip` themes** | ADR 0008 restricts Tier A app UI themes to data-only tokens with no arbitrary CSS. Decide whether print themes remain strictly `theme.json` tokens + selectable built-in layout variants, or allow a sanitized CSS subset in `style.css` (requiring an ADR 0008 addendum) | Before print theme import ships |
| PT2 | **Cross-platform PDF export backend** | Verify `@page` sizing, bleed, crop marks, and font embedding across WebKitGTK (Linux), WebView2 (Windows), and WKWebView (macOS) in Tauri 2 (ADR 0003); if webview print-to-PDF diverges across OSes, evaluate an offline vector PDF backend | Phase 4 spike |
| PT3 | **Monochrome SVG asset library** | Author or source an Apache-2.0-compatible 1-bit monochrome SVG set covering all five launch beverages (glassware) and all `INGREDIENT_KINDS` | Phase 4 / post-1.0 |
| PT4 | **SRM-to-sRGB color mapping** | Select a cited SRM-to-RGB curve under D-006/FQ1 for `--accent-srm-override`; keep SRM display swatches disabled when color is unknown | With SRM formula enablement |
| PT5 | **QR digital recipe import URI** | Native file extension, media type (D-016), and OS URL scheme ([NAMING.md](architecture/NAMING.md)) are not yet decided; until then, QR codes encode plain `https://` URLs or offline text summaries | Phase 6 / Phase 11 |
| PT6 | **Standard label stock presets** | Confirm default trim/bleed sheet grids for multi-up home printing (`bottle-label-4x3` and `neck-tag-2in` on US Letter and A4 label sheets) | Post-1.0 publishing milestone |

### Suggested Phasing

- **Phase 4 (Desktop 1.0 baseline):** `print-core` token baseline + semantic HTML `letter-recipe-sheet` printable summary (US Letter / A4) in the user's language and display units, matching the [Roadmap](ROADMAP.md#release-boundaries) Desktop 1.0 commitment.
- **Post-1.0 Publishing Milestone:** Remaining geometry formats (`bottle-label-4x3`, `can-wrap-12oz`, `can-wrap-16oz`, `tap-card-5x7`, `neck-tag-2in`, `anthology-booklet`), the 1-bit monochrome SVG glassware/ingredient icon library, the five bundled `sample-*` presets, Clone & Customize editor, contrast checker, and portable `.zip` theme bundles.
- **Phase 7 (Batches):** Populate brew-day logs, actual measurements, and batch/lot stamps from Batch snapshots.
- **Phase 11 (Shop Bridge):** Integrate retail kit sheet QR links with Shop Bridge descriptors and product/catalog URLs.
