import {roundedRectRayDistance} from "./tether-geometry.ts";

export interface LabelOffset { x:number; y:number }
export interface LabelMotion { angularVelocity:number;radialVelocity:number }
export interface LabelEnvelope { x:number;y:number;rx:number;ry:number }
export interface LabelAdjustment { offset:LabelOffset; since:number }
export interface LabelPill { width:number; height:number; radius:number }

export function labelPill(text:{width:number;height:number}):LabelPill {
  const width=text.width+12,height=text.height+6;
  return {width,height,radius:Math.min(9,height/2)};
}

export function scaledLabelPill(pill:LabelPill,size:number,reveal:number,envelope:LabelEnvelope):LabelPill&{scale:number} {
  const desired=size*(.72+.28*reveal);
  const scale=desired*labelFitScale(pill.width*desired,pill.height*desired,envelope);
  return {width:pill.width*scale,height:pill.height*scale,radius:pill.radius*scale,scale};
}

export function labelTextOpacity(pillOpacity:number):number {
  if(pillOpacity>=.5)return 1;
  // Match the pill's slope at zero and reach full opacity with zero slope at 50%.
  const t=2*pillOpacity;
  return t*(.5+t*(2-1.5*t));
}

export function labelShadowStyle(intensity:number) {
  const extra=Math.max(0,intensity-1),color=0x000000;
  // Keep a denser area next to each glyph as the outer shadow spreads.
  const stroke=extra>0?{color,alpha:.74*extra,width:2*extra,join:"round" as const}:undefined;
  return {
    dropShadow:{color,alpha:1-Math.pow(.1,intensity),blur:3*Math.min(1,intensity)+1.5*extra,distance:1.5},
    stroke,
  };
}

export function retainLabelAnchor(
  current:LabelOffset|undefined,candidate:LabelOffset,pending:LabelAdjustment|undefined,
  now:number,holdMS:number,deadband:number,tolerance:number,
):{anchor:LabelOffset;pending?:LabelAdjustment}{
  if(!current)return{anchor:candidate};
  if(Math.hypot(candidate.x-current.x,candidate.y-current.y)<=deadband)return{anchor:current};
  if(!pending||Math.hypot(candidate.x-pending.offset.x,candidate.y-pending.offset.y)>tolerance){
    return{anchor:current,pending:{offset:candidate,since:now}};
  }
  if(now-pending.since<holdMS)return{anchor:current,pending};
  return{anchor:candidate};
}

/** Pressure scores are nonnegative; zero is already an optimal direction. */
export function chooseLabelDirection<T extends LabelOffset>(prior:T,candidates:readonly T[],pressure:(direction:T)=>number,hysteresisRatio=1.15,hysteresisMargin=8):T {
  const priorPressure=pressure(prior);if(priorPressure===0)return prior;
  let best=prior,bestPressure=priorPressure;
  for(const candidate of candidates){const score=pressure(candidate);if(score<bestPressure){best=candidate;bestPressure=score;if(score===0)break}}
  return priorPressure<=bestPressure*hysteresisRatio+hysteresisMargin?prior:best;
}

export function graphLabelEnvelope<T extends {x:number;y:number;radius:number;visible?:boolean}>(nodes:Iterable<T>,nodeSize:number,scale:number,offset:LabelOffset,aspect=1,measure=(node:T)=>node.radius*nodeSize):LabelEnvelope {
  const stretch=Math.sqrt(Math.max(1,Math.min(16/9,aspect)));let radius=1;
  for(const node of nodes)if(node.visible!==false&&Number.isFinite(node.x)&&Number.isFinite(node.y))radius=Math.max(radius,Math.hypot(node.x/stretch,node.y*stretch)+Math.max(0,measure(node))*stretch);
  return{x:offset.x,y:offset.y,rx:Math.max(1,radius*stretch*scale),ry:Math.max(1,radius/stretch*scale)};
}

export function labelFitScale(width:number,height:number,envelope:LabelEnvelope):number {
  return Math.min(1,.98/Math.max(.0001,Math.hypot(width/(2*envelope.rx),height/(2*envelope.ry))));
}

export function constrainLabelPosition(position:LabelOffset,width:number,height:number,envelope:LabelEnvelope):LabelOffset {
  const dx=position.x-envelope.x,dy=position.y-envelope.y,hw=width/2,hh=height/2;
  const fits=(t:number)=>Math.hypot((Math.abs(dx*t)+hw)/envelope.rx,(Math.abs(dy*t)+hh)/envelope.ry)<=1;
  if(fits(1))return position;
  let low=0,high=1;for(let i=0;i<16;i++){const mid=(low+high)/2;if(fits(mid))low=mid;else high=mid}
  return{x:envelope.x+dx*low,y:envelope.y+dy*low};
}

