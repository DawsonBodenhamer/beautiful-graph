import type { GraphAmbience } from "./types";
import { transformedDustColor } from "./ambience.ts";
import { DUST_LAYERS, DUST_PROFILES, advanceDustProjection, visitDustField, type DustCameraTransform, type DustLayer } from "./dust-field.ts";
import { backdropRasterScale, renderDitheredBackdrop } from "./backdrop.ts";

export class AmbientDustController {
  private backdrop:HTMLCanvasElement;
  private backdropContext:CanvasRenderingContext2D;
  private background:HTMLCanvasElement;
  private foreground:HTMLCanvasElement;
  private frame=0;
  private peakFrameMs=0;
  private elapsed=0;
  private lastFrame?:number;
  private dirty=true;
  private backdropDirty=true;
  private backdropKey="";
  private reducedMotion:MediaQueryList;
  private intersection?:IntersectionObserver;
  private visible=true;
  private disposed=false;
  private textureKey="";
  private textures:Partial<Record<DustLayer,HTMLCanvasElement>> = {};
  private projections:Partial<Record<DustLayer,DustCameraTransform>>={};
  private readonly host: HTMLElement;
  private readonly settings: () => GraphAmbience;

  constructor(host:HTMLElement,canvasHost:HTMLElement,settings:()=>GraphAmbience){
    this.host=host;
    this.settings=settings;
    this.backdrop=document.createElement("canvas");this.backdrop.className="beautiful-ambience-backdrop";this.backdropContext=this.backdrop.getContext("2d",{alpha:false})!;
    this.background=document.createElement("canvas");this.background.className="beautiful-dust-canvas beautiful-dust-background";
    this.foreground=document.createElement("canvas");this.foreground.className="beautiful-dust-canvas beautiful-dust-foreground";
    host.insertBefore(this.backdrop,canvasHost);host.insertBefore(this.background,canvasHost);canvasHost.after(this.foreground);
    this.reducedMotion=window.matchMedia("(prefers-reduced-motion: reduce)");this.reducedMotion.addEventListener("change",this.handleLifecycle);
    document.addEventListener("visibilitychange",this.handleDocumentVisibility);
    if(typeof IntersectionObserver!=="undefined"){this.intersection=new IntersectionObserver(entries=>{this.visible=entries.some(entry=>entry.isIntersecting);this.handleLifecycle()}, {threshold:0});this.intersection.observe(host)}
    this.settingsChanged();
  }

  settingsChanged():void{if(this.disposed)return;this.dirty=true;const value=this.settings(),key=JSON.stringify([value.vignette,value.brightness,value.hue,value.saturation,value.colorReference]);if(key!==this.backdropKey){this.backdropKey=key;this.backdropDirty=true}this.ensureFrame()}
  private graphCamera?:DustCameraTransform;
  cameraChanged(camera:DustCameraTransform, parallax=true, wheelPivot?:{x:number;y:number}):void {
    if(this.disposed)return;
    const previous=this.graphCamera;
    this.graphCamera=camera;
    if(!previous||!parallax)return;
    const center={x:this.host.clientWidth/2,y:this.host.clientHeight/2};
    for(const layer of DUST_LAYERS){
      this.projections[layer]=advanceDustProjection(layer,this.projections[layer]??{scale:1,x:0,y:0},
        previous,camera,center,wheelPivot);
    }
    this.dirty=true;
    this.ensureFrame();
  }
  viewportChanged():void{this.dirty=true;this.backdropDirty=true;this.ensureFrame()}
  lifecycleChanged():void{this.handleLifecycle()}
  takePeakFrameMs():number{
    const peak=Math.round(this.peakFrameMs);
    this.peakFrameMs=0;
    return peak;
  }
  dispose():void{this.disposed=true;if(this.frame)window.cancelAnimationFrame(this.frame);this.frame=0;this.intersection?.disconnect();this.reducedMotion.removeEventListener("change",this.handleLifecycle);document.removeEventListener("visibilitychange",this.handleDocumentVisibility);this.backdrop.remove();this.background.remove();this.foreground.remove()}

