export const NODE_ART_SIZE = 256;
export const NODE_ART_RADIUS = 121.5;

/** Maps a sprite radius to the opaque edge of the painted node. */
export function paintedNodeRadius(spriteRadius: number): number {
  return spriteRadius * NODE_ART_RADIUS / (NODE_ART_SIZE / 2);
}

/** Tests a node pointer in the sprite texture's local coordinate space. */
export function textureCircleContains(
  x: number,
  y: number,
  textureWidth: number,
  textureHeight: number,
): boolean {
  const radius = paintedNodeRadius(Math.min(textureWidth, textureHeight) / 2);
  return Number.isFinite(radius) && radius > 0 && Math.hypot(x, y) <= radius;
}
