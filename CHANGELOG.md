# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.1.1] - Unreleased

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
