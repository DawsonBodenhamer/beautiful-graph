import { viewportCenter, type CameraViewport } from "./camera.ts";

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
