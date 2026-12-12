export type SharedCoordinatePublication={buffer:SharedArrayBuffer;publication:number;count:number};

const SNAPSHOT_SLOTS = 3;
const HEADER_BYTES = SNAPSHOT_SLOTS * Int32Array.BYTES_PER_ELEMENT;

function snapshotSlot(publication: number): number {
  return (publication / 2) % SNAPSHOT_SLOTS;
}

export class SharedCoordinateWriter {
  private buffer?: SharedArrayBuffer;
  private coordinates?: Float32Array;
  private versions?: Int32Array;
  private count = -1;
  private publication = 0;

  ensureCapacity(count: number): boolean {
    if (this.buffer && this.count === count) return false;
    this.count = count;
    this.buffer = new SharedArrayBuffer(HEADER_BYTES + SNAPSHOT_SLOTS * count * 2 * Float32Array.BYTES_PER_ELEMENT);
    this.coordinates = new Float32Array(this.buffer, HEADER_BYTES);
    this.versions = new Int32Array(this.buffer, 0, SNAPSHOT_SLOTS);
    this.publication = 0;
    return true;
  }

  publish(values: ArrayLike<number>): SharedCoordinatePublication {
    return this.write(values.length === this.count * 2, (coordinates, offset) => coordinates.set(values, offset));
  }

  publishPoints(points: ArrayLike<{x:number;y:number}>): SharedCoordinatePublication {
    return this.write(points.length === this.count, (coordinates, offset) => {
      for (let index = 0; index < points.length; index++) {
        const point = points[index]!;
        coordinates[offset + index * 2] = point.x;
        coordinates[offset + index * 2 + 1] = point.y;
      }
    });
  }

  private write(matchesCapacity: boolean, copy: (coordinates: Float32Array, offset: number) => void): SharedCoordinatePublication {
    if (!matchesCapacity || !this.buffer || !this.coordinates || !this.versions) {
      throw new Error("Shared coordinate capacity does not match the publication.");
    }
    this.publication = this.publication >= 0x7fff_fffc ? 2 : this.publication + 2;
    const slot = snapshotSlot(this.publication);
    Atomics.store(this.versions, slot, this.publication - 1);
    copy(this.coordinates, slot * this.count * 2);
    Atomics.store(this.versions, slot, this.publication);
    return { buffer: this.buffer, publication: this.publication, count: this.count };
  }
}

export function readSharedCoordinates(snapshot: SharedCoordinatePublication, target: Float32Array, afterCopy?: () => void): boolean {
  const { buffer, count, publication } = snapshot;
  if (target.length < count * 2 || publication <= 0 || (publication & 1) !== 0) return false;
  if (buffer.byteLength !== HEADER_BYTES + SNAPSHOT_SLOTS * count * 2 * Float32Array.BYTES_PER_ELEMENT) return false;
  const versions = new Int32Array(buffer, 0, SNAPSHOT_SLOTS);
  const slot = snapshotSlot(publication);
  if (Atomics.load(versions, slot) !== publication) return false;
  const offset = HEADER_BYTES + slot * count * 2 * Float32Array.BYTES_PER_ELEMENT;
  target.set(new Float32Array(buffer, offset, count * 2));
  afterCopy?.();
  return Atomics.load(versions, slot) === publication;
}

export class LatestCoordinateResult<T>{
  private pending?:T;
  push(value:T):void{this.pending=value}
  take():T|undefined{const value=this.pending;this.pending=undefined;return value}
  clear():void{this.pending=undefined}
  get size():0|1{return this.pending===undefined?0:1}
}
