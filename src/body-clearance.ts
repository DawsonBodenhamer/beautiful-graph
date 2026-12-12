import { ContactSampler } from "./contact-diagnostics.ts";
import { paintedNodeRadius } from "./node-hit-area.ts";
import type { ContactDiagnostics, SimulationNode } from "./simulation-contract.ts";

const CONTACT_PASSES = 10;
const MIN_CUSHION = 6;
export const DEFAULT_BODY_MARGIN = 2.25;
const OVERVIEW_GAP_PX = 2.5;
const MAX_BODY_MARGIN = 19;
const NEIGHBOR_BUFFER = 24;
const CLUSTER_CLEARANCE_FLOOR = 60;
const SPACING_COMPLIANCE = .16;
const MAX_SPACING_STEP = 3;
const MIN_CORRECTION = .025;

type Contact = {
  node: SimulationNode;
  index: number;
  x: number;
  y: number;
  radius: number;
  preferredRadius: number;
  mass: number;
  remaining: number;
  limit: number;
  pinned: boolean;
  spacingX: number;
  spacingY: number;
};

export function contactMarginForOverview(scale: number): number {
  return Math.max(DEFAULT_BODY_MARGIN, Math.min(MAX_BODY_MARGIN, OVERVIEW_GAP_PX / (2 * scale)));
}

export function bodyContactRadius(radius: number, margin = DEFAULT_BODY_MARGIN): number {
  const painted = paintedNodeRadius(radius);
  return painted + Math.max(MIN_CUSHION, painted * .065, margin);
}

export function resolveBodyContacts(nodes: readonly SimulationNode[], diagnostics?: ContactDiagnostics, margin = DEFAULT_BODY_MARGIN): void {
  if (nodes.length < 2) return;
  const sampler=diagnostics&&new ContactSampler(nodes);
  const contacts = nodes.map((node, index): Contact => {
    const radius=paintedNodeRadius(node.radius)+margin;
    const preferredRadius=Math.max(bodyContactRadius(node.radius,margin),node.radius,CLUSTER_CLEARANCE_FLOOR);
    const pinned = node.fx !== null || node.fy !== null;
    const limit=pinned ? 0 : Math.max(2, preferredRadius * .33);
    return { node, index, x: node.x, y: node.y, radius, preferredRadius, mass:preferredRadius*preferredRadius, pinned, remaining:limit, limit, spacingX:0, spacingY:0 };
  });

  // A small residual in the cushion is harmless. Continue extra passes for
  // greater compression without spending the full budget on fractional contact.
  const cushionTolerance = margin === DEFAULT_BODY_MARGIN ? 2 * margin : .4 * margin;
  let candidateLists: Contact[][] = [];
  let maxTravel = Infinity;
  const referenceX = new Float64Array(contacts.length);
  const referenceY = new Float64Array(contacts.length);
  for (let pass = 0; pass < CONTACT_PASSES; pass++) {
    if(diagnostics)diagnostics.passes++;
    let moved=false,largestOverlap=0;
    // The list includes the motion allowed within a pass and a buffer for
    // movement between passes. Reuse it until a body consumes half that buffer.
    if (maxTravel > (NEIGHBOR_BUFFER / 2) ** 2) {
      candidateLists = contactCandidates(contacts, pass === 0);
      for (const contact of contacts) {
        referenceX[contact.index] = contact.x;
        referenceY[contact.index] = contact.y;
      }
    }
    for (const a of contacts) {
      for (const b of candidateLists[a.index]!) {
        if (a.pinned && b.pinned) continue;
        if (a.remaining + b.remaining < MIN_CORRECTION) continue;
        const clearance=a.radius+b.radius,preferred=a.preferredRadius+b.preferredRadius;
        const dx=b.node.x-a.node.x,dy=b.node.y-a.node.y,distanceSquared=dx*dx+dy*dy;
        const ax=b.x-a.x,ay=b.y-a.y,separationSquared=ax*ax+ay*ay;
        const soft=pass===0&&preferred>clearance&&separationSquared>1e-12&&separationSquared<preferred*preferred;
        if(!soft&&distanceSquared>=clearance*clearance)continue;
        const share=a.pinned?0:b.pinned?1:b.mass/(a.mass+b.mass);
        // Use the same starting coordinates for every soft-spacing pair. A
        // crowded node gets one capped displacement after summing all neighbor contributions.
        if(soft){
          const separation=Math.sqrt(separationSquared);
          const factor=(preferred-Math.max(separation,clearance))*SPACING_COMPLIANCE/separation;
          a.spacingX-=ax*factor*share;a.spacingY-=ay*factor*share;
          b.spacingX+=ax*factor*(1-share);b.spacingY+=ay*factor*(1-share);
        }
        if(distanceSquared>=clearance*clearance)continue;
        const distance=Math.sqrt(distanceSquared),overlap=clearance-distance;
        largestOverlap=Math.max(largestOverlap,overlap-cushionTolerance);
        if(overlap<MIN_CORRECTION)continue;
        const nx=distance>1e-8?dx/distance:1,ny=distance>1e-8?dy/distance:0;
        const preferredShiftA=Math.min(overlap*share,a.remaining);
        const shiftB=Math.min(overlap-preferredShiftA,b.remaining);
        const shiftA=Math.min(overlap-shiftB,a.remaining);
        sampler?.record(a.index,b.index,distance,Math.max(shiftA,shiftB));
        if(diagnostics){
          diagnostics.deepestPaintedOverlap=Math.max(diagnostics.deepestPaintedOverlap,paintedNodeRadius(a.node.radius+b.node.radius)-distance);
          diagnostics.largestCorrection=Math.max(diagnostics.largestCorrection,shiftA,shiftB);
          if(shiftA+shiftB<overlap-MIN_CORRECTION)diagnostics.limitedPairs++;
          if(shiftA+shiftB>MIN_CORRECTION)diagnostics.corrections++;
        }
        if (shiftA + shiftB <= MIN_CORRECTION) continue;
        a.node.x -= nx * shiftA;
        a.node.y -= ny * shiftA;
        b.node.x += nx * shiftB;
        b.node.y += ny * shiftB;
        a.remaining -= shiftA;
        b.remaining -= shiftB;
        const inward = (a.node.vx - b.node.vx) * nx + (a.node.vy - b.node.vy) * ny;
        if (inward > 0) {
          const impulse=inward;
          a.node.vx -= nx * impulse * share;
          a.node.vy -= ny * impulse * share;
          b.node.vx += nx * impulse * (1 - share);
          b.node.vy += ny * impulse * (1 - share);
        }
        moved = true;
      }
    }
    if(pass===0)for(const contact of contacts){
      const distance=Math.hypot(contact.spacingX,contact.spacingY);
      const step=Math.min(distance,contact.remaining,MAX_SPACING_STEP);
      if(step<=MIN_CORRECTION)continue;
      contact.node.x+=contact.spacingX*step/distance;
      contact.node.y+=contact.spacingY*step/distance;
      contact.remaining-=step;
      moved=true;
    }
    if (!moved || (pass >= 3 && largestOverlap < MIN_CORRECTION)) break;
    maxTravel = 0;
    for (const contact of contacts) {
      contact.x = contact.node.x;
      contact.y = contact.node.y;
      contact.remaining=contact.limit;
      const dx = contact.x - referenceX[contact.index]!;
      const dy = contact.y - referenceY[contact.index]!;
      maxTravel = Math.max(maxTravel, dx * dx + dy * dy);
    }
  }
  if(diagnostics)sampler?.finish(diagnostics);
}

