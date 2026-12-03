import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clampNumericValue, formatNumericValue, numericDragMultiplier, quantizeNumericValue, textFadeMaximum } from "../src/numeric-control.ts";
import { graphViewHarness } from "./helpers/graph-view-harness.ts";

const spec={min:-2,max:2,step:.01};
test("numeric values clamp visibly and reject non-finite input",()=>{assert.equal(clampNumericValue(9,spec),2);assert.equal(clampNumericValue(-9,spec),-2);assert.equal(clampNumericValue(Number.NaN,spec),-2);assert.equal(quantizeNumericValue(.126,spec),.13)});
test("scrub modifiers provide precision and coarse movement",()=>{assert.equal(numericDragMultiplier(false,false),1);assert.equal(numericDragMultiplier(true,false),.1);assert.equal(numericDragMultiplier(false,true),10);assert.equal(numericDragMultiplier(true,true),.1)});
test("formatting exposes the shortest lossless decimal",()=>{for(const value of [0,.001,1.147,25000,-2])assert.equal(Number(formatNumericValue(value)),value)});
test("text fade maximum follows visible base radius and node size with hard safety bounds",()=>{assert.equal(textFadeMaximum(1,1),80);assert.equal(textFadeMaximum(30,2),240);assert.equal(textFadeMaximum(1000,16),4096)});
test("numeric readouts use scrubbing and editing",()=>{
  const source=readFileSync(new URL("../src/graph-view.ts",import.meta.url),"utf8");
  const readouts=source.slice(source.indexOf("private numericControl("),source.indexOf("private textFadeMaximum("));
  assert.match(readouts,/readout\.ondblclick/);
  assert.match(readouts,/setPointerCapture/);
  assert.match(readouts,/reset\.onclick=.*apply\(config\.resetValue,true\)/);
  assert.doesNotMatch(readouts,/type:"range"/);
});

test("the shared Display controls default to 50 opacity, 120 shadow and 100 size",()=>{
  const {view}=graphViewHarness();
  const configs=new Map<string,{value:number;resetValue:number;min:number;max:number;onChange:(value:number,final:boolean)=>void}>();
  const body={createEl:()=>({})};
  view.createPanel=(_id:string,_title:string,fill:(host:typeof body)=>void)=>fill(body);
  view.numericControl=(_host:unknown,config:{label:string;value:number;resetValue:number;min:number;max:number;onChange:(value:number,final:boolean)=>void})=>{
    configs.set(config.label,config);
    return {setValue(){}};
  };
  view.toggle=()=>({});
  view.addPresetControls=()=>{};
  const changes:string[]=[];
  view.changedFor=(event:string)=>changes.push(event);
  view.plugin.persistData=()=>changes.push("persist");
  view.createDisplayPanel();
  const opacity=configs.get("Label Opacity")!,shadow=configs.get("Drop Shadow Intensity")!,size=configs.get("Label Size")!;
  assert.deepEqual([opacity.value,opacity.resetValue,opacity.max],[50,50,100]);
  assert.deepEqual([shadow.value,shadow.resetValue,shadow.max],[120,120,200]);
  assert.deepEqual([size.value,size.resetValue,size.min,size.max],[100,100,50,200]);
  assert.deepEqual(changes,[]);
  opacity.onChange(65,false);
  shadow.onChange(125,true);
  size.onChange(200,false);
  assert.equal(view.plugin.settings.display.labelOpacity,.65);
  assert.equal(view.plugin.settings.display.labelShadowIntensity,1.25);
  assert.equal(view.plugin.settings.display.labelSize,2);
  assert.deepEqual(changes,["label-presentation","persist","label-presentation","label-presentation"]);
});

test("opening Display lays out only the changed panels and requests a graph repaint",()=>{
  const {view}=graphViewHarness();
  class PanelElement {
    attrs:Record<string,string>={};
    classes=new Set<string>();
    classList={contains:(name:string)=>this.classes.has(name)};
    children:PanelElement[]=[];
    clientWidth=1000;
    clientHeight=800;
    style={};
    textContent="";
    onclick?: (event:{stopPropagation:()=>void})=>void;
    createEl(_tag:string,options:{cls?:string;text?:string}={}){
      const child=new PanelElement();
      for(const name of options.cls?.split(" ")??[])child.classes.add(name);
      child.textContent=options.text??"";
      this.children.push(child);
      return child;
    }
    createDiv(options?:{cls?:string}){return this.createEl("div",options)}
    createSpan(options?:{text?:string}){return this.createEl("span",options)}
    toggleClass(name:string,active:boolean){if(active)this.classes.add(name);else this.classes.delete(name)}
    addEventListener(){}
    querySelector(selector:string){return this.children.find(child=>child.classes.has(selector.slice(1)))??null}
  }
  const root=new PanelElement();
  view.contentEl=root;
  view.plugin.settings.panels={display:{collapsed:true},ambience:{collapsed:true},groups:{collapsed:true},forces:{collapsed:true}};
  const passes:string[]=[];
  view.applyPanelGeometry=(_panel:PanelElement,id:string,anchor=id)=>passes.push(`${id}:${anchor}`);
  view.layoutPanels=()=>passes.push("all panels");
  view.changedFor=(event:string)=>passes.push(event);
  view.pushHistory=()=>{};
  view.plugin.persistData=()=>{};
  view.createPanel("display","Display",()=>{});
  view.createPanel("ambience","Ambience",()=>{});
  view.refreshGlobalGuiControls();
  assert.ok(root.children[1]!.classes.has("is-all-collapsed"));
  const panel=root.children[0]!;
  const collapse=panel.children[0]!.children[1]!.children[1]!;
  passes.length=0;
  collapse.onclick!({stopPropagation(){}});
  assert.deepEqual(passes,["display:display","ambience:ambience","panel"]);
  assert.equal(panel.classes.has("is-collapsed"),false);
  assert.equal(root.children[1]!.classes.has("is-all-collapsed"),false);

  view.plugin.settings.panels.forces.collapsed=false;
  passes.length=0;
  collapse.onclick!({stopPropagation(){}});
  assert.deepEqual(passes,["display:display","panel"]);

  root.clientWidth=800;
  view.activePanelId="display";
  passes.length=0;
  collapse.onclick!({stopPropagation(){}});
  assert.deepEqual(passes,["display:groups","panel"]);

  view.plugin.settings.panels.forces.collapsed=true;
  passes.length=0;
  collapse.onclick!({stopPropagation(){}});
  assert.deepEqual(passes,["all panels","panel"]);
  assert.equal(view.activePanelId,"ambience");
});

