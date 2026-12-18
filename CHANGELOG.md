# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.3.0] - 2026-12-18

### Added
- **Native file types**
  - Show Obsidian-native non-Markdown files—including PDFs, Canvas, Bases, images, audio, and video—directly on the graph and double-click them to open them in Obsidian.
  - Toggle individual file types from a row of file-type pills in Display, populated automatically from the file types present in your vault or active folder scope. All supported file types are enabled by default on new installs while preserving existing saved selections.
- **Automatic folder groups**
  - Automatically create Groups for populated top-level folders on first use and keep them updated as folders are added, moved, or removed without overwriting custom colors, icons, or manual groups. **Analyze and auto group** remains available to reset automatic groups to the selected palette.

### Changed
- **Large-vault responsiveness**
  - Improved responsiveness, hover and pin smoothness, and frame pacing on very large vaults without reducing visual quality.
  - Coalesced background vault indexing updates so opening or editing files no longer triggers repeated full graph rebuilds.
- **Adaptive full-graph node sizing**
  - Automatically adapts node sizes across the full graph based on vault size, density, and hub distribution so sparse vaults are easier to read and dense vaults stay uncluttered.
  - Changed **Node Size** in Display to a multiplier with a neutral `1.0` default while migrating existing custom values and presets so saved graphs keep their appearance.
  - Group and root index nodes now match the size of the largest ordinary hub node.
- **Palette and default settings**
  - Updated **Beautiful Default** to use a consistent high-contrast color sequence independent of folder names, with updated neutral colors for **Everything Else** and **Root**, while preserving saved custom colors.
  - Updated fresh defaults for **Horizontal Stretch** (`1.0`), **Link Size** (`1.5`), and **Ambience** (**Brightness** `20`, **Particle Size** `3`). Existing saved settings and presets are preserved.

### Fixed
- **Double-clicking under load**
  - Fixed missed double-clicks when opening notes or attachments while the graph is moving or under heavy load, ensuring clicks reliably open the intended file.

---

## [2.2.0] - 2026-12-12

### Added
- **Graph selection and copying**
  - Draw a freehand selection by left-dragging on empty space, or draw a rectangle by right-dragging. Press Ctrl+C or Ctrl+Shift+C to copy the selected notes’ absolute paths as a Markdown list. Selected notes have a brighter halo than related notes, even with Glow turned off.
- **Drift Force**
  - Keep the graph drifting gently in its natural direction after it settles. Use the checkbox beside Recenter graph to turn drift off, or set its strength in Forces. Drift is on by default and pauses during search and selection.
- **Pinned labels**
  - Right-click a note and choose **Always show label**. Pins survive restarts and follow notes when they move or are renamed.
- **Folder bubble shortcuts**
  - Hover a group below the collapsed Groups panel to preview its bubble. Click to pin it. Multiple bubbles can stay open.

### Changed
- **Navigation and panels**
  - Hold the middle mouse button and drag to pan. Pan and recenter now ease to a stop.
  - Any panel header expands or collapses all panels together. Panels start collapsed on a fresh install and remember their state.
- **Search**
  - The graph starts rearranging with the first matches while it continues searching note contents. Nodes resize based on the links visible in the results, and smaller matches are easier to pick in narrow searches. Index nodes keep their usual size.
  - When you clear a search, related notes return from nearby edges in waves and their links fade back in. The camera follows the graph as it settles, including on startup.
- **Labels**
  - Label Threshold replaces Text Fade with a minimum on-screen node size. It applies across the full graph and search and carries forward existing settings and presets. Narrow searches show a label even if all results fall below the threshold.
  - Ordinary note titles display in full. Long identifiers can still shorten without cutting surrounding words. Group and root index labels stay visible at any zoom.
  - Labels glide to nearby positions, and thicker tethers follow the rounded edge of each label.
- **Graph appearance**
  - Tightly clustered notes have more room between them. Node halos have a bright rim and a softer colored glow. Drop Shadow Intensity also applies to icons, which support more emoji offline.
  - Group and root index nodes are 10% larger than the biggest natural hub. Horizontal Stretch now goes up to 2 and defaults to 1.7. Label Size defaults to 110%, and Node Size, Link Size, Lens Radius, and the default Raw, Wiki, and Root icons have been updated.
  - Folder bubbles animate in and out and follow their folders with steadier outlines. The graph opens with a fade from black.
- **Ambience**
  - Dust fills the pane during pan and zoom, with three layers that move at different depths. Density replaces Count, and Saturation and Brightness now run from 0 to 100. Saved palettes and presets keep their appearance.

### Fixed
- **Keyboard shortcuts**
  - Fixed Escape switching to another Obsidian tab when clearing a graph search. Graph settings undo and redo now work while the search field has focus.

---

## [2.1.0] - 2026-12-02

### Added
- **Horizontal Stretch**
  - Added a Forces slider for widening the graph into an oval without stretching labels or icons.
- **Continuous Motion**
  - Kept nodes moving gently while the graph was visible and paused them while it was hidden.
- **Label Controls**
  - Added Label Size in Display, with a range from 50% to 200% of the original size. Adjusted spacing around resized labels and kept their tethers connected at a consistent thickness.
  - Added Label Opacity for adjusting label backgrounds and tethers together, with a default of 50%. Kept label text and its shadow fully visible down to 50%, then faded both smoothly below that point.
  - Added Drop Shadow Intensity for adjusting the size and darkness of the shadow behind label text, with a default of 120%.

### Changed
- **Graph Framing**
  - Improved automatic framing as search results changed and applied the fitted view immediately when moving between displays. Preserved the view after manual panning or zooming.
  - Kept broad searches readable and spread narrower results into an oval with more room for labels. Enlarged the smallest nodes as fewer results remained.
- **Parent Nodes**
  - Gave links from child notes more influence on their parent node’s size than links between sibling notes.
- **External References**
  - Excluded reference collections marked as external from the graph while keeping their files available in the vault.
- **Saved Presets**
  - Added a Saved dropdown beside the preset name field in each panel. Selections filled the preset field and left the graph search unchanged.

### Fixed
- **Startup and Rendering**
  - Reduced stutter during startup, while zooming, and when moving the graph between displays. Improved smoothing on small nodes and thin links.
  - Fixed stale links and the brief flash of oversized nodes when the graph first opened. Applied later link changes while the graph continued moving.
- **Live Labels**
  - Kept labels close to their notes, reduced bouncing and overlap during motion, and kept labels inside the graph’s edge.
  - Shortened titles that exceeded the label width and kept their full text available in search and on hover.
- **Display Panel**
  - Fixed the brief scrollbar flash and graph shift when opening a pinned panel in a smaller window.
- **Graph Search**
  - Showed title and path matches sooner, kept results visible during background updates, and kept searches running when an individual note could not be read.
  - Restored the search caret after panel clicks and slider drags. Made Escape clear the search in place when the graph was active.
  - Faded nodes and their links together and kept background particles steady during searches.

### Removed
- **Focus Settings**
  - Removed Center Focused Node from Display.

---
