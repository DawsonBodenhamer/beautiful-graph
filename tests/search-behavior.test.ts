import test from "node:test";
import assert from "node:assert/strict";
import {graphViewHarness,node} from "./helpers/graph-view-harness.ts";
import { searchDensity, searchForceProfile } from "../src/search-layout.ts";
import { responsiveLogicalScale, searchNodeSizeMultiplier, sparseSearchRadiusLift, worldNodeRadius } from "../src/graph-metrics.ts";
import { worldViewport } from "../src/renderer-lifecycle.ts";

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
  view.setOverviewTarget=()=>{};
  const workerRequests:string[][]=[];
  view.syncWorkerVisibility=()=>workerRequests.push(view.model.nodes.filter((n:{visible:boolean})=>n.visible).map((n:{id:string})=>n.id));
  const searching=view.applySearch("alpha");
  assert.equal(view.model.nodes[1].visible,false,"input must produce a result before all reads finish");
  assert.deepEqual(workerRequests,[["alpha.md"]],"the worker already has the preview topology");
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
  assert.match(view.displayLabel(result.label).text,/… Searchable suffix$/u);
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
  const overview=view.nodeWorldRadius(leaf);
  assert.ok(overview>4&&overview<6);
  view.nodeDisplayAllowed=(candidate:{id:string})=>candidate===leaf||Number(candidate.id)<92;
  view.refreshScopeVisibility();
  assert.ok(view.nodeWorldRadius(leaf)>11.99);
  view.nodeDisplayAllowed=()=>true;
  view.refreshScopeVisibility();
  assert.equal(view.nodeWorldRadius(leaf),overview);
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
  let framed=false;
  view.scheduleFraming=()=>{framed=true};
  view.applySearchResults(view.model.nodes,"k");
  assert.equal(view.searchMatches.size,2172);
  assert.equal(framed,true);
  assert.equal(view.model.nodes.filter(n=>view.searchLabelPriority(n)).length,0);
  assert.ok(heat>=.3&&heat<.31);
});

