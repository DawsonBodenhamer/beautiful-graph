/** Shared colored halo frames, with the softest variation away from the contact edge. */
export const GLOW_EDGE_STEPS = 16;
export const GLOW_NOISE_LEVELS = 4;
export const GLOW_FRAME_SIZE = 128;
export const GLOW_CORE_SIZE = 1024;
export const GLOW_CORE_CONTACT = .84;
const FRAME_RADIUS = GLOW_FRAME_SIZE / 2 - 2;
const MIN_EDGE_RATIO = .021;
const EDGE_STEP = Math.log(.96 / MIN_EDGE_RATIO) / (GLOW_EDGE_STEPS - 1);

function normalizedEdge(frame: number): number {
  return MIN_EDGE_RATIO * Math.exp(frame * EDGE_STEP);
}

export function glowEdgeFraction(frame: number): number {
  return normalizedEdge(frame) * FRAME_RADIUS / (GLOW_FRAME_SIZE / 2);
}

export function glowEdgeFrame(nodeRadius: number, outerRadius: number): number {
  const normalized = nodeRadius / outerRadius * (GLOW_FRAME_SIZE / 2) / FRAME_RADIUS;
  return Math.max(0, Math.min(GLOW_EDGE_STEPS - 1, Math.round(Math.log(normalized / MIN_EDGE_RATIO) / EDGE_STEP)));
}

export function glowOpacity(progress: number): number {
  if (progress <= 0) return 1;
  if (progress >= 1) return 0;
  const falloff = (t: number) => .76 * Math.exp(-10 * t) + .24 * Math.exp(-3.8 * t);
  const floor = falloff(1);
  return (falloff(progress) - floor) / (1 - floor);
}

export function glowStrength(level: number, sizeRatio: number, selected: boolean): number {
  const sizeWeight = .55 + .45 * sizeRatio + .38 * level / (1 + level) * (1 - sizeRatio);
  const normal = .82 * (1 - Math.exp(-level)) * sizeWeight;
  return selected ? Math.min(1, .66 + .65 * normal) : normal;
}

export function glowNoiseLevel(level: number, strength: number): number {
  const room = Math.max(0, 1 - level / 4) * Math.max(0, 1 - strength);
  return Math.round((GLOW_NOISE_LEVELS - 1) * room);
}

function smoothstep(progress: number): number {
  const t = Math.max(0, Math.min(1, progress));
  return t * t * (3 - 2 * t);
}

/** A periodic, blurred angular field with wide lobes and unequal amplitudes. */
function cloudVariation(angle: number): number {
  const cloud = [-.30, .205, .05, -.215, .335, -.085];
  const segment = (angle / (2 * Math.PI) + 1) * cloud.length;
  const index = Math.floor(segment) % cloud.length;
  const mix = smoothstep(segment - Math.floor(segment));
  return cloud[index]! + (cloud[(index + 1) % cloud.length]! - cloud[index]!) * mix;
}

export function glowCloudMask(progress: number): number {
  return smoothstep((progress - .10) / .34);
}

export function paintGlowAtlas(context: CanvasRenderingContext2D): void {
  const size = GLOW_FRAME_SIZE;
  const radii = new Float32Array(size * size);
  const cloud = new Float32Array(size * size);
  const opacity = Uint8Array.from({ length: 512 }, (_, index) => Math.round(255 * glowOpacity(index / 511)));
  const cloudMask = Float32Array.from({ length: 512 }, (_, index) => glowCloudMask(index / 511));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x;
      const dx = x + .5 - size / 2, dy = y + .5 - size / 2;
      radii[index] = Math.hypot(dx, dy) / FRAME_RADIUS;
      cloud[index] = cloudVariation(Math.atan2(dy, dx));
    }
  }

  const images = Array.from({ length: GLOW_NOISE_LEVELS }, () => context.createImageData(size, size));
  for (let frame = 0; frame < GLOW_EDGE_STEPS; frame++) {
    const edge = normalizedEdge(frame);
    for (let index = 0; index < radii.length; index++) {
      const distance = radii[index]! - edge;
      const progress = distance / (1 - edge);
      const profile = Math.max(0, Math.min(511, Math.round(progress * 511)));
      const alpha = distance < 0 ? opacity[0]! * smoothstep(1 + distance * FRAME_RADIUS / 2) : opacity[profile]!;
      const variation = cloud[index]! * cloudMask[profile]!;
      const offset = index * 4;
      for (let band = 0; band < images.length; band++) {
        const data = images[band]!.data;
        data[offset] = data[offset + 1] = data[offset + 2] = 255;
        data[offset + 3] = Math.round(alpha * (1 + variation * band / (images.length - 1)));
      }
    }
    for (let band = 0; band < images.length; band++) context.putImageData(images[band]!, frame * size, band * size);
  }
}

/** The hot edge is radially symmetric and rendered at higher resolution than the soft halo. */
export function paintGlowCore(context: CanvasRenderingContext2D, selected = false): void {
  const radius = GLOW_CORE_SIZE / 2;
  const at = GLOW_CORE_CONTACT;
  const gradient = context.createRadialGradient(radius, radius, 0, radius, radius, radius);
  gradient.addColorStop(0, "rgba(255,255,255,0)");
  const innerWidth = selected ? .029 : .017, outerWidth = selected ? .059 : .035;
  for (let index = -10; index <= 10; index++) {
    const offset = index / 4;
    const radiusAtSample = at + offset * (offset < 0 ? innerWidth : outerWidth);
    const alpha = Math.exp(-offset * offset);
    gradient.addColorStop(radiusAtSample, "rgba(255,255,255," + alpha + ")");
  }
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, GLOW_CORE_SIZE, GLOW_CORE_SIZE);
}
