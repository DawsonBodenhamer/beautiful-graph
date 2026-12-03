export interface ReferenceCandidate { path: string; frontmatter?: unknown }

export function externalReferenceRoots(files: readonly ReferenceCandidate[]): Set<string> {
  const roots = new Set<string>();
  for (const file of files) {
    if (!file.path.endsWith("/index.md")) continue;
    const metadata = file.frontmatter;
    if (typeof metadata === "object" && metadata !== null && !Array.isArray(metadata)
      && (metadata as Record<string, unknown>).graph_source === "external") {
      roots.add(file.path.slice(0, -"/index.md".length));
    }
  }
  return roots;
}

export function referenceAllowed(path: string, roots: ReadonlySet<string>): boolean {
  let slash = path.lastIndexOf("/");
  while (slash >= 0) {
    const folder = path.slice(0, slash);
    if (roots.has(folder)) return false;
    slash = folder.lastIndexOf("/");
  }
  return true;
}
