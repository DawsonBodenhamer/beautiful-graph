import { originalColorControls } from "./ambience-color.ts";
export { transformedDustColor } from "./ambience-color.ts";
import type { AmbienceColorReference, GraphAmbience } from "./types";
import { DEFAULT_AMBIENCE } from "./defaults.ts";

export const MAX_AMBIENCE_BRIGHTNESS = 100;
export const MAX_AMBIENCE_SATURATION = 100;
export const MAX_DUST_COUNT = 1600;

const finite=(value:unknown,fallback:number):number=>typeof value==="number"&&Number.isFinite(value)?value:fallback;
const clamp=(value:number,min:number,max:number):number=>Math.max(min,Math.min(max,value));

function originalReference(value:Partial<AmbienceColorReference>|undefined):AmbienceColorReference {
  return {
    hue:clamp(finite(value?.hue,0),-180,180),
    saturation:clamp(finite(value?.saturation,1),0,5),
    brightness:clamp(finite(value?.brightness,1),0,4),
  };
}

export function migrateAmbience(value:Partial<GraphAmbience>|undefined):GraphAmbience {
  if (!value || value.colorReference) return normalizeAmbience(value);
  const colorReference=originalReference(value);
  return normalizeAmbience({...value,...originalColorControls(colorReference),colorReference});
}

export function normalizeAmbience(value:Partial<GraphAmbience>|undefined):GraphAmbience{return{
  colorReference:originalReference(value?.colorReference??DEFAULT_AMBIENCE.colorReference),
  vignette:clamp(finite(value?.vignette,DEFAULT_AMBIENCE.vignette),0,1),
  brightness:clamp(finite(value?.brightness,DEFAULT_AMBIENCE.brightness),0,MAX_AMBIENCE_BRIGHTNESS),
  hue:clamp(finite(value?.hue,DEFAULT_AMBIENCE.hue),-180,180),
  saturation:clamp(finite(value?.saturation,DEFAULT_AMBIENCE.saturation),0,MAX_AMBIENCE_SATURATION),
  speed:clamp(finite(value?.speed,DEFAULT_AMBIENCE.speed),0,2),
  count:Math.round(clamp(finite(value?.count,DEFAULT_AMBIENCE.count),0,MAX_DUST_COUNT)),
  irregularity:clamp(finite(value?.irregularity,DEFAULT_AMBIENCE.irregularity),0,3),
  particleSize:clamp(finite(value?.particleSize,DEFAULT_AMBIENCE.particleSize),.25,5),
  dustFade:clamp(finite(value?.dustFade,DEFAULT_AMBIENCE.dustFade),0,1),
  dustBoost:clamp(finite(value?.dustBoost,DEFAULT_AMBIENCE.dustBoost),0,1),
}}
