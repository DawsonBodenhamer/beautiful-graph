import { fitOverviewCamera, viewportCenter, type CameraViewport, type GraphBounds } from "./camera.ts";
import type { SearchForces } from "./simulation-contract.ts";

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
