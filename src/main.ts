import { FileSystemAdapter, Platform, Menu, normalizePath, Notice, Plugin, TFolder } from "obsidian";
import { BeautifulGraphView, BEAUTIFUL_GRAPH_VIEW } from "./graph-view";
import { BeautifulGraphSettingTab } from "./settings";
import type { BeautifulGraphData, BeautifulGraphSettings } from "./types";
import { DEFAULT_AMBIENCE, DEFAULT_DISPLAY, DEFAULT_FORCES, normalizeDisplay } from "./defaults";
import { DEFAULT_ROOT_ICON, defaultGroupIcon, GROUP_PALETTE, paletteFallbackColor, ROOT_INDEX_COLOR } from "./groups";
import { migrateV2Settings } from "./settings-migration";
import { SettingsHistory } from "./settings-history";
import { SnapshotWriteQueue } from "./snapshot-write-queue";
import { CURRENT_LAYOUT_REVISION, loadV2Positions, V2_DATA_VERSION } from "./layout-state";
import { loadPanelStates } from "./panel-layout";
import { migrateAmbience } from "./ambience";

const MAX_DIAGNOSTIC_BYTES=512*1024;

const DEFAULTS: BeautifulGraphSettings = { replaceUnderscores:true,capitalizeDirectories:true,maxLabelDirectories:3,forces:{...DEFAULT_FORCES},display:{...DEFAULT_DISPLAY},ambience:{...DEFAULT_AMBIENCE},categoryVisibility:{},groups:[],other:{visible:true,color:paletteFallbackColor([],"Beautiful Default"),icon:"📂",colorMode:"palette"},rootIndex:{enabled:true,color:ROOT_INDEX_COLOR,icon:DEFAULT_ROOT_ICON,includeLinked:false},otherVisible:true,groupPalette:"Beautiful Default",groupPresets:{},panels:loadPanelStates(),forcePresets:{},displayPresets:{},ambiencePresets:{},persistentMotion:true,pinnedLabelPaths:[],historyLimit:50,storedNodeCount:0 };

