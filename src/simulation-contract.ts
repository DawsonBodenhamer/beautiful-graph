import { DEFAULT_FORCES, MAX_HORIZONTAL_STRETCH } from "./defaults.ts";
import type {GraphEdge,GraphForces} from "./types.ts";
import type {WorkerNode} from "./worker-protocol.ts";

export const WASM_ABI_VERSION=7;
export const REPULSION_MIN_DISTANCE=30;
export const BARNES_HUT_THETA=.9;

export type EngineKind="wasm"|"javascript";
export type SimulationForces={center:number;charge:number;link:number;distance:number;aspect:number};
export interface SearchForces {
  populationRatio: number;
  density: number;
  centerX: number;
  centerY: number;
  radiusX: number;
  radiusY: number;
}
export type SimulationNode={id:string;x:number;y:number;degree:number;radius:number;vx:number;vy:number;fx:number|null;fy:number|null};
export type SimulationMemory={nodes:number;links:number;heapBytes:number};

export interface RimWind {
  centerX: number;
  centerY: number;
  inverseRadiusX: number;
  inverseRadiusY: number;
  impulse: number;
  phaseX?: number;
  phaseY?: number;
}
export interface ContactPairSample {
  a:number;
  b:number;
  x:number;
  y:number;
  radiusA:number;
  radiusB:number;
  corrections:number;
  correction:number;
  before:number;
  after:number;
}

export interface ContactDiagnostics {
  passes:number;
  corrections:number;
  limitedPairs:number;
  deepestPaintedOverlap:number;
  largestCorrection:number;
  remainingPaintedPairs?:number;
  deepestRemainingPaintedOverlap?:number;
  hotContacts?:ContactPairSample[];
  siblingLinks?:number;
  siblingLinksInCushion?:number;
}

export interface SimulationControls {
  contactDiagnostics?:ContactDiagnostics;
  centerWeights?: ReadonlyMap<string, number>;
  wind?: RimWind;
}

export interface SimulationEngine {
  readonly kind:EngineKind;
  reconcile(nodes:WorkerNode[],edges:GraphEdge[]):void;
  updateForces(forces:GraphForces):void;
  updateWeights(weights:Array<{id:string;degree:number;radius:number}>):void;
  setContactMargin(margin: number): void;
  setPin(id:string,x:number|null,y:number|null):void;
  tick(alpha:number,search?:SearchForces,controls?:SimulationControls):void;
  snapshot():readonly SimulationNode[];
  memoryUsage():SimulationMemory;
  dispose():void;
}

export function searchAdjustedForces(base:SimulationForces, search:SearchForces):SimulationForces {
  // Fewer notes contribute less repulsion. Scale the charge while retaining the user's link and center settings.
  return {
    ...base,
    charge:base.charge*(1+.94*(search.populationRatio-1)),
    center:base.center*(1-.18*search.density),
    distance:base.distance*(1+.22*search.density),
  };
}

export function applySearchBoundary(nodes:readonly SimulationNode[], search:SearchForces, forces:SimulationForces, alpha:number):void {
  const centerX=search.centerX*forces.center/forces.aspect;
  const centerY=search.centerY*forces.center*forces.aspect;
  for(const node of nodes){
    const dx=node.x-search.centerX,dy=node.y-search.centerY;
    const extent=Math.hypot(dx/search.radiusX,dy/search.radiusY);
    const pressure=Math.min(.18,.14*Math.max(0,extent-.72)**2)*search.density;
    if(node.fx===null)node.vx+=(centerX-dx*pressure)*alpha;
    if(node.fy===null)node.vy+=(centerY-dy*pressure)*alpha;
  }
}

export function curvedForce(value:number,floor=.01):number{
  const slider=Math.max(0,Math.min(1,Number.isFinite(value)?value:0));
  return(Math.pow(floor,1-slider)-floor)/(1-floor);
}

export function toSimulationForces(forces:GraphForces):SimulationForces{
  if(![forces.center,forces.repel,forces.link,forces.distance].every(Number.isFinite))throw new Error("Simulation forces must be finite.");
  const repel=Math.max(0,forces.repel);
  return{
    center:curvedForce(forces.center),
    aspect:Math.sqrt(Math.max(1,Math.min(MAX_HORIZONTAL_STRETCH,Number.isFinite(forces.aspect)?forces.aspect!:DEFAULT_FORCES.aspect!))),
    charge:-Math.max(1,repel*repel*repel),
    link:curvedForce(forces.link),
    distance:Math.max(30,Math.min(500,Number.isFinite(forces.distance)?forces.distance:250)),
  };
}
