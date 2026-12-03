import type { GraphAmbience, GraphDisplay, GraphForces } from "./types";

export const DEFAULT_FORCES: GraphForces = {
  center: 0.5187132489703118,
  repel: 10,
  link: 1,
  distance: 250,
  aspect: 1,
};

export const DEFAULT_DISPLAY: GraphDisplay = {
  arrows: false,
  textFade: 24.7,
  labelOpacity: .5,
  labelShadowIntensity: 1.2,
  labelSize: 1,
  nodeSize: 4,
  linkThickness: 1.3,
  glow: 0.45,
  glowSize: 1.5,
  recenterMultiplier: 1.25,
  showSiblingLinks: false,
  showOrphans: true,
  showLinkedInSearch: false,
  lensOpacity: 0.26,
  lensRadius: 1.74,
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

export function normalizeDisplay(stored:Partial<GraphDisplay>|undefined):GraphDisplay {
  const settings={...DEFAULT_DISPLAY};
  for(const key of Object.keys(settings) as (keyof GraphDisplay)[]){
    const value=stored?.[key];
    if(typeof value===typeof settings[key]&&(typeof value!=="number"||Number.isFinite(value)))Object.assign(settings,{[key]:value});
  }
  for(const key of LABEL_DISPLAY_KEYS)settings[key]=normalizeLabelSetting(key,settings[key]);
  return settings;
}

export const DEFAULT_AMBIENCE:GraphAmbience={
  vignette:.43,
  brightness:1,
  hue:0,
  saturation:1,
  speed:.35,
  count:120,
  irregularity:.6,
  particleSize:1,
  dustFade:.35,
  dustBoost:.65,
};
