import test from "node:test";
import assert from "node:assert/strict";
import { graphViewHarness } from "./helpers/graph-view-harness.ts";

test("native activation can focus a checkbox after click and graph search recovers the caret",async()=>{
  const {view}=graphViewHarness();
  const document={activeElement:null as object|null,body:{}};
  const search={focus:()=>{document.activeElement=search}};
  const checkbox={closest:()=>null};
  const listeners=new Map<string,()=>void>();
  view.contentEl.ownerDocument=document;
  view.contentEl.contains=(element:object)=>element===checkbox||element===search;
  view.searchInput=search;
  view.graphOwnsKeyboard=()=>true;
  view.registerDomEvent=(_host:object,event:string,handler:()=>void)=>listeners.set(event,handler);
  view.bindGraphFocus();
  document.activeElement=search;
  listeners.get("click")!();
  document.activeElement=checkbox;
  listeners.get("change")!();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(document.activeElement,search);
});

test("a saved name stays in its preset field and survives a panel rebuild",()=>{
  const {view}=graphViewHarness();
  class Element {
    tag:string;
    text:string;
    constructor(tag:string,text=""){this.tag=tag;this.text=text}
    children:Element[]=[];
    value="";
    disabled=false;
    onchange?:()=>void;
    onclick?:()=>void;
    empty(){this.children=[]}
    createDiv(){return this.createEl("div")}
    createEl(tag:string,options:{value?:string;text?:string}={}){
      const child=new Element(tag,options.text);
      child.value=options.value??"";
      this.children.push(child);
      return child;
    }
  }
  const search={value:"kingmaker"};
  view.searchInput=search;
  view.presetDrafts=new Map();
  view.pushHistory=()=>{};
  let focusReturns=0,loaded:unknown;
  view.finishPanelEdit=()=>focusReturns++;
  const panel=new Element("panel"),presets={Dawson:{opacity:.7}};
  const mount=()=>view.createPresetControls(panel,"Display",presets,()=>({opacity:1}),(preset:unknown)=>{loaded=preset});
  mount();
  const row=panel.children[0]!;
  const [name,picker]=row.children[0]!.children;
  picker!.value="Dawson";
  picker!.onchange!();
  assert.equal(name!.value,"Dawson");
  assert.equal(search.value,"kingmaker");
  assert.equal(focusReturns,1);
  panel.empty();
  mount();
  const rebuilt=panel.children[0]!;
  assert.equal(rebuilt.children[0]!.children[0]!.value,"Dawson");
  rebuilt.children.find(child=>child.text==="Load")!.onclick!();
  assert.deepEqual(loaded,presets.Dawson);
  assert.notEqual(loaded,presets.Dawson);
});

test("graph undo and redo own the shortcuts while the graph search retains its caret",()=>{
  const {view}=graphViewHarness();
  const search={value:"kingmaker",selectionStart:2,selectionEnd:2};
  const history={disabled:false};
  const document={activeElement:search,hasFocus:()=>true,querySelectorAll:()=>[],body:{}};
  view.contentEl.ownerDocument=document;
  view.contentEl.querySelector=()=>history;
  view.app.workspace={getActiveViewOfType:()=>view};
  view.searchInput=search;
  const calls:string[]=[];
  view.undoSettings=()=>calls.push("undo");
  view.redoSettings=()=>calls.push("redo");
  const press=(shiftKey:boolean)=>{
    const event={target:search,key:shiftKey?"Z":"z",ctrlKey:true,shiftKey,defaultPrevented:false,
      preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){}};
    view.handleGraphKey(event);
    return event.defaultPrevented;
  };
  assert.equal(press(false),true);
  assert.equal(press(true),true);
  history.disabled=true;
  assert.equal(press(false),false);
  assert.deepEqual(calls,["undo","redo"]);
  assert.equal(document.activeElement,search);
  assert.deepEqual([search.value,search.selectionStart,search.selectionEnd],["kingmaker",2,2]);
});
