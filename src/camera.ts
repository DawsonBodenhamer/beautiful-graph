export interface CameraViewport { width:number; height:number; insetTop?:number; insetRight?:number; insetBottom?:number; insetLeft?:number }
export interface CameraTransform { scale:number; x:number; y:number }
export interface GraphBounds { minX:number; maxX:number; minY:number; maxY:number }

export const RECENTER_DURATION_MS = 700;
const PAN_GLIDE_MS = 430;

export function panGlide(camera:CameraTransform,vx:number,vy:number):{target:CameraTransform;duration:number} {
  const speed=Math.hypot(vx,vy);
  const reach=Math.min(PAN_GLIDE_MS/3,108/Math.max(.01,speed));
  return {target:{scale:camera.scale,x:camera.x+vx*reach,y:camera.y+vy*reach},duration:PAN_GLIDE_MS};
}

export function cameraTransitionProgress(progress:number,mode:"pan"|"recenter"):number {
  const t=Math.max(0,Math.min(1,progress));
  return mode==="pan"?1-(1-t)**3:t**3*(10+t*(-15+6*t));
}

export function stepCamera(current: CameraTransform, goal: CameraTransform, deltaMS: number, responseMS = 170): CameraTransform {
  const dx = goal.x - current.x, dy = goal.y - current.y;
  const blend = 1 - Math.exp(-deltaMS / responseMS);
  const distance = Math.hypot(dx, dy);
  const pan = distance>0?Math.min(blend,deltaMS*1.75/distance):blend;
  const scaleDelta = Math.log(goal.scale / current.scale);
  const zoom = scaleDelta!==0?Math.min(blend,deltaMS*.0025/Math.abs(scaleDelta)):blend;
  return { x: current.x + dx * pan, y: current.y + dy * pan, scale: current.scale * Math.exp(scaleDelta * zoom) };
}

export function cameraScreenDelta(from:CameraTransform,to:CameraTransform,viewport:CameraViewport):number {
  const center=viewportCenter(viewport),ratio=to.scale/from.scale;
  const pan=Math.hypot(to.x-center.x-(from.x-center.x)*ratio,to.y-center.y-(from.y-center.y)*ratio);
  return pan+Math.abs(ratio-1)*Math.hypot(center.width,center.height)/2;
}

export function medianCameraTarget(a:CameraTransform,b:CameraTransform,c:CameraTransform):CameraTransform {
  const median=(first:number,second:number,third:number)=>Math.max(Math.min(first,second),Math.min(Math.max(first,second),third));
  return {x:median(a.x,b.x,c.x),y:median(a.y,b.y,c.y),scale:median(a.scale,b.scale,c.scale)};
}

export function radiusAwareBounds(nodes:ReadonlyArray<{x:number;y:number;radius:number}>):GraphBounds|undefined{
  const finite=nodes.filter(node=>Number.isFinite(node.x)&&Number.isFinite(node.y)&&Number.isFinite(node.radius));if(!finite.length)return;
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(const node of finite){const radius=Math.max(0,node.radius);minX=Math.min(minX,node.x-radius);maxX=Math.max(maxX,node.x+radius);minY=Math.min(minY,node.y-radius);maxY=Math.max(maxY,node.y+radius)}
  return{minX,maxX,minY,maxY};
}
export interface ResponsiveCameraState { centerX:number; centerY:number; zoomRatio:number }

export function viewportCenter(viewport:CameraViewport):{x:number;y:number;width:number;height:number} {
  const left=Math.max(0,viewport.insetLeft??0),right=Math.max(0,viewport.insetRight??0),top=Math.max(0,viewport.insetTop??0),bottom=Math.max(0,viewport.insetBottom??0);
  const width=Math.max(1,viewport.width-left-right),height=Math.max(1,viewport.height-top-bottom);
  return{x:left+width/2,y:top+height/2,width,height};
}

// Very large vaults can occupy more than 16,000 world units in a compact pane.
export const MIN_GRAPH_SCALE=.005;

export function fitCamera(bounds:GraphBounds,viewport:CameraViewport,padding=.06,multiplier=1):CameraTransform {
  const usable=viewportCenter(viewport);
  const width=Math.max(100,bounds.maxX-bounds.minX),height=Math.max(100,bounds.maxY-bounds.minY);
  const availableWidth=Math.max(1,usable.width*(1-padding*2)),availableHeight=Math.max(1,usable.height*(1-padding*2));
  const fittedScale=Math.min(1.25,availableWidth/width,availableHeight/height),scale=Math.max(MIN_GRAPH_SCALE,Math.min(5,fittedScale*Math.max(.01,multiplier)));
  return{scale,x:usable.x-(bounds.minX+bounds.maxX)/2*scale,y:usable.y-(bounds.minY+bounds.maxY)/2*scale};
}

export function fitOverviewCamera(bounds: GraphBounds, viewport: CameraViewport, multiplier: number): CameraTransform {
  const fitted = fitCamera(bounds, viewport, .06, multiplier);
  const safe = fitCamera(bounds, viewport, .033);
  return fitted.scale > safe.scale ? safe : fitted;
}

export function captureResponsiveCamera(camera:CameraTransform,viewport:CameraViewport,bounds:GraphBounds):ResponsiveCameraState {
  const fitted=fitCamera(bounds,viewport),usable=viewportCenter(viewport);
  return{centerX:(usable.x-camera.x)/camera.scale,centerY:(usable.y-camera.y)/camera.scale,zoomRatio:camera.scale/Math.max(.0001,fitted.scale)};
}

export function restoreResponsiveCamera(state:ResponsiveCameraState,viewport:CameraViewport,bounds:GraphBounds):CameraTransform {
  const scale=Math.max(MIN_GRAPH_SCALE,Math.min(5,fitCamera(bounds,viewport).scale*state.zoomRatio)),usable=viewportCenter(viewport);
  return{scale,x:usable.x-state.centerX*scale,y:usable.y-state.centerY*scale};
}
