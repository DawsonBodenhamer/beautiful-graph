import type { PanelState } from "./types.ts";
export type PanelAnchor="top-left"|"top-right"|"bottom-left"|"bottom-right";
export const PANEL_MARGIN=.03;

export function panelAnchor(id:string):PanelAnchor {
  return id==="groups"?"top-left":id==="ambience"?"top-right":id==="forces"?"bottom-left":"bottom-right";
}

export function resolvePanelPosition(id:string,pinned:boolean,stateX:number,stateY:number,hostWidth:number,hostHeight:number,panelWidth:number,panelHeight:number):{x:number;y:number} {
  const marginX=hostWidth*PANEL_MARGIN,marginY=hostHeight*PANEL_MARGIN,anchor=panelAnchor(id);
  if(pinned)return{
    x:anchor==="bottom-right"||anchor==="top-right"?hostWidth-panelWidth-marginX:marginX,
    y:anchor==="top-left"||anchor==="top-right"?marginY:hostHeight-panelHeight-marginY
  };
  return{
    x:Math.max(marginX,Math.min(hostWidth-panelWidth-marginX,stateX*hostWidth)),
    y:Math.max(marginY,Math.min(hostHeight-panelHeight-marginY,stateY*hostHeight))
  };
}

/** The four current panels share a single collapsed state. Ignore obsolete panel entries. */
export function loadPanelStates(stored?: Record<string, PanelState>): Record<string, PanelState> {
  const states: Record<string, PanelState> = {};
  const ids = ["groups", "forces", "display", "ambience"] as const;
  const collapsed = !ids.some(id => stored?.[id]?.collapsed === false);
  for (const id of ids) {
    states[id] = { visible: true, pinned: true, autoHeight: true, width: .13, ...stored?.[id], collapsed };
  }
  return states;
}
