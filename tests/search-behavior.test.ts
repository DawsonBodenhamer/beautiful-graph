import test from "node:test";
import assert from "node:assert/strict";
import {graphViewHarness,node} from "./helpers/graph-view-harness.ts";
import { searchDensity, searchForceProfile, searchLabelsWithRoom } from "../src/search-layout.ts";
import { worldNodeRadius } from "../src/graph-metrics.ts";

test("typing into the toolbar filters the graph through its input handler",async()=>{
  class Element extends EventTarget {
    value="";hidden=false;checked=false;placeholder="";children:Element[]=[];
    createEl(_tag:string,options:any={}){const child=new Element();Object.assign(child,options);this.children.push(child);return child}
    createDiv(){return this.createEl("div")}
    createSpan(){return this.createEl("span")}
  }
  const{view}=graphViewHarness();view.contentEl=new Element();view.model.nodes=[node("alpha.md"),node("beta.md")];view.createToolbar();
  view.searchInput.value="alpha";view.searchInput.dispatchEvent(new Event("input"));
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(view.searchRoles.get("alpha.md"),"match");assert.equal(view.model.nodes[1].visible,false);
});

test("search applies matches even when another note cannot be read",async()=>{
  const{view}=graphViewHarness();view.model.nodes=[node("alpha.md"),node("unreadable.md"),node("other.md")];
  view.app.vault.cachedRead=async(file:{path:string})=>{if(file.path==="unreadable.md")throw new Error("file unavailable");return""};
  await view.applySearch("alpha");
  assert.equal(view.model.nodes[0].visible,true);assert.equal(view.model.nodes[2].visible,false);
  assert.equal(view.searchRoles.get("alpha.md"),"match");
});

test("search filters titles before delayed body reads complete and clearing wins",async()=>{
  const{view}=graphViewHarness();view.model.nodes=[node("alpha.md"),node("other.md")];
  let resolve!:()=>void;const pending=new Promise<void>(done=>resolve=done);view.app.vault.cachedRead=async()=>{await pending;return"alpha"};
  const searching=view.applySearch("alpha");
  assert.equal(view.model.nodes[1].visible,false,"input must produce a result before all reads finish");
  await view.applySearch("");resolve();await searching;
  assert.ok(view.model.nodes.every((n:{visible:boolean})=>n.visible));assert.equal(view.searchRoles.size,0);
});

test("new queries supersede pending old search results",async()=>{
  const{view}=graphViewHarness();view.model.nodes=[node("alpha.md"),node("beta.md")];
  let resolve!:()=>void;const pending=new Promise<void>(done=>resolve=done);view.app.vault.cachedRead=async()=>{await pending;return""};
  const older=view.applySearch("alpha"),newer=view.applySearch("beta");resolve();await Promise.all([older,newer]);
  assert.equal(view.model.nodes[0].visible,false);assert.equal(view.model.nodes[1].visible,true);
});

test("body matches and linked context remain supported; failed reads can retry",async()=>{
  const{view}=graphViewHarness();view.model.nodes=[node("a.md"),node("b.md"),node("c.md")];view.adjacency.set("a.md",new Set(["b.md"]));
  let fail=true;view.app.vault.cachedRead=async(file:{path:string})=>{if(file.path!=="a.md")return"";if(fail)throw new Error("temporarily unavailable");return"body-only-token"};
  await view.applySearch("body-only-token");assert.equal(view.model.nodes[0].visible,false);
  fail=false;view.plugin.settings.display.showLinkedInSearch=true;await view.applySearch("body-only-token");
  assert.equal(view.searchRoles.get("a.md"),"match");assert.equal(view.searchRoles.get("b.md"),"context");assert.equal(view.model.nodes[1].visible,true);assert.equal(view.model.nodes[2].visible,false);
});

