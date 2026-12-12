import type { RimWind, SimulationNode } from "./simulation-contract.ts";

const REFIT_INTERVAL_TICKS = 60;
const RIM_SPEED_PX_PER_SECOND = 4.55;
const SECTOR_RADIANS_PER_TICK = 2 * Math.PI / (60 * 47);

type RotationDirection = 1 | -1;
type RotationDecision = { direction: RotationDirection; observed: boolean };
const ROTATION_SAMPLE_TICKS = 6;
const ROTATION_CONFIRMATIONS = 3;
const ROTATION_GRACE_TICKS = 60;
const PROBE_REPEAT_TICKS = 3000;
const MIN_WIND_STRENGTH = .005;

function easeWind(strength:number):number {
  const t=Math.abs(strength);
  return Math.sign(strength)*t*t*(3-2*t);
}

function sampleRotation(nodes: readonly SimulationNode[], scale: number): {direction?:RotationDirection;speed:number} {
  let x=0,y=0,vx=0,vy=0,count=0;
  for(const node of nodes){
    if(node.fx!==null||node.fy!==null)continue;
    x+=node.x;y+=node.y;vx+=node.vx;vy+=node.vy;count++;
  }
  if(count<2)return {speed:0};
  x/=count;y/=count;vx/=count;vy/=count;
  let net=0,tangential=0,total=0,measured=0,positive=0,negative=0;
  for(const node of nodes){
    if(node.fx!==null||node.fy!==null)continue;
    const dx=node.x-x,dy=node.y-y,radius=Math.hypot(dx,dy);
    if(radius*scale<3)continue;
    const relativeX=node.vx-vx,relativeY=node.vy-vy;
    const tangent=(dx*relativeY-dy*relativeX)/radius;
    net+=tangent;
    tangential+=Math.abs(tangent);
    total+=Math.hypot(relativeX,relativeY);
    if(tangent*scale>.001)positive++;
    if(tangent*scale<-.001)negative++;
    measured++;
  }
  // Mean velocity removes translation. Require coherent tangential motion,
  // so inward expansion or a pair of opposing swirls cannot pick a direction.
  const support=net>0?positive:negative;
  const speed=net*scale*60/Math.max(1,measured);
  if(support<Math.max(2,measured*.28) || Math.abs(net)*scale<.002*measured ||
    Math.abs(net)<.35*tangential || Math.abs(net)<.12*total)return {speed};
  // Screen-space Y increases downward, so positive angular motion is clockwise.
  return {speed,direction:net>0?1:-1};
}

type Rim = Omit<RimWind, "impulse" | "phaseX" | "phaseY">;

function fitRim(nodes: readonly SimulationNode[]): Rim {
  const xs = nodes.map(node => node.x).sort((a, b) => a - b);
  const ys = nodes.map(node => node.y).sort((a, b) => a - b);
  const trim = Math.floor(nodes.length * .025);
  const at = (values: number[], index: number) => values[index] ?? 0;
  const lowX = at(xs, trim), highX = at(xs, nodes.length - 1 - trim);
  const lowY = at(ys, trim), highY = at(ys, nodes.length - 1 - trim);
  return {
    centerX: (lowX + highX) / 2,
    centerY: (lowY + highY) / 2,
    inverseRadiusX: 1 / Math.max(50, (highX - lowX) / 2),
    inverseRadiusY: 1 / Math.max(50, (highY - lowY) / 2),
  };
}

export class PersistentMotion {
  private rim?: Rim;
  private ticksUntilRefit = 0;
  private strength = 0;
  private phase = 0;
  private overviewScale = .13;
  private direction: RotationDirection = 1;
  private checkTicks=0;
  private opposingSamples=0;
  private stillSamples=0;
  private assistance=1;
  private targetAssistance=1;
  private measuredSpeed?:number;
  private assistCooldown=0;
  private recoverWind=false;
  private recovery=0;

  motionState(){return {rimRotationPxPerSecond:this.measuredSpeed,driftAssistance:this.assistance,driftDirection:this.direction,
    driftRecovery:this.recovery}}
  get testingUnforcedRotation():boolean {return !!this.observation?.probe;}
  private observation?: { ticks: number; grace: number; consecutive: number; candidate?: RotationDirection; lastNaturalDirection?: RotationDirection; probe?: boolean };

  observeNewDirection(fresh = false): void {
    if(fresh){this.direction=1;this.strength=0;this.recovery=0;}
    this.observation={ticks:0,grace:0,consecutive:0};
    this.checkTicks=this.opposingSamples=this.stillSamples=0;
    this.assistCooldown=0;
    this.assistance=this.targetAssistance=1;
    this.recoverWind=false;
    this.measuredSpeed=undefined;
  }

