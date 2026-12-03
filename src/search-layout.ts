import { fitOverviewCamera, viewportCenter, type CameraViewport, type GraphBounds } from "./camera.ts";
import type { GraphPoint } from "./types.ts";
import type { SearchForces } from "./simulation-contract.ts";
import { PointGrid } from "./spatial-grid.ts";

export function searchDensity(visible:number, eligible:number):number {
  if(visible<=0||visible>=eligible)return 0;
  const ratio=Math.min(1,Math.log(eligible/visible)/Math.log(24));
  return ratio*ratio*(3-2*ratio);
}

export function searchForceProfile(visible:number, eligible:number, overview:GraphBounds, viewport:CameraViewport, multiplier:number):SearchForces|undefined {
  if(visible<=0||visible>=eligible)return;
  const density=searchDensity(visible,eligible);
  const fit=fitOverviewCamera(overview,viewport,multiplier),usable=viewportCenter(viewport);
  return {
    populationRatio:Math.max(1,Math.min(26,eligible/Math.max(16,visible))),
    density,
    centerX:(overview.minX+overview.maxX)/2,
    centerY:(overview.minY+overview.maxY)/2,
    radiusX:Math.max(50,Math.min(usable.width*.465/fit.scale,(overview.maxX-overview.minX)*.5)),
    radiusY:Math.max(50,Math.min(usable.height*.465/fit.scale,(overview.maxY-overview.minY)*.5)),
  };
}

export function searchLabelsWithRoom(
  matches: readonly { id: string; width: number; height:number; radius: number; priority: boolean }[],
  positions: ReadonlyMap<string, GraphPoint>,
  scale: number,
  retained?: ReadonlySet<string>,
): Set<string> {
  const selected = new Set<string>();
  if (matches.length > 120) return selected;
  const points = matches.flatMap(node => {
    const anchor = positions.get(node.id);
    if (!anchor) return [];
    return [{ ...node, x: anchor.x * scale, y: anchor.y * scale }];
  });
  const grid = new PointGrid(points);
  const maxWidth=Math.max(0,...points.map(point=>point.width)),maxHeight=Math.max(0,...points.map(point=>point.height));
  for(const point of points)if(retained?.has(point.id))selected.add(point.id);
  const ordered = [...points].sort((a, b) => Number(b.priority) - Number(a.priority) || b.radius - a.radius);
  for (const point of ordered) {
    if(selected.has(point.id))continue;
    let clear = true;
    const reachX=(point.width+maxWidth)/2+10,reachY=(point.height+maxHeight)/2+30;
    grid.visit(point.x-reachX,point.y-reachY,point.x+reachX,point.y+reachY,other=>{
      if (other === point || !selected.has(other.id)) return;
      if(Math.abs(other.x-point.x)<(point.width+other.width)/2+10&&Math.abs(other.y-point.y)<(point.height+other.height)/2+30)clear=false;
    });
    if (clear) selected.add(point.id);
  }
  return selected;
}
