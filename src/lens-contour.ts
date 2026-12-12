export interface LensContourPoint { x:number; y:number; radius:number }
export interface LensContourOptions { padding:number; maxGridCells?:number; smoothingPasses?:number }
export interface LensDistanceField { x:number; y:number; cellSize:number; columns:number; rows:number; values:Float32Array }
export interface LensContourResult { contours:{x:number;y:number}[][]; holes:{x:number;y:number}[][]; cellSize:number; columns:number; rows:number }

type Point={x:number;y:number};
const EDGES: readonly (readonly number[])[] = [
  [],[0,3],[1,0],[1,3],[2,1],[0,3,2,1],[2,0],[2,3],
  [3,2],[0,2],[1,0,3,2],[1,2],[3,1],[0,1],[3,0],[],
];

function polygonArea(points:readonly Point[]):number {
  let area=0;
  for(let i=0;i<points.length;i++){
    const a=points[i]!,b=points[(i+1)%points.length]!;
    area+=a.x*b.y-b.x*a.y;
  }
  return area/2;
}

function smoothClosed(points:Point[],passes:number):Point[]{
  let result=points;
  for(let pass=0;pass<passes;pass++)result=result.flatMap((a,i)=>{
    const b=result[(i+1)%result.length]!;
    return [{x:a.x*.75+b.x*.25,y:a.y*.75+b.y*.25},{x:a.x*.25+b.x*.75,y:a.y*.25+b.y*.75}];
  });
  return result;
}

export function buildLensField(points:readonly LensContourPoint[],padding:number,maxGridCells=180):LensDistanceField{
  if(!points.length)return {x:0,y:0,cellSize:1,columns:0,rows:0,values:new Float32Array(0)};
  padding=Math.max(4,padding);
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const point of points){
    const reach=Math.max(1,point.radius)+padding;
    minX=Math.min(minX,point.x-reach);minY=Math.min(minY,point.y-reach);
    maxX=Math.max(maxX,point.x+reach);maxY=Math.max(maxY,point.y+reach);
  }
  const limit=Math.max(48,maxGridCells)-5;
  const target=Math.max(3,padding/9,(maxX-minX)/limit,(maxY-minY)/limit);
  // A fixed world grid and discrete resolution levels keep small changes in
  // bounds from shifting every contour sample at once.
  const cellSize=Math.SQRT2**Math.ceil(Math.log(target)/Math.log(Math.SQRT2));
  const x=(Math.floor(minX/cellSize)-1)*cellSize,y=(Math.floor(minY/cellSize)-1)*cellSize;
  const columns=Math.ceil((maxX-x)/cellSize)+2,rows=Math.ceil((maxY-y)/cellSize)+2;
  const values=new Float32Array(columns*rows).fill(padding+cellSize*3);
  for(const point of points){
    const radius=Math.max(1,point.radius), reach=radius+padding+cellSize*2;
    const left=Math.max(0,Math.floor((point.x-reach-x)/cellSize));
    const right=Math.min(columns-1,Math.ceil((point.x+reach-x)/cellSize));
    const top=Math.max(0,Math.floor((point.y-reach-y)/cellSize));
    const bottom=Math.min(rows-1,Math.ceil((point.y+reach-y)/cellSize));
    for(let row=top;row<=bottom;row++){
      const dy=y+row*cellSize-point.y,dy2=dy*dy,index=row*columns;
      for(let column=left;column<=right;column++){
        const dx=x+column*cellSize-point.x;
        values[index+column]=Math.min(values[index+column]!,Math.sqrt(dx*dx+dy2)-radius);
      }
    }
  }
  return {x,y,cellSize,columns,rows,values};
}

export function traceLensField(field:LensDistanceField,padding:number,passes=1):LensContourResult{
  const {x,y,cellSize,columns,rows,values}=field;
  const segments=new Map<number,number>(),vertices=new Map<number,Point>();
  for(let row=0;row<rows-1;row++)for(let col=0;col<columns-1;col++){
    const i=row*columns+col;
    const a=values[i]!-padding,b=values[i+1]!-padding,c=values[i+columns+1]!-padding,d=values[i+columns]!-padding;
    const mask=Number(a<0)+Number(b<0)*2+Number(c<0)*4+Number(d<0)*8;
    if(mask===0||mask===15)continue;
    const pairs=mask===5&&a+b+c+d<0?[0,1,2,3]:mask===10&&a+b+c+d<0?[1,2,3,0]:EDGES[mask]!;
    const ids=[i*2,(i+1)*2+1,(i+columns)*2,i*2+1];
    for(const edge of pairs){
      const id=ids[edge]!;
      if(!vertices.has(id)){
        const px=edge===0?col+a/(a-b):edge===2?col+d/(d-c):col+Number(edge===1);
        const py=edge===1?row+b/(b-c):edge===3?row+a/(a-d):row+Number(edge===2);
        vertices.set(id,{x:x+px*cellSize,y:y+py*cellSize});
      }
    }
    for(let j=0;j<pairs.length;j+=2)segments.set(ids[pairs[j]!]!,ids[pairs[j+1]!]!);
  }
  const contours:Point[][]=[],holes:Point[][]=[];
  for(const start of segments.keys()){
    let current=start;
    const loop:Point[]=[];
    do{
      const next=segments.get(current);
      if(next===undefined)break;
      segments.delete(current);
      loop.push(vertices.get(current)!);
      current=next;
    }while(current!==start);
    if(current!==start||loop.length<3)continue;
    const area=polygonArea(loop);
    if(Math.abs(area)>cellSize*cellSize*.15)(area>0?contours:holes).push(smoothClosed(loop,passes));
  }
  return {contours,holes,cellSize,columns,rows};
}

