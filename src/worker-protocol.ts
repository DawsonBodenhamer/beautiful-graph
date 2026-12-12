import type {WorkerPhysicsSample} from "./physics-diagnostics.ts";
import type {GraphEdge,GraphForces} from "./types.ts";
import type { SearchSpawn } from "./search-return.ts";
import type {SearchForces} from "./simulation-contract.ts";

export const WORKER_PROTOCOL_VERSION=2 as const;
export const ALPHA_INITIAL=1;
export const ALPHA_TARGET_REST=.3;
export const ALPHA_MIN=.001;
export const NORMAL_COOLING_TICKS=300;
export const STARTUP_COOLING_TICKS=780;
export const TOPOLOGY_COOLING_TICKS=600;
export const TOPOLOGY_WARMUP_TICKS=180;
export const alphaDecayForTicks=(ticks:number)=>1-Math.pow(ALPHA_MIN,1/ticks);
export const ALPHA_DECAY=alphaDecayForTicks(NORMAL_COOLING_TICKS);
export const AUTOMATIC_WAKE_ALPHA=.3;
export const DRAG_ALPHA_TARGET=.3;
export const WORKER_TICK_INTERVAL_MS=1000/60;
export const VELOCITY_RETENTION=.6;

export type WorkerNode={id:string;preserve:boolean;x?:number;y?:number;degree:number;radius:number;vx?:number;vy?:number;fx?:number|null;fy?:number|null};
export type WorkerInitMessage={type:"init";version:typeof WORKER_PROTOCOL_VERSION;revision:number;nodes:WorkerNode[];edges:GraphEdge[];forces:GraphForces;heat?:number;coolingTicks?:number;overviewScale?:number};
export type WorkerTopologyMessage={type:"topology";version:typeof WORKER_PROTOCOL_VERSION;revision:number;nodes:WorkerNode[];edges:GraphEdge[];heat?:number;coolingTicks?:number;warmupTicks?:number;arrivals?:SearchSpawn[];overviewScale?:number};
export type WorkerForcesMessage={type:"forces";version:typeof WORKER_PROTOCOL_VERSION;forces:GraphForces;heat?:number};
export type WorkerWeightMessage={type:"weights";version:typeof WORKER_PROTOCOL_VERSION;weights:Array<{id:string;degree:number;radius:number}>;heat?:number};
export type WorkerDragMessage={type:"dragStart"|"dragMove";version:typeof WORKER_PROTOCOL_VERSION;id:string;x:number;y:number};
export type WorkerDragEndMessage={type:"dragEnd";version:typeof WORKER_PROTOCOL_VERSION;id:string};
export type WorkerDisposeMessage={type:"dispose";version:typeof WORKER_PROTOCOL_VERSION};
export type WorkerActivityMessage={type:"activity";version:typeof WORKER_PROTOCOL_VERSION;active:boolean};
export type WorkerSearchForcesMessage={type:"search-forces";version:typeof WORKER_PROTOCOL_VERSION;search?:SearchForces;queryActive?:boolean;reassessMotion?:boolean};
export type WorkerMotionMessage={type:"persistent-motion";version:typeof WORKER_PROTOCOL_VERSION;active:boolean; force?:number; queryActive?:boolean};
export type GraphWorkerRequest=WorkerMotionMessage|WorkerInitMessage|WorkerTopologyMessage|WorkerForcesMessage|WorkerWeightMessage|WorkerDragMessage|WorkerDragEndMessage|WorkerDisposeMessage|WorkerActivityMessage|WorkerSearchForcesMessage;

export type WorkerCoordinateKind="coordinates"|"sleep";
export type WorkerRuntimeMetrics={tickMs:number;nodes:number;links:number;heapBytes:number;windActive?:boolean;physicsSample?:WorkerPhysicsSample};
export type WorkerSharedCoordinatesMessage<Kind extends WorkerCoordinateKind=WorkerCoordinateKind>={type:Kind;version:typeof WORKER_PROTOCOL_VERSION;revision:number;transport:"shared";publication:number;count:number;ids?:string[];radii?:Float32Array;buffer?:SharedArrayBuffer;alpha:number;metrics:WorkerRuntimeMetrics};
export type WorkerTransferCoordinatesMessage<Kind extends WorkerCoordinateKind=WorkerCoordinateKind>={type:Kind;version:typeof WORKER_PROTOCOL_VERSION;revision:number;transport:"transfer";ids:string[];coords:Float32Array;radii?:Float32Array;alpha:number;metrics:WorkerRuntimeMetrics};
export type WorkerCoordinateMessage=(WorkerSharedCoordinatesMessage|WorkerTransferCoordinatesMessage)&{settled?:boolean};
export type WorkerCoordinatesMessage=WorkerSharedCoordinatesMessage<"coordinates">|WorkerTransferCoordinatesMessage<"coordinates">;
export type WorkerSleepMessage=WorkerSharedCoordinatesMessage<"sleep">|WorkerTransferCoordinatesMessage<"sleep">;
export type WorkerReadyMessage={type:"ready";version:typeof WORKER_PROTOCOL_VERSION;revision:number;engine:"wasm"|"javascript"};
export type WorkerFailureMessage={type:"failure";version:typeof WORKER_PROTOCOL_VERSION;message:string};
export type GraphWorkerResponse=((WorkerCoordinatesMessage|WorkerSleepMessage)&{settled?:boolean})|WorkerReadyMessage|WorkerFailureMessage;

export function isGraphWorkerRequest(value:unknown):value is GraphWorkerRequest{
  return !!value&&typeof value==="object"&&(value as {version?:unknown}).version===WORKER_PROTOCOL_VERSION&&typeof (value as {type?:unknown}).type==="string";
}
