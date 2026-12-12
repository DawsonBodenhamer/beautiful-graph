export interface ScreenPoint { x:number; y:number }
export interface TetherGeometry {
  node:ScreenPoint;
  label:ScreenPoint;
  nodeRadius:number;
  pillHalfWidth:number;
  pillHalfHeight:number;
  pillRadius:number;
}

export interface TetherEndpoints { start:ScreenPoint; end:ScreenPoint }

export function roundedRectRayDistance(direction:ScreenPoint,halfWidth:number,halfHeight:number,radius:number):number {
  const length=Math.hypot(direction.x,direction.y)||1,x=Math.abs(direction.x/length),y=Math.abs(direction.y/length),w=Math.max(0,halfWidth),h=Math.max(0,halfHeight),r=Math.max(0,Math.min(radius,w,h));
  if(x>0){const vertical=w/x;if(y*vertical<=h-r+1e-9)return vertical}
  if(y>0){const horizontal=h/y;if(x*horizontal<=w-r+1e-9)return horizontal}
  if(r===0)return Math.min(x>0?w/x:Infinity,y>0?h/y:Infinity);
  const cx=w-r,cy=h-r,dot=x*cx+y*cy,constant=cx*cx+cy*cy-r*r,discriminant=Math.max(0,dot*dot-constant);
  return dot+Math.sqrt(discriminant);
}

export function tetherEndpoints(input:TetherGeometry):TetherEndpoints {
  const dx=input.label.x-input.node.x,dy=input.label.y-input.node.y,distance=Math.hypot(dx,dy)||1,nx=dx/distance,ny=dy/distance;
  const startDistance=Math.max(0,input.nodeRadius),endDistance=roundedRectRayDistance({x:nx,y:ny},input.pillHalfWidth,input.pillHalfHeight,input.pillRadius);
  return{
    start:{x:input.node.x+nx*startDistance,y:input.node.y+ny*startDistance},
    end:{x:input.label.x-nx*endDistance,y:input.label.y-ny*endDistance},
  };
}

export const LABEL_PILL_STROKE_WIDTH = .7;

export function labelTetherWidth(labelSize: number): number {
  return 8 * Math.max(1, labelSize / 1.1);
}

const CLIP_NORMALS = Array.from({length:32}, (_, index) => {
  const angle = index * Math.PI * 2 / 32;
  return {x:Math.cos(angle),y:Math.sin(angle)};
});

function splitPolygon(points: readonly ScreenPoint[], normal: ScreenPoint, limit: number) {
  const inside: ScreenPoint[] = [], outside: ScreenPoint[] = [];
  let previous = points[points.length-1]!;
  let previousSide = previous.x*normal.x + previous.y*normal.y - limit;
  for (const point of points) {
    const side = point.x*normal.x + point.y*normal.y - limit;
    if ((side > 0) !== (previousSide > 0)) {
      const mix = previousSide / (previousSide - side);
      const edge = {x:previous.x+(point.x-previous.x)*mix,y:previous.y+(point.y-previous.y)*mix};
      inside.push(edge);
      outside.push(edge);
    }
    (side > 0 ? outside : inside).push(point);
    previous = point;
    previousSide = side;
  }
  return {inside,outside};
}

/** Extend the stroke into the pill and subtract the pill silhouette from it. */
export function maskedTether(
  input: TetherGeometry, width: number, curve: number, pillBorder: number,
): ScreenPoint[][] {
  const {start,end} = tetherEndpoints(input);
  const dx = input.label.x-input.node.x, dy = input.label.y-input.node.y, distance = Math.hypot(dx,dy);
  if (distance <= input.nodeRadius) return [];
  const nx = dx/distance, ny = dy/distance;
  const mx = (start.x+end.x)/2-ny*curve, my = (start.y+end.y)/2+nx*curve;
  const extension = Math.min(Math.hypot(end.x-input.label.x,end.y-input.label.y),width+pillBorder+2);
  const left: ScreenPoint[] = [], right: ScreenPoint[] = [];
  for (let index=0; index<=6; index++) {
    const t = index/6, u = 1-t;
    const x = u*u*start.x+2*u*t*mx+t*t*end.x, y = u*u*start.y+2*u*t*my+t*t*end.y;
    left.push({x:x-ny*width/2,y:y+nx*width/2});
    right.push({x:x+ny*width/2,y:y-nx*width/2});
  }
  left.push({x:end.x+nx*extension-ny*width/2,y:end.y+ny*extension+nx*width/2});
  right.push({x:end.x+nx*extension+ny*width/2,y:end.y+ny*extension-nx*width/2});
  let remaining = left.concat(right.reverse());
  const visible: ScreenPoint[][] = [];
  const r = Math.min(input.pillRadius,input.pillHalfWidth,input.pillHalfHeight);
  // Tangents enclose the rounded pill, so even the polygon approximation
  // covers its entire translucent interior, including the corners.
  const first = Math.round(Math.atan2(-ny,-nx)*CLIP_NORMALS.length/(2*Math.PI));
  const insidePill = (point: ScreenPoint) => {
    const x = Math.max(0,Math.abs(point.x-input.label.x)-(input.pillHalfWidth-r));
    const y = Math.max(0,Math.abs(point.y-input.label.y)-(input.pillHalfHeight-r));
    return x*x+y*y<=(r+pillBorder)**2+1e-6;
  };
  for (let index=0;index<CLIP_NORMALS.length;index++) {
    const normal=CLIP_NORMALS[(first+index+CLIP_NORMALS.length)%CLIP_NORMALS.length]!;
    const limit = normal.x*input.label.x+normal.y*input.label.y +
      Math.abs(normal.x)*(input.pillHalfWidth-r)+Math.abs(normal.y)*(input.pillHalfHeight-r)+r+pillBorder;
    const {inside,outside} = splitPolygon(remaining,normal,limit);
    if (outside.length>=3) visible.push(outside);
    if (inside.length<3 || inside.every(insidePill)) break;
    remaining = inside;
  }
  return visible;
}