export function buildLensContours(points:LensContourPoint[],options:LensContourOptions):LensContourResult{
  const padding=Math.max(4,options.padding);
  return traceLensField(buildLensField(points,padding,options.maxGridCells),padding,options.smoothingPasses??2);
}

export interface LensMemberPoint extends LensContourPoint { id: string }

const FIELD_BLEND_MS=230;
const FIELD_REFRESH_MS=100;

function sampleDistance(field:LensDistanceField,x:number,y:number,fallback:number):number {
  const gx=(x-field.x)/field.cellSize,gy=(y-field.y)/field.cellSize;
  const ix=Math.floor(gx),iy=Math.floor(gy);
  if(ix<0||iy<0||ix>=field.columns-1||iy>=field.rows-1)return fallback;
  const u=gx-ix,v=gy-iy,i=iy*field.columns+ix;
  const a=field.values[i]!,b=field.values[i+1]!,c=field.values[i+field.columns]!,d=field.values[i+field.columns+1]!;
  return (a+(b-a)*u)*(1-v)+(c+(d-c)*u)*v;
}

export class LensFieldCache {
  private points:readonly LensMemberPoint[]=[];
  private reserve=0;
  private refreshedAt?:number;
  private from?:Float32Array;
  private blended?:LensDistanceField;
  field?:LensDistanceField;

  update(points:readonly LensMemberPoint[],padding:number,scale:number,now?:number):boolean {
    const tolerance=.35/Math.max(.06,scale),threshold=tolerance*tolerance;
    if(this.field&&padding<=this.reserve&&points.length===this.points.length){
      if(now!==undefined&&this.refreshedAt!==undefined&&now-this.refreshedAt<FIELD_REFRESH_MS)return false;
      if(points.every((point,index)=>{
        const previous=this.points[index]!;
        const dx=point.x-previous.x,dy=point.y-previous.y;
        return point.id===previous.id&&dx*dx+dy*dy<threshold&&Math.abs(point.radius-previous.radius)<tolerance;
      }))return false;
    }
    const previous=now===undefined?undefined:this.sample(now);
    this.points=points;
    this.reserve=padding;
    this.refreshedAt=now;
    const field=buildLensField(points,padding);
    this.field=field;
    this.from=this.blended=undefined;
    if(previous){
      const from=new Float32Array(field.values.length);
      for(let row=0;row<field.rows;row++)for(let col=0;col<field.columns;col++){
        from[row*field.columns+col]=sampleDistance(previous,field.x+col*field.cellSize,field.y+row*field.cellSize,padding+field.cellSize*2);
      }
      this.from=from;
      this.blended={...field,values:new Float32Array(from.length)};
    }
    return true;
  }

  sample(now:number):LensDistanceField|undefined {
    if(!this.field||!this.from||!this.blended||this.refreshedAt===undefined)return this.field;
    const progress=Math.min(1,Math.max(0,(now-this.refreshedAt)/FIELD_BLEND_MS));
    if(progress===1){
      this.from=this.blended=undefined;
      return this.field;
    }
    const mix=bubbleEase(progress),values=this.blended.values;
    for(let i=0;i<values.length;i++)values[i]=this.from[i]!+(this.field.values[i]!-this.from[i]!)*mix;
    return this.blended;
  }
}
export const FOLDER_BUBBLE_MS = 250;

export function advanceBubbleProgress(progress:number,show:boolean,elapsed:number):number {
  return Math.min(1,Math.max(0,progress+(show?1:-1)*elapsed/FOLDER_BUBBLE_MS));
}

export function bubbleEase(progress:number):number {
  return progress*progress*(3-2*progress);
}

export function bubbleRadiusEase(progress:number):number {
  const tail=1-progress;
  return 1+1.46*tail*tail-2.46*tail*tail*tail;
}