test("a background refresh preserves settled body matches until a fresh result is ready",async()=>{
  const {view}=graphViewHarness();
  const result=node("a.md"),other=node("b.md");
  view.model.nodes=[result,other];
  let reads:string[]=[];
  view.app.vault.cachedRead=async(file:{path:string})=>{
    reads.push(file.path);
    return file.path===result.path?"body-only-token":"";
  };
  await view.applySearch("body-only-token");
  assert.equal(result.visible,true);
  assert.equal(other.visible,false);
  reads=[];

  const transitions:string[][]=[];
  view.animateNodeVisibility=(changed:string[])=>transitions.push(Array.from(changed));
  view.syncWorkerVisibility=(changed:string[])=>transitions.push(Array.from(changed));
  view.scheduleModelRefresh=()=>{};
  await view.applySearch("body-only-token");
  assert.deepEqual(reads,[],"metadata-only refreshes should reuse existing note bodies");

  let release!:(body:string)=>void;
  view.app.vault.cachedRead=(file:{path:string})=>{
    reads.push(file.path);
    return new Promise<string>(resolve=>release=resolve);
  };
  view.invalidateSearchBody(result.path);
  const unchanged=view.applySearch("body-only-token");
  assert.equal(result.visible,true);
  assert.deepEqual(transitions,[]);
  release("body-only-token");
  await unchanged;
  assert.deepEqual(reads,[result.path],"only the changed note needs to be read");
  assert.deepEqual(transitions,[]);

  view.invalidateSearchBody(result.path);
  const changed=view.applySearch("body-only-token");
  assert.equal(result.visible,true);
  release("the matching text was removed");
  await changed;
  assert.equal(result.visible,false);
  assert.deepEqual(transitions,[[result.id]]);
});

test("a refresh ignores a note read invalidated by another change",async()=>{
  const {view}=graphViewHarness();
  const result=node("a.md");
  view.model.nodes=[result];
  view.app.vault.cachedRead=async()=>"body-only-token";
  await view.applySearch("body-only-token");
  view.scheduleModelRefresh=()=>{};
  let release!:(body:string)=>void;
  view.app.vault.cachedRead=()=>new Promise<string>(resolve=>release=resolve);
  view.invalidateSearchBody(result.path);
  const stale=view.applySearch("body-only-token");
  view.invalidateSearchBody(result.path);
  release("stale update");
  await stale;
  assert.equal(result.visible,true);
  assert.equal(view.searchBodies.has(result.path),false);
});

test("undersized graph labels do not remove searchable text from a full title",async()=>{
  const {view}=graphViewHarness();
  const result=node("a.md");
  result.label="1234567890".repeat(10)+" Searchable suffix";
  assert.match(view.displayLabel(result.label).text,/…$/u);
  assert.doesNotMatch(view.displayLabel(result.label).text,/suffix/u);
  view.model.nodes=[result];
  await view.applySearch("searchable suffix");
  assert.equal(view.searchRoles.get(result.id),"match");
});

test("the same force field changes continuously from KI and KIN to kingmaker", () => {
  const overview={minX:-5400,maxX:5400,minY:-3200,maxY:3200};
  const viewport={width:1869,height:998,insetBottom:76};
  const profiles=[2172,1906,836,93].map(count=>searchForceProfile(count,2197,overview,viewport,1.1)!);
  for(let i=1;i<profiles.length;i++){
    assert.ok(profiles[i]!.populationRatio>profiles[i-1]!.populationRatio);
    assert.ok(profiles[i]!.density>profiles[i-1]!.density);
  }
  assert.equal(profiles[0]!.radiusX,profiles[3]!.radiusX);
  assert.equal(profiles[0]!.radiusY,profiles[3]!.radiusY);
  assert.ok(profiles[3]!.radiusX>profiles[3]!.radiusY);
  assert.equal(searchForceProfile(0,2197,overview,viewport,1.1),undefined);
  assert.equal(searchForceProfile(2197,2197,overview,viewport,1.1),undefined);
});