function contactCandidates(contacts: readonly Contact[], includePreferred: boolean): Contact[][] {
  let maxRadius = 0, maxReach = 0;
  for (const contact of contacts) {
    const radius = includePreferred ? contact.preferredRadius : contact.radius;
    maxRadius = Math.max(maxRadius, radius);
    maxReach = Math.max(maxReach, radius + contact.limit);
  }
  const size = Math.max(48, maxRadius * .85);
  maxReach += NEIGHBOR_BUFFER;
  const columns = new Map<number, Map<number, Contact[]>>();
  for (const contact of contacts) {
    const x = Math.floor(contact.x / size), y = Math.floor(contact.y / size);
    let column = columns.get(x);
    if (!column) columns.set(x, column = new Map<number, Contact[]>());
    const bucket = column.get(y);
    if (bucket) bucket.push(contact);
    else column.set(y, [contact]);
  }
  return contacts.map(a => {
    const nearby: Contact[] = [];
    const reach = (includePreferred ? a.preferredRadius : a.radius) + a.limit + maxReach;
    const maxX = Math.floor((a.x + reach) / size), maxY = Math.floor((a.y + reach) / size);
    for (let x = Math.floor((a.x - reach) / size); x <= maxX; x++) {
      const column = columns.get(x);
      if (!column) continue;
      for (let y = Math.floor((a.y - reach) / size); y <= maxY; y++) {
        const bucket = column.get(y);
        if (!bucket) continue;
        for(const b of bucket){
          if(a.index>=b.index)continue;
          const reach=(includePreferred ? a.preferredRadius+b.preferredRadius : a.radius+b.radius) + a.limit + b.limit + NEIGHBOR_BUFFER;
          const dx=b.x-a.x,dy=b.y-a.y;
          if(dx*dx+dy*dy<reach*reach)nearby.push(b);
        }
      }
    }
    nearby.sort((left,right)=>left.index-right.index);
    return nearby;
  });
}