test("metadata preview sends the provisional topology while holding the camera", () => {
  const {view}=graphViewHarness();
  view.model.nodes=Array.from({length:120},(_,i)=>({...node(i===0?"kingmaker":"other"+i),hub:i%3===0}));
  view.search="kingmaker";
  const changes:string[][]=[];
  view.syncWorkerVisibility=(ids:string[])=>changes.push([...ids]);
  view.scheduleFraming=()=>assert.fail("preview may not move the camera");
  view.applySearchResults(view.model.nodes,"kingmaker",true);
  assert.equal(view.searchMatches.size,1);
  assert.equal(changes[0]?.length,119);
  assert.ok(view.resultDensity>.9);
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
  view.setOverviewTarget = () => {};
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

test("Label Threshold governs hub and ordinary labels in full, filtered, and small graphs",()=>{
  const {view}=graphViewHarness();
  view.startupPhase="complete";
  view.scale=1;
  const settings=view.plugin.settings.display;
  for(const matches of [0,1,15,110]){
    view.searchMatches=new Set(Array.from({length:matches},(_,i)=>String(i)));
    view.resultDensity=matches ? .95 : 0;
    for(const hub of [true,false]){
      const match={...node("0",0,0,30),hub,alwaysLabel:false};
      view.searchRoles.set(match.id,matches?"match":"normal");
      view.visibility.set(match.id,1);
      view.nodeIndex.set(match.id,match);
      view.views.set(match.id,{node:match,renderedRadius:30});
      settings.labelThreshold=40;
      assert.equal(view.labelCreationEligible(match),true);
      settings.labelThreshold=80;
      assert.equal(view.labelCreationEligible(match),false);
    }
  }
});

test("brief crowding does not flip label admission during search",()=>{
  const {view}=graphViewHarness();
  view.presentationInvalidation={mark(){}};
  const rendered={labelPlaced:true};
  view.settleLabelPlacement(rendered,false,100);
  view.settleLabelPlacement(rendered,true,117);
  assert.equal(rendered.labelPlaced,true);
  view.settleLabelPlacement(rendered,false,200);
  view.settleLabelPlacement(rendered,false,295);
  assert.equal(rendered.labelPlaced,true);
  view.settleLabelPlacement(rendered,false,311);
  assert.equal(rendered.labelPlaced,false);
  view.settleLabelPlacement(rendered,true,330);
  view.settleLabelPlacement(rendered,true,440);
  assert.equal(rendered.labelPlaced,true);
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

test("group and root indexes match the largest ordinary search result",()=>{
  const {view}=graphViewHarness();
  const hub={...node("hub.md",0,0,40),alwaysLabel:false};
  const ordinary={...node("other.md",120,0,12),alwaysLabel:false};
  const group={...node("wiki/index.md",100,0,44),baseRadius:10,alwaysLabel:true};
  const root={...node("index.md",-100,0,44),baseRadius:20,alwaysLabel:true};
  view.model.nodes=[hub,ordinary,group,root,...Array.from({length:100},(_,i)=>node(`other-${i}.md`))];
  view.search="test";
  view.searchMatches=new Set([hub.id,ordinary.id,group.id,root.id]);
  for(const id of view.searchMatches)view.searchRoles.set(id,"match");
  view.refreshNodeSizing();
  for(const size of [.5,3.8,10]){
    view.plugin.settings.display.nodeSize=size;
    assert.equal(view.nodeWorldRadius(group),view.nodeWorldRadius(hub));
    assert.equal(view.nodeWorldRadius(root),view.nodeWorldRadius(group));
    assert.equal(view.nodeWorldRadius(hub),40*size,"the largest match reaches the natural overview size");
  }
});

test("search normalizes the largest matching radius and caps provisional boosts at the overview size",()=>{
  assert.equal(searchNodeSizeMultiplier(36,36),1);
  assert.equal(searchNodeSizeMultiplier(18,36),2);
  assert.equal(searchNodeSizeMultiplier(0,36),1);
  const {view}=graphViewHarness(),match=node("match.md",0,0,3.5),peer=node("peer.md");
  const overview={...node("overview.md",0,0,36),visible:false};
  view.model.nodes=[match,peer,overview];
  view.search="match";
  view.searchMatches=new Set([match.id]);
  view.searchRoles.set(match.id,"match");
  view.refreshNodeSizing();
  assert.equal(view.nodeWorldRadius(match),36);
  view.workerCollisionRadii=new Map([[match.id,62]]);
  view.searchResizeTimer=1;
  assert.equal(view.collisionNodeRadius(match),62);
  view.searchResizeTimer=undefined;
  assert.equal(view.collisionNodeRadius(match),36);
  view.searchPreview=true;
  view.refreshNodeSizing();
  assert.equal(view.searchNodeScale,36/3.5,"provisional results keep the confirmed boost when it fits");
  view.model.edges=[{source:match.id,target:peer.id,forward:true,reverse:false,relationship:"cross"}];
  view.refreshNodeSizing();
  assert.ok(Math.abs(view.nodeWorldRadius(match)-36)<1e-9,"a provisional hub may not outgrow the overview peak");
  view.searchPreview=false;
  view.refreshNodeSizing();
  assert.ok(Math.abs(view.nodeWorldRadius(match)-36)<1e-9);
});

test("a filtered hub ranks by its remaining connections, including visible context",()=>{
  const {view}=graphViewHarness();
  const formerHub={...node("projects/index.md",0,0,32),hub:true};
  const localHub=node("local.md",0,0,30);
  const peers=Array.from({length:13},(_,i)=>node(`peer-${i}.md`));
  const link=(source:string,target:string)=>({source,target,forward:true,reverse:false,relationship:"cross"});
  view.model={nodes:[formerHub,localHub,...peers],edges:[
    ...peers.map(peer=>link(formerHub.id,peer.id)),...peers.slice(0,12).map(peer=>link(localHub.id,peer.id)),
  ]};
  view.search="local";
  view.searchMatches=new Set([formerHub.id,localHub.id]);
  for(const id of view.searchMatches)view.searchRoles.set(id,"match");
  for(const peer of peers){peer.visible=peer===peers[0];view.searchRoles.set(peer.id,"context");}
  view.refreshNodeSizing();
  assert.equal(view.nodeWorldRadius(formerHub),view.nodeWorldRadius(localHub),"hidden links must contribute no size");
  peers[1]!.visible=true;
  view.model.edges=view.model.edges.filter((e:{source:string;target:string})=>e.source!==formerHub.id||e.target!==peers[1]!.id);
  view.refreshNodeSizing();
  assert.ok(view.nodeWorldRadius(localHub)>view.nodeWorldRadius(formerHub),"a drawn context link still counts");
});

test("65 mostly disconnected matches still reach the full-view size and show one fallback label",()=>{
  const {view}=graphViewHarness();
  const baseline={...node("large.md",0,0,36),baseRadius:36,visible:false};
  const matches=Array.from({length:65},(_,i)=>({...node(`match-${i}.md`,i,0,3.5),baseRadius:3.5}));
  const linked={...matches[0]!,baseRadius:19};
  matches[0]=linked;
  view.model={nodes:[baseline,...matches],edges:[{source:linked.id,target:matches[1]!.id,forward:true,reverse:false,relationship:"cross"}]};
  view.nodeIndex=new Map(view.model.nodes.map((n:{id:string})=>[n.id,n]));
  view.search="bad";
  view.searchMatches=new Set(matches.map(n=>n.id));
  view.resultDensity=1;
  for(const n of matches)view.searchRoles.set(n.id,"match");
  view.plugin.settings.display.nodeSize=3.8;
  view.plugin.settings.display.labelThreshold=50;
  view.scale=.1308;
  view.refreshNodeSizing();
  assert.ok(Math.abs(view.nodeWorldRadius(linked)-36*3.8)<1e-9);
  assert.ok(view.nodeWorldRadius(matches[2])<view.nodeWorldRadius(linked)*.4);
  const viewport=worldViewport(1000,800,view.scale,view.offset);
  view.updateSearchFallbackLabel(viewport);
  assert.equal(view.labelThresholdOpacity({node:linked},view.nodeWorldRadius(linked),false,1,false),1);
  assert.equal(view.labelThresholdOpacity({node:matches[2]},view.nodeWorldRadius(matches[2]),false,1,false),0);
  view.scale=.3;
  view.updateSearchFallbackLabel(viewport);
  assert.equal(view.searchFallbackLabel,undefined,"naturally qualifying matches make the fallback unnecessary");
});

test("sparse search raises smaller radii while keeping the same hub peak across display scales",()=>{
  const {view}=graphViewHarness();
  const hub={...node("hub.md",0,0,32),hub:true};
  const group={...node("index.md",0,0,39.6),baseRadius:30,alwaysLabel:true};
  const others=Array.from({length:108},(_,i)=>node(`match-${i}.md`));
  const matches=[hub,group,...others];
  const hidden=[{...node("full-hub.md",0,0,36),visible:false},
    ...Array.from({length:2106},(_,i)=>({...node(`hidden-${i}.md`),visible:false}))];
  view.model={nodes:[...matches,...hidden],edges:others.slice(0,12).map(other=>({
    source:hub.id,target:other.id,forward:true,reverse:false,relationship:"cross",
  }))};
  view.search="kingmaker";
  view.searchMatches=new Set(matches.map(n=>n.id));
  for(const n of matches)view.searchRoles.set(n.id,"match");
  view.refreshNodeSizing();
  for(const viewport of [{width:1024,height:600},{width:2560,height:1440}]){
    view.logicalNodeScale=responsiveLogicalScale(viewport);
    for(const size of [1,3.8,7]){
      view.plugin.settings.display.nodeSize=size;
      const peak=view.nodeWorldRadius(hub);
      const linked=view.nodeWorldRadius(others[0]);
      const isolated=view.nodeWorldRadius(others[99]);
      assert.ok(Math.abs(peak-36*size*view.logicalNodeScale)<1e-9);
      assert.equal(view.nodeWorldRadius(group),view.nodeWorldRadius(hub));
      assert.ok(isolated>peak*.48&&isolated<linked);
      assert.ok(linked>peak*.55&&linked<peak*.7);
      assert.equal(view.collisionNodeRadius(others[0]),linked);
    }
  }
  view.searchPreview=true;
  for(const n of others)n.visible=false;
  view.refreshNodeSizing();
  assert.equal(view.searchRadiusLift,sparseSearchRadiusLift(110,2217),"partial title matches cannot increase the last confirmed lift");
});

test("size compression recedes smoothly as a search keeps more notes",()=>{
  for(const eligible of [20,110,2217,15000]){
    assert.equal(sparseSearchRadiusLift(eligible,eligible),0);
    let previous=sparseSearchRadiusLift(1,eligible);
    for(let visible=2;visible<=eligible;visible++){
      const next=sparseSearchRadiusLift(visible,eligible);
      assert.ok(next<=previous&&previous-next<.055);
      previous=next;
    }
  }
  assert.ok(sparseSearchRadiusLift(15,30)>.3);
  assert.ok(sparseSearchRadiusLift(826,2217)<.08);
});

test("returning links ease from the later endpoint birth without fading survivor links",()=>{
  const {view}=graphViewHarness();
  view.returningLinkFades=new Map([["early",1000],["late",1200]]);
  assert.equal(view.returningLinkOpacity("survivor-a","survivor-b",1200),1);
  assert.equal(view.returningLinkOpacity("early","late",1200),0);
  assert.equal(view.returningLinkOpacity("early","late",1450),.5);
  assert.equal(view.returningLinkOpacity("early","late",1700),1);
  assert.equal(view.advanceReturningLinkFades(1700),true,"the last frame repaints at full opacity");
  assert.equal(view.advanceReturningLinkFades(1701),false);
});
