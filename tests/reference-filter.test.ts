import test from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import type { BeautifulGraphSettings } from "../src/types.ts";
import { externalReferenceRoots, referenceAllowed } from "../src/reference-filter.ts";
import { buildGraphModel } from "../src/graph-model.ts";

test("collection markers exclude the index and descendants, not similar paths", () => {
  const roots = externalReferenceRoots([{path: "raw/import/index.md", frontmatter: {graph_source: "external"}}]);
  for (const path of ["raw/import/index.md", "raw/import/repository/README.md", "raw/import/deep/a/b.md"])
    assert.equal(referenceAllowed(path, roots), false);
  for (const path of ["raw/imported/index.md", "raw/import.md", "wiki/import/index.md", "raw/own/prompt.md", "index.md"])
    assert.equal(referenceAllowed(path, roots), true);
});

test("missing, malformed and non-index metadata cannot exclude a collection", () => {
  const candidates = [undefined, null, [], "external", {graph_source: true}, {graph_source: ["external"]}, {graph_source: "External"}];
  assert.equal(externalReferenceRoots(candidates.map((frontmatter, i) => ({path: `raw/${i}/index.md`, frontmatter}))).size, 0);
  assert.equal(externalReferenceRoots([{path: "raw/a/note.md", frontmatter: {graph_source: "external"}}, {path: "index.md", frontmatter: {graph_source: "external"}}]).size, 0);
});

test("nested collections, moved markers and removed markers use fresh metadata", () => {
  const roots = externalReferenceRoots([{path: "raw/a/index.md", frontmatter: {graph_source: "external"}}, {path: "raw/a/b/index.md", frontmatter: {graph_source: "external"}}]);
  assert.equal(referenceAllowed("raw/a/b/doc.md", roots), false);
  const moved = externalReferenceRoots([{path: "raw/renamed/index.md", frontmatter: {graph_source: "external"}}]);
  assert.equal(referenceAllowed("raw/a/doc.md", moved), true);
  assert.equal(referenceAllowed("raw/renamed/doc.md", moved), false);
  assert.equal(referenceAllowed("raw/a/b/doc.md", externalReferenceRoots([])), true);
});

test("graph construction omits reference nodes, links and their degree contributions", () => {
  const paths = ["index.md", "wiki/own.md", "raw/own/prompt.md", "raw/import/index.md", "raw/import/repository/doc.md"];
  let marked = true;
  const files = paths.map(path => ({path, basename: path.split("/").at(-1)!.slice(0, -3), parent: {path: path.slice(0, path.lastIndexOf("/")), name: "folder"}}));
  const app = {
    vault: {getMarkdownFiles: () => files},
    metadataCache: {
      resolvedLinks: {"index.md": {"wiki/own.md": 1, "raw/import/index.md": 1}, "wiki/own.md": {"raw/import/repository/doc.md": 1}, "raw/import/repository/doc.md": {"raw/own/prompt.md": 1}},
      getFileCache: (file: {path: string}) => ({frontmatter: marked && file.path === "raw/import/index.md" ? {graph_source: "external"} : {}}),
    },
  } as unknown as App;
  const settings = {replaceUnderscores: true, capitalizeDirectories: true, groups: [], other: {visible: true, color: "#222222", icon: "", colorMode: "custom"}, rootIndex: {enabled: true, color: "#ffbb00", icon: "", includeLinked: false}, display: {showOrphans: true}} as unknown as BeautifulGraphSettings;
  const filtered = buildGraphModel(app, settings);
  assert.deepEqual(filtered.nodes.map(node => node.path), paths.slice(0, 3));
  assert.equal(filtered.edges.length, 1);
  assert.equal(filtered.nodes.find(node => node.path === "wiki/own.md")!.degree, 1);
  assert.equal(filtered.nodes.find(node => node.path === "raw/own/prompt.md")!.degree, 0);
  assert.equal(filtered.nodes.every(node => node.visible), true);
  marked = false;
  const restored = buildGraphModel(app, settings);
  assert.equal(restored.nodes.length, paths.length);
  assert.equal(restored.edges.length, 4);
});
