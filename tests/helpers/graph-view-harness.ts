import {buildSync} from "esbuild";
import {createRequire} from "node:module";
import {runInNewContext} from "node:vm";
import {fileURLToPath} from "node:url";

const require=createRequire(import.meta.url);
export class File {path:string;constructor(path:string){this.path=path}}
const code=buildSync({entryPoints:[fileURLToPath(new URL("../../src/graph-view.ts",import.meta.url))],bundle:true,platform:"node",format:"cjs",write:false,logLevel:"silent",external:["obsidian","pixi.js","pixi.js/unsafe-eval"]}).outputFiles[0]!.text;

export function graphViewHarness(){
  let now=1000;
  const frames:Array<(time:number)=>void>=[];
  const window={setTimeout,clearTimeout,requestAnimationFrame:(callback:(time:number)=>void)=>{frames.push(callback);return frames.length},cancelAnimationFrame:()=>{},addEventListener:()=>{}};
  const module={exports:{} as any};
  runInNewContext(code,{module,exports:module.exports,require:(name:string)=>name==="obsidian"?{ItemView:class{},TFile:File,setIcon:()=>{}}:name.startsWith("pixi.js")?{TextStyle:class{constructor(options:object){Object.assign(this,options)}}}:require(name),performance:{now:()=>now},console,setTimeout,clearTimeout,structuredClone,window});
  const view=Object.create(module.exports.BeautifulGraphView.prototype);
  Object.assign(view,{model:{nodes:[],edges:[]},searchGeneration:0,searchBodies:new Map(),searchReads:new Map(),searchRoles:new Map(),adjacency:new Map(),folderScope:"",plugin:{settings:{display:{showLinkedInSearch:false,nodeSize:1},forces:{aspect:1}},logDiagnostic:()=>{}},renderGraph:()=>{},updateGraphCount:()=>{},syncWorkerVisibility:()=>{},nodeDisplayAllowed:()=>true,app:{vault:{getAbstractFileByPath:(path:string)=>new File(path),cachedRead:async()=>""},metadataCache:{getFileCache:()=>({})}},labelOffsets:new Map(),labelLayoutTargets:new Map(),labelDirections:new Map(),views:new Map(),visibility:new Map(),activeLenses:new Set(),nodeIndex:new Map(),scale:1,offset:{x:500,y:400},contentEl:{clientWidth:1000,clientHeight:800},lastLabelLayout:0,labelLayoutDirty:true,positionLabelsAndLeaders:()=>{},getLabelMetrics:()=>({width:100,height:24,radius:8})});
  view.labelMotion=new Map();
  Object.assign(view, {
    fadingRoles: new Map(),
    searchMatches: new Set(),
    resultDensity: 0,
    workerNodeIds: new Set(),
    searchExtraLabels: new Set(),
    searchPreview: false,
    textRasterPending: [],
    visibilityTransitions: new Map(),
    edgeViews: new Map(),
    pendingEdgeViews: new Set(),
    incidentEdgeKeys: new Map(),
    edgeIndex: new Map(),
    framingUntil: 0,
    admissionCursor: 0,
    renderedDelta: 16.67,
    animateNodeVisibility: () => {},
    logicalNodeScale: 1,
    cameraViewport: () => ({ width: 1000, height: 800 }),
    scheduleFraming: () => {},
    renderIdle: { changed() {} },
    displayLabels: new Map(),
    animatingLabelReveals: new Set(),
  });
  view.plugin.settings.display.recenterMultiplier = 1;
  return{view,frames,advance:(ms=80)=>{now+=ms}};
}

export const node=(id:string,x=0,y=0,radius=12)=>({id,path:id,label:id.replace(".md",""),x,y,radius,degree:4,visible:true});