  observe(nodes: readonly SimulationNode[], driftReady: boolean, activeWind=false, force=1): RotationDecision | undefined {
    const state=this.observation;
    if(!state){
      if(!activeWind||!driftReady||force<=0){
        this.checkTicks=this.opposingSamples=this.stillSamples=0;
        return;
      }
      if(++this.checkTicks%60!==0)return;
      const {direction,speed}=sampleRotation(nodes,this.overviewScale);
      this.measuredSpeed=speed;
      this.opposingSamples=direction===-this.direction?this.opposingSamples+1:0;
      if(direction!==undefined&&this.opposingSamples>=5){
        this.direction=direction;
        this.opposingSamples=this.stillSamples=0;
        this.targetAssistance=1;
        this.recoverWind=false;
        return {direction,observed:true};
      }
      const stalled=Math.abs(speed)<Math.min(.65,force*.23);
      this.stillSamples=stalled?this.stillSamples+1:Math.max(0,this.stillSamples-1);
      if(this.assistCooldown>0)this.assistCooldown-=60;
      if(this.stillSamples>=5&&this.assistCooldown<=0){
        // A near-zero net rotation can mean that the wind is cancelling
        // the natural turn. Ease it away and sample the simulation on its own.
        this.observation={ticks:0,grace:0,consecutive:0,probe:true};
        this.stillSamples=this.opposingSamples=0;
      }else if(this.stillSamples===0&&Math.abs(speed)>force*.35)this.targetAssistance=1;
      return;
    }
    if(state.probe&&Math.abs(easeWind(this.strength))>=MIN_WIND_STRENGTH)return;
    if (++state.ticks % ROTATION_SAMPLE_TICKS === 0) {
      const {direction:candidate,speed}=sampleRotation(nodes,this.overviewScale);
      this.measuredSpeed=speed;
      state.consecutive=candidate===undefined?0:state.candidate===candidate?state.consecutive+1:1;
      state.candidate=candidate;
      if(candidate!==undefined&&state.consecutive>=ROTATION_CONFIRMATIONS)state.lastNaturalDirection=candidate;
    }
    const confirmed=state.candidate!==undefined&&state.consecutive>=ROTATION_CONFIRMATIONS;
    if(driftReady&&(confirmed||++state.grace>=ROTATION_GRACE_TICKS)){
      this.observation=undefined;
      const direction=state.lastNaturalDirection;
      if(direction!==undefined)this.direction=direction;
      this.targetAssistance=1;
      if(state.probe){
        this.recoverWind=direction===undefined;
        if(direction===undefined)this.targetAssistance=Math.min(1.8,Math.max(1,9/force));
        this.assistCooldown=PROBE_REPEAT_TICKS;
      }
      return {direction:this.direction,observed:direction!==undefined};
    }
    return undefined;
  }

  resetLayout(scale?: number): void {
    if (scale && Number.isFinite(scale)) this.overviewScale = Math.max(.06, Math.min(5, scale));
    this.rim = undefined;
    this.ticksUntilRefit = 0;
  }

  step(nodes: readonly SimulationNode[], active: boolean, search: boolean, multiplier = 1): RimWind | undefined {
    if (search || nodes.length < 2 || multiplier === 0) {
      this.strength = 0;
      return;
    }
    const target = active && !this.observation ? this.direction : 0;
    this.strength += (target-this.strength) * (target === 0 ? .045 : .018);
    this.assistance+=(this.targetAssistance-this.assistance)*.012;
    this.recovery+=((this.recoverWind?1:0)-this.recovery)*.008;
    const easedStrength=easeWind(this.strength);
    if(Math.abs(easedStrength)<MIN_WIND_STRENGTH)return;

    if (!this.rim || --this.ticksUntilRefit <= 0) {
      const next = fitRim(nodes);
      const current = this.rim;
      this.rim = current ? {
        centerX: current.centerX + (next.centerX - current.centerX) * .22,
        centerY: current.centerY + (next.centerY - current.centerY) * .22,
        inverseRadiusX: current.inverseRadiusX + (next.inverseRadiusX - current.inverseRadiusX) * .22,
        inverseRadiusY: current.inverseRadiusY + (next.inverseRadiusY - current.inverseRadiusY) * .22,
      } : next;
      this.ticksUntilRefit = REFIT_INTERVAL_TICKS;
    }

    // When a constant push has been absorbed by the springs, move the push
    // through a wider part of the rim so neighboring clusters can carry it.
    // The inner core stays outside the current, and the solvers still own contact.
    this.phase=(this.phase+Math.sign(this.strength)*SECTOR_RADIANS_PER_TICK*(1+2*this.recovery))%(2*Math.PI);
    const reach=1+.29*this.recovery;
    const contrast=.22+.65*this.recovery;
    const pulse=1+.3*this.recovery*Math.sin(this.phase*2+.5);
    const impulse=Math.min(9,multiplier*this.assistance)*easedStrength*RIM_SPEED_PX_PER_SECOND*pulse/(90*this.overviewScale);
    return {...this.rim,inverseRadiusX:this.rim.inverseRadiusX*reach,inverseRadiusY:this.rim.inverseRadiusY*reach,impulse,
      phaseX:contrast*Math.cos(this.phase),phaseY:contrast*Math.sin(this.phase)};
  }
}
