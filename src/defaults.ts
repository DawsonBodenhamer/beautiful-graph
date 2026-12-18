import { normalizeTypes } from "./file-types.ts";
import { paintedNodeRadius } from "./node-hit-area.ts";
import type { GraphAmbience, GraphDisplay, GraphForces } from "./types";

export const MAX_HORIZONTAL_STRETCH = 2;
export const MAX_LABEL_THRESHOLD = 256;

export const DEFAULT_DRIFT_FORCE = 3;
export const MAX_DRIFT_FORCE = DEFAULT_DRIFT_FORCE * 3;

export const DEFAULT_FORCES: GraphForces = {
  center: 0.5187132489703118,
  repel: 10,
  link: 1,
  distance: 250,
  aspect: 1,
  drift: DEFAULT_DRIFT_FORCE,
};

// The fitted 2,246-note reference used 1.24 times the former world radius.
export const LEGACY_NODE_RADIUS=3.8;
const REFERENCE_MULTIPLIER=1.24;
export const NODE_RADIUS_UNIT=LEGACY_NODE_RADIUS*REFERENCE_MULTIPLIER;

export const DEFAULT_DISPLAY: GraphDisplay = {
  fileTypes: normalizeTypes(undefined),
  sizeUnit: "calibrated",
  arrows: false,
  labelThreshold: 55,
  labelOpacity: .5,
  labelShadowIntensity: 1.2,
  labelSize: 1.1,
  nodeSize: 1,
  linkThickness: 1.5,
  glow: 0.45,
  glowSize: 1.5,
  recenterMultiplier: 1.25,
  showSiblingLinks: false,
  showOrphans: true,
  showLinkedInSearch: false,
  lensOpacity: 0.26,
  lensRadius: 10,
};

export const LABEL_DISPLAY_CONTROLS = {
  labelOpacity:{label:"Label Opacity",min:0,max:1},
  labelShadowIntensity:{label:"Drop Shadow Intensity",min:0,max:2},
  labelSize:{label:"Label Size",min:.5,max:2},
} as const;

export type LabelDisplayKey = keyof typeof LABEL_DISPLAY_CONTROLS;
export const LABEL_DISPLAY_KEYS = Object.keys(LABEL_DISPLAY_CONTROLS) as LabelDisplayKey[];

export function normalizeLabelSetting(key:LabelDisplayKey,value:unknown):number {
  const {min,max}=LABEL_DISPLAY_CONTROLS[key];
  return typeof value==="number"&&Number.isFinite(value)?Math.min(max,Math.max(min,value)):DEFAULT_DISPLAY[key];
}

export function normalizeDisplay(stored:(Partial<GraphDisplay>&{textFade?:number})|undefined):GraphDisplay {
  const settings={...DEFAULT_DISPLAY};
  for(const key of Object.keys(settings) as (keyof GraphDisplay)[]){
    const value=stored?.[key];
    if(typeof value===typeof settings[key]&&(typeof value!=="number"||Number.isFinite(value)))Object.assign(settings,{[key]:value});
  }
  settings.fileTypes=normalizeTypes(stored?.fileTypes);
  // Preserve the rendered radius of saved custom values, including presets.
  if(stored?.sizeUnit!=="calibrated"&&typeof stored?.nodeSize==="number"&&Number.isFinite(stored.nodeSize)){
    const divisor=stored.sizeUnit==="multiplier"?REFERENCE_MULTIPLIER:NODE_RADIUS_UNIT;
    settings.nodeSize=stored.nodeSize/divisor;
  }
  settings.sizeUnit="calibrated";
  const legacy = stored?.textFade;
  if(stored?.labelThreshold===undefined && typeof legacy==="number" && Number.isFinite(legacy))settings.labelThreshold=2*paintedNodeRadius(legacy);
  settings.labelThreshold=Math.min(MAX_LABEL_THRESHOLD,Math.max(0,settings.labelThreshold));
  for(const key of LABEL_DISPLAY_KEYS)settings[key]=normalizeLabelSetting(key,settings[key]);
  return settings;
}

export const DEFAULT_AMBIENCE:GraphAmbience={
  vignette:.4,
  colorReference:{hue:0,saturation:1,brightness:1.55},
  brightness:20,
  hue:-10,
  saturation:35,
  speed:1,
  count:800,
  irregularity:1.2,
  particleSize:3,
  dustFade:.85,
  dustBoost:.25,
};
