import type { AmbienceColorReference, GraphAmbience } from "./types.ts";

type Rgb = [number, number, number];
const ORIGINAL_PALETTE: AmbienceColorReference = { hue:0, saturation:1, brightness:1 };

// Decode the previous RGB controls so saved colors serve as the initial HSL palette.
function clamp255(value:number):number{return Math.max(0,Math.min(255,value))}

function legacyBackdrop(radius:number,ambience:AmbienceColorReference,vignette=0):Rgb{
  const t=Math.max(0,Math.min(1,radius)),mix=Math.min(1,t/.48),shade=1-vignette*t;
  const gain=Math.min(2,ambience.brightness),white=Math.max(0,Math.min(1,(ambience.brightness-2)/2));
  let r=(16+(7-16)*mix)*shade*gain,g=(32+(16-32)*mix)*shade*gain,b=(42+(24-42)*mix)*shade*gain;
  const saturation=Math.min(2.5,ambience.saturation),sr=(.213+.787*saturation)*r+(.715-.715*saturation)*g+(.072-.072*saturation)*b,sg=(.213-.213*saturation)*r+(.715+.285*saturation)*g+(.072-.072*saturation)*b,sb=(.213-.213*saturation)*r+(.715-.715*saturation)*g+(.072+.928*saturation)*b;
  const angle=ambience.hue*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle);
  r=(.213+.787*cos-.213*sin)*sr+(.715-.715*cos-.715*sin)*sg+(.072-.072*cos+.928*sin)*sb;
  g=(.213-.213*cos+.143*sin)*sr+(.715+.285*cos+.140*sin)*sg+(.072-.072*cos-.283*sin)*sb;
  b=(.213-.213*cos-.787*sin)*sr+(.715-.715*cos+.715*sin)*sg+(.072+.928*cos+.072*sin)*sb;
  let color:Rgb=[clamp255(r),clamp255(g),clamp255(b)];
  const chromaBoost=Math.max(0,(ambience.saturation-2.5)/2.5);
  const high=Math.max(...color),low=Math.min(...color),chroma=high-low,mid=(high+low)/2;
  if (chromaBoost && chroma) {
    const expanded=Math.max(chroma,.9*Math.min(2*mid,510-2*mid));
    const multiplier=1+chromaBoost*(expanded/chroma-1);
    color=color.map(value=>mid+(value-mid)*multiplier) as Rgb;
  }
  return color.map(value=>value+(255-value)*white) as Rgb;
}

type Channels={r:number;g:number;b:number};
function rgbToHsl({r,g,b}:Channels):{h:number;s:number;l:number}{r/=255;g/=255;b/=255;const max=Math.max(r,g,b),min=Math.min(r,g,b),l=(max+min)/2,d=max-min;if(d===0)return{h:0,s:0,l};const s=d/(1-Math.abs(2*l-1));let h=max===r?((g-b)/d)%6:max===g?(b-r)/d+2:(r-g)/d+4;if(h<0)h+=6;return{h:h*60,s,l}}
function hslToRgb(h:number,s:number,l:number):Channels{const c=(1-Math.abs(2*l-1))*s,x=c*(1-Math.abs((h/60)%2-1)),m=l-c/2;let values:[number,number,number]=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x];return{r:(values[0]+m)*255,g:(values[1]+m)*255,b:(values[2]+m)*255}}

const toHsl = ([r,g,b]:Rgb) => rgbToHsl({r,g,b});
const wrapHue = (hue:number) => (hue % 360 + 360) % 360;

export function originalColorControls(reference:AmbienceColorReference): {hue:number;saturation:number;brightness:number} {
  const center=toHsl(legacyBackdrop(0,reference));
  return {hue:reference.hue,saturation:center.s*100,brightness:center.l*100};
}

// Preserve the original radial color variation around the center until the user
// reaches an endpoint. At an endpoint every sample reaches that endpoint together.
function shiftChannel(value:number,previous:number,next:number):number {
  if (next<=0 || next>=1) return next;
  if (next===previous) return value;
  return next<previous ? value*next/previous : 1-(1-value)*(1-next)/(1-previous);
}

function paletteAdjustment(ambience:GraphAmbience) {
  const reference=ambience.colorReference??ORIGINAL_PALETTE;
  const center=toHsl(legacyBackdrop(0,reference));
  const hue=ambience.hue-reference.hue,saturation=ambience.saturation/100,brightness=ambience.brightness/100;
  const unmutedHue=toHsl(legacyBackdrop(0,{hue:reference.hue,saturation:1,brightness:1})).h;
  const unchanged=hue===0 && Math.abs(center.s-saturation)<1e-12 && Math.abs(center.l-brightness)<1e-12;
  return {reference,unchanged,convert: (color:ReturnType<typeof rgbToHsl>) => hslToRgb(
    wrapHue((color.s>0?color.h:unmutedHue)+hue),shiftChannel(color.s,center.s,saturation),shiftChannel(color.l,center.l,brightness),
  )};
}

export function prepareBackdropPalette(ambience:GraphAmbience): (radius:number)=>Rgb {
  const {reference,unchanged,convert}=paletteAdjustment(ambience);
  if(unchanged)return radius=>legacyBackdrop(radius,reference,ambience.vignette);
  return radius => {
    const t=Math.max(0,Math.min(1,radius));
    const rgb=convert(toHsl(legacyBackdrop(t,reference)));
    const shade=1-ambience.vignette*t;
    return [rgb.r*shade,rgb.g*shade,rgb.b*shade];
  };
}

export function transformedDustColor(ambience:GraphAmbience):string {
  const {reference,unchanged,convert}=paletteAdjustment(ambience);
  const base=rgbToHsl({r:126,g:205,b:199});
  const dust={
    h:wrapHue(base.h+reference.hue),
    s:Math.min(1,base.s*reference.saturation),
    l:Math.min(1,base.l*reference.brightness),
  };
  const rgb=unchanged?hslToRgb(dust.h,dust.s,dust.l):convert(dust);
  const mix=(channel:number)=>Math.round(channel+(255-channel)*ambience.dustBoost);
  return "rgb("+mix(rgb.r)+", "+mix(rgb.g)+", "+mix(rgb.b)+")";
}