test("sparse results triple the smallest radius and add 15 percent to the largest while keeping order", () => {
  const broad={min:4,max:32,density:searchDensity(2172,2197)};
  const sparse={...broad,density:searchDensity(93,2197)};
  assert.ok(worldNodeRadius(4,1,4,false,broad)<4.01);
  assert.ok(worldNodeRadius(4,1,4,false,sparse)>11.99);
  assert.ok(Math.abs(worldNodeRadius(32,1,4,false,sparse)-36.8)<.001);
  assert.ok(worldNodeRadius(13,1,4,false,sparse)>worldNodeRadius(4,1,4,false,sparse));
  assert.ok(worldNodeRadius(13,1,4,false,sparse)<worldNodeRadius(32,1,4,false,sparse));
  assert.equal(worldNodeRadius(4,3.5,4,true,sparse),worldNodeRadius(4,3.5,4,true));
});

test("active folder or group visibility uses the same continuous sizing as search", () => {
  const {view}=graphViewHarness();
  const leaf=node("leaf",0,0,4);
  view.model.nodes=[leaf,...Array.from({length:2196},(_,i)=>node(String(i),0,0,i%20===0?32:6))];
  view.applyScopeFlags();
  assert.equal(view.nodeWorldRadius(leaf),4);
  view.nodeDisplayAllowed=(candidate:{id:string})=>candidate===leaf||Number(candidate.id)<92;
  view.refreshScopeVisibility();
  assert.ok(view.nodeWorldRadius(leaf)>11.99);
  view.nodeDisplayAllowed=()=>true;
  view.refreshScopeVisibility();
  assert.equal(view.nodeWorldRadius(leaf),4);
});

test("the K regression keeps overview labels and camera with a small physical adjustment", () => {
  const {view}=graphViewHarness();
  view.model.nodes=Array.from({length:2197},(_,i)=>({...node(i<2172?"k-note-"+i:"excluded-"+i,i%41,i%89),hub:i%4===0}));
  view.search="k";
  let heat=0;
  view.syncWorkerVisibility=(changes:string[],_force:boolean,options:{heat:number})=>{
    assert.equal(changes.length,25);
    heat=options.heat;
  };
  view.scheduleFraming=()=>assert.fail("broad search must leave the overview centered");
  view.applySearchResults(view.model.nodes,"k");
  assert.equal(view.searchMatches.size,2172);
  assert.equal(view.model.nodes.filter(n=>view.searchLabelPriority(n)).length,0);
  assert.ok(heat>=.3&&heat<.31);
});

test("metadata preview may show matches but never composes a provisional narrow layout", () => {
  const {view}=graphViewHarness();
  view.model.nodes=Array.from({length:120},(_,i)=>({...node(i===0?"kingmaker":"other"+i),hub:i%3===0}));
  view.search="kingmaker";
  view.syncWorkerVisibility=()=>assert.fail("preview may not change the worker topology");
  view.scheduleFraming=()=>assert.fail("preview may not move the camera");
  view.applySearchResults(view.model.nodes,"kingmaker",true);
  assert.equal(view.searchMatches.size,1);
  assert.equal(view.resultDensity,0);
  assert.equal(view.searchLabelPriority(view.model.nodes[0]),false);
});

test("graph canvas keys insert once, preserve input editing, and cancel a pending query on Escape", () => {
  const { view } = graphViewHarness();
  const canvas = { closest: () => null };
  const document = { hasFocus: () => true, querySelectorAll: () => [], body: {} };
  view.contentEl.ownerDocument = document;
  view.contentEl.contains = (element: unknown) => element === canvas;
  view.app.workspace = { getActiveViewOfType: () => view };
  view.searchInput = {
    value: "",
    focus() {},
    setRangeText(text: string) { this.value += text; },
  };
  const press = (target: unknown, key: string) => {
    const event = { target, key, preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() {}, defaultPrevented: false };
    view.handleGraphKey(event);
    return event.defaultPrevented;
  };
  assert.equal(press(canvas, "k"), true);
  assert.equal(view.searchInput.value, "k");
  assert.equal(press(view.searchInput, "i"), false);
  assert.equal(press(canvas, "Escape"), true);
  assert.equal(view.searchInput.value, "");
  assert.equal(view.searchTimer, undefined);
  assert.equal(press({ closest: () => ({}) }, "a"), false);
});

