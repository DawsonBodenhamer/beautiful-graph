export type SelectionPoint = { x: number; y: number };

export function marqueeCorners(start: SelectionPoint, end: SelectionPoint): SelectionPoint[] {
  return [start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }];
}

/** Match the even-odd rule used to draw an intersecting freehand outline. */
export function containsSelectionPoint(points: readonly SelectionPoint[], point: SelectionPoint): boolean {
  if (points.length < 3) return false;
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index++) {
    const a = points[previous]!;
    const b = points[index]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if ((dx || dy) && Math.abs(dx * (point.y - a.y) - dy * (point.x - a.x)) < 1e-6 &&
      point.x >= Math.min(a.x, b.x) && point.x <= Math.max(a.x, b.x) &&
      point.y >= Math.min(a.y, b.y) && point.y <= Math.max(a.y, b.y)) return true;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < a.x + dx * (point.y - a.y) / dy) inside = !inside;
  }
  return inside;
}

export function markdownPaths(paths: readonly string[]): string {
  return paths.map(path => {
    const longestRun = Math.max(0, ...Array.from(path.matchAll(/`+/g), match => match[0].length));
    const fence = "`".repeat(longestRun + 1);
    return longestRun ? "- " + fence + " " + path + " " + fence : "- " + fence + path + fence;
  }).join("\n");
}
