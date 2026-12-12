import { EMBEDDED_EMOJI_BASE64 } from "../.generated/embedded-assets.ts";

import { GRAPH_LABEL_FONT } from "./format-label.ts";
import { labelShadowStyle } from "./label-layout.ts";

export const ICON_RASTER_RADIUS = 64;
export const ICON_TEXTURE_RESOLUTION = 4;
const EMOJI_FONT = '"Graph Emoji"';
const emojiFontLoads = new WeakMap<Document, Promise<void>>();
let emojiFontData: ArrayBuffer | undefined;

function bundledEmojiFont(): ArrayBuffer {
  if (emojiFontData) return emojiFontData;
  const binary = atob(EMBEDDED_EMOJI_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let i=0;i<bytes.length;i++) bytes[i]=binary.charCodeAt(i);
  emojiFontData=bytes.buffer;
  return emojiFontData;
}

export function loadGraphEmoji(document: Document): Promise<void> {
  const pending = emojiFontLoads.get(document);
  if (pending) return pending;

  const load = Promise.resolve().then(async () => {
    const face=new FontFace("Graph Emoji",bundledEmojiFont());
    document.fonts.add(await face.load());
  }).catch(error => {
    emojiFontLoads.delete(document);
    throw error;
  });
  emojiFontLoads.set(document, load);
  return load;
}

export function iconStyleMetrics(renderedRadius:number,intensity=1.2) {
  const fontSize=Math.max(0,renderedRadius)*.9;
  const shadow=labelShadowStyle(intensity);
  const scale=fontSize/GRAPH_LABEL_FONT.fontSize;
  return {
    fontSize,shadow,scale,
    padding: Math.ceil((labelShadowStyle(2).dropShadow.blur*2+2)*scale),
  };
}

export function iconPixelOpacity(screenRadius:number,canvasResolution:number,hub:boolean):number {
  const diameter=screenRadius*.9*Math.max(.1,canvasResolution);
  const minimum=hub?4:6,full=hub?8:13;
  const fade=Math.max(0,Math.min(1,(diameter-minimum)/(full-minimum)));
  return fade*fade*(3-2*fade);
}

/** Cache a color glyph and a matching silhouette shadow in one mipmapped sprite. */
export function drawIconCanvas(document:Document,glyph:string,intensity:number,canvas=document.createElement("canvas")):HTMLCanvasElement {
  const metrics=iconStyleMetrics(ICON_RASTER_RADIUS,intensity),resolution=ICON_TEXTURE_RESOLUTION;
  const ink=document.createElement("canvas"),text=ink.getContext("2d")!;
  const font=metrics.fontSize+'px '+EMOJI_FONT+', Arial, "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji"';
  text.font=font;
  const measurement=text.measureText(glyph);
  const width=Math.max(ICON_RASTER_RADIUS*2,measurement.width+metrics.padding*2);
  const logicalWidth=2**Math.ceil(Math.log2(width)),logicalHeight=ICON_RASTER_RADIUS*2;
  canvas.width=ink.width=logicalWidth*resolution;
  canvas.height=ink.height=logicalHeight*resolution;
  const context=canvas.getContext("2d")!;
  text.scale(resolution,resolution);
  text.font=font;
  text.textBaseline="alphabetic";
  const x=(logicalWidth+measurement.actualBoundingBoxLeft-measurement.actualBoundingBoxRight)/2;
  const y=(logicalHeight+measurement.actualBoundingBoxAscent-measurement.actualBoundingBoxDescent)/2;
  text.fillText(glyph,x,y);
  const {dropShadow,stroke}=metrics.shadow,unit=metrics.scale*resolution;
  if(stroke){
    const silhouette=document.createElement("canvas");
    silhouette.width=canvas.width;silhouette.height=canvas.height;
    const mask=silhouette.getContext("2d")!;
    mask.drawImage(ink,0,0);
    mask.globalCompositeOperation="source-in";
    mask.fillStyle="#000";
    mask.fillRect(0,0,canvas.width,canvas.height);
    context.globalAlpha=1-(1-stroke.alpha)**.22;
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4,radius=stroke.width*unit;
      context.drawImage(silhouette,Math.cos(a)*radius,Math.sin(a)*radius);
    }
    context.globalAlpha=1;
  }
  context.shadowColor=`rgba(0,0,0,${dropShadow.alpha})`;
  context.shadowBlur=dropShadow.blur*unit;
  context.shadowOffsetX=dropShadow.distance*unit*Math.cos(dropShadow.angle);
  context.shadowOffsetY=dropShadow.distance*unit*Math.sin(dropShadow.angle);
  context.drawImage(ink,0,0);
  return canvas;
}