function normalized(direction:{x:number;y:number}):{x:number;y:number}{const length=Math.hypot(direction.x,direction.y);return length>.0001?{x:direction.x/length,y:direction.y/length}:{x:0,y:-1}}

export function labelAnchorOffset(direction:{x:number;y:number},nodeRadius:number,pillHalfWidth:number,pillHalfHeight:number,pillRadius:number,gap=12):LabelOffset {
  const unit=normalized(direction),distance=Math.max(0,nodeRadius)+roundedRectRayDistance(unit,pillHalfWidth,pillHalfHeight,pillRadius)+Math.max(0,gap);
  return{x:unit.x*distance,y:unit.y*distance};
}

export function labelScreenPosition(node:{x:number;y:number},nodeRadius:number,pillHalfWidth:number,pillHalfHeight:number,pillRadius:number,offset:LabelOffset):{x:number;y:number} {
  const unit=normalized(offset),minimum=labelAnchorOffset(unit,nodeRadius,pillHalfWidth,pillHalfHeight,pillRadius),distance=Math.max(Math.hypot(offset.x,offset.y),Math.hypot(minimum.x,minimum.y));
  return{x:node.x+unit.x*distance,y:node.y+unit.y*distance};
}

export function limitLabelTether(offset:LabelOffset,nodeRadius:number,pillHalfWidth:number,pillHalfHeight:number,pillRadius:number,maxExtra=28):LabelOffset {
  const length=Math.hypot(offset.x,offset.y),home=labelAnchorOffset(offset,nodeRadius,pillHalfWidth,pillHalfHeight,pillRadius),maximum=Math.hypot(home.x,home.y)+Math.max(0,maxExtra);
  if(length<=maximum)return offset;const ratio=maximum/length;return{x:offset.x*ratio,y:offset.y*ratio};
}

export function resizeLabelOffset(offset:LabelOffset,previous:LabelPill,next:LabelPill):LabelOffset {
  const unit=normalized(offset);
  const edge=(pill:LabelPill)=>roundedRectRayDistance(unit,pill.width/2,pill.height/2,pill.radius);
  const distance=Math.max(0,Math.hypot(offset.x,offset.y)+edge(next)-edge(previous));
  return {x:unit.x*distance,y:unit.y*distance};
}

export function interpolateLabelOffset(current:LabelOffset,target:LabelOffset,deltaMS:number,timeConstant=180,maxPixelsPerSecond=420,motion?:LabelMotion):LabelOffset {
  const dt=Math.max(0,deltaMS)/1000,blend=1-Math.exp(-Math.max(0,deltaMS)/Math.max(1,timeConstant)),from=normalized(current),to=normalized(target),fromAngle=Math.atan2(from.y,from.x),toAngle=fromAngle+Math.atan2(Math.sin(Math.atan2(to.y,to.x)-fromAngle),Math.cos(Math.atan2(to.y,to.x)-fromAngle)),fromRadius=Math.hypot(current.x,current.y),toRadius=Math.hypot(target.x,target.y);
  let angle=fromAngle+(toAngle-fromAngle)*blend,radius=fromRadius+(toRadius-fromRadius)*blend;
  if(motion){
    // Preserve velocity across target changes with an analytic critically damped spring.
    const omega=2000/Math.max(1,timeConstant),decay=Math.exp(-omega*dt),angleDelta=fromAngle-toAngle,radialDelta=fromRadius-toRadius,angleStep=(motion.angularVelocity+omega*angleDelta)*dt,radialStep=(motion.radialVelocity+omega*radialDelta)*dt;
    angle=toAngle+(angleDelta+angleStep)*decay;radius=Math.max(0,toRadius+(radialDelta+radialStep)*decay);
    motion.angularVelocity=(motion.angularVelocity-omega*angleStep)*decay;motion.radialVelocity=(motion.radialVelocity-omega*radialStep)*decay;
  }
  const proposed={x:Math.cos(angle)*radius,y:Math.sin(angle)*radius},distance=Math.hypot(proposed.x-current.x,proposed.y-current.y),limit=Math.max(0,maxPixelsPerSecond)*dt;if(distance<=limit||distance<=.0001)return proposed;const ratio=limit/distance;if(motion){motion.angularVelocity*=ratio;motion.radialVelocity*=ratio}return{x:current.x+(proposed.x-current.x)*ratio,y:current.y+(proposed.y-current.y)*ratio};
}

export function interpolateLabelReveal(current:number,target:number,deltaMS:number,timeConstant=150):number {const clampedTarget=Math.max(0,Math.min(1,target)),blend=1-Math.exp(-Math.max(0,deltaMS)/Math.max(1,timeConstant)),next=current+(clampedTarget-current)*blend;return Math.abs(next-clampedTarget)<.002?clampedTarget:next}