test("clearing a broad query restores coordinates from before an earlier narrow query", async () => {
  const { view } = graphViewHarness();
  view.model.nodes = [node("note alpha.md", 10, 20), node("note beta.md", 30, 40)];
  const workerMessages: Array<{ type: string; search: unknown }> = [];
  view.worker = { postMessage: (message: typeof workerMessages[number]) => workerMessages.push(message) };
  view.syncCollisionWeights = () => {};
  let restored: Map<string,{x:number;y:number}> | undefined;
  view.syncWorkerVisibility = (_ids:string[],_force:boolean,options:{restore?:boolean}) => {
    if(options?.restore)restored=view.searchOrigin;
  };
  await view.applySearch("alpha");
  view.model.nodes[0].x = 700;
  await view.applySearch("note");
  await view.applySearch("");
  assert.equal(restored?.get("note alpha.md")?.x,10);
  assert.equal(restored?.get("note beta.md")?.x,30);
  assert.deepEqual(workerMessages.at(-1)?.search,undefined);
});

test("a single result at the world origin uses the visible pane for its label", () => {
  const { view } = graphViewHarness();
  view.search = "leaf";
  view.searchMatches.add("leaf.md");
  view.lastViewport = { width: 1600, height: 940, insetBottom: 60 };
  view.model.nodes = [node("leaf.md",0,0,4)];
  const envelope = view.labelEnvelope();
  assert.equal(envelope.x, 800);
  assert.equal(envelope.y, 440);
  assert.ok(envelope.rx > 800 && envelope.ry > 440);
});

test("search reserves room for hub labels before adding ordinary labels", () => {
  const matches = [
    {id:"leaf-near", width:200,height:24, radius:8, priority:false},
    {id:"hub", width:95,height:24, radius:22, priority:true},
    {id:"leaf-far", width:115,height:24, radius:6, priority:false},
  ];
  const anchors = new Map([["leaf-near",{x:25,y:10}],["hub",{x:0,y:0}],["leaf-far",{x:320,y:0}]]);
  assert.deepEqual([...searchLabelsWithRoom(matches,anchors,1)], ["hub","leaf-far"]);
  assert.deepEqual([...searchLabelsWithRoom(matches,anchors,.25)], ["hub"]);
});

test("admitted search labels survive transient crowding as their notes move", () => {
  const matches=[
    {id:"hub",width:120,height:24,radius:18,priority:true},
    {id:"leaf",width:125,height:24,radius:16,priority:false},
  ];
  const positions=new Map([["hub",{x:0,y:0}],["leaf",{x:300,y:0}]]);
  const admitted=searchLabelsWithRoom(matches,positions,1);
  positions.set("leaf",{x:60,y:0});
  assert.deepEqual([...searchLabelsWithRoom(matches,positions,1,admitted)],["hub","leaf"]);
  assert.deepEqual([...searchLabelsWithRoom(matches.slice(0,1),positions,1,admitted)],["hub"]);
});

test("search spacing checks the full width of enlarged labels beyond the old fixed neighborhood",()=>{
  const wide=[{id:"hub",width:440,height:50,radius:18,priority:true},{id:"leaf",width:440,height:50,radius:16,priority:false}];
  const positions=new Map([["hub",{x:0,y:0}],["leaf",{x:275,y:55}]]);
  assert.deepEqual([...searchLabelsWithRoom(wide,positions,1)],["hub"]);
  assert.deepEqual([...searchLabelsWithRoom(wide.map(item=>({...item,width:item.width/2,height:item.height/2})),positions,1)],["hub","leaf"]);
});

test("a sharp reduction eases survivor radii and keeps departing nodes at their displayed size", () => {
  const {view}=graphViewHarness();
  view.nodeWorldRadius=()=>60;
  view.presentationInvalidation={mark(){}};
  view.renderIdle={changed(){}};
  const survivor={node:node("survives"),renderedRadius:20};
  const departing={node:{...node("leaves"),visible:false},renderedRadius:35};
  const first=view.advanceNodeRadius(survivor);
  assert.ok(first>20&&first<60);
  assert.equal(view.advanceNodeRadius(departing),35);
  for(let i=0;i<80;i++)view.advanceNodeRadius(survivor);
  assert.equal(survivor.renderedRadius,60);
});
