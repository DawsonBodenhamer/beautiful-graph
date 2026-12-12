import type { CameraTransform, CameraViewport } from "./camera.ts";
import type { WorkerNode } from "./worker-protocol.ts";
import type { GraphPoint } from "./types.ts";

export interface SearchSpawn { id: string; x: number; y: number; delay: number }
const FRAME_MS = 1000 / 60;
const WINDOW_MS = 500;
const COHORTS = 6;

export function searchFamilyCenters(nodes:readonly {id:string;family:string}[],overview:ReadonlyMap<string,GraphPoint>):Map<string,GraphPoint> {
  const totals=new Map<string,GraphPoint&{count:number}>();
  for(const node of nodes){
    const point=overview.get(node.id);
    if(!point)continue;
    const total=totals.get(node.family)??{x:0,y:0,count:0};
    total.x+=point.x;total.y+=point.y;total.count++;
    totals.set(node.family,total);
  }
  return new Map([...totals].map(([family,{x,y,count}])=>[family,{x:x/count,y:y/count}]));
}

export function searchArrival(
  id: string, index: number, camera: CameraTransform, viewport: CameraViewport, radius: number, familyCenter?:GraphPoint,
): SearchSpawn {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619) >>> 0;
  const across = .06 + .88 * (hash & 0xffff) / 65535;
  const pad = Math.max(72, radius * camera.scale + 20) + (hash >>> 16) % 48;
  const delay = hash % (COHORTS + 1) * WINDOW_MS / COHORTS;
  const halfWidth=viewport.width/2,halfHeight=viewport.height/2;
  if(familyCenter){
    const dx=familyCenter.x*camera.scale+camera.x-halfWidth,dy=familyCenter.y*camera.scale+camera.y-halfHeight;
    if(Math.hypot(dx/halfWidth,dy/halfHeight)>.12){
      const angle=Math.atan2(dy,dx)+(across-.5)*.8;
      const ux=Math.cos(angle),uy=Math.sin(angle);
      const distance=Math.min((halfWidth+pad)/Math.abs(ux),(halfHeight+pad)/Math.abs(uy));
      return {id,x:(halfWidth+ux*distance-camera.x)/camera.scale,y:(halfHeight+uy*distance-camera.y)/camera.scale,delay};
    }
  }
  const side = index % 4;
  const sx = side === 0 ? -pad : side === 2 ? viewport.width + pad : across * viewport.width;
  const sy = side === 1 ? -pad : side === 3 ? viewport.height + pad : across * viewport.height;
  return { id, x: (sx - camera.x) / camera.scale, y: (sy - camera.y) / camera.scale, delay };
}

export class SearchRespawn {
  readonly initial: WorkerNode[];
  readonly pending = new Map<string, WorkerNode>();
  readonly centerWeights = new Map<string, number>();
  private cohorts = new Map<number, string[]>();
  private births = new Map<string, number>();
  private elapsed = 0;

  constructor(nodes: WorkerNode[], spawns: readonly SearchSpawn[]) {
    const byId = new Map(spawns.map(spawn => [spawn.id, spawn]));
    this.initial = nodes.filter(node => {
      const spawn = byId.get(node.id);
      if (!spawn) return true;
      this.pending.set(node.id, { ...node, preserve:false, x:spawn.x, y:spawn.y, vx:0, vy:0 });
      const cohort = this.cohorts.get(spawn.delay) ?? [];
      cohort.push(node.id);
      this.cohorts.set(spawn.delay, cohort);
      return false;
    });
  }

  advance(deltaMS = FRAME_MS): WorkerNode[] {
    const elapsed = this.elapsed;
    this.elapsed += deltaMS;
    const arrivals: WorkerNode[] = [];
    for (const [delay, ids] of this.cohorts) {
      if (delay > elapsed) continue;
      this.cohorts.delete(delay);
      for (const id of ids) {
        const node = this.pending.get(id);
        if (!node) continue;
        this.pending.delete(id);
        this.births.set(id, elapsed);
        arrivals.push(node);
      }
    }
    for (const [id, start] of this.births) {
      const age = (elapsed - start) / WINDOW_MS;
      if (age >= 1) {
        this.centerWeights.delete(id);
        this.births.delete(id);
      } else this.centerWeights.set(id, age * age * (3 - 2 * age));
    }
    return arrivals;
  }

  get active(): boolean {
    return this.pending.size > 0 || this.births.size > 0;
  }
}