export default class BeautifulGraphPlugin extends Plugin {
  settings: BeautifulGraphSettings = structuredClone(DEFAULTS);
  data: BeautifulGraphData = {version:V2_DATA_VERSION,layoutRevision:0,settings:this.settings,positions:{}};
  private lastGraph?: BeautifulGraphView;
  private graphViews=new Set<BeautifulGraphView>();
  private settingsHistory=new SettingsHistory<BeautifulGraphSettings>(50);
  private fileExplorerBridgeInstalled = false;
  private diagnosticWrites:Promise<void>=Promise.resolve();
  private diagnosticBytes=0;
  private dataWrites=new SnapshotWriteQueue<BeautifulGraphData>();
  private get diagnosticPath():string{return normalizePath(`${this.app.vault.configDir}/plugins/${this.manifest.id}/diagnostics.log`)}
  async onload():Promise<void>{
    await this.initializeDiagnostics();
    const old=await this.loadData() as Partial<BeautifulGraphData>&{settings?:Partial<BeautifulGraphSettings>};
    this.settings={...structuredClone(DEFAULTS),...old?.settings,forces:{...DEFAULTS.forces,...old?.settings?.forces},display:normalizeDisplay(old?.settings?.display),ambience:migrateAmbience(old?.settings?.ambience),panels:loadPanelStates(old?.settings?.panels)};
    this.settings.persistentMotion = old?.settings?.persistentMotion !== false;
    const savedLabels = old?.settings?.pinnedLabelPaths;
    this.settings.pinnedLabelPaths = Array.isArray(savedLabels)
      ? [...new Set(savedLabels.filter(path => typeof path === "string" && path.length > 0))]
      : [];
    this.settings.displayPresets=Object.fromEntries(Object.entries(old?.settings?.displayPresets??{}).map(([name,preset])=>[name,normalizeDisplay(preset)]));
    this.settings.ambiencePresets=Object.fromEntries(Object.entries(old?.settings?.ambiencePresets??{}).map(([name,preset])=>[name,migrateAmbience(preset)]));
    const legacy=old?.settings as (Partial<BeautifulGraphSettings>&{otherVisible?:boolean;groupPalette?:string})|undefined;
    this.settings.other={...DEFAULTS.other,...legacy?.other,visible:legacy?.other?.visible??legacy?.otherVisible??true};
    this.settings.rootIndex={...DEFAULTS.rootIndex,...legacy?.rootIndex};
    if(!legacy?.rootIndex?.icon)this.settings.rootIndex.icon=DEFAULT_ROOT_ICON;
    if(!this.settings.other.icon)this.settings.other.icon="📂";
    for(const state of Object.values(this.settings.panels))if(!state.collapsed&&state.height!==undefined&&state.height>1&&state.height<=44)delete state.height;
    if(this.settings.groupPalette==="Beautiful Balanced")this.settings.groupPalette="Beautiful Default";
    this.settings.groups=(this.settings.groups??[]).map((g,i)=>({id:g.id??`${g.origin??"manual"}:${g.root}`,root:g.root,color:g.color??GROUP_PALETTE[i%GROUP_PALETTE.length]!,icon:g.icon||defaultGroupIcon(g.root),visible:g.visible!==false,origin:g.origin??"manual",order:i}));
    if(this.settings.other.colorMode==="palette")this.settings.other.color=paletteFallbackColor(this.settings.groups,this.settings.groupPalette);
    if((old?.version??0)<7&&this.settings.groupPalette==="Beautiful Default"){const colors:Record<string,string>={dev:"#20B2CF",outputs:"#1FDB2C",raw:"#4E606E",wiki:"#D37203"};for(const group of this.settings.groups)group.color=colors[group.root.toLowerCase()]??group.color}
    const v2Migration=migrateV2Settings(this.settings,old?.version??0,DEFAULT_FORCES);
    this.settingsHistory.setLimit(this.settings.historyLimit);
    const positions=loadV2Positions(old?.version??0,old?.layoutRevision,old?.positions);this.data={version:V2_DATA_VERSION,layoutRevision:Object.keys(positions).length?CURRENT_LAYOUT_REVISION:0,settings:this.settings,positions};
    const displayChanged=JSON.stringify([old?.settings?.display,old?.settings?.displayPresets])!==JSON.stringify([this.settings.display,this.settings.displayPresets]);
    const ambienceChanged=JSON.stringify([old?.settings?.ambience,old?.settings?.ambiencePresets])!==JSON.stringify([this.settings.ambience,this.settings.ambiencePresets]);
    if((old?.version??0)!==V2_DATA_VERSION||v2Migration||displayChanged||ambienceChanged)await this.persistData();
    this.registerView(BEAUTIFUL_GRAPH_VIEW,(leaf)=>new BeautifulGraphView(leaf,this));
    this.addCommand({id:"open-graph",name:"Open graph",callback:()=>void this.openGraph()});
    this.addRibbonIcon("orbit","Open Beautiful Graph",()=>void this.openGraph());
    this.addSettingTab(new BeautifulGraphSettingTab(this.app,this));
    this.registerEvent(this.app.workspace.on("active-leaf-change",leaf=>{if(leaf?.view instanceof BeautifulGraphView)this.lastGraph=leaf.view}));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      const prefix = oldPath + "/";
      const folder = file instanceof TFolder;
      const pins = this.settings.pinnedLabelPaths;
      if (!pins.some(path => path === oldPath || folder && path.startsWith(prefix))) return;
      this.settings.pinnedLabelPaths = [...new Set(pins.map(path =>
        path === oldPath || folder && path.startsWith(prefix) ? file.path + path.slice(oldPath.length) : path))];
      this.refreshPinnedLabels();
    }));
    this.registerEvent(this.app.workspace.on("file-menu",(menu,file)=>{if(file instanceof TFolder)this.addFolderMenu(menu,file)}));
    this.app.workspace.onLayoutReady(()=>this.installFileExplorerSelectionBridge());
  }
  onunload():void{void this.dataWrites.flush().catch(error=>console.error("Beautiful Graph final data write failed",error))}
  async openGraph():Promise<void>{const leaf=this.app.workspace.getLeaf("tab");await leaf.setViewState({type:BEAUTIFUL_GRAPH_VIEW,active:true});await this.app.workspace.revealLeaf(leaf)}
  absoluteNotePath(notePath: string): string | undefined {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter) || !this.app.vault.getAbstractFileByPath(notePath)) return;
    const path = adapter.getFullPath(notePath);
    return Platform.isWin ? path.replaceAll("/", "\\") : path;
  }

  refreshPinnedLabels(): void {
    for (const view of this.graphViews) view.refreshPinnedLabels();
    void this.persistData();
  }

  async persistData():Promise<void>{this.settingsHistory.commit(this.settings);this.updateHistoryButtons();this.data.settings=this.settings;await this.dataWrites.enqueue(this.data,snapshot=>this.saveData(snapshot))}
  async clearPositions():Promise<void>{this.data.positions={};this.data.layoutRevision=0;await this.persistData();new Notice("Beautiful Graph positions cleared.")}
  markLayoutCurrent():void{this.data.layoutRevision=CURRENT_LAYOUT_REVISION}
  registerGraph(view:BeautifulGraphView):void{this.lastGraph=view;this.graphViews.add(view);view.updateHistoryButtons(this.settingsHistory.canUndo,this.settingsHistory.canRedo)}
  unregisterGraph(view:BeautifulGraphView):void{this.graphViews.delete(view);if(this.lastGraph===view)this.lastGraph=[...this.graphViews].at(-1)}
  recordSettingsHistory():void{this.settingsHistory.setLimit(this.settings.historyLimit);this.settingsHistory.recordBefore(this.settings)}
  undoGraphSettings():void{const snapshot=this.settingsHistory.undo(this.settings);if(snapshot)this.applyHistorySnapshot(snapshot);else this.updateHistoryButtons()}
  redoGraphSettings():void{const snapshot=this.settingsHistory.redo(this.settings);if(snapshot)this.applyHistorySnapshot(snapshot);else this.updateHistoryButtons()}
  private applyHistorySnapshot(snapshot:BeautifulGraphSettings):void{const previous=this.settings;this.settings=snapshot;this.data.settings=snapshot;for(const view of this.graphViews)view.applySettingsFromHistory(previous);void this.persistData();this.updateHistoryButtons()}
  private updateHistoryButtons():void{for(const view of this.graphViews)view.updateHistoryButtons(this.settingsHistory.canUndo,this.settingsHistory.canRedo)}
  private addFolderMenu(menu:Menu,folder:TFolder):void{const group=this.settings.groups.find(g=>g.root===folder.path);menu.addItem(i=>i.setSection("beautiful-graph").setTitle(group?"Remove from graph Groups":"Add as graph Group").setIcon("folder-tree").onClick(()=>this.lastGraph?.toggleFolderGroup(folder.path)));if(group){menu.addItem(i=>i.setSection("beautiful-graph").setTitle(group.visible?"Hide Group from graph":"Show Group on graph").setIcon("eye").onClick(()=>this.lastGraph?.toggleGroupVisibility(folder.path)));menu.addItem(i=>i.setSection("beautiful-graph").setTitle("Edit graph color and icon…").setIcon("palette").onClick(()=>this.lastGraph?.editFolderGroup(folder.path)));menu.addItem(i=>i.setSection("beautiful-graph").setTitle("Reveal in groups panel").setIcon("panel-left").onClick(()=>this.lastGraph?.revealFolderGroup(folder.path)))}}
  logDiagnostic(event:string,data:Record<string,unknown>={}):void {
    const line=JSON.stringify({time:new Date().toISOString(),event,...data})+"\n";
    this.diagnosticWrites=this.diagnosticWrites.then(()=>this.appendDiagnostic(line))
      .catch(error=>console.error("Beautiful Graph diagnostic write failed",error));
  }

  private async initializeDiagnostics():Promise<void> {
    try {
      this.diagnosticBytes=(await this.app.vault.adapter.stat(this.diagnosticPath))?.size??0;
      await this.appendDiagnostic(JSON.stringify({
        time:new Date().toISOString(),event:"plugin-load",version:this.manifest.version,physicsDiagnostics:1,
      })+"\n");
    }catch(error){console.error("Beautiful Graph diagnostic initialization failed",error)}
  }

  private async appendDiagnostic(line:string):Promise<void> {
    const bytes=new TextEncoder().encode(line).byteLength;
    const adapter=this.app.vault.adapter;
    if(this.diagnosticBytes&&this.diagnosticBytes+bytes>MAX_DIAGNOSTIC_BYTES){
      const previous=await adapter.read(this.diagnosticPath);
      await adapter.write(this.diagnosticPath.replace(/\.log$/,".previous.log"),previous);
      await adapter.write(this.diagnosticPath,line);
      this.diagnosticBytes=bytes;
    }else{
      if(this.diagnosticBytes)await adapter.append(this.diagnosticPath,line);
      else await adapter.write(this.diagnosticPath,line);
      this.diagnosticBytes+=bytes;
    }
  }
  private installFileExplorerSelectionBridge():void{
    if(this.fileExplorerBridgeInstalled)return;this.fileExplorerBridgeInstalled=true;
    this.registerDomEvent(document,"click",event=>{const target=event.target as HTMLElement|null,row=target?.closest<HTMLElement>(".nav-file-title, .nav-folder-title");if(!row)return;const owner=row.closest<HTMLElement>("[data-path]")??row,path=row.dataset.path??owner.dataset.path??owner.getAttribute("data-path");if(!path)return;const nodePath=row.matches(".nav-folder-title")?`${path}/index.md`:path;this.lastGraph?.pinExternalSelection(nodePath)},true);
    this.logDiagnostic("file-explorer-selection-bridge-installed");
  }
}
