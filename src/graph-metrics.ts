import { viewportCenter, type CameraViewport } from "./camera.ts";

export function nodeConnectionSize(importance:number,category:string):{radius:number;hub:boolean} {
  const hub=importance>=12;
  const radius=Math.min(24,3.5+Math.log2(importance+1)*2.2)*(hub?1.5:category==="Other"?.55:1);
  return {radius,hub};
}

export function searchNodeSizeMultiplier(visiblePeak:number,overviewPeak:number):number {
  return visiblePeak>0?Math.max(1,overviewPeak/visiblePeak):1;
}

export function sparseSearchRadiusLift(visible:number,eligible:number):number {
  if(visible<=0||visible>=eligible)return 0;
  const retainedFraction=visible/eligible;
  // Fewer visible bodies leave more room for the smaller ones. Fade the
  // adjustment to zero when a query keeps almost the whole graph.
  return .56*(1-retainedFraction**2)/(1+(visible/220)**1.5);
}

export interface ResultRadiusRange { min:number; max:number; density:number }

export function worldNodeRadius(radius:number,nodeSize:number,minimum:number,context:boolean,range?:ResultRadiusRange):number {
  if(context)return Math.max(minimum*.7,Math.min(radius*.55,minimum*1.6))*nodeSize;
  if(!range||range.density<=0)return radius*nodeSize;
  const maximum=range.max*(1+.15*range.density);
  if(range.max<=range.min)return maximum*nodeSize;
  const floor=Math.min(maximum-(range.max-range.min)*.20*range.density,range.min*(1+2*range.density));
  const rank=Math.max(0,Math.min(1,(radius-range.min)/(range.max-range.min)));
  return (floor+rank*(maximum-floor))*nodeSize;
}

export function responsiveLogicalScale(viewport: CameraViewport): number {
  const { width, height } = viewportCenter(viewport);
  const extent = Math.min(width / 1600, height / 880);
  // The existing fitted HD range stays neutral. Outside it, soften the change already supplied by camera fit.
  const relative = extent < .85 ? extent / .85 : Math.max(1, extent / 1.15);
  return Math.max(.8, Math.min(1.28, Math.pow(relative, -.25)));
}

export function graphRasterResolution(devicePixelRatio: number, viewport?: Pick<CameraViewport,"width"|"height">): { canvas: number; text: number } {
  const ratio = Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1);
  const area = viewport ? Math.max(1,viewport.width*viewport.height) : 0;
  const budget = area ? Math.max(1,Math.floor(Math.sqrt(5500000/area)*8)/8) : ratio;
  return { canvas: Math.min(2.5,budget,ratio), text: Math.min(4, ratio * 2) };
}