  private handleDocumentVisibility=():void=>{this.lastFrame=undefined;if(document.visibilityState==="visible")this.ensureFrame()}
  private handleLifecycle=():void=>{this.lastFrame=undefined;if(this.shouldDraw())this.ensureFrame();else if(this.frame){window.cancelAnimationFrame(this.frame);this.frame=0}}
  private isLeafVisible():boolean{return this.visible&&this.host.isConnected&&this.host.clientWidth>0&&this.host.clientHeight>0&&this.host.getClientRects().length>0}
  private shouldAnimate():boolean{const value=this.settings();return this.isLeafVisible()&&!this.reducedMotion.matches&&value.count>0&&value.dustFade>0&&value.speed>0}
  private shouldDraw():boolean{const value=this.settings();return this.isLeafVisible()&&(this.dirty||this.backdropDirty||value.count>0&&value.dustFade>0)}
  private ensureFrame():void{if(!this.frame&&this.shouldDraw())this.frame=window.requestAnimationFrame(this.draw)}
  private draw=(now:number):void=>{this.frame=0;if(this.disposed||!this.isLeafVisible())return;const started=performance.now(),ambience=this.settings();if(this.lastFrame!==undefined&&!this.reducedMotion.matches)this.elapsed+=Math.min(40,now-this.lastFrame)/1000*ambience.speed;this.lastFrame=now;const width=this.host.clientWidth,height=this.host.clientHeight;if(this.resizeCanvas(this.backdrop,width,height,backdropRasterScale(width,height)))this.backdropDirty=true;const dpr=this.dustRasterScale();this.resizeCanvas(this.background,width,height,dpr);this.resizeCanvas(this.foreground,width,height,dpr);if(this.backdropDirty){renderDitheredBackdrop(this.backdropContext,this.backdrop.width,this.backdrop.height,ambience);this.backdropDirty=false}this.prepareTextures(ambience);this.drawLayers(this.background,["background"],ambience,dpr);this.drawLayers(this.foreground,["middle","foreground"],ambience,dpr);this.peakFrameMs=Math.max(this.peakFrameMs,performance.now()-started);this.dirty=false;if(this.shouldAnimate())this.frame=window.requestAnimationFrame(this.draw);else this.lastFrame=undefined}
  private dustRasterScale():number {
    const area=Math.max(1,this.host.clientWidth*this.host.clientHeight);
    return Math.min(1.35,Math.sqrt(2400000/area),Math.max(1,this.host.ownerDocument.defaultView?.devicePixelRatio||1));
  }
  private resizeCanvas(canvas:HTMLCanvasElement,logicalWidth:number,logicalHeight:number,scale:number):boolean {
    const width=Math.max(1,Math.round(logicalWidth*scale)),height=Math.max(1,Math.round(logicalHeight*scale));
    if(canvas.width===width&&canvas.height===height)return false;
    canvas.width=width;canvas.height=height;return true;
  }
  private prepareTextures(ambience:GraphAmbience):void{const color=transformedDustColor(ambience),key=color;if(key===this.textureKey)return;this.textureKey=key;for(const layer of DUST_LAYERS)this.textures[layer]=this.createTexture(color,layer)}
  private createTexture(color:string,layer:DustLayer):HTMLCanvasElement{const canvas=document.createElement("canvas"),size=64;canvas.width=canvas.height=size;const context=canvas.getContext("2d")!,gradient=context.createRadialGradient(size/2,size/2,0,size/2,size/2,size/2);gradient.addColorStop(0,color);gradient.addColorStop(DUST_PROFILES[layer].core,color);gradient.addColorStop(DUST_PROFILES[layer].reach,"transparent");context.fillStyle=gradient;context.fillRect(0,0,size,size);return canvas}
  private drawLayers(canvas: HTMLCanvasElement, layers: readonly DustLayer[], ambience: GraphAmbience, dpr: number): void {
    const context = canvas.getContext("2d");
    if (!context) return;
    const width = this.host.clientWidth, height = this.host.clientHeight;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    if (ambience.count <= 0 || ambience.dustFade <= 0) return;
    context.globalCompositeOperation = "screen";
    for (const layer of layers) {
      const texture = this.textures[layer];
      if (!texture) continue;
      const projection=this.projections[layer]??{scale:1,x:0,y:0};
      visitDustField(layer, projection, ambience.count, width, height, this.elapsed, ambience.irregularity, ambience.particleSize,
        (x, y, size, alpha) => {
          context.globalAlpha = ambience.dustFade * alpha;
          context.drawImage(texture, x - size, y - size, size * 2, size * 2);
        });
    }
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
  }
}
