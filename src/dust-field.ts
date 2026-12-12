export const DUST_LAYERS = ["background", "middle", "foreground"] as const;
export type DustLayer = typeof DUST_LAYERS[number];
export interface DustCameraTransform { scale: number; x: number; y: number }

export const DUST_PROFILES = {
  background: { seed: 0x51f15e, depth: .18, share: .67, orbit: .16, size: 1.25, opacity: .34, core: .08, reach: .55 },
  middle: { seed: 0x811ed7, depth: 1.32, share: .18, orbit: -.19, size: 2.55, opacity: .17, core: .12, reach: .77 },
  foreground: { seed: 0xa17f3d, depth: 1.9, share: .15, orbit: -.22, size: 4.32, opacity: .0765, core: .16, reach: 1 },
} satisfies Record<DustLayer, {seed:number;depth:number;share:number;orbit:number;size:number;opacity:number;core:number;reach:number}>;

const REFERENCE_AREA = 1920 * 1080;
const LEVEL_STEP = Math.SQRT2;
const LOG_LEVEL_STEP = Math.log(LEVEL_STEP);

export function advanceDustProjection(
  layer: DustLayer, projection: DustCameraTransform, previous: DustCameraTransform, camera: DustCameraTransform,
  center: { x:number; y:number }, wheelPivot?: { x:number; y:number },
): DustCameraTransform {
  const depth=DUST_PROFILES[layer].depth;
  const ratio=camera.scale/previous.scale,zoom=ratio**depth;
  const pivot=wheelPivot??center;
  const panX=wheelPivot?0:(camera.x-pivot.x-(previous.x-pivot.x)*ratio)*depth;
  const panY=wheelPivot?0:(camera.y-pivot.y-(previous.y-pivot.y)*ratio)*depth;
  return {scale:projection.scale*zoom,x:pivot.x+(projection.x-pivot.x)*zoom+panX,
    y:pivot.y+(projection.y-pivot.y)*zoom+panY};
}

function mixSeed(seed: number): number {
  seed = Math.imul(seed ^ (seed >>> 16), 0x7feb352d);
  seed = Math.imul(seed ^ (seed >>> 15), 0x846ca68b);
  return (seed ^ (seed >>> 16)) >>> 0;
}

export function visitDustField(
  layer: DustLayer, projection: DustCameraTransform, count: number, width: number, height: number,
  time: number, irregularity: number, particleSize: number,
  draw: (x: number, y: number, size: number, alpha: number) => void,
): void {
  if (count <= 0 || width <= 0 || height <= 0) return;
  const profile = DUST_PROFILES[layer];
  // Count describes density on a reference display. On very large panes, let
  // the spacing grow with the pane to bound sprite work per frame.
  const spacing = Math.sqrt(Math.max(REFERENCE_AREA, width * height / 2) / (count * profile.share));
  const zoomLevel = Math.log(projection.scale) / LOG_LEVEL_STEP;
  const lowerLevel = Math.floor(zoomLevel);
  const fraction = zoomLevel - lowerLevel;
  const mix = fraction * fraction * (3 - 2 * fraction);
  const padding = profile.size * particleSize * 1.45;
  for (const [level, weight] of [[lowerLevel, 1 - mix], [lowerLevel + 1, mix]] as const) {
    if (weight <= 0) continue;
    const cell = spacing * LEVEL_STEP ** (zoomLevel - level);
    const layerSeed = profile.seed ^ Math.imul(level, 0x9e3779b1);
    // The same level keeps its seed as it fades in and out. The next level
    // takes over as projected spacing grows, so every view has full coverage.
    const startX = Math.floor((-padding - projection.x) / cell);
    const endX = Math.floor((width + padding - projection.x) / cell);
    const startY = Math.floor((-padding - projection.y) / cell);
    const endY = Math.floor((height + padding - projection.y) / cell);
    const opacity = weight * (cell / spacing) ** 2 * profile.opacity;
    for (let row = startY; row <= endY; row++) {
      const rowSeed = layerSeed ^ Math.imul(row, 0x85ebca6b);
      for (let column = startX; column <= endX; column++) {
        const seed = mixSeed(rowSeed ^ Math.imul(column, 0xc2b2ae35));
        const placement = mixSeed(seed);
        const phase = (seed >>> 16) / 65536 * 2 * Math.PI;
        const speed = .75 + (seed & 255) / 512;
        const angle = phase + time * profile.orbit * speed * 4;
        const amplitude = .11 + .025 * irregularity;
        const x = projection.x + (column + .14 + .72 * (placement >>> 16) / 65536 + Math.cos(angle) * amplitude) * cell;
        const y = projection.y + (row + .14 + .72 * (placement & 65535) / 65536 + Math.sin(angle) * amplitude) * cell;
        const size = padding * (.55 + ((seed >>> 8) & 255) / 255 * .9) / 1.45;
        if (x < -size || x > width + size || y < -size || y > height + size) continue;
        const alpha = opacity * (.28 + (mixSeed(placement) & 255) / 255 * .72);
        draw(x, y, size, alpha);
      }
    }
  }
}