test("opening pinned Display keeps bottom and right insets without reading the old box",()=>{
  const {view}=graphViewHarness();
  const body={style:{}};
  const fixed={style:{},querySelector:()=>body,classList:{contains:()=>false},
    get offsetHeight(){throw new Error("Pinned resizing should not lay out an expanded panel at its old top coordinate")}};
  const state={pinned:true,collapsed:true,autoHeight:true,width:.13};
  view.plugin.settings.panels={display:state};
  view.contentEl.clientWidth=1040;
  view.contentEl.clientHeight=760;
  view.applyPanelGeometry(fixed,"display");
  assert.deepEqual(fixed.style,{width:"190px",height:"42px",left:"auto",right:"3%",top:"auto",bottom:"3%"});
  state.collapsed=false;
  view.applyPanelGeometry(fixed,"display");
  assert.deepEqual(fixed.style,{width:"190px",height:"auto",left:"auto",right:"3%",top:"auto",bottom:"3%"});
});

test("panel mouse presses preserve search and let explicit editors receive focus",()=>{
  const {view}=graphViewHarness();
  const document={activeElement:null as object|null};
  const search={focus:()=>{document.activeElement=search}};
  view.contentEl.ownerDocument=document;
  view.searchInput=search;
  view.graphOwnsKeyboard=()=>true;
  view.contentEl.contains=()=>true;
  const target=(inPanel:boolean,editor=false)=>({closest(selector:string){return (selector.startsWith(".beautiful")?inPanel:editor)?this:null}});
  const press=(element:object)=>{
    let prevented=false;
    view.preserveSearchOnMouseDown({button:0,target:element,preventDefault(){prevented=true}});
    return prevented;
  };
  document.activeElement=search;
  assert.equal(press(target(true)),true);
  assert.equal(document.activeElement,search);
  const existingTextField=target(true,true);
  assert.equal(press(existingTextField),false);
  assert.equal(document.activeElement,search);
  document.activeElement=existingTextField;
  assert.equal(press(existingTextField),false);
  assert.equal(document.activeElement,existingTextField);
  assert.equal(press(target(true)),true);
  assert.equal(document.activeElement,search);
  assert.equal(press(target(false)),false);
});

test("numeric drags retain search and double-clicked editing returns it on Enter or Escape",()=>{
  const {view}=graphViewHarness();
  let active="search",captured=false;
  const control={
    value:"",readOnly:true,
    onpointerdown() {},onpointermove() {},onpointerup() {},ondblclick() {},onkeydown() {},onblur() {},
    setPointerCapture:()=>{captured=true},
    hasPointerCapture:()=>captured,
    releasePointerCapture:()=>{captured=false},
    focus:()=>{active="numeric"},
    select() {},
    blur:()=>{active="";control.onblur()},
  };
  view.pushHistory=()=>{};
  view.restoreSearchFocus=()=>{active="search"};
  const host={createDiv:()=>({createSpan:()=>({}),createEl:(tag:string)=>tag==="input"?control:{}})};
  const values:number[]=[];
  view.numericControl(host,{label:"Test",min:0,max:100,step:1,value:50,resetValue:100,onChange:(value:number)=>values.push(value)});
  const event={button:0,pointerId:1,clientX:10,preventDefault(){}};
  control.onpointerdown(event);
  control.onpointermove({...event,clientX:15});
  control.onpointerup(event);
  assert.equal(active,"search");
  assert.equal(control.value,"55");
  assert.equal(values.at(-1),55);
  control.ondblclick(event);
  assert.equal(active,"numeric");
  assert.equal(control.readOnly,false);
  control.value="25";
  control.onkeydown({...event,key:"Enter"});
  assert.equal(active,"search");
  assert.equal(values.at(-1),25);
  control.ondblclick(event);
  control.value="90";
  control.onkeydown({...event,key:"Escape"});
  assert.equal(active,"search");
  assert.equal(control.value,"25");
  assert.equal(values.at(-1),25);
});
