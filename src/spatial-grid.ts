export class PointGrid<T extends {x:number;y:number}> {
  private cells=new Map<string,T[]>();
  private width:number;
  private height:number;
  constructor(points:Iterable<T>,width=128,height=width){
    this.width=Math.max(1,width);this.height=Math.max(1,height);
    for(const point of points){const key=this.key(Math.floor(point.x/this.width),Math.floor(point.y/this.height)),cell=this.cells.get(key);if(cell)cell.push(point);else this.cells.set(key,[point])}
  }
  private key(x:number,y:number):string{return `${x},${y}`}
  visit(minX:number,minY:number,maxX:number,maxY:number,visit:(point:T)=>void):void{
    for(let y=Math.floor(minY/this.height);y<=Math.floor(maxY/this.height);y++)for(let x=Math.floor(minX/this.width);x<=Math.floor(maxX/this.width);x++)for(const point of this.cells.get(this.key(x,y))??[])visit(point);
  }
}
