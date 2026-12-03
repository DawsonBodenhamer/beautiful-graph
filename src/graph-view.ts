import { ItemView, Menu, Notice, setIcon, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import "pixi.js/unsafe-eval";
import { Application, BlurFilter, CanvasSource, Container, Graphics, Sprite, Text, TextStyle, Texture } from "pixi.js";
import { buildGraphModel } from "./graph-model";
import { createPhysicsWorker, type PhysicsWorker } from "./physics-worker";
import { AUTOMATIC_WAKE_ALPHA, STARTUP_COOLING_TICKS, TOPOLOGY_COOLING_TICKS, TOPOLOGY_WARMUP_TICKS, WORKER_PROTOCOL_VERSION, type WorkerCoordinateMessage } from "./worker-protocol";
import {LatestCoordinateResult,readSharedCoordinates} from "./coordinate-transport";
import type BeautifulGraphPlugin from "./main";
import type { BeautifulGraphSettings, GraphModel, GraphNode, GraphPoint } from "./types";
import { DEFAULT_AMBIENCE, DEFAULT_DISPLAY, DEFAULT_FORCES, LABEL_DISPLAY_CONTROLS, LABEL_DISPLAY_KEYS, normalizeDisplay, normalizeLabelSetting, type LabelDisplayKey } from "./defaults";
import { folderDisplayName, isPathInFolder, isPathInFolderScope, unionLensMembership } from "./folder-lens";
import { fitGraphLabel, formatTooltipPath, GRAPH_LABEL_FONT, type DisplayLabel } from "./format-label";
import { buildLensContours } from "./lens-contour";
import { panelAnchor, PANEL_MARGIN, resolvePanelPosition } from "./panel-layout";
import { analyzeAutoGroups, applyPaletteColors, defaultGroupIcon, displayDirectory, effectiveGroup, GROUP_PALETTES, nodeAllowed, normalizeIcon, paletteFallbackColor, paletteGroupColor } from "./groups";
import { activeNodeIds, applyDerivedNodePresentation, sameNodeIds } from "./node-presentation";
import { resolveLegacyPanelGeometry } from "./settings-migration";
import { captureResponsiveCamera, fitOverviewCamera, radiusAwareBounds, restoreResponsiveCamera, stepCamera, viewportCenter, type CameraTransform, type CameraViewport, type GraphBounds } from "./camera";
import { graphRasterResolution, responsiveLogicalScale, worldNodeRadius, type ResultRadiusRange } from "./graph-metrics";
import { searchDensity, searchForceProfile, searchLabelsWithRoom } from "./search-layout";
import { acceptsHoverWhileDragging, beginDrag, dragPointerDisposition, endsPhysicsDrag, moveDrag, shouldClearHoverOnPointerOut, startsPhysicsDrag, suppressesPostDragTap, type DragState } from "./drag-state";
import { tetherEndpoints } from "./tether-geometry";
import { clampNumericValue, formatNumericValue, numericDragMultiplier, quantizeNumericValue, textFadeMaximum, type NumericControlSpec } from "./numeric-control";
import { rankedPositionSnapshot, prunePositionSnapshot } from "./layout-persistence";
import { expandedFocusIds, toggledFocusRoots } from "./focus-selection";
import { chooseLabelDirection, constrainLabelPosition, graphLabelEnvelope, interpolateLabelOffset, interpolateLabelReveal, labelAnchorOffset, labelPill, labelScreenPosition, labelShadowStyle, labelTextOpacity, limitLabelTether, resizeLabelOffset, retainLabelAnchor, scaledLabelPill, type LabelAdjustment, type LabelEnvelope, type LabelMotion, type LabelPill } from "./label-layout";
import {PointGrid} from "./spatial-grid";
import { relaxLabelCollisions } from "./label-collision";
import { orphanAllowed, thresholdFade } from "./presentation";
import { admitStartup, createStartupAutoFitGate, metadataGraphReady } from "./startup-admission";
import { prepareWorkerTopology, reconcileGraphNodes, sameWorkerTopology, type WorkerTopology } from "./graph-reconcile";
import {circleIntersectsViewport,MAX_NODE_VIEWS_PER_FRAME,nearestMissing,RenderIdleWindow,segmentIntersectsViewport,worldViewport,type WorldViewport} from "./renderer-lifecycle";
import {changedCollisionWeights,graphEventContract,PresentationDirty,PresentationInvalidation,type GraphEventContext,type RetainedGraphEvent} from "./presentation-events";
import {textureCircleContains} from "./node-hit-area";
import {iconStyleMetrics} from "./icon-style";
import { AmbientDustController } from "./ambient-dust";
import { normalizeAmbience } from "./ambience";
import { registerNodeClick, type NodeClickState } from "./node-click";

export const BEAUTIFUL_GRAPH_VIEW = "beautiful-graph";
const MAX_ZOOM_LABEL_CREATIONS_PER_FRAME=4;
const MAX_IDLE_LABEL_CREATIONS_PER_FRAME=12;
const GRAPH_EDITOR="[data-graph-editor]:not([readonly])";
const GRAPH_CONTROLS=".beautiful-graph-panel, .beautiful-gui-dock, .beautiful-graph-toolbar, .beautiful-graph-breadcrumb";
type NodeView = { node: GraphNode; surface: Sprite; glow: Sprite; icon?:Text; label?: Text; labelBg?: Graphics; leader?:Graphics; labelMetrics?:LabelPill; labelReveal?:number; labelRevealTarget?:number; labelDirectionAdjustment?:LabelAdjustment; labelOffsetAdjustment?:LabelAdjustment; renderedRadius?:number; iconRadius?:number };
type SearchBodyRead = "cached" | "unavailable" | "superseded";
type NumericControlHandle={readout:HTMLInputElement;setValue:(value:number)=>number};
type ViewNumericControlSpec={label:string;value:number;resetValue:number;min:number;max:number|(()=>number);step:number;onChange:(value:number,final:boolean)=>void};
type EdgeView={source:string;target:string;line:Sprite;focus:Sprite;arrow:Graphics};
type SearchRole = "match" | "context" | "hidden";
type StartupPhase="waiting"|"building"|"prepared"|"settling"|"complete"|"degraded"|"cancelled";
type StartupMetrics={
  phase:StartupPhase;
  openedAt:number;
  readinessAt?:number;
  modelCompleteAt?:number;
  firstRevealAt?:number;
  firstNodeCount:number;
  firstEdgeCount:number;
  firstGroupLabelCount:number;
  firstPaintReady:boolean;
  finalNodeCount:number;
  maxNodeBatch?:number;
  lazyFrames?:number;
  workerGenerations:number;
  topologyRebuilds:number;
  workerTerminalAt?:number;
  presentationStableAt?:number;
  cameraStableAt?:number;
  finalCameraResidual?:number;
  initialCameraScale?:number;
  initialCameraOccupancy?:number;
  cameraScaleDrift?:number;
  workerStartedAt?:number;
  firstPaintAt?:number;
  maxFrameGap?:number;
  postGapP95Jump?:number;
  workerTerminal?:"warm"|"sleep"|"worker-error";
  physicsTicks?:number;
};
type RuntimeDiagnostics={engine?:"wasm"|"javascript";transport?:"shared"|"transfer";tickMs?:number;heapBytes?:number;nodes?:number;links?:number};
export class BeautifulGraphView extends ItemView {
  private pixi?: Application;
  private scene = new Container();
  private world = new Container();
  private territoryLayer = new Container();
  private focusWorld = new Container();
  private tetherWorld = new Container();
  private labelWorld = new Container();
  private focusLinks = new Container();
  private focusGlowLayer = new Container();
  private focusLeaderLayer = new Container();
  private focusNodeLayer = new Container();
  private focusLabelLayer = new Container();
  private links = new Container();
  private glowLayer = new Container();
  private leaderLayer = new Container();
  private nodeLayer = new Container();
  private labelLayer = new Container();
  private model: GraphModel = { nodes: [], edges: [] };
  private nodeIndex=new Map<string,GraphNode>();
  private views = new Map<string, NodeView>();
  private edgeViews = new Map<string,EdgeView>();
  private admissionOrder:GraphNode[]|undefined;
  private admissionCursor=0;
  private pendingEdgeViews=new Set<string>();
  private incidentEdgeKeys=new Map<string,string[]>();
  private edgeIndex = new Map<string,GraphModel["edges"][number]>();
  private adjacency = new Map<string, Set<string>>();
  private worker?: PhysicsWorker;
  private workerNodeIds = new Set<string>();
  private preparedInitialTopology?:WorkerTopology;
  private workerGeneration=0;
  private workerCollisionRadii=new Map<string,number>();
  private workerDegrees = new Map<string, number>();
  private scale = 1;
  private offset = { x: 0, y: 0 };
  private hovered?: GraphNode;
  private search = "";
  private renderFrame=0;
  private renderIdle=new RenderIdleWindow();
  private presentationInvalidation=new PresentationInvalidation(PresentationDirty.All);
  private lastFrame = 0;
  private dragged?: GraphNode;
  private dragState?:DragState;
  private canvasHost?:HTMLElement;
  private ambientDust?:AmbientDustController;
  private loadingEl?:HTMLElement;
  private dragFrame=0;
  private pendingDrag?:{id:string;x:number;y:number};
  private dragButtons=0;
  private suppressNodeTapUntil=0;
  private nodeClickState?:NodeClickState;
  private physicsTicks = 0;
  private runtimeDiagnostics:RuntimeDiagnostics={};
  private physicsFrozen=false;
  private physicsActive=true;
  private visibility = new Map<string, number>();
  private zoomTarget?: { scale:number; x:number; y:number };
  private lastZoomInputAt=0;
  private zoomTailLayoutComplete=false;
  private zoomAnimating = false;
  private glowTexture?: Texture;
  private focusProgress = 0;
  private focusAnimation = 0;
  private focusTarget = 0;
  private focusPinned = false;
  private selectedFocusIds=new Set<string>();
  private focusBlur = new BlurFilter({ strength: 0, quality: 1 });
  private minRadius = 1;
  private maxRadius = 1;
  private coordinateResults=new LatestCoordinateResult<WorkerCoordinateMessage>();
  private sharedCoordinateBuffer?:SharedArrayBuffer;
  private sharedCoordinateIds:string[]=[];
  private sharedCoordinateRevision=-1;
  private sharedCoordinateScratch=new Float32Array();
  private modelRefreshTimer?: number;
  private pendingModelRefresh=false;
  private presetOverwriteArmed = new Map<string, number>();
  private nodeTextures = new Map<string, Texture>();
  private labelOffsets = new Map<string,{x:number;y:number}>();
  private animatingLabelReveals=new Set<string>();
  private labelLayoutTargets = new Map<string,{x:number;y:number}>();
  private labelDirections = new Map<string,{x:number;y:number}>();
  private labelMotion = new Map<string,LabelMotion>();
  private nextLabelAdjustmentAt=Infinity;
  private displayLabels=new Map<string,DisplayLabel>();
  private labelMeasureContext?:CanvasRenderingContext2D|null;
  private currentLabelStyle?:{intensity:number;style:TextStyle};
  private hoverTimer?: number;
  private hoverCandidate?: string;
  private folderScope = "";
  private lensShapes = new Map<string,Graphics>();
  private activeLenses = new Set<string>();
  private lensMembers = new Set<string>();
  private lastTerritoryUpdate = 0;
  private lensGeometryDirty = true;
  private folderTapTimers = new Map<string,number>();
  private scopeHistory: {scope:string;scale:number;offset:{x:number;y:number}}[] = [];
  private searchTimer?: number;
  private searchGeneration=0;
  private searchRoles = new Map<string, SearchRole>();
  private fadingRoles = new Map<string, SearchRole>();
  private searchOrigin?: Map<string, GraphPoint>;
  private searchChangedLayout = false;
  private searchPreview = false;
  private searchMatches = new Set<string>();
  private searchExtraLabels = new Set<string>();
  private resultDensity = 0;
  private visibleRadiusRange?: ResultRadiusRange;
  private lastSearchLabelLayout = 0;
  private renderedDelta=16.67;
  private projectedMotion=0;
  private iconCreationsRemaining=0;
  private snapRadiiOnPaint=false;
  private searchBodies=new Map<string,string>();
  private searchReads=new Map<string,Promise<SearchBodyRead>>();
  private searchInput?:HTMLInputElement;
  private searchFocusQueued=false;
  private panelRefreshPending=false;
  private presetDrafts=new Map<string,string>();
  private linkedSearchInput?: HTMLInputElement;
  private handlingSearchEscape = false;
  private visibilityTransitions = new Map<string, { from: number; to: number; started: number }>();
  private lensDiagnosticSignature="";
  private panelZ=20;
  private activePanelId="groups";
  private panelResizeObserver?:ResizeObserver;
  private lastViewport?:CameraViewport;
  private viewportPending = false;
  private owningWindow?: Window;
  private disposeWindowListeners?: () => void;
  private disposeWindowMigration?: () => void;
  private logicalNodeScale = 1;
  private rasterResolution = { canvas: 1, text: 2 };
  private syncRasterOnPaint = false;
  private textRasterPending: Text[] = [];
  private viewportLayoutTimer?: number;
  private framingUntil = 0;
  private nextFrameSample = 0;
  private cameraManual = false;
  private cameraMode: "automatic" | "manual" | "scope" = "automatic";
  private startupPhase:StartupPhase="waiting";
  private startupMetrics:StartupMetrics={phase:"waiting",openedAt:performance.now(),firstNodeCount:0,firstEdgeCount:0,firstGroupLabelCount:0,firstPaintReady:false,finalNodeCount:0,workerGenerations:0,topologyRebuilds:0};
  private closed=false;
  private listenersInstalled=false;
  private cancelStartupAdmission?:()=>void;
  private nodeScaleFrame=0;
  private lastLabelLayout=0;
  private layoutLabelSize?:number;
  private searchLabelSize?:number;
  private labelLayoutDirty=true;
  private physicsSettling=false;
  private pendingLabels=new Set<string>();
  private labelCreationFrame=0;
  private pendingFocusAdditive=false;
  private startupLastFrame?:number;
  private startupFirstBatchRecorded=false;
  private claimStartupAutoFit=createStartupAutoFitGate();

  constructor(leaf: WorkspaceLeaf, private plugin: BeautifulGraphPlugin) { super(leaf); }
  getViewType(): string { return BEAUTIFUL_GRAPH_VIEW; }
  getDisplayText(): string { return "Beautiful Graph"; }
  getIcon(): string { return "orbit"; }
  getStartupMetrics():Readonly<StartupMetrics>{return {...this.startupMetrics}}
  getRuntimeDiagnostics():Readonly<RuntimeDiagnostics>{return {...this.runtimeDiagnostics}}

  async onOpen(): Promise<void> {
    this.closed=false;this.setStartupPhase("waiting");this.startupMetrics={phase:"waiting",openedAt:performance.now(),firstNodeCount:0,firstEdgeCount:0,firstGroupLabelCount:0,firstPaintReady:false,finalNodeCount:0,workerGenerations:0,topologyRebuilds:0};this.startupLastFrame=undefined;this.startupFirstBatchRecorded=false;
    this.contentEl.empty();
    this.contentEl.addClass("beautiful-graph-view");
    const canvasHost = this.contentEl.createDiv({ cls: "beautiful-graph-canvas" });this.canvasHost=canvasHost;canvasHost.tabIndex=0;this.ambientDust=new AmbientDustController(this.contentEl,canvasHost,()=>this.plugin.settings.ambience);this.loadingEl=this.contentEl.createDiv({cls:"beautiful-graph-loading",text:"Building graph…"});
    canvasHost.addClass("is-preparing");
    this.pixi = new Application();
    this.rasterResolution = graphRasterResolution(this.contentEl.ownerDocument.defaultView?.devicePixelRatio ?? 1, this.cameraViewport());
    await this.pixi.init({width:Math.max(1,this.contentEl.clientWidth),height:Math.max(1,this.contentEl.clientHeight),resolution:this.rasterResolution.canvas,antialias:true,backgroundAlpha:0,preference:"webgl",autoStart:false,sharedTicker:false});
    this.pixi.ticker.stop();
    this.registerEvent(this.app.workspace.on("active-leaf-change",()=>{this.syncPhysicsActivity();this.queueViewportUpdate();this.focusSearchSoon();this.changed();this.ambientDust?.lifecycleChanged()}));
    this.registerEvent(this.app.workspace.on("layout-change",()=>{this.syncPhysicsActivity();this.queueViewportUpdate();this.changed();this.ambientDust?.lifecycleChanged()}));
    this.registerEvent(this.app.workspace.on("css-change",()=>this.changed()));
    this.registerDomEvent(this.contentEl,"pointermove",event=>{if(!this.dragged&&this.isPointerOccluded(event.clientX,event.clientY)){this.cancelHoverIntent();this.clearHoverImmediate()}},true);
    this.bindGraphFocus();
    canvasHost.appendChild(this.pixi.canvas);this.syncRendererViewport();
    this.glowTexture=this.createGlowTexture();
    this.world.addChild(this.territoryLayer,this.links,this.glowLayer,this.nodeLayer,this.leaderLayer,this.labelLayer);
    this.focusWorld.addChild(this.focusLinks,this.focusGlowLayer,this.focusNodeLayer,this.focusLeaderLayer,this.focusLabelLayer);
    this.scene.addChild(this.world);this.pixi.stage.addChild(this.scene,this.focusWorld);
    this.folderScope="";
    this.createToolbar();
    this.plugin.registerGraph(this);
    this.updateBreadcrumb();
    this.createPanels();
    this.createGuiDock();
    this.bindNavigation(canvasHost);
    this.bindOwningWindow(this.contentEl.ownerDocument.defaultView ?? window);
    this.disposeWindowMigration = this.contentEl.onWindowMigrated(next => this.bindOwningWindow(next));
    this.changed();
    const cache=this.app.metadataCache as typeof this.app.metadataCache&{initialized?:boolean;isCacheClean?:()=>boolean},markdownPaths=this.app.vault.getMarkdownFiles().map(file=>file.path),metadataReady=metadataGraphReady(markdownPaths,cache.resolvedLinks,cache.unresolvedLinks,{initialized:cache.initialized,clean:cache.isCacheClean?.()});
    this.cancelStartupAdmission=admitStartup(this.app.workspace.layoutReady,ready=>this.app.workspace.onLayoutReady(ready),metadataReady,ready=>{this.registerEvent(this.app.metadataCache.on("resolved",ready))},()=>{if(!this.closed&&this.startupPhase==="waiting")void this.beginStartup()});
  }

  async onClose(): Promise<void> { this.closed=true;this.cancelStartupAdmission?.();this.setStartupPhase("cancelled");this.workerGeneration++;this.searchGeneration++;this.plugin.unregisterGraph(this);this.disposeWindowMigration?.();this.disposeWindowListeners?.();this.ambientDust?.dispose();this.ambientDust=undefined;if(this.renderFrame)this.graphWindow().cancelAnimationFrame(this.renderFrame);if(this.nodeScaleFrame)window.cancelAnimationFrame(this.nodeScaleFrame);if(this.labelCreationFrame)window.cancelAnimationFrame(this.labelCreationFrame);if(this.modelRefreshTimer)window.clearTimeout(this.modelRefreshTimer);if(this.searchTimer)window.clearTimeout(this.searchTimer);for(const timer of this.folderTapTimers.values())window.clearTimeout(timer);this.cancelHoverIntent();this.worker?.postMessage({type:"dispose",version:WORKER_PROTOCOL_VERSION});this.worker?.terminate(); this.pixi?.destroy(true);for(const texture of this.nodeTextures.values())texture.destroy(true);this.nodeTextures.clear();this.glowTexture?.destroy(true); }

  private graphWindow(): Window { return this.owningWindow ?? window; }

  private bindOwningWindow(owner: Window): void {
    this.disposeWindowListeners?.();
    if (this.renderFrame) this.graphWindow().cancelAnimationFrame(this.renderFrame);
    this.renderFrame = 0;
    this.lastFrame = 0;
    this.owningWindow = owner;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let density: MediaQueryList | undefined;
    const watchDensity = () => {
      density?.removeEventListener("change", onDensityChange);
      density = owner.matchMedia(`(resolution: ${owner.devicePixelRatio}dppx)`);
      density.addEventListener("change", onDensityChange);
    };
    const onDensityChange = () => { watchDensity(); this.queueViewportUpdate(); };
    watchDensity();
    owner.addEventListener("resize", () => this.queueViewportUpdate(), options);
    owner.addEventListener("focus", () => { this.queueViewportUpdate(); this.focusSearchSoon(); this.changed(); }, options);
    owner.addEventListener("blur", () => { this.releaseNode(undefined, true); this.cancelHoverIntent(); this.clearHover(); this.changed(); }, options);
    owner.document.addEventListener("visibilitychange", () => { this.syncPhysicsActivity(); this.queueViewportUpdate(); this.changed(); }, options);
    owner.addEventListener("keydown", event => this.handleGraphKey(event), { ...options, capture: true });
    owner.addEventListener("keyup", event => {
      if (event.key === "Escape" && this.handlingSearchEscape) {
        this.handlingSearchEscape = false;
        event.stopImmediatePropagation();
      }
    }, { ...options, capture: true });
    owner.addEventListener("pointermove", event => {
      if (!this.dragged || this.dragState?.pointerId !== event.pointerId) return;
      this.dragButtons = event.buttons;
      if ((event.buttons & 1) === 0) this.releaseNode(event.pointerId);
      else if (!this.canvasHost?.contains(event.target as Node | null)) this.moveNodeDrag(event);
    }, options);
    owner.addEventListener("pointerup", event => { if (event.button === 0) this.releaseNode(event.pointerId); }, options);
    this.panelResizeObserver = new ResizeObserver(() => this.queueViewportUpdate());
    this.panelResizeObserver.observe(this.contentEl);
    this.disposeWindowListeners = () => {
      controller.abort();
      density?.removeEventListener("change", onDensityChange);
      this.panelResizeObserver?.disconnect();
      if (this.viewportLayoutTimer !== undefined) window.clearTimeout(this.viewportLayoutTimer);
      this.viewportLayoutTimer = undefined;
      this.viewportPending = false;
      this.zoomAnimating = false;
    };
    this.queueViewportUpdate();
    this.focusSearchSoon();
    this.changed();
    if (this.zoomTarget) this.animateZoom();
  }

  private setStartupPhase(phase:StartupPhase):void{this.startupPhase=phase;this.startupMetrics.phase=phase}
  private installModelListeners():void{
    if(this.listenersInstalled)return;this.listenersInstalled=true;
    this.registerEvent(this.app.metadataCache.on("changed",file=>this.invalidateSearchBody(file.path)));
    this.registerEvent(this.app.metadataCache.on("resolve",()=>this.scheduleModelRefresh()));
    this.registerEvent(this.app.metadataCache.on("resolved",()=>this.scheduleModelRefresh()));
    this.registerEvent(this.app.vault.on("create",file=>this.invalidateSearchBody(file.path)));
    this.registerEvent(this.app.vault.on("delete",file=>this.invalidateSearchBody(file.path,file instanceof TFolder)));
    this.registerEvent(this.app.vault.on("rename",(file,oldPath)=>this.invalidateSearchBody(oldPath,file instanceof TFolder)));
  }
  private async beginStartup():Promise<void>{
    if(this.closed||this.startupPhase!=="waiting")return;this.startupPhase="building";this.startupMetrics.phase="building";this.startupMetrics.readinessAt=performance.now();this.installModelListeners();
    const model=buildGraphModel(this.app,this.plugin.settings);if(this.closed)return;this.model=model;this.nodeIndex=new Map(model.nodes.map(node=>[node.id,node]));this.startupMetrics.modelCompleteAt=performance.now();this.startupMetrics.finalNodeCount=model.nodes.length;await new Promise<void>(resolve=>window.requestAnimationFrame(()=>resolve()));if(this.closed||this.startupPhase!=="building")return;
    const pruned=prunePositionSnapshot(this.plugin.data.positions,model.nodes.map(node=>node.path));if(Object.keys(pruned).length!==Object.keys(this.plugin.data.positions).length){this.plugin.data.positions=pruned;void this.plugin.persistData()}
    if(this.folderScope&&!model.nodes.some(node=>isPathInFolderScope(node.path,this.folderScope)))this.folderScope="";this.applyScopeFlags();this.preparedInitialTopology=prepareWorkerTopology(this.model.nodes.filter(node=>node.visible),this.model.edges,new Set(),this.plugin.data.positions,Math.random,node=>this.nodeWorldRadius(node),false);await new Promise<void>(resolve=>window.requestAnimationFrame(()=>resolve()));if(this.closed||this.startupPhase!=="building")return;this.updateGraphCount();this.createPanels();
    this.prepareScene();if(this.closed||this.startupPhase!=="building")return;
    this.fit(false);this.applyCameraTransform();this.setStartupPhase("prepared");this.startupMetrics.firstNodeCount=0;this.startupMetrics.firstEdgeCount=0;this.startupMetrics.firstGroupLabelCount=0;this.startupMetrics.firstPaintReady=this.model.nodes.length===0;
    this.revealStartup();
  }

  private revealStartup():void{
    if(this.startupPhase!=="prepared")return;
    this.populateScene();this.renderFrameBody();this.pixi?.renderer.render(this.pixi.stage);
    this.startupMetrics.firstRevealAt=performance.now();this.startupMetrics.initialCameraScale=this.scale;this.setStartupPhase("settling");
    this.loadingEl?.remove();this.loadingEl=undefined;this.canvasHost?.removeClass("is-preparing");this.renderGraph();window.requestAnimationFrame(()=>{if(this.closed||this.startupPhase!=="settling")return;this.startupMetrics.firstPaintAt=performance.now();window.requestAnimationFrame(()=>{if(this.closed||this.startupPhase!=="settling")return;this.startupMetrics.workerStartedAt=performance.now();this.startActiveWorker(true,{heat:1,startup:true});if(this.search)void this.applySearch(this.search)})});
  }

  rebuild(rebuildModel = true, fitInitial = true,initialOpen=false): void {
    this.cancelHoverIntent();this.focusAnimation++;this.focusProgress=0;this.focusTarget=0;this.focusPinned=false;this.selectedFocusIds.clear();this.hovered=undefined;this.hideTooltip();this.scene.filters=[];
    this.physicsTicks = 0;
    this.coordinateResults.clear();
    this.labelLayoutTargets.clear();this.labelDirections.clear();this.labelMotion.clear();this.nextLabelAdjustmentAt=Infinity;
    if (rebuildModel){this.model = buildGraphModel(this.app, this.plugin.settings);this.nodeIndex=new Map(this.model.nodes.map(node=>[node.id,node]))}
    this.applyScopeFlags();
    this.buildScene();
    if(initialOpen)this.startActiveWorker(true,{heat:1});else{this.startActiveWorker(true);if(fitInitial)window.requestAnimationFrame(()=>this.fit(false))}
    this.renderGraph();
  }

  private failPhysicsWorker(worker:PhysicsWorker,reason:string):void {
    if(this.worker!==worker)return;
    this.plugin.logDiagnostic("physics-worker-failure",{reason});
    worker.terminate();this.worker=undefined;this.workerNodeIds.clear();this.coordinateResults.clear();
    if(this.startupPhase==="building"||this.startupPhase==="prepared"||this.startupPhase==="settling"){this.degradeStartup("worker-error");return}
    this.renderGraph();new Notice(`${reason} The last valid layout was preserved.`);
  }
  private finishInitialLayout(generation:number,metrics:Record<string,number>):void {
    if(generation!==this.workerGeneration||this.startupPhase!=="settling")return;this.completeStartup(metrics);
  }

  private recordTerminalMetrics(reason:"warm"|"sleep"|"worker-error",metrics:Record<string,number>={}):void{this.startupMetrics.workerTerminal=reason;this.startupMetrics.physicsTicks=metrics.physicsTicks??this.physicsTicks;this.startupMetrics.cameraScaleDrift=this.startupMetrics.initialCameraScale?Math.abs(this.scale/this.startupMetrics.initialCameraScale-1):0}
  private completeStartup(metrics:Record<string,number>):void{const now=performance.now();this.recordTerminalMetrics("warm",metrics);this.setStartupPhase("complete");this.startupMetrics.presentationStableAt=now;this.startupMetrics.cameraStableAt=now;this.startupMetrics.finalCameraResidual=this.startupCameraResidual();this.plugin.markLayoutCurrent();this.renderGraph();if(this.pendingModelRefresh){this.pendingModelRefresh=false;this.scheduleModelRefresh()}}
  private degradeStartup(reason:"worker-error",metrics:Record<string,number>={}):void{const now=performance.now();this.recordTerminalMetrics(reason,metrics);this.setStartupPhase("degraded");this.startupMetrics.presentationStableAt=now;this.startupMetrics.cameraStableAt=now;this.startupMetrics.finalCameraResidual=this.startupCameraResidual();this.renderGraph();new Notice("Graph startup degraded after a physics worker error. The last cooled stored positions were preserved.");if(this.pendingModelRefresh){this.pendingModelRefresh=false;this.scheduleModelRefresh()}}

  private startActiveWorker(force=false,initial:{heat?:number;startup?:boolean;searching?:boolean;restore?:boolean}={}):void {
    this.physicsFrozen=false;
    const active=this.model.nodes.filter(node=>node.visible),ids=activeNodeIds(this.model.nodes);if(!force&&this.worker&&sameNodeIds(ids,this.workerNodeIds))return;
    const hadWorker=!!this.worker;
    const survivingIds=new Set(initial.restore ? [] : [...this.workerNodeIds].filter(id=>ids.has(id)));
    const seeds=this.searchOrigin
      ? Object.fromEntries(active.filter(node=>!survivingIds.has(node.id)&&this.searchOrigin?.has(node.id)).map(node=>[node.id,initial.restore?this.searchOrigin!.get(node.id)!:{x:node.x,y:node.y}]))
      : hadWorker ? {} : this.plugin.data.positions;
    const input=initial.restore?active.map(node=>({...node})):active;
    const topology=!hadWorker&&initial.startup&&this.preparedInitialTopology?this.preparedInitialTopology:prepareWorkerTopology(input,this.model.edges,survivingIds,seeds,Math.random,node=>this.nodeWorldRadius(node),false);
    const {nodes,edges}=topology;
    this.preparedInitialTopology=undefined;this.workerNodeIds=ids;const revision=++this.workerGeneration;this.coordinateResults.clear();
    if(!this.worker){
      let worker:PhysicsWorker;try{worker=createPhysicsWorker()}catch(error){this.physicsFrozen=true;if(this.startupPhase==="settling")this.degradeStartup("worker-error");new Notice("Beautiful Graph physics could not be started.");this.plugin.logDiagnostic("worker-create-failure",{error:String(error)});return}this.worker=worker;this.startupMetrics.workerGenerations++;
      worker.onmessage=event=>{const message=event.data;if(message.version!==WORKER_PROTOCOL_VERSION)return;if(message.type==="failure"){this.failPhysicsWorker(worker,message.message);return}if(message.type==="ready"){this.runtimeDiagnostics.engine=message.engine;this.plugin.logDiagnostic(message.engine==="javascript"?"physics-engine-fallback":"physics-engine-selected",{engine:message.engine,revision:message.revision});return}if(message.revision!==this.workerGeneration||this.physicsFrozen)return;this.runtimeDiagnostics={...this.runtimeDiagnostics,transport:message.transport,...message.metrics};this.acceptCoordinateResult(message)};
      worker.onerror=event=>this.failPhysicsWorker(worker,`Physics worker failed: ${event.message||"embedded worker error"}`);worker.onmessageerror=()=>this.failPhysicsWorker(worker,"Physics worker returned an unreadable message.");
    }
    this.workerCollisionRadii=new Map(nodes.map(node=>[node.id,node.radius]));
    this.workerDegrees = new Map(nodes.map(node => [node.id, node.degree]));
    const message={type:hadWorker?"topology":"init",version:WORKER_PROTOCOL_VERSION,revision,nodes,edges,forces:this.plugin.settings.forces,heat:initial.heat??(initial.startup||hadWorker?1:AUTOMATIC_WAKE_ALPHA),...(initial.startup?{coolingTicks:STARTUP_COOLING_TICKS}:hadWorker&&!initial.searching?{coolingTicks:TOPOLOGY_COOLING_TICKS,warmupTicks:TOPOLOGY_WARMUP_TICKS}:{})} as const;
    this.worker.postMessage(message);
    this.physicsActive=this.physicsVisible();this.worker.postMessage({type:"activity",version:WORKER_PROTOCOL_VERSION,active:this.physicsActive});
    if(this.pendingModelRefresh&&this.startupPhase==="settling"){this.pendingModelRefresh=false;this.scheduleModelRefresh()}
  }

  updateForces(): void {this.scheduleFraming(true);if(this.physicsFrozen&&!this.worker)return;this.physicsFrozen=false;if(!this.worker){this.startActiveWorker(true,{heat:1});return}this.worker.postMessage({type:"forces",version:WORKER_PROTOCOL_VERSION,forces:this.plugin.settings.forces,heat:AUTOMATIC_WAKE_ALPHA}); }

  private buildScene(): void {
    this.prepareScene();
    for(const node of this.model.nodes)this.visibility.set(node.id,node.visible?1:0);
  }

  private prepareScene():void{
    if(this.labelCreationFrame)window.cancelAnimationFrame(this.labelCreationFrame);this.labelCreationFrame=0;this.pendingLabels.clear();
    for(const view of this.edgeViews.values())this.destroyEdgeView(view);this.edgeViews.clear();
    this.territoryLayer.removeChildren().forEach(child=>child.destroy({children:true}));this.lensShapes.clear();this.lastTerritoryUpdate=0;this.lensGeometryDirty=true;
    for(const layer of [this.focusGlowLayer,this.focusLeaderLayer,this.focusNodeLayer,this.focusLabelLayer])layer.removeChildren().forEach(child=>child.destroy());
    this.glowLayer.removeChildren().forEach((child) => child.destroy());
    this.leaderLayer.removeChildren().forEach((child) => child.destroy());
    this.nodeLayer.removeChildren().forEach((child) => child.destroy());
    this.labelLayer.removeChildren().forEach((child) => child.destroy());
    this.views.clear(); this.adjacency.clear();
    this.admissionOrder=undefined;this.admissionCursor=0;
    this.minRadius=Math.min(...this.model.nodes.map(n=>n.radius));this.maxRadius=Math.max(...this.model.nodes.map(n=>n.radius));
    this.rebuildAdjacency();
  }

  private rebuildAdjacency():void{
    this.adjacency.clear();this.edgeIndex.clear();this.incidentEdgeKeys.clear();this.pendingEdgeViews.clear();
    for (const edge of this.model.edges) {
      const key=this.edgeKey(edge.source,edge.target);
      this.edgeIndex.set(key,edge);
      for(const id of [edge.source,edge.target]){
        const incident=this.incidentEdgeKeys.get(id);
        if(incident)incident.push(key);else this.incidentEdgeKeys.set(id,[key]);
      }
      if (!this.adjacency.has(edge.source)) this.adjacency.set(edge.source, new Set());
      if (!this.adjacency.has(edge.target)) this.adjacency.set(edge.target, new Set());
      this.adjacency.get(edge.source)?.add(edge.target); this.adjacency.get(edge.target)?.add(edge.source);
    }
  }

  private populateScene():boolean {
    if(this.views.size===this.model.nodes.length&&!this.pendingEdgeViews.size)return false;
    const deadline=performance.now()+4;
    if(!this.admissionOrder||this.admissionCursor>=this.admissionOrder.length&&this.views.size!==this.model.nodes.length){
      const viewport=this.lastViewport??this.cameraViewport();
      const center={x:(viewport.width/2-this.offset.x)/this.scale,y:(viewport.height/2-this.offset.y)/this.scale};
      this.admissionOrder=nearestMissing(this.model.nodes,this.views,center,this.model.nodes.length);
      this.admissionCursor=0;
    }
    let batch=0;
    while(batch<MAX_NODE_VIEWS_PER_FRAME&&this.admissionCursor<this.admissionOrder.length&&(batch===0||performance.now()<deadline)){
      const node=this.admissionOrder[this.admissionCursor++]!;
      if(this.closed||this.views.has(node.id))continue;
      this.visibility.set(node.id,node.visible?1:0);
      this.createNodeView(node);
      this.admitEdgeViews(this.incidentEdgeKeys.get(node.id));
      batch++;
    }
    if(batch){
      this.startupMetrics.maxNodeBatch=Math.max(this.startupMetrics.maxNodeBatch??0,batch);
      this.startupMetrics.lazyFrames=(this.startupMetrics.lazyFrames??0)+1;
    }
    let edges=0;
    for(const key of this.pendingEdgeViews){
      if(edges>=160||edges>0&&performance.now()>=deadline)break;
      this.pendingEdgeViews.delete(key);
      const edge=this.edgeIndex.get(key);
      if(!edge||this.edgeViews.has(key))continue;
      const line=new Sprite(Texture.WHITE),focus=new Sprite(Texture.WHITE),arrow=new Graphics();
      for(const sprite of [line,focus]){sprite.anchor.set(0,.5);sprite.eventMode="none"}
      arrow.eventMode="none";
      this.links.addChild(line,arrow);this.focusLinks.addChild(focus);
      this.edgeViews.set(key,{source:edge.source,target:edge.target,line,focus,arrow});
      edges++;
    }
    if(!this.startupFirstBatchRecorded&&(this.startupPhase==="prepared"||this.startupPhase==="settling")){
      this.startupFirstBatchRecorded=true;this.startupMetrics.firstNodeCount=this.views.size;
      this.startupMetrics.firstEdgeCount=this.edgeViews.size;
      this.startupMetrics.firstGroupLabelCount=[...this.views.values()].filter(view=>view.node.alwaysLabel&&view.node.visible&&view.label).length;
      this.startupMetrics.firstPaintReady=this.views.size===this.model.nodes.length;
    }
    return this.views.size<this.model.nodes.length||this.pendingEdgeViews.size>0;
  }

  private edgeKey(source:string,target:string):string{return source+"\0"+target}
  private admitEdgeViews(keys:Iterable<string>=this.edgeIndex.keys()):void {
    for(const key of keys){
      const edge=this.edgeIndex.get(key);
      if(edge&&!this.edgeViews.has(key)&&this.views.has(edge.source)&&this.views.has(edge.target))this.pendingEdgeViews.add(key);
    }
  }
  private destroyEdgeView(view:EdgeView):void{view.line.destroy();view.focus.destroy();view.arrow.destroy()}

  private placeLinkSprite(sprite:Sprite,from:GraphNode,to:GraphNode,width:number,color:number,alpha:number):void{const dx=to.x-from.x,dy=to.y-from.y,distance=Math.hypot(dx,dy);sprite.position.set(from.x,from.y);sprite.rotation=Math.atan2(dy,dx);sprite.width=distance;sprite.height=width;sprite.tint=color;sprite.alpha=alpha}

  private createNodeView(node: GraphNode): void {
    const glow=new Sprite(this.glowTexture);glow.anchor.set(.5);glow.eventMode="none";this.glowLayer.addChild(glow);
    const surface=new Sprite(this.getNodeTexture(node.color));surface.anchor.set(.5);surface.eventMode="static";surface.cursor="pointer";surface.hitArea={contains:(x:number,y:number)=>textureCircleContains(x,y,surface.texture.width,surface.texture.height)};
    surface.on("pointerover", (e) => {if(!this.isPointerOccluded(e.clientX,e.clientY))this.setHover(node)});
    surface.on("pointerout", () => {if(!shouldClearHoverOnPointerOut(this.dragged?.id))return;this.cancelHoverIntent(node);this.clearHover()});
    surface.on("pointerdown", (e) => {if(e.button!==0||e.ctrlKey||this.isPointerOccluded(e.clientX,e.clientY))return;e.stopPropagation();this.beginNodeDrag(node,e.pointerId,e.clientX,e.clientY,e.shiftKey)});
    surface.on("pointertap", (event) => {event.stopPropagation();if(this.isPointerOccluded(event.clientX,event.clientY))return;if(event.ctrlKey){this.openNodeInTab(node);return}if(suppressesPostDragTap(performance.now(),this.suppressNodeTapUntil)){this.suppressNodeTapUntil=0;return}this.pinFocus(node,event.shiftKey)});
    surface.on("rightclick", (e) => {if(!this.isPointerOccluded(e.clientX,e.clientY))this.contextMenu(node,e.clientX,e.clientY)});this.nodeLayer.addChild(surface);
    this.views.set(node.id,{node,surface,glow});
    if(node.alwaysLabel)this.ensureLabel(node);
  }

  private ensureIcon(view:NodeView,renderedRadius:number):Text|undefined{if(view.icon||!view.node.icon)return view.icon;const metrics=iconStyleMetrics(renderedRadius),icon=new Text({text:view.node.icon,style:new TextStyle({fontSize:metrics.fontSize,padding:metrics.padding,dropShadow:{color:0x000000,alpha:.5,blur:metrics.shadowBlur,distance:metrics.shadowDistance}}),resolution:this.rasterResolution.text});icon.anchor.set(.5);icon.eventMode="none";icon.roundPixels=true;this.nodeLayer.addChild(icon);view.icon=icon;view.iconRadius=renderedRadius;return icon}

  private displayLabel(title:string):DisplayLabel {
    const cached=this.displayLabels.get(title);
    if(cached)return cached;
    if(this.labelMeasureContext===undefined){
      this.labelMeasureContext=this.contentEl.ownerDocument?.createElement("canvas").getContext("2d")??null;
      const font=GRAPH_LABEL_FONT;
      if(this.labelMeasureContext)this.labelMeasureContext.font=`${font.fontWeight} ${font.fontSize}px ${font.fontFamily}`;
    }
    const context=this.labelMeasureContext;
    const result=fitGraphLabel(title,text=>context?.measureText(text).width??text.length*7);
    this.displayLabels.set(title,result);
    return result;
  }

  private syncNodeLabel(view:NodeView):void {
    if(!view.label)return;
    const text=this.displayLabel(view.node.label).text;
    if(view.label.text===text)return;
    view.label.text=text;
    view.labelMetrics=undefined;
    view.labelOffsetAdjustment=undefined;
    this.labelLayoutDirty=true;
    this.drawLabelBackground(view);
  }

  private labelTextStyle():TextStyle {
    const intensity=normalizeLabelSetting("labelShadowIntensity",this.plugin.settings.display.labelShadowIntensity);
    if(this.currentLabelStyle?.intensity!==intensity){
      const style=new TextStyle({...GRAPH_LABEL_FONT,fill:0xffffff,...labelShadowStyle(intensity)});
      this.currentLabelStyle={intensity,style};
    }
    return this.currentLabelStyle.style;
  }

  private drawLabelBackground(view:NodeView):void {
    const {label,labelBg}=view;
    if(!label||!labelBg)return;
    const {width:w,height:h,radius}=this.getLabelMetrics(view),color=Number.parseInt(view.node.color.slice(1),16);
    labelBg.clear().roundRect(-w/2,-h/2,w,h,radius).fill({color,alpha:1})
      .stroke({color:0xffffff,alpha:.58,width:.7})
      .roundRect(-w/2+2,-h/2+2,w-4,Math.max(2,h*.38),Math.max(2,radius-2))
      .fill({color:0xffffff,alpha:.22});
  }
  private ensureLabel(node:GraphNode):void {
    const view=this.views.get(node.id);
    if(!view||view.label)return;
    const label=new Text({text:this.displayLabel(node.label).text,style:this.labelTextStyle(),resolution:this.rasterResolution.text});
    const labelBg=new Graphics(),leader=new Graphics();
    label.anchor.set(.5);
    label.eventMode=labelBg.eventMode=leader.eventMode="none";
    this.labelLayer.addChild(labelBg,label);
    this.leaderLayer.addChild(leader);
    Object.assign(view,{label,labelBg,leader,labelReveal:node.alwaysLabel?1:0,labelRevealTarget:node.alwaysLabel?1:0});
    this.drawLabelBackground(view);
    this.labelLayoutDirty=true;
  }
  private labelCreationEligible(node:GraphNode):boolean{const view=this.views.get(node.id),searchLabel=this.searchLabelPriority(node)||this.searchExtraLabels?.has(node.id);if(!view||view.label||!searchLabel&&(node.degree<=2||this.scale<=.35)||this.startupPhase==="waiting"||this.startupPhase==="building"||(this.visibility.get(node.id)??0)<=.01||this.searchRoles.get(node.id)==="context"||this.activeLenses.size&&!this.lensMembers.has(node.id))return false;const radius=this.nodeWorldRadius(node);if(!searchLabel&&thresholdFade(radius*this.scale,this.plugin.settings.display.textFade)<=.001)return false;return circleIntersectsViewport(node.x,node.y,radius,worldViewport(this.contentEl.clientWidth,this.contentEl.clientHeight,this.scale,this.offset,180))}
  private usesSearchLabels():boolean {
    return !this.searchPreview && this.searchMatches.size>0 && this.searchMatches.size<=120
      && (this.resultDensity>.12 || this.searchMatches.size===1);
  }

  private searchLabelPriority(node:GraphNode):boolean {
    return this.usesSearchLabels() && this.searchRoles.get(node.id)==="match" &&
      (this.searchMatches.size===1 || node.hub && this.searchExtraLabels.has(node.id));
  }

  private nextLabelBatch(limit: number): string[] {
    if (!this.search) return [...this.pendingLabels].slice(0, limit);
    const priority: string[] = [], ordinary: string[] = [];
    for (const id of this.pendingLabels) {
      const node = this.nodeIndex.get(id);
      if (node && this.searchLabelPriority(node)) priority.push(id);
      else if (ordinary.length < limit) ordinary.push(id);
      if (priority.length >= limit) break;
    }
    return [...priority, ...ordinary].slice(0, limit);
  }

  private scheduleLabelCreation(node:GraphNode):void{this.pendingLabels.add(node.id);if(this.labelCreationFrame)return;const create=()=>{if(this.closed){this.labelCreationFrame=0;return}let created=0;const limit=this.zoomAnimating?MAX_ZOOM_LABEL_CREATIONS_PER_FRAME:MAX_IDLE_LABEL_CREATIONS_PER_FRAME;for(const id of this.nextLabelBatch(limit)){this.pendingLabels.delete(id);const queued=this.views.get(id)?.node;if(queued&&this.labelCreationEligible(queued)){this.ensureLabel(queued);created++}}if(created)this.renderGraph();this.labelCreationFrame=0;if(this.pendingLabels.size)this.labelCreationFrame=window.requestAnimationFrame(create)};this.labelCreationFrame=window.requestAnimationFrame(create)}
  private getLabelMetrics(view:NodeView):LabelPill{return view.labelMetrics??=labelPill(view.label!.getLocalBounds())}

  private labelSize():number{return normalizeLabelSetting("labelSize",this.plugin.settings.display.labelSize)}

  private labelGeometry(view:NodeView,envelope:LabelEnvelope,size:number){
    const pill=scaledLabelPill(this.getLabelMetrics(view),size,view.labelReveal??1,envelope),node=view.node;
    return {pill,sx:this.offset.x+node.x*this.scale,sy:this.offset.y+node.y*this.scale,radius:this.displayRadius(node)*this.scale};
  }

  private getNodeTexture(color:string):Texture {const cached=this.nodeTextures.get(color);if(cached)return cached;const canvas=document.createElement("canvas");canvas.width=canvas.height=256;const ctx=canvas.getContext("2d")!,rgb=/^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color),r=rgb?Number.parseInt(rgb[1]!,16):138,g=rgb?Number.parseInt(rgb[2]!,16):148,b=rgb?Number.parseInt(rgb[3]!,16):166;ctx.save();ctx.beginPath();ctx.arc(128,128,119,0,Math.PI*2);ctx.clip();ctx.fillStyle=`rgb(${r},${g},${b})`;ctx.fillRect(0,0,256,256);const wash=ctx.createLinearGradient(0,8,0,248);wash.addColorStop(0,"rgba(255,255,255,.42)");wash.addColorStop(.42,"rgba(255,255,255,.08)");wash.addColorStop(.7,"rgba(0,0,0,.04)");wash.addColorStop(1,"rgba(0,0,0,.28)");ctx.fillStyle=wash;ctx.fillRect(0,0,256,256);const sheen=ctx.createRadialGradient(78,61,3,82,66,92);sheen.addColorStop(0,"rgba(255,255,255,.72)");sheen.addColorStop(.2,"rgba(255,255,255,.38)");sheen.addColorStop(1,"rgba(255,255,255,0)");ctx.fillStyle=sheen;ctx.fillRect(0,0,190,170);ctx.restore();ctx.beginPath();ctx.arc(128,128,119,0,Math.PI*2);ctx.strokeStyle="rgba(2,7,10,.58)";ctx.lineWidth=5;ctx.stroke();ctx.beginPath();ctx.arc(128,128,114.5,0,Math.PI*2);ctx.strokeStyle="rgba(255,255,255,.42)";ctx.lineWidth=3;ctx.stroke();const texture=new Texture({source:new CanvasSource({resource:canvas,autoGenerateMipmaps:true,scaleMode:"linear",mipmapFilter:"linear"})});this.nodeTextures.set(color,texture);return texture}

  private createGlowTexture():Texture {const canvas=document.createElement("canvas");canvas.width=canvas.height=128;const ctx=canvas.getContext("2d")!;const gradient=ctx.createRadialGradient(64,64,0,64,64,64);gradient.addColorStop(0,"rgba(255,255,255,.7)");gradient.addColorStop(.3,"rgba(255,255,255,.35)");gradient.addColorStop(1,"rgba(255,255,255,0)");ctx.fillStyle=gradient;ctx.fillRect(0,0,128,128);return Texture.from(canvas)}
  private physicsVisible():boolean{return !this.closed&&!this.contentEl.ownerDocument.hidden&&this.contentEl.isShown()}
  private syncPhysicsActivity():void{const active=this.physicsVisible();if(active!==this.physicsActive){this.physicsActive=active;this.worker?.postMessage({type:"activity",version:WORKER_PROTOCOL_VERSION,active})}}
  private changed(dirty=PresentationDirty.All):void {this.presentationInvalidation.mark(dirty);this.renderIdle.changed();if(!this.renderFrame&&this.physicsVisible())this.renderFrame=this.graphWindow().requestAnimationFrame(now=>this.renderOnDemand(now))}
  private changedFor(event:RetainedGraphEvent,context:GraphEventContext={}):void{this.changed(graphEventContract(event,context).dirty)}
  private queueRender(): void {this.changed(PresentationDirty.Coordinates|PresentationDirty.Nodes|PresentationDirty.Links|PresentationDirty.Labels|PresentationDirty.Lens)}
  private acceptCoordinateResult(message:WorkerCoordinateMessage):void{if(message.transport==="shared"){if(message.buffer)this.sharedCoordinateBuffer=message.buffer;if(message.ids){this.sharedCoordinateIds=message.ids;this.sharedCoordinateRevision=message.revision}}this.coordinateResults.push(message);this.changed(PresentationDirty.None)}
  private consumeCoordinateResult():boolean{
    const message=this.coordinateResults.take();if(!message||message.revision!==this.workerGeneration||this.physicsFrozen)return false;
    let ids:string[],coords:Float32Array;
    if(message.transport==="transfer"){ids=message.ids;coords=message.coords}
    else{if(!this.sharedCoordinateBuffer||this.sharedCoordinateRevision!==message.revision||this.sharedCoordinateIds.length!==message.count)return false;if(this.sharedCoordinateScratch.length!==message.count*2)this.sharedCoordinateScratch=new Float32Array(message.count*2);if(!readSharedCoordinates({buffer:this.sharedCoordinateBuffer,publication:message.publication,count:message.count},this.sharedCoordinateScratch))return false;ids=this.sharedCoordinateIds;coords=this.sharedCoordinateScratch}
    let coordinatesChanged=false,motion=0;
    const subpixel = .2 / Math.max(.06, this.scale);
    for(let index=0;index<ids.length;index++){const id=ids[index],x=coords[index*2],y=coords[index*2+1],node=id===undefined?undefined:this.nodeIndex.get(id);if(!node||node===this.dragged||x===undefined||y===undefined||!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>500000||Math.abs(y)>500000)continue;if(Math.abs(node.x-x)<subpixel&&Math.abs(node.y-y)<subpixel)continue;if((this.visibility.get(node.id)??0)>.01){coordinatesChanged=true;motion=Math.max(motion,Math.abs(node.x-x),Math.abs(node.y-y))}node.x=x;node.y=y}
    this.projectedMotion=motion*this.scale;
    if(coordinatesChanged){this.labelLayoutDirty=true;if(this.activeLenses.size)this.lensGeometryDirty=true}
    const wasSettling=this.physicsSettling;this.physicsSettling=message.type!=="sleep"&&!message.settled;
    if(message.type==="coordinates"){this.physicsTicks++;if(this.startupPhase==="settling"&&!this.search&&this.claimStartupAutoFit())this.scheduleFraming(false)}
    if((message.settled||message.type==="sleep")&&(wasSettling||this.startupPhase==="settling")){
      this.lastLabelLayout=0;if(this.activeLenses.size){this.lensGeometryDirty=true;this.presentationInvalidation.mark(PresentationDirty.Lens)}
      if(!this.search){this.plugin.markLayoutCurrent();this.saveCooledPositions(ids,coords)}
      if(this.startupPhase==="settling"){this.startupMetrics.workerTerminalAt=performance.now();this.finishInitialLayout(message.revision,{physicsTicks:this.physicsTicks})}

    }
    return coordinatesChanged;
  }
  private renderOnDemand(now:number):void {
    this.renderFrame=0;
    if(this.startupPhase==="waiting"||this.startupPhase==="building"||!this.physicsVisible()||!this.renderIdle.nextFrame())return;
    const deltaMS=this.lastFrame?Math.min(50,Math.max(1,now-this.lastFrame)):16.67;
    this.lastFrame=now;
    this.renderedDelta=deltaMS;
    const frameGap=this.startupLastFrame===undefined?0:now-this.startupLastFrame;
    if(this.startupPhase==="settling"){this.startupMetrics.maxFrameGap=Math.max(this.startupMetrics.maxFrameGap??0,frameGap);this.startupLastFrame=now}
    if(this.consumeCoordinateResult())this.presentationInvalidation.mark(PresentationDirty.Coordinates);
    this.applyPendingViewport();
    if(this.syncRasterOnPaint){this.syncRasterOnPaint=false;this.syncRendererViewport()}
    const animationTime=performance.now();
    this.advanceCamera(animationTime,deltaMS);
    if(this.advanceNodeVisibility(animationTime)){
      this.presentationInvalidation.mark(PresentationDirty.Nodes|PresentationDirty.Links|PresentationDirty.Labels);
      this.renderIdle.changed();
    }
    const rerasterized=this.textRasterPending.length?this.textRasterPending.splice(0,8):undefined;
    for(const text of rerasterized??[])if(!text.destroyed)text.resolution=this.rasterResolution.text;
    const offsetsMoving=this.advanceLabelOffsets(deltaMS),revealsMoving=this.advanceLabelReveals(deltaMS);
    if(offsetsMoving||revealsMoving){this.presentationInvalidation.mark(PresentationDirty.Labels);this.renderIdle.changed()}
    if(animationTime>=this.nextLabelAdjustmentAt){
      this.labelLayoutDirty=true;
      this.presentationInvalidation.mark(PresentationDirty.Labels);
    }
    if(Number.isFinite(this.nextLabelAdjustmentAt))this.renderIdle.changed();
    const dirty=this.presentationInvalidation.take(),before=this.views.size,beforeEdges=this.edgeViews.size,moreNodes=this.populateScene();
    const graphDirty=dirty&~PresentationDirty.Panels;
    const graphChanged=graphDirty!==0||this.views.size!==before||this.edgeViews.size!==beforeEdges;
    if(graphChanged)this.renderFrameBody(graphDirty);
    if(graphChanged||(dirty&PresentationDirty.Panels)!==0||rerasterized?.length)this.pixi?.renderer.render(this.pixi.stage);
    if(moreNodes||this.textRasterPending.length)this.renderIdle.changed();
    if(!this.renderFrame)this.renderFrame=this.graphWindow().requestAnimationFrame(next=>this.renderOnDemand(next));
  }

  private renderGraph(): void {this.changed()}

  private renderFrameBody(dirty=PresentationDirty.All): void {
    this.world.position.set(this.offset.x, this.offset.y); this.world.scale.set(this.scale);
    this.focusWorld.position.set(this.offset.x,this.offset.y);this.focusWorld.scale.set(this.scale);
    this.tetherWorld.position.set(this.offset.x,this.offset.y);this.tetherWorld.scale.set(this.scale);this.labelWorld.position.set(this.offset.x,this.offset.y);this.labelWorld.scale.set(this.scale);
    this.focusBlur.strength=this.focusProgress*1.4;this.scene.filters=this.focusProgress>.01&&!this.dragged?[this.focusBlur]:[];if(this.pixi)this.scene.filterArea=this.pixi.screen;
    const now=performance.now();
    this.iconCreationsRemaining=6;
    if((dirty&(PresentationDirty.Lens|PresentationDirty.Coordinates|PresentationDirty.Camera))&&this.lensGeometryDirty){if(!this.activeLenses.size&&!this.lensShapes.size){this.lensGeometryDirty=false}else if(!this.zoomAnimating&&now-this.lastTerritoryUpdate>80){this.lastTerritoryUpdate=now;this.lensGeometryDirty=false;this.updateFolderLens()}else{this.presentationInvalidation.mark(PresentationDirty.Lens);this.renderIdle.changed()}}
    const viewportWidth=this.contentEl.clientWidth,viewportHeight=this.contentEl.clientHeight,focusRoots=this.activeFocusRoots(),focusedNodes=this.focusedNodeIds(focusRoots),hasFocus=focusRoots.size>0,linkViewport=worldViewport(viewportWidth,viewportHeight,this.scale,this.offset,24),circleViewport=worldViewport(viewportWidth,viewportHeight,this.scale,this.offset,12),labelViewport=worldViewport(viewportWidth,viewportHeight,this.scale,this.offset,180);
    const endpointAlpha = (id: string, visibility: number, context: boolean) => {
      const lens = this.activeLenses.size && !this.lensMembers.has(id) ? .175 : 1;
      const focus = !hasFocus || focusedNodes.has(id) ? 1 : 1 - this.focusProgress * .85;
      return visibility * lens * focus * (context && !focusRoots.has(id) ? .5 : 1);
    };
    if(this.usesSearchLabels()&&(this.searchLabelSize!==this.labelSize()||now-this.lastSearchLabelLayout>=150))this.refreshSearchLabels(now);
    for (const view of this.views.values()) this.updateNodeView(view, !hasFocus || focusedNodes.has(view.node.id),circleViewport,labelViewport);
    this.snapRadiiOnPaint=false;
    for (const [key, view] of this.edgeViews) {
      const edge = this.edgeIndex.get(key), source = this.nodeIndex.get(view.source), target = this.nodeIndex.get(view.target);
      const a = this.visibility.get(view.source) ?? 0, b = this.visibility.get(view.target) ?? 0;
      const sourceContext = this.presentedRole(view.source) === "context", targetContext = this.presentedRole(view.target) === "context";
      const allowed = edge && source && target && a > .01 && b > .01 && !(sourceContext && targetContext)
        && (this.plugin.settings.display.showSiblingLinks || edge.relationship !== "sibling")
        && segmentIntersectsViewport(source, target, linkViewport);
      if (!allowed || !edge || !source || !target) {
        view.line.visible = view.focus.visible = view.arrow.visible = false;
        continue;
      }
      const opacity = Math.min(endpointAlpha(view.source, a, sourceContext), endpointAlpha(view.target, b, targetContext));
      const related = !hasFocus || focusRoots.has(view.source) || focusRoots.has(view.target);
      const width = this.plugin.settings.display.linkThickness / this.scale;
      const color = related ? 0x668899 : 0x334455, alpha = .32 * opacity;
      view.line.visible = true;
      this.placeLinkSprite(view.line, source, target, width, color, alpha);
      view.focus.visible = hasFocus && related;
      if (view.focus.visible) this.placeLinkSprite(view.focus, source, target, width, 0x7da8b8, .42 * opacity);
      view.arrow.visible = this.plugin.settings.display.arrows && (edge.forward || edge.reverse);
      if (view.arrow.visible) {
        view.arrow.clear();
        if (edge.forward) this.drawArrow(view.arrow, source, target, color, alpha);
        if (edge.reverse) this.drawArrow(view.arrow, target, source, color, alpha);
      }
    }
    if((dirty&(PresentationDirty.Labels|PresentationDirty.Coordinates|PresentationDirty.Camera|PresentationDirty.Focus))||this.labelLayoutDirty||this.zoomAnimating)this.layoutLabels();
    this.applyFocusFrame();
  }

  private drawArrow(graphics:Graphics,from:GraphNode,to:GraphNode,color:number,alpha:number):void {const angle=Math.atan2(to.y-from.y,to.x-from.x),radius=this.displayRadius(to)+3/this.scale,size=6/this.scale,tipX=to.x-Math.cos(angle)*radius,tipY=to.y-Math.sin(angle)*radius,baseX=tipX-Math.cos(angle)*size,baseY=tipY-Math.sin(angle)*size,normalX=-Math.sin(angle)*size*.55,normalY=Math.cos(angle)*size*.55;graphics.moveTo(tipX,tipY).lineTo(baseX+normalX,baseY+normalY).lineTo(baseX-normalX,baseY-normalY).closePath().fill({color,alpha})}

  private updateNodeView(view: NodeView, related: boolean, circleViewport=worldViewport(this.contentEl.clientWidth,this.contentEl.clientHeight,this.scale,this.offset,12),labelViewport=worldViewport(this.contentEl.clientWidth,this.contentEl.clientHeight,this.scale,this.offset,180)): void {
    const { node, surface, glow:glowSprite } = view; const role=this.presentedRole(node.id),isContext=role==="context",focused=this.isFocusRoot(node.id),color=isContext?0x8a94a6:Number.parseInt(node.color.slice(1), 16); const visibility=this.visibility.get(node.id)??0,focusAlpha=related?1:1-this.focusProgress*.85,lensAlpha=this.activeLenses.size&&!this.lensMembers.has(node.id)?.175:1,roleAlpha=isContext&&!focused?.5:1;
    if(visibility<=.01){surface.visible=glowSprite.visible=false;if(view.icon)view.icon.visible=false;if(view.label)view.label.visible=false;if(view.labelBg)view.labelBg.visible=false;view.leader?.clear();return}
    const r=this.advanceNodeRadius(view),radiusT=this.maxRadius===this.minRadius?1:Math.max(0,Math.min(1,(node.radius-this.minRadius)/(this.maxRadius-this.minRadius))),outerFactor=5-3*radiusT,baseGlow=this.maxRadius===this.minRadius?1:.04+.96*radiusT,glowAmount=isContext||lensAlpha<1&&!focused?0:this.plugin.settings.display.glow*baseGlow;
    const circleVisible=circleIntersectsViewport(node.x,node.y,r,circleViewport);surface.position.set(node.x,node.y);const texture=this.getNodeTexture(isContext?"#8A94A6":node.color);if(surface.texture!==texture)surface.texture=texture;if(surface.width!==r*2)surface.width=r*2;if(surface.height!==r*2)surface.height=r*2;surface.alpha=visibility*focusAlpha*lensAlpha*roleAlpha;surface.visible=visibility>.01&&circleVisible;
    const glowReach=r*(1+(outerFactor-1)*this.plugin.settings.display.glowSize);glowSprite.position.set(node.x,node.y);if(glowSprite.tint!==color)glowSprite.tint=color;if(glowSprite.width!==glowReach*2)glowSprite.width=glowReach*2;if(glowSprite.height!==glowReach*2)glowSprite.height=glowReach*2;glowSprite.alpha=visibility*focusAlpha*glowAmount;glowSprite.visible=visibility>.01&&glowAmount>0&&circleIntersectsViewport(node.x,node.y,glowReach,circleViewport);
    if(!view.icon&&circleVisible&&!isContext&&node.icon&&(node.hub||r*this.scale>8)){
      if(this.iconCreationsRemaining>0){this.iconCreationsRemaining--;this.ensureIcon(view,r)}
      else{this.presentationInvalidation.mark(PresentationDirty.Nodes);this.renderIdle.changed()}
    }if(view.icon){this.updateIconPresentation(view,related,r,isContext,lensAlpha,visibility,focusAlpha);view.icon.visible=view.icon.visible&&circleVisible}
    if(!view.label&&this.labelCreationEligible(node))this.scheduleLabelCreation(node);if(view.label)this.updateLabelPresentation(view,related,labelViewport,r,isContext,lensAlpha,visibility,focusAlpha,focused);
  }

  private advanceNodeRadius(view:NodeView):number {
    const target=this.nodeWorldRadius(view.node),current=view.renderedRadius??target;
    if(!view.node.visible)return view.renderedRadius=current;
    if(this.snapRadiiOnPaint)return view.renderedRadius=target;
    const next=current+(target-current)*(1-Math.exp(-this.renderedDelta/95));
    if(Math.abs(target-next)*this.scale>.06){
      this.presentationInvalidation.mark(PresentationDirty.Nodes|PresentationDirty.Links|PresentationDirty.Labels);
      this.renderIdle.changed();
      return view.renderedRadius=next;
    }
    return view.renderedRadius=target;
  }

  private displayRadius(node:Pick<GraphNode,"id"|"radius">):number {
    return this.views.get(node.id)?.renderedRadius??this.nodeWorldRadius(node);
  }

  private updateIconPresentation(view:NodeView,related:boolean,r?:number,isContext?:boolean,lensAlpha?:number,visibility?:number,focusAlpha?:number):void {
    const {node,icon}=view;if(!icon)return;const role=this.presentedRole(node.id),context=isContext??role==="context",lens=lensAlpha??(this.activeLenses.size&&!this.lensMembers.has(node.id)?.175:1),shown=visibility??(this.visibility.get(node.id)??0),focus=focusAlpha??(related?1:1-this.focusProgress*.85),radius=r??this.nodeWorldRadius(node),fade=node.hub?1:thresholdFade(radius*this.scale,10),visible=!context&&shown>.01&&fade>.001;icon.position.set(node.x,node.y);icon.scale.set((.05+.95*fade)*(radius/Math.max(.01,view.iconRadius??radius)));icon.alpha=shown*focus*lens*(.05+.95*fade);icon.visible=visible;
  }

  private updateLabelPresentation(view:NodeView,related:boolean,labelViewport:WorldViewport,r?:number,isContext?:boolean,lensAlpha?:number,visibility?:number,focusAlpha?:number,focused?:boolean):void {
    const {node,label,labelBg,leader}=view;if(!label)return;const role=this.presentedRole(node.id),context=isContext??role==="context",isFocused=focused??this.isFocusRoot(node.id),lens=lensAlpha??(this.activeLenses.size&&!this.lensMembers.has(node.id)?.175:1),shown=visibility??(this.visibility.get(node.id)??0),focus=focusAlpha??(related?1:1-this.focusProgress*.85),radius=r??this.nodeWorldRadius(node),screenRadius=radius*this.scale,fade=thresholdFade(screenRadius,this.plugin.settings.display.textFade),narrow=this.usesSearchLabels(),persistent=(node.alwaysLabel&&!narrow||this.searchLabelPriority(node))&&!context&&lens===1,startupResolved=this.startupPhase==="settling"||this.startupPhase==="complete"||this.startupPhase==="degraded",ordinaryLabel=persistent||startupResolved&&!narrow&&lens===1&&!context&&this.scale>.35&&node.degree>2;
    const openSpace = !this.searchPreview && role === "match" && lens === 1 && this.searchExtraLabels?.has(node.id);
    const inViewport=circleIntersectsViewport(node.x,node.y,radius,labelViewport),eligible=inViewport&&(isFocused||persistent||ordinaryLabel||openSpace),target=eligible?shown*focus*(isFocused||persistent?1:lens*Math.max(fade,openSpace?.85:0)):0,reveal=view.labelReveal??(persistent?1:0),wasVisible=label.visible;
    const opacity=normalizeLabelSetting("labelOpacity",this.plugin.settings.display.labelOpacity),visibilityAlpha=Math.min(reveal,shown);
    view.labelRevealTarget=target;
    label.alpha=visibilityAlpha*labelTextOpacity(opacity);
    label.visible=inViewport&&(target>.001||reveal>.002);
    if(label.visible&&label.alpha>0){
      const style=this.labelTextStyle();
      if(label.style!==style){
        label.style=style;
        view.labelMetrics=undefined;
        this.drawLabelBackground(view);
        this.labelLayoutDirty=true;
      }
    }
    if(labelBg){labelBg.alpha=visibilityAlpha*opacity;labelBg.visible=label.visible}
    if(wasVisible!==label.visible)this.labelLayoutDirty=true;
    if(Math.abs(reveal-target)>.002){this.animatingLabelReveals.add(node.id);this.renderIdle.changed()}else this.animatingLabelReveals.delete(node.id);
    if(!label.visible){view.labelDirectionAdjustment=undefined;view.labelOffsetAdjustment=undefined;leader?.clear()}
  }

  private labelEnvelope() {
    if (this.usesSearchLabels()) {
      const pane = this.lastViewport ?? { width: this.contentEl.clientWidth, height: this.contentEl.clientHeight };
      const { x, y, width, height } = viewportCenter(pane);
      return { x, y, rx: width * Math.SQRT1_2, ry: height * Math.SQRT1_2 };
    }
    return graphLabelEnvelope(this.model.nodes,1,this.scale,this.offset,this.plugin.settings.forces.aspect??1,node=>this.nodeWorldRadius(node));
  }

  private layoutLabels():void {
    const envelope=this.labelEnvelope(),size=this.labelSize(),previousSize=this.layoutLabelSize,sizeChanged=size!==previousSize;
    const now=performance.now(),interval=this.projectedMotion>7?320:this.model.nodes.length>500&&!this.usesSearchLabels()?150:80;
    const recompute=sizeChanged||this.labelLayoutDirty&&now-this.lastLabelLayout>=interval;
    if(recompute){
      this.layoutLabelSize=size;
      this.lastLabelLayout=now;this.labelLayoutDirty=false;this.nextLabelAdjustmentAt=Infinity;if(this.zoomAnimating)this.zoomTailLayoutComplete=true;
      const viewportWidth=this.contentEl.clientWidth,viewportHeight=this.contentEl.clientHeight;
      const labels=[...this.views.values()].filter((v):v is NodeView&{label:Text;labelBg:Graphics}=>!!v.label&&!!v.labelBg&&v.label.visible).sort((a,b)=>Number(this.searchLabelPriority(b.node))-Number(this.searchLabelPriority(a.node))||b.node.radius-a.node.radius).map(v=>{
        const {radius,sx,sy,pill:{width:pillWidth,height:pillHeight,radius:pillRadius}}=this.labelGeometry(v,envelope,size);
        return{v,sx,sy,radius,w:pillWidth+8,h:pillHeight+6,pillWidth,pillHeight,pillRadius,x:sx,y:sy,homeX:sx,homeY:sy};
      });
      let maxWidth=0,maxRadius=0;for(const item of labels){maxWidth=Math.max(maxWidth,item.w);maxRadius=Math.max(maxRadius,item.radius)}
      const grid=new PointGrid(labels.map(item=>({x:item.sx,y:item.sy,item})));
      const directions=Array.from({length:16},(_,index)=>{const angle=-Math.PI/2+index*Math.PI/8;return{x:Math.cos(angle),y:Math.sin(angle)}});
      const anchor=(item:typeof labels[number],direction:{x:number;y:number})=>labelAnchorOffset(direction,item.radius,item.pillWidth/2,item.pillHeight/2,item.pillRadius);
      const pressure=(item:typeof labels[number],direction:{x:number;y:number})=>{
        const offset=anchor(item,direction),x=item.sx+offset.x,y=item.sy+offset.y,contained=constrainLabelPosition({x,y},item.pillWidth,item.pillHeight,envelope);
        let score=Math.hypot(contained.x-x,contained.y-y)*1000;
        score+=Math.max(0,8-(y-item.h/2),y+item.h/2-(viewportHeight-8))+Math.max(0,8-(x-item.w/2),x+item.w/2-(viewportWidth-8));
        const reachX=(item.w+maxWidth)/2+16,reachY=item.h+maxRadius+18;
        grid.visit(x-reachX,y-reachY,x+reachX,y+reachY,point=>{const other=point.item;if(other===item||other.radius<item.radius*.75)return;const ox=(item.w+other.w)/2+16-Math.abs(x-other.sx),oy=item.h+other.radius+18-Math.abs(y-other.sy);if(ox>0&&oy>0)score+=ox*oy});
        return score;
      };
      for(const item of labels){
        const id=item.v.node.id,priorDirection=this.labelDirections.get(id);
        const proposed=chooseLabelDirection(priorDirection??{x:0,y:-1},directions,candidate=>pressure(item,candidate),1.6,200);
        const {anchor:direction,pending}=retainLabelAnchor(priorDirection,proposed,item.v.labelDirectionAdjustment,now,480,.01,.4);
        const home=anchor(item,direction);
        item.v.labelDirectionAdjustment=pending;
        this.labelDirections.set(id,direction);
        // Solve from stable anchors; rendered interpolation and collision displacement must not feed back into the next solve.
        item.homeX=item.sx+home.x;item.homeY=item.sy+home.y;item.x=item.homeX;item.y=item.homeY;
      }
      const collisionLabels=labels.map(item=>Object.assign(item,{ownerId:item.v.node.id,ownerRadius:item.radius,weight:item.v.node.hub?.25:.45})),obstacles=this.model.nodes.filter(node=>(this.visibility.get(node.id)??0)>.01&&this.searchRoles.get(node.id)!=="hidden").map(node=>({id:node.id,x:this.offset.x+node.x*this.scale,y:this.offset.y+node.y*this.scale,radius:this.displayRadius(node)*this.scale}));
      relaxLabelCollisions(collisionLabels,{maxOffsetX:32,maxOffsetY:24,obstacles,obstacleRatio:.75,nodeGap:2,obstacleStrength:.18,attractionStrength:.45,attractionPasses:4,cleanupPasses:2});
      for(const item of labels){
        const tether=limitLabelTether({x:item.x-item.sx,y:item.y-item.sy},item.radius,item.pillWidth/2,item.pillHeight/2,item.pillRadius);
        const position=constrainLabelPosition({x:item.sx+tether.x,y:item.sy+tether.y},item.pillWidth,item.pillHeight,envelope);
        const candidate={x:position.x-item.sx,y:position.y-item.sy},id=item.v.node.id;
        const current=this.labelLayoutTargets.get(id);
        const {anchor:offset,pending}=retainLabelAnchor(sizeChanged?undefined:current,candidate,item.v.labelOffsetAdjustment,now,320,4,6);
        item.v.labelOffsetAdjustment=pending;
        if(pending||item.v.labelDirectionAdjustment)this.nextLabelAdjustmentAt=now+interval;
        this.labelLayoutTargets.set(id,offset);
        const displayed=this.labelOffsets.get(id);
        if(!displayed)this.labelOffsets.set(id,offset);
        else{
          if(sizeChanged&&previousSize!==undefined){
            const previous=scaledLabelPill(this.getLabelMetrics(item.v),previousSize,item.v.labelReveal??1,envelope);
            const next={width:item.pillWidth,height:item.pillHeight,radius:item.pillRadius};
            this.labelOffsets.set(id,resizeLabelOffset(displayed,previous,next));
          }
          if(current!==offset)this.renderIdle.changed();
        }
      }
    }
    this.positionLabelsAndLeaders(envelope,size);
  }

  private advanceLabelOffsets(deltaMS:number):boolean {
    let moving=false;for(const [id,target] of this.labelLayoutTargets){const current=this.labelOffsets.get(id)??target,motion=this.labelMotion.get(id)??{angularVelocity:0,radialVelocity:0},next=interpolateLabelOffset(current,target,deltaMS,320,160,motion),settled=Math.hypot(next.x-target.x,next.y-target.y)<.02&&Math.hypot(motion.angularVelocity*Math.hypot(next.x,next.y),motion.radialVelocity)<.2;if(settled){motion.angularVelocity=0;motion.radialVelocity=0}this.labelMotion.set(id,motion);this.labelOffsets.set(id,settled?target:next);if(!settled)moving=true}return moving
  }

  private advanceLabelReveals(deltaMS:number):boolean {let moving=false,completedVisible=false;for(const id of [...this.animatingLabelReveals]){const view=this.views.get(id);if(!view?.label){this.animatingLabelReveals.delete(id);continue}const current=view.labelReveal??0,target=view.labelRevealTarget??0,next=interpolateLabelReveal(current,target,deltaMS);view.labelReveal=next;if(next!==target)moving=true;else{this.animatingLabelReveals.delete(id);if(current!==target&&target>.001)completedVisible=true}}if(completedVisible){this.lastLabelLayout=0;this.labelLayoutDirty=true;this.renderIdle.changed()}return moving}

  private positionLabelsAndLeaders(envelope=this.labelEnvelope(),size=this.labelSize()):void {
    for(const view of this.views.values()){
      const {node,label,labelBg,leader}=view;if(!label||!labelBg||!label.visible)continue;
      leader?.clear();
      const {radius,sx,sy,pill:{width:pillWidth,height:pillHeight,radius:pillRadius,scale}}=this.labelGeometry(view,envelope,size);
      label.scale.set(scale/this.scale);
      labelBg.scale.set(scale/this.scale);
      const offset=limitLabelTether(this.labelOffsets.get(node.id)??labelAnchorOffset({x:0,y:-1},radius,pillWidth/2,pillHeight/2,pillRadius),radius,pillWidth/2,pillHeight/2,pillRadius),anchored=labelScreenPosition({x:sx,y:sy},radius,pillWidth/2,pillHeight/2,pillRadius,offset),position=constrainLabelPosition(anchored,pillWidth,pillHeight,envelope),labelX=position.x,labelY=position.y;
      label.position.set((labelX-this.offset.x)/this.scale,(labelY-this.offset.y)/this.scale);labelBg.position.copyFrom(label.position);
      if(!leader||labelBg.alpha<=0)continue;
      const endpoints=tetherEndpoints({node:{x:sx,y:sy},label:{x:labelX,y:labelY},nodeRadius:radius,pillHalfWidth:pillWidth/2,pillHalfHeight:pillHeight/2,pillRadius}),startX=(endpoints.start.x-this.offset.x)/this.scale,startY=(endpoints.start.y-this.offset.y)/this.scale,endX=(endpoints.end.x-this.offset.x)/this.scale,endY=(endpoints.end.y-this.offset.y)/this.scale,vx=endX-startX,vy=endY-startY,distance=Math.max(.001,Math.hypot(vx,vy)),nx=vx/distance,ny=vy/distance,pressure=Math.min(1,Math.max(0,Math.hypot(offset.x,offset.y)-radius)/36),curve=(offset.x*ny-offset.y*nx)*.08/this.scale,mx=(startX+endX)/2-ny*curve,my=(startY+endY)/2+nx*curve;
      leader.moveTo(startX,startY).quadraticCurveTo(mx,my,endX,endY).stroke({color:Number.parseInt(node.color.slice(1),16),alpha:(.85+pressure*.15)*labelBg.alpha,width:4/this.scale});
    }
  }

  private nodeDisplayAllowed(node:GraphNode):boolean{return nodeAllowed(node.path,this.plugin.settings.groups,this.plugin.settings.other.visible)&&isPathInFolderScope(node.path,this.folderScope)&&orphanAllowed(node.degree,this.plugin.settings.display.showOrphans)}
  private applyScopeFlags():void {
    for(const node of this.model.nodes)node.visible=this.nodeDisplayAllowed(node);
    this.refreshNodeSizing();
  }
  private updateFolderLens():void {
    const eligible=this.model.nodes.filter(node=>node.visible),members=unionLensMembership(eligible.map(node=>node.path),this.activeLenses);this.lensMembers=new Set(members);
    const groups=new Map<string,GraphNode[]>();for(const node of eligible){if(!members.has(node.path))continue;const group=groups.get(node.color)??[];group.push(node);groups.set(node.color,group)}
    const wanted=new Set(groups.keys()),details:{color:string;nodes:number;components:number;cellSize:number;columns:number;rows:number}[]=[],lensViewport=worldViewport(this.contentEl.clientWidth,this.contentEl.clientHeight,this.scale,this.offset,96);for(const [color,nodes] of groups){let shape=this.lensShapes.get(color);if(!shape){shape=new Graphics();shape.eventMode="none";this.territoryLayer.addChild(shape);this.lensShapes.set(color,shape)}const padding=28*this.plugin.settings.display.lensRadius;shape.visible=nodes.some(node=>circleIntersectsViewport(node.x,node.y,this.nodeWorldRadius(node)+padding,lensViewport));if(!shape.visible)continue;shape.clear();const result=buildLensContours(nodes.map(node=>({x:node.x,y:node.y,radius:this.nodeWorldRadius(node)})),{padding,maxGridCells:180,smoothingPasses:2}),fillAlpha=Math.max(.04,Math.min(.6,this.plugin.settings.display.lensOpacity)),numericColor=Number.parseInt(color.slice(1),16);for(const contour of result.contours){const component=nodes.filter(node=>this.pointInLensContour(node.x,node.y,contour));if(component.length===1)this.drawSingleNodeLens(shape,component[0]!,padding,numericColor,fillAlpha);else this.drawSmoothLensContour(shape,component.length<=5?this.lowCardinalityLensContour(component,padding):contour,numericColor,fillAlpha)}details.push({color,nodes:nodes.length,components:result.contours.length,cellSize:Number(result.cellSize.toFixed(2)),columns:result.columns,rows:result.rows})}
    for(const [color,shape] of this.lensShapes)if(!wanted.has(color)){shape.destroy();this.lensShapes.delete(color)}
    const signature=JSON.stringify({lenses:[...this.activeLenses].sort(),eligible:eligible.length,members:members.size,details,scale:Number(this.scale.toFixed(3)),opacity:this.plugin.settings.display.lensOpacity,radius:this.plugin.settings.display.lensRadius});if(signature!==this.lensDiagnosticSignature){this.lensDiagnosticSignature=signature;const first=this.lensShapes.values().next().value;this.plugin.logDiagnostic("lens-contour-state",{activeLenses:[...this.activeLenses],eligibleNodes:eligible.length,memberNodes:members.size,memberSample:[...members].slice(0,5),groups:details,shapeCount:this.lensShapes.size,territoryAttached:this.territoryLayer.parent===this.world,worldAttached:this.world.parent===this.scene,sceneAttached:this.scene.parent===this.pixi?.stage,layerVisible:this.territoryLayer.visible,layerRenderable:this.territoryLayer.renderable,firstShape:first?{visible:first.visible,renderable:first.renderable,parentAttached:first.parent===this.territoryLayer}:null})}
  }
  private pointInLensContour(x:number,y:number,contour:{x:number;y:number}[]):boolean {let inside=false;for(let i=0,j=contour.length-1;i<contour.length;j=i++){const a=contour[i]!,b=contour[j]!;if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)inside=!inside}return inside}
  private drawSingleNodeLens(shape:Graphics,node:GraphNode,padding:number,color:number,fillAlpha:number):void {const radius=this.nodeWorldRadius(node)+padding;shape.circle(node.x,node.y,radius).fill({color,alpha:fillAlpha}).stroke({color,alpha:Math.min(.82,fillAlpha*2.8+.18),width:Math.max(.8,1.6/this.scale)})}
  private lowCardinalityLensContour(nodes:GraphNode[],padding:number):{x:number;y:number}[]{const samples:{x:number;y:number}[]=[];for(const node of nodes){const radius=this.nodeWorldRadius(node)+padding;for(let index=0;index<24;index++){const angle=index/24*Math.PI*2;samples.push({x:node.x+Math.cos(angle)*radius,y:node.y+Math.sin(angle)*radius})}}samples.sort((a,b)=>a.x-b.x||a.y-b.y);const cross=(o:{x:number;y:number},a:{x:number;y:number},b:{x:number;y:number})=>(a.x-o.x)*(b.y-o.y)-(a.y-o.y)*(b.x-o.x),lower:{x:number;y:number}[]=[],upper:{x:number;y:number}[]=[];for(const point of samples){while(lower.length>=2&&cross(lower[lower.length-2]!,lower[lower.length-1]!,point)<=0)lower.pop();lower.push(point)}for(let index=samples.length-1;index>=0;index--){const point=samples[index]!;while(upper.length>=2&&cross(upper[upper.length-2]!,upper[upper.length-1]!,point)<=0)upper.pop();upper.push(point)}lower.pop();upper.pop();return lower.concat(upper)}
  private drawSmoothLensContour(shape:Graphics,contour:{x:number;y:number}[],color:number,fillAlpha:number):void {if(contour.length<3)return;const step=Math.max(1,Math.ceil(contour.length/180));let points=contour.filter((_,index)=>index%step===0);if(points.length<3)return;const passes=points.length<24?8:points.length<60?6:4;for(let pass=0;pass<passes;pass++){const source=points;points=source.map((point,index)=>{const previous=source[(index-1+source.length)%source.length]!,next=source[(index+1)%source.length]!;return{x:point.x*.34+(previous.x+next.x)*.33,y:point.y*.34+(previous.y+next.y)*.33}})}shape.moveTo(points[0]!.x,points[0]!.y);for(let index=0;index<points.length;index++){const p0=points[(index-1+points.length)%points.length]!,p1=points[index]!,p2=points[(index+1)%points.length]!,p3=points[(index+2)%points.length]!,tension=1,cp1x=p1.x+(p2.x-p0.x)*tension/6,cp1y=p1.y+(p2.y-p0.y)*tension/6,cp2x=p2.x-(p3.x-p1.x)*tension/6,cp2y=p2.y-(p3.y-p1.y)*tension/6;shape.bezierCurveTo(cp1x,cp1y,cp2x,cp2y,p2.x,p2.y)}shape.closePath().fill({color,alpha:fillAlpha}).stroke({color,alpha:Math.min(.82,fillAlpha*2.8+.18),width:Math.max(.8,1.6/this.scale)})}
  private handleFolderTap(path:string):void {const existing=this.folderTapTimers.get(path);if(existing){window.clearTimeout(existing);this.folderTapTimers.delete(path);this.openFolderIndex(path);return}const timer=window.setTimeout(()=>{this.folderTapTimers.delete(path);if(path!==this.folderScope)this.enterFolderScope(path)},230);this.folderTapTimers.set(path,timer)}
  private openFolderIndex(path:string):void {const indexPath=path?`${path}/index.md`:"index.md",file=this.app.vault.getAbstractFileByPath(indexPath);if(file instanceof TFile)void this.app.workspace.getLeaf().openFile(file);else new Notice(`No index.md found in ${folderDisplayName(path)}.`)}
  private async revealFolder(path:string):Promise<void>{const folder=this.app.vault.getAbstractFileByPath(path);if(!(folder instanceof TFolder)){new Notice(`Folder ${folderDisplayName(path)} is unavailable.`);return}let leaf=this.app.workspace.getLeavesOfType("file-explorer")[0];if(!leaf){leaf=this.app.workspace.getLeftLeaf(false)??undefined;if(leaf)await leaf.setViewState({type:"file-explorer",active:true})}if(!leaf){new Notice("Open Obsidian's file explorer first.");return}await this.app.workspace.revealLeaf(leaf);const explorer=leaf.view as unknown as {revealInFolder?:(file:TFolder)=>void|Promise<void>};if(explorer.revealInFolder)await explorer.revealInFolder(folder);else new Notice("This Obsidian version does not expose folder reveal to plugins.")}
  private enterFolderScope(scope:string):void {
    this.scopeHistory.push({scope:this.folderScope,scale:this.scale,offset:{...this.offset}});
    this.setFolderScope(scope);
    this.scheduleFraming(true);
  }

  private leaveFolderScope(scope:string):void {
    const index=this.scopeHistory.findLastIndex(state=>state.scope===scope),state=index>=0?this.scopeHistory[index]:undefined;
    if(index>=0)this.scopeHistory.splice(index);
    this.setFolderScope(scope);
    if(state){
      this.cancelAutomaticFraming();
      this.moveCamera({scale:state.scale,...state.offset},"scope");
    }else this.scheduleFraming(true);
  }

  private setFolderScope(scope:string):void {
    this.cancelHoverIntent();
    this.focusPinned=false;
    this.clearHoverImmediate();
    this.folderScope=scope;
    for(const lens of this.activeLenses)if(!isPathInFolder(lens,scope)&&!isPathInFolder(scope,lens))this.activeLenses.delete(lens);
    this.refreshScopeVisibility();
    this.updateBreadcrumb();
    this.refreshLensToolbar();
    void this.plugin.persistData();
  }

  private refreshScopeVisibility(): void {
    if (this.search) {
      if (this.searchTimer !== undefined) return;
      void this.applySearch(this.search);
      if(!this.searchPreview)this.updateSearchForces();
      return;
    }
    const changed: string[] = [];
    for (const node of this.model.nodes) {
      const visible = this.nodeDisplayAllowed(node);
      if (node.visible !== visible) changed.push(node.id);
      node.visible = visible;
    }
    this.refreshNodeSizing();
    this.syncWorkerVisibility(changed);
    if(!changed.length)this.syncCollisionWeights();
    this.updateGraphCount();
  }
  private animateNodeVisibility(ids: string[]): void {
    if (!ids.length) return;
    const started = performance.now();
    for (const id of ids) {
      const to = this.nodeIndex.get(id)?.visible ? 1 : 0;
      const from = this.visibility.get(id) ?? 0;
      if (from !== to) this.visibilityTransitions.set(id, { from, to, started });
      else this.visibilityTransitions.delete(id);
    }
    if(this.visibilityTransitions.size)this.changed(PresentationDirty.Nodes|PresentationDirty.Links|PresentationDirty.Labels);
  }

  private advanceNodeVisibility(now:number):boolean {
    const moving=this.visibilityTransitions.size>0;
    for(const [id,{from,to,started}] of this.visibilityTransitions){
      const progress=Math.max(0,Math.min(1,(now-started)/300)),ease=progress*progress*(3-2*progress);
      this.visibility.set(id,from+(to-from)*ease);
      if(progress===1){this.visibilityTransitions.delete(id);this.fadingRoles.delete(id)}
    }
    return moving;
  }
  private updateGraphCount():void {const count=this.contentEl.querySelector<HTMLElement>(".beautiful-graph-count"),visible=this.model.nodes.filter(node=>node.visible).length,total=this.model.nodes.length;if(count)count.textContent=visible<total?`${visible} / ${total} Nodes`:`${total} Nodes`}
  private updateBreadcrumb():void {this.contentEl.querySelector(".beautiful-graph-breadcrumb")?.remove();if(!this.folderScope)return;const bar=this.contentEl.createDiv({cls:"beautiful-graph-breadcrumb"}),parts=this.folderScope.split("/");const home=bar.createEl("button",{text:"Vault"});home.onclick=()=>this.leaveFolderScope("");let path="";for(let index=0;index<parts.length;index++){bar.createSpan({text:"›"});path=path?`${path}/${parts[index]}`:parts[index]!;if(index===parts.length-1)bar.createSpan({cls:"is-current",text:folderDisplayName(path)});else{const target=path,button=bar.createEl("button",{text:folderDisplayName(path)});button.onclick=()=>this.leaveFolderScope(target)}}}

  private setHover(node: GraphNode): void {if(!acceptsHoverWhileDragging(this.dragged?.id)||this.focusPinned||this.hoverCandidate===node.id||(this.hovered?.id===node.id&&this.focusTarget===1))return;this.cancelHoverIntent();this.hoverCandidate=node.id;this.hoverTimer=window.setTimeout(()=>{if(this.hoverCandidate!==node.id||!acceptsHoverWhileDragging(this.dragged?.id)||this.focusPinned)return;this.hoverTimer=undefined;this.hoverCandidate=undefined;this.ensureLabel(node);this.hovered=node;this.setFocusLayers();this.showTooltip(node);this.renderGraph();this.animateFocus(1)},200)}
  private cancelHoverIntent(node?:GraphNode):void {if(node&&this.hoverCandidate!==node.id)return;if(this.hoverTimer)window.clearTimeout(this.hoverTimer);this.hoverTimer=undefined;this.hoverCandidate=undefined}
  private activeFocusRoots():ReadonlySet<string>{return this.focusPinned?this.selectedFocusIds:this.hovered?new Set([this.hovered.id]):new Set()}
  private isFocusRoot(id:string):boolean{return this.focusPinned?this.selectedFocusIds.has(id):this.hovered?.id===id}
  private focusedNodeIds(roots:ReadonlySet<string>=this.activeFocusRoots()):Set<string>{return expandedFocusIds(roots,this.adjacency)}
  private pinFocus(node:GraphNode,additive=false):void {this.cancelHoverIntent();this.selectedFocusIds=toggledFocusRoots(this.focusPinned?this.selectedFocusIds:new Set(),node.id,additive);if(!this.selectedFocusIds.size){this.focusPinned=false;this.hovered=node;this.setFocusLayers();this.clearHover();return}this.focusPinned=true;this.ensureLabel(node);this.hovered=node;this.setFocusLayers();this.showTooltip(node);this.renderGraph();this.animateFocus(1)}
  private unpinFocus():void {if(!this.focusPinned)return;this.focusPinned=false;this.selectedFocusIds.clear();this.clearHover()}
  private clearHover(): void { if (this.focusPinned||!this.hovered||this.focusTarget===0) return;this.hideTooltip();this.animateFocus(0,()=>{this.hovered=undefined;this.setFocusLayers();this.renderGraph()}); }
  private clearHoverImmediate():void {this.cancelHoverIntent();if(this.focusPinned||!this.hovered)return;this.focusAnimation++;this.focusTarget=0;this.focusProgress=0;this.hovered=undefined;this.hideTooltip();this.setFocusLayers();this.scene.filters=[];this.renderGraph()}
  private animateFocus(target:number,done?:()=>void):void {this.focusTarget=target;const token=++this.focusAnimation,start=this.focusProgress,begin=performance.now();const tick=(now:number)=>{if(token!==this.focusAnimation)return;const p=Math.min(1,(now-begin)/110),ease=p*p*(3-2*p);this.focusProgress=start+(target-start)*ease;this.renderFocusFrame();if(p<1)window.requestAnimationFrame(tick);else done?.()};window.requestAnimationFrame(tick)}
  private renderFocusFrame():void {this.changedFor("focus")}
  private applyFocusFrame():void {const active=this.activeFocusRoots().size>0;this.focusBlur.strength=this.focusProgress*1.4;this.scene.filters=this.focusProgress>.01&&!this.dragged?[this.focusBlur]:[];if(this.pixi)this.scene.filterArea=this.pixi.screen;this.links.alpha=active?1-this.focusProgress*.88:1;this.focusLinks.alpha=active?this.focusProgress:0}
  private setFocusLayers():void {const focused=this.focusedNodeIds();for(const view of this.views.values()){const crisp=focused.has(view.node.id);(crisp?this.focusGlowLayer:this.glowLayer).addChild(view.glow);if(view.leader)(crisp?this.focusLeaderLayer:this.leaderLayer).addChild(view.leader);(crisp?this.focusNodeLayer:this.nodeLayer).addChild(view.surface);if(view.icon)(crisp?this.focusNodeLayer:this.nodeLayer).addChild(view.icon);if(view.labelBg)(crisp?this.focusLabelLayer:this.labelLayer).addChild(view.labelBg);if(view.label)(crisp?this.focusLabelLayer:this.labelLayer).addChild(view.label)}}

  private createToolbar(): void {
    const bar = this.contentEl.createDiv({ cls: "beautiful-graph-toolbar" });
    bar.createSpan({ cls: "beautiful-graph-count", text: `${this.model.nodes.length} Nodes` });
    const input = bar.createEl("input", { type: "search", placeholder: "Filter Graph…" });
    const linked = bar.createEl("input", { type: "checkbox", cls: "beautiful-search-linked", attr: { "aria-label": "Show linked notes in search" } });
    this.searchInput = input;
    this.linkedSearchInput = linked;
    linked.checked = this.plugin.settings.display.showLinkedInSearch;
    linked.hidden = true;
    linked.onchange = () => {
      this.pushHistory();
      this.plugin.settings.display.showLinkedInSearch = linked.checked;
      void this.plugin.persistData();
      this.allowAutomaticFraming();
      this.cancelSearchTimer();
      void this.applySearch(input.value);
    };
    input.addEventListener("input", event => { if (!(event as InputEvent).isComposing) this.queueSearch(); });
    input.addEventListener("compositionend", () => this.queueSearch());
    const undo = bar.createEl("button", { text: "Undo", cls: "beautiful-history-undo", attr: { "aria-label": "Undo Graph Settings (Ctrl+Z)" } });
    undo.onclick = () => this.undoSettings();
    const redo = bar.createEl("button", { text: "Redo", cls: "beautiful-history-redo", attr: { "aria-label": "Redo Graph Settings (Ctrl+Shift+Z or Ctrl+Y)" } });
    redo.onclick = () => this.redoSettings();
    bar.createEl("button", { text: "Recenter graph" }).onclick = () => this.fit();
  }

  private cancelSearchTimer(): void {
    if (this.searchTimer !== undefined) window.clearTimeout(this.searchTimer);
    this.searchTimer = undefined;
    this.searchGeneration++;
  }

  private queueSearch(): void {
    const input = this.searchInput;
    if (!input) return;
    if (this.linkedSearchInput) this.linkedSearchInput.hidden = !input.value.trim();
    this.cancelSearchTimer();
    this.allowAutomaticFraming();
    this.searchTimer = window.setTimeout(() => {
      this.searchTimer = undefined;
      void this.applySearch(input.value);
    }, 65);
  }

  private graphOwnsKeyboard():boolean {
    const document = this.contentEl.ownerDocument;
    if (this.closed || !document.hasFocus() || this.app.workspace.getActiveViewOfType(BeautifulGraphView) !== this) return false;
    return !Array.from(document.querySelectorAll(".modal-container, .menu, .suggestion-container")).some(element => element.getClientRects().length);
  }

  private graphEditor(target:EventTarget|null):HTMLElement|null {
    if(!target||!("closest" in target))return null;
    const editor=(target as HTMLElement).closest<HTMLElement>(GRAPH_EDITOR);
    return editor&&this.contentEl.contains(editor)?editor:null;
  }

  private graphCanHandleKey(target: EventTarget | null): boolean {
    const document = this.contentEl.ownerDocument;
    if(!this.graphOwnsKeyboard()||this.graphEditor(document.activeElement))return false;
    const element = target && "closest" in target ? target as HTMLElement : undefined;
    if (!element || element === this.searchInput || element === document.body) return true;
    return this.contentEl.contains(element) && !element.closest("input, textarea, select, button, [contenteditable=true], [role=textbox]");
  }

  private handleGraphKey(event: KeyboardEvent): void {
    const input = this.searchInput;
    if (!input || event.defaultPrevented || event.isComposing || !this.graphCanHandleKey(event.target)) return;
    const inSearch = event.target === input;
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    const consume = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    if (event.key === "Escape" && !modified) {
      consume();
      this.handlingSearchEscape = true;
      if (event.repeat) return;
      this.cancelSearchTimer();
      if (this.linkedSearchInput) this.linkedSearchInput.hidden = true;
      input.value = "";
      this.allowAutomaticFraming();
      void this.applySearch("");
      this.restoreSearchFocus();
      return;
    }
    if (event.code === "Space" && !modified && !input.value.length) {
      consume();
      this.fit();
      return;
    }
    const key = event.key.toLowerCase();
    if (!inSearch && event.ctrlKey && !event.altKey && !event.metaKey && (key === "z" || key === "y")) {
      consume();
      if (key === "y" || event.shiftKey) this.redoSettings();
      else this.undoSettings();
      return;
    }
    if (inSearch || modified || Array.from(event.key).length !== 1) return;
    consume();
    this.restoreSearchFocus();
    input.setRangeText(event.key, input.value.length, input.value.length, "end");
    this.queueSearch();
  }
  updateHistoryButtons(canUndo:boolean,canRedo:boolean):void{const undo=this.contentEl.querySelector<HTMLButtonElement>(".beautiful-history-undo"),redo=this.contentEl.querySelector<HTMLButtonElement>(".beautiful-history-redo");if(undo)undo.disabled=!canUndo;if(redo)redo.disabled=!canRedo}
  private focusSearchSoon(): void {
    if(this.searchFocusQueued)return;
    this.searchFocusQueued=true;
    this.graphWindow().setTimeout(() => {
      this.searchFocusQueued=false;
      if(this.closed)return;
      if(this.panelRefreshPending&&!this.graphEditor(this.contentEl.ownerDocument.activeElement))this.createPanels();
      this.restoreSearchFocus();
    }, 0);
  }

  private restoreSearchFocus({leaveEditor=false,enterGraph=false}={}):void {
    const input=this.searchInput;
    if(!input||!this.graphOwnsKeyboard())return;
    const {activeElement:active,body}=this.contentEl.ownerDocument;
    if(active===input)return;
    if(!enterGraph&&active&&active!==body&&!this.contentEl.contains(active))return;
    if(!leaveEditor&&this.graphEditor(active))return;
    input.focus({preventScroll:true});
  }

  private bindGraphFocus():void {
    const host=this.contentEl;
    this.registerDomEvent(host,"mousedown",event=>this.preserveSearchOnMouseDown(event),true);
    // Native label activation can focus a checkbox after mousedown, including when the click starts on its caption.
    for(const event of ["click","change","pointerup","pointercancel","lostpointercapture"] as const){
      this.registerDomEvent(host,event,()=>this.focusSearchSoon(),true);
    }
    this.registerDomEvent(host,"focusout",event=>{
      const next=event.relatedTarget;
      if(!next||next===host.ownerDocument.body)this.focusSearchSoon();
    },true);
  }

  private preserveSearchOnMouseDown(event:MouseEvent):void {
    const target=event.target;
    if(event.button!==0||!target||!("closest" in target)||this.graphEditor(target))return;
    if(!(target as HTMLElement).closest(GRAPH_CONTROLS))return;
    event.preventDefault();
    this.restoreSearchFocus({leaveEditor:true});
  }

  private beginPanelTextEdit(input:HTMLInputElement):void {
    this.pushHistory();
    input.readOnly=false;
    input.focus({preventScroll:true});
    input.select();
  }

  private finishPanelEdit(input:HTMLElement):void {
    input.blur();
    this.restoreSearchFocus();
  }
  public toggleFolderLens(path:string):void{if(!this.plugin.settings.groups.some(g=>g.root===path))return;const selecting=!this.activeLenses.has(path);if(selecting)this.activeLenses.add(path);else this.activeLenses.delete(path);this.lastTerritoryUpdate=0;this.lensGeometryDirty=true;this.lensDiagnosticSignature="";this.plugin.logDiagnostic("lens-toggle",{path,selecting,activeLenses:[...this.activeLenses],modelNodes:this.model.nodes.length});this.createPanels();this.changedFor("folder-lens")}
  public enterLensScope(path:string):void{this.enterFolderScope(path)}
  public hasFolderLens(path:string):boolean{return this.activeLenses.has(path)}
  public useOnlyFolderLens(path:string):void{this.activeLenses.clear();this.activeLenses.add(path);this.lensGeometryDirty=true;this.syncFileExplorerLensRows();this.createPanels();this.changedFor("folder-lens");this.retainInteractionFocus()}
  public toggleFolderGroup(path:string):void{const found=this.plugin.settings.groups.find(g=>g.root===path);this.pushHistory();if(found)this.plugin.settings.groups=this.plugin.settings.groups.filter(g=>g.id!==found.id);else this.plugin.settings.groups.push(this.makeManualGroup(path));this.applyGroupChanges();this.retainInteractionFocus()}
  public toggleGroupVisibility(path:string):void{const group=this.plugin.settings.groups.find(g=>g.root===path);if(!group)return;this.pushHistory();group.visible=!group.visible;this.applyGroupChanges();this.retainInteractionFocus()}
  public revealFolderGroup(path:string):void{const panel=this.contentEl.querySelector<HTMLElement>(".beautiful-panel-groups"),group=this.plugin.settings.groups.find(candidate=>candidate.root===path),row=group?this.contentEl.querySelector<HTMLElement>(`.beautiful-group-row[data-group-id="${CSS.escape(group.id)}"]`):null;if(panel){panel.style.zIndex=String(++this.panelZ);row?.scrollIntoView({block:"center",behavior:"smooth"});row?.animate([{background:"#44d7b644"},{background:"transparent"}],{duration:900})}this.retainInteractionFocus()}
  public editFolderGroup(path:string):void{this.revealFolderGroup(path);const group=this.plugin.settings.groups.find(candidate=>candidate.root===path),row=group?this.contentEl.querySelector<HTMLElement>(`.beautiful-group-row[data-group-id="${CSS.escape(group.id)}"]`):null;row?.querySelector<HTMLButtonElement>(".beautiful-group-swatch")?.click()}
  public retainInteractionFocus():void{this.app.workspace.setActiveLeaf(this.leaf,{focus:false});this.restoreSearchFocus({enterGraph:true});this.focusSearchSoon()}
  public pinExternalSelection(path:string):boolean{const node=this.nodeIndex.get(path);if(!node||!node.visible)return false;this.pinFocus(node);return true}
  private refreshLensToolbar():void{this.createPanels()}
  private syncFileExplorerLensRows():void{const rows=Array.from(document.querySelectorAll<HTMLElement>(".nav-folder-title"));for(const row of rows){row.removeClass("beautiful-lens-active");row.style.removeProperty("--beautiful-lens-color")}for(const row of rows){const owner=row.closest<HTMLElement>("[data-path]")??row,path=row.dataset.path??owner.dataset.path??owner.getAttribute("data-path");if(!path||!this.activeLenses.has(path))continue;row.addClass("beautiful-lens-active");const member=this.model.nodes.find(node=>isPathInFolder(node.path,path));row.style.setProperty("--beautiful-lens-color",member?.color??"#44D7B6")}}
  private searchMetadata(node:GraphNode):string {
    const file=this.app.vault.getAbstractFileByPath(node.path),cache=file instanceof TFile?this.app.metadataCache.getFileCache(file):null;
    return `${node.label}\n${node.path}\n${JSON.stringify(cache?.frontmatter??{})}\n${(cache?.tags??[]).map(tag=>tag.tag).join(" ")}`.toLowerCase();
  }
  private invalidateSearchBody(path:string,includeChildren=false):void {
    this.searchBodies.delete(path);
    this.searchReads.delete(path);
    if(includeChildren){
      const prefix=path+"/";
      for(const key of this.searchBodies.keys())if(key.startsWith(prefix))this.searchBodies.delete(key);
      for(const key of this.searchReads.keys())if(key.startsWith(prefix))this.searchReads.delete(key);
    }
    this.scheduleModelRefresh();
  }

  private readSearchBody(path:string):Promise<SearchBodyRead> {
    const current=this.searchReads.get(path);
    if(current)return current;
    const file=this.app.vault.getAbstractFileByPath(path);
    const source=file instanceof TFile?this.app.vault.cachedRead(file):Promise.resolve("");
    const read:Promise<SearchBodyRead>=source.then<SearchBodyRead,SearchBodyRead>(content=>{
      if(this.searchReads.get(path)!==read)return "superseded";
      this.searchBodies.set(path,content.toLowerCase());
      return "cached";
    },()=>this.searchReads.get(path)===read?"unavailable":"superseded").finally(()=>{
      if(this.searchReads.get(path)===read)this.searchReads.delete(path);
    });
    this.searchReads.set(path,read);
    return read;
  }

  private async applySearch(raw:string):Promise<void>{
    const generation=++this.searchGeneration,query=raw.trim().toLowerCase();
    const previous = this.search;
    this.search = query;
    if (this.startupPhase === "building" || this.startupPhase === "waiting") return;
    if (!query) {
      if (!previous && !this.searchRoles.size) return;
      const changed: string[] = [];
      for (const node of this.model.nodes) {
        const visible = this.nodeDisplayAllowed(node);
        if (node.visible !== visible) changed.push(node.id);
        node.visible = visible;
      }
      this.searchRoles.clear();
      this.searchMatches.clear();
      this.searchPreview=false;
      this.searchExtraLabels.clear();
      this.resultDensity=0;
      this.refreshNodeSizing();
      const restore=this.searchChangedLayout&&!!this.searchOrigin;
      this.updateSearchForces();
      this.syncWorkerVisibility(changed,restore,{searching:true,restore,heat:restore ? .48 : AUTOMATIC_WAKE_ALPHA});
      this.syncCollisionWeights();
      this.searchOrigin=undefined;
      this.searchChangedLayout=false;
      this.renderGraph();
      this.updateGraphCount();
      this.scheduleFraming(false);
      return;
    }
    if (!this.searchOrigin) this.searchOrigin = new Map(this.model.nodes.map(node => [node.id, { x: node.x, y: node.y }]));
    const eligible=this.model.nodes.filter(node=>this.nodeDisplayAllowed(node));
    const missing=eligible.filter(node=>!this.searchBodies.has(node.path));
    if(!missing.length){this.applySearchResults(eligible,query);return}
    // A new query may preview title matches. Re-running the same query keeps
    // the current results on screen until any updated note bodies are ready.
    const newQuery=previous!==query;
    if(newQuery)this.applySearchResults(eligible,query,true);
    const unavailable=new Set<string>();
    const outcomes=await Promise.all(missing.map(async node=>{
      const result=await this.readSearchBody(node.path);
      if(result==="unavailable")unavailable.add(node.id);
      return result;
    }));
    if(this.closed||generation!==this.searchGeneration||outcomes.includes("superseded"))return;
    if(unavailable.size)this.plugin.logDiagnostic("search-note-read-failure",{count:unavailable.size});
    this.applySearchResults(eligible,query,false,newQuery?undefined:unavailable);
  }
  private applySearchResults(eligible:GraphNode[],query:string,preview = false,unavailable?:ReadonlySet<string>):void {
    const terms=query.split(/\s+/), matches=new Set<string>(), context=new Set<string>(), eligibleIds=new Set<string>();
    for (const node of eligible) {
      eligibleIds.add(node.id);
      const metadata=this.searchMetadata(node),body=this.searchBodies.get(node.path);
      if(terms.every(term=>metadata.includes(term)||body?.includes(term)) || unavailable?.has(node.id)&&this.searchMatches.has(node.id))matches.add(node.id);
    }
    const showContext = this.plugin.settings.display.showLinkedInSearch;
    for (const id of matches) for (const neighbor of this.adjacency.get(id) ?? []) if (!matches.has(neighbor) && eligibleIds.has(neighbor)) context.add(neighbor);
    const changed: string[] = [];
    let rolesChanged = false;
    for (const node of this.model.nodes) {
      const role = matches.has(node.id) ? "match" : context.has(node.id) ? "context" : "hidden";
      const visible = role === "match" || role === "context" && showContext;
      if (node.visible !== visible) changed.push(node.id);
      const previousRole = this.searchRoles.get(node.id);
      if (node.visible && !visible && previousRole && previousRole !== "hidden") this.fadingRoles.set(node.id, previousRole);
      else if (visible) this.fadingRoles.delete(node.id);
      if (previousRole !== role) {
        this.searchRoles.set(node.id, role);
        rolesChanged = true;
      }
      node.visible = visible;
    }
    const wasPreview=this.searchPreview;
    const previousDensity=this.resultDensity;
    const density=preview?previousDensity:searchDensity(matches.size,eligible.length);
    if(!rolesChanged&&!changed.length&&density===previousDensity&&preview===wasPreview)return;
    this.searchPreview=preview;
    this.searchMatches=matches;
    this.resultDensity=density;
    if(preview)this.animateNodeVisibility(changed);
    else {
      this.refreshNodeSizing();
      this.searchChangedLayout ||= changed.length>0 || wasPreview && !sameNodeIds(activeNodeIds(this.model.nodes),this.workerNodeIds);
      const heat=AUTOMATIC_WAKE_ALPHA+.36*Math.sqrt(density);
      this.syncWorkerVisibility(changed,wasPreview,{searching:true,heat});
      this.syncCollisionWeights();
      this.updateSearchForces(eligible);
      this.refreshSearchLabels();
    }
    this.renderGraph();
    this.updateGraphCount();
    if(!preview&&matches.size&&(density>.12||previousDensity>.12||matches.size===1))this.scheduleFraming(false);
    else this.cancelAutomaticFraming();
  }

  private updateSearchForces(eligible=this.model.nodes.filter(node=>this.nodeDisplayAllowed(node))):void {
    const overview=this.search&&this.overviewBounds();
    const search=overview?searchForceProfile(
      eligible.filter(node=>node.visible).length,eligible.length,overview,this.cameraViewport(),this.plugin.settings.display.recenterMultiplier,
    ):undefined;
    this.worker?.postMessage({type:"search-forces",version:WORKER_PROTOCOL_VERSION,search});
  }

  private refreshSearchLabels(now=performance.now()):void {
    this.lastSearchLabelLayout=now;
    if(!this.usesSearchLabels()){this.searchExtraLabels.clear();return}
    const size=this.labelSize(),envelope=this.labelEnvelope();
    const retained=this.searchLabelSize===size?this.searchExtraLabels:undefined;
    this.searchLabelSize=size;
    const nodes=[...this.searchMatches].flatMap(id=>this.nodeIndex.get(id)??[]);
    this.searchExtraLabels=searchLabelsWithRoom(
      nodes.map(node=>{
        const view=this.views.get(node.id);
        const pill=view?.label?this.getLabelMetrics(view):labelPill({width:this.displayLabel(node.label).width+4,height:GRAPH_LABEL_FONT.fontSize+4});
        const {width,height}=scaledLabelPill(pill,size,1,envelope);
        return{id:node.id,width,height,radius:this.nodeWorldRadius(node),priority:node.hub||node.alwaysLabel};
      }),
      new Map(nodes.map(node=>[node.id,{x:node.x,y:node.y}])),this.scale,retained,
    );
  }

  private syncWorkerVisibility(changed:string[], force=false, options:{searching?:boolean;heat?:number;restore?:boolean}={}):void {
    if(!changed.length&&!force)return;
    this.lensGeometryDirty=true;
    this.startActiveWorker(force,options);
    this.animateNodeVisibility(changed);
  }

  private createPanels(): void {
    if(this.graphEditor(this.contentEl.ownerDocument?.activeElement??null)){this.panelRefreshPending=true;return}
    this.panelRefreshPending=false;
    this.contentEl.querySelectorAll(".beautiful-graph-panel").forEach(el=>el.remove());
    this.createGroupsPanel();
    this.createForcesPanel();
    this.createDisplayPanel();
    this.createAmbiencePanel();
    this.refreshGlobalGuiControls();
    this.layoutPanels();
    window.requestAnimationFrame(()=>this.layoutPanels());
  }
  private createGroupsPanel():void{this.createPanel("groups","Groups",body=>{
    body.addClass("beautiful-groups-body");const all=body.createEl("label",{cls:"beautiful-groups-all",attr:{title:`${this.model.nodes.length} nodes`}}),allBox=all.createEl("input",{type:"checkbox",attr:{"aria-label":`Toggle all Groups (${this.model.nodes.length} nodes)`}}),visible=this.plugin.settings.groups.filter(g=>g.visible).length+(this.plugin.settings.other.visible?1:0),total=this.plugin.settings.groups.length+1;allBox.checked=visible===total;allBox.indeterminate=visible>0&&visible<total;all.createSpan({text:"All Groups"});const deleteAll=all.createEl("button",{cls:"beautiful-groups-clear",text:"X",attr:{"aria-label":"Delete all groups"}});allBox.onchange=()=>{this.pushHistory();for(const g of this.plugin.settings.groups)g.visible=allBox.checked;this.plugin.settings.other.visible=allBox.checked;this.plugin.settings.otherVisible=allBox.checked;this.applyGroupChanges()};deleteAll.onclick=event=>{event.preventDefault();this.deleteAllGroups();const update=()=>{const seconds=Math.ceil(((this.presetOverwriteArmed.get("delete-all-groups")??0)-Date.now())/1000);if(seconds>0&&deleteAll.isConnected){deleteAll.addClass("is-armed");deleteAll.textContent=String(seconds);window.setTimeout(update,250)}else if(deleteAll.isConnected){deleteAll.removeClass("is-armed");deleteAll.textContent="X"}};update()};
    const lenses=body.createDiv({cls:"beautiful-groups-lenses"});this.numericControl(lenses,{label:"Lens Opacity",value:this.plugin.settings.display.lensOpacity,resetValue:DEFAULT_DISPLAY.lensOpacity,min:0,max:1,step:.01,onChange:(value,final)=>{this.plugin.settings.display.lensOpacity=value;this.lensGeometryDirty=true;if(final)void this.plugin.persistData();this.changedFor("folder-lens")}});this.numericControl(lenses,{label:"Lens Radius",value:this.plugin.settings.display.lensRadius,resetValue:DEFAULT_DISPLAY.lensRadius,min:0,max:64,step:.01,onChange:(value,final)=>{this.plugin.settings.display.lensRadius=value;this.lensGeometryDirty=true;if(final)void this.plugin.persistData();this.changedFor("folder-lens")}});
    const tree=body.createDiv({cls:"beautiful-groups-tree"}),groups=this.plugin.settings.groups.slice().sort((a,b)=>a.order-b.order||a.root.localeCompare(b.root));for(const group of groups)this.renderGroupRow(tree,group);this.renderOtherGroupRow(tree);this.renderRootIndexRow(tree);
    const footer=body.createDiv({cls:"beautiful-groups-footer"}),paletteRow=footer.createDiv({cls:"beautiful-palette-row"}),paletteNames=Object.keys(GROUP_PALETTES),theme=paletteRow.createEl("button",{cls:"beautiful-palette-theme",text:this.plugin.settings.groupPalette}),applyPalette=(index:number)=>{this.pushHistory();const name=paletteNames[(index+paletteNames.length)%paletteNames.length]!;this.plugin.settings.groupPalette=name;applyPaletteColors(this.plugin.settings.groups,name);this.plugin.settings.other.colorMode="palette";this.syncFallbackColor();theme.textContent=name;this.applyPresentationChanges();this.createPanels()};theme.onclick=()=>applyPalette(paletteNames.indexOf(this.plugin.settings.groupPalette)+1);paletteRow.createEl("button",{text:"←",attr:{"aria-label":"Previous group palette"}}).onclick=()=>applyPalette(paletteNames.indexOf(this.plugin.settings.groupPalette)-1);paletteRow.createEl("button",{text:"→",attr:{"aria-label":"Next group palette"}}).onclick=()=>applyPalette(paletteNames.indexOf(this.plugin.settings.groupPalette)+1);const actions=footer.createDiv({cls:"beautiful-group-actions"});actions.createEl("button",{text:"Analyze & auto group"}).onclick=()=>this.analyzeAndAutoGroup();this.addGroupsPresetControls(footer);
  })}
  private syncFallbackColor():void{const other=this.plugin.settings.other;if(other.colorMode==="palette")other.color=paletteFallbackColor(this.plugin.settings.groups,this.plugin.settings.groupPalette)}
  private makeManualGroup(path:string){const group={id:`manual:${Date.now()}`,root:path,color:"",icon:defaultGroupIcon(path),visible:true,origin:"manual" as const,order:this.plugin.settings.groups.length},groups=[...this.plugin.settings.groups,group];group.color=paletteGroupColor(groups,group,this.plugin.settings.groupPalette);return group}
  private renderGroupRow(tree:HTMLElement,group:BeautifulGraphSettings["groups"][number]):void{const count=this.model.nodes.filter(n=>effectiveGroup(n.path,this.plugin.settings.groups)?.id===group.id).length,row=tree.createDiv({cls:"beautiful-group-row",attr:{"data-group-id":group.id,"data-group-path":group.root}});row.toggleClass("is-lens-active",this.activeLenses.has(group.root));row.style.setProperty("--group-color",group.color);const shown=row.createEl("input",{type:"checkbox",attr:{"aria-label":`${group.root}: ${count} nodes`}});shown.checked=group.visible;shown.onchange=()=>{this.pushHistory();group.visible=shown.checked;this.applyGroupChanges()};const swatch=row.createEl("button",{cls:"beautiful-group-swatch",attr:{"aria-label":`Change ${group.root} color`}});swatch.style.backgroundColor=group.color;const color=row.createEl("input",{type:"color",cls:"beautiful-group-color"});color.value=group.color;color.onpointerdown=()=>this.pushHistory();swatch.onclick=()=>color.click();color.oninput=()=>{group.color=color.value;row.style.setProperty("--group-color",group.color);swatch.style.backgroundColor=color.value;this.applyPresentationChanges()};const icon=row.createEl("input",{type:"text",cls:"beautiful-group-icon",value:group.icon||defaultGroupIcon(group.root),attr:{"aria-label":`${group.root} icon`}});this.bindIconEditor(icon,()=>group.icon,value=>group.icon=value,defaultGroupIcon(group.root));const name=row.createEl("button",{cls:"beautiful-group-name",attr:{"aria-label":`${group.root}: ${count} nodes`}}),nameText=name.createSpan({cls:"beautiful-group-name-text",text:displayDirectory(group.root.split("/").at(-1)??group.root,this.plugin.settings.replaceUnderscores,this.plugin.settings.capitalizeDirectories)});name.onclick=()=>this.toggleFolderLens(group.root);window.requestAnimationFrame(()=>this.updateGroupNameOverflow(name,nameText));const reset=row.createEl("button",{cls:"beautiful-group-color-reset",attr:{"aria-label":`Reset ${group.root} color to ${this.plugin.settings.groupPalette}`}});setIcon(reset,"rotate-ccw");reset.onclick=()=>{this.pushHistory();group.color=paletteGroupColor(this.plugin.settings.groups,group,this.plugin.settings.groupPalette);this.applyPresentationChanges();this.createPanels()};const remove=row.createEl("button",{cls:"beautiful-group-delete",text:"X",attr:{"aria-label":`Delete ${group.root} Group`}});remove.onclick=()=>{this.pushHistory();this.activeLenses.delete(group.root);this.plugin.settings.groups=this.plugin.settings.groups.filter(g=>g.id!==group.id);this.applyGroupChanges()}}
  private updateGroupNameOverflow(name:HTMLElement,text:HTMLElement):void{const distance=Math.max(0,text.scrollWidth-name.clientWidth+10);name.toggleClass("is-overflowing",distance>2);name.style.setProperty("--marquee-distance",`${distance}px`)}
  private renderOtherGroupRow(tree:HTMLElement):void{this.syncFallbackColor();const group=this.plugin.settings.other,count=this.model.nodes.filter(n=>!effectiveGroup(n.path,this.plugin.settings.groups)).length,name=this.plugin.settings.groups.length?"Everything Else":"Everything",row=tree.createDiv({cls:"beautiful-group-row beautiful-group-other",attr:{"data-group-id":"other"}});row.style.setProperty("--group-color",group.color);const shown=row.createEl("input",{type:"checkbox",attr:{"aria-label":`${name}: ${count} Nodes`}});shown.checked=group.visible;shown.onchange=()=>{this.pushHistory();group.visible=shown.checked;this.plugin.settings.otherVisible=shown.checked;this.applyGroupChanges()};const swatch=row.createEl("button",{cls:"beautiful-group-swatch",attr:{"aria-label":`Change ${name} Color`}});swatch.style.backgroundColor=group.color;const color=row.createEl("input",{type:"color",cls:"beautiful-group-color"});color.value=group.color;color.onpointerdown=()=>this.pushHistory();swatch.onclick=()=>color.click();color.oninput=()=>{group.color=color.value;group.colorMode="custom";row.style.setProperty("--group-color",group.color);swatch.style.backgroundColor=color.value;this.applyPresentationChanges()};const icon=row.createEl("input",{type:"text",cls:"beautiful-group-icon",value:group.icon||"📂",attr:{"aria-label":`${name} Icon`}});this.bindIconEditor(icon,()=>group.icon,value=>group.icon=value,"📂");const nameEl=row.createSpan({cls:"beautiful-group-name",attr:{"aria-label":`${name}: ${count} Nodes`}});nameEl.createSpan({cls:"beautiful-group-name-text",text:name});const reset=row.createEl("button",{cls:"beautiful-group-color-reset",attr:{"aria-label":`Reset ${name} color to ${this.plugin.settings.groupPalette}`}});setIcon(reset,"rotate-ccw");reset.onclick=()=>{this.pushHistory();group.colorMode="palette";this.syncFallbackColor();this.applyPresentationChanges();this.createPanels()}}
  private renderRootIndexRow(tree:HTMLElement):void{const setting=this.plugin.settings.rootIndex,row=tree.createDiv({cls:"beautiful-group-row beautiful-root-index"}),toggle=row.createEl("button",{cls:`beautiful-root-toggle${setting.enabled?" is-on":""}`,attr:{"aria-label":"Toggle root index styling"}});toggle.onclick=()=>{this.pushHistory();setting.enabled=!setting.enabled;toggle.toggleClass("is-on",setting.enabled);this.applyPresentationChanges()};const swatch=row.createEl("button",{cls:"beautiful-group-swatch"});swatch.style.backgroundColor=setting.color;const color=row.createEl("input",{type:"color",cls:"beautiful-group-color"});color.value=setting.color;color.onpointerdown=()=>this.pushHistory();swatch.onclick=()=>color.click();color.oninput=()=>{setting.color=color.value;swatch.style.backgroundColor=color.value;this.applyPresentationChanges()};const icon=row.createEl("input",{type:"text",cls:"beautiful-group-icon",value:setting.icon||"🌱"});this.bindIconEditor(icon,()=>setting.icon,value=>setting.icon=value,"🌱");row.createSpan({cls:"beautiful-group-name",text:"Root"});const linked=row.createEl("label",{cls:"beautiful-root-linked"}),linkedBox=linked.createEl("input",{type:"checkbox"});linkedBox.checked=setting.includeLinked;linked.createSpan({text:"Include Linked"});linkedBox.onchange=()=>{this.pushHistory();setting.includeLinked=linkedBox.checked;this.applyPresentationChanges()}}
  private addGroupsPresetControls(body:HTMLElement):void {
    const settings=this.plugin.settings;
    this.createPresetControls(body,"Groups",settings.groupPresets,
      ()=>({groups:settings.groups,other:settings.other,rootIndex:settings.rootIndex,paletteId:settings.groupPalette,lensOpacity:settings.display.lensOpacity,lensRadius:settings.display.lensRadius}),
      preset=>{
        settings.groups=preset.groups;
        settings.other=preset.other;
        settings.rootIndex={...settings.rootIndex,...preset.rootIndex};
        settings.otherVisible=preset.other.visible;
        settings.groupPalette=preset.paletteId;
        settings.display.lensOpacity=preset.lensOpacity;
        settings.display.lensRadius=preset.lensRadius;
        this.applyGroupChanges();
      });
  }

  private bindIconEditor(input:HTMLInputElement,getValue:()=>string,setValue:(value:string)=>void,fallback:string):void {
    let composing=false;
    input.readOnly=true;
    input.setAttr("data-graph-editor","");
    input.ondblclick=event=>{event.preventDefault();this.beginPanelTextEdit(input)};
    const update=(value:string)=>{if(getValue()!==value){setValue(value);this.applyPresentationChanges()}};
    const commit=()=>{
      input.value=normalizeIcon(input.value)||fallback;
      update(input.value);
    };
    input.oninput=()=>{if(!composing)update(input.value)};
    input.addEventListener("compositionstart",()=>composing=true);
    input.addEventListener("compositionend",()=>{composing=false;commit()});
    input.onblur=()=>{if(!input.readOnly){composing=false;input.readOnly=true;commit()}};
    input.onkeydown=event=>{
      if(input.readOnly||composing||event.isComposing||(event.key!=="Enter"&&event.key!=="Escape"))return;
      event.preventDefault();
      if(event.key==="Escape")input.value=getValue();
      this.finishPanelEdit(input);
    };
  }
  private applyPresentationChanges(syncCollision=true):void{applyDerivedNodePresentation(this.model.nodes,this.model.edges,this.plugin.settings);this.minRadius=Math.min(...this.model.nodes.map(node=>node.radius));this.maxRadius=Math.max(...this.model.nodes.map(node=>node.radius));for(const node of this.model.nodes){if(node.alwaysLabel)this.ensureLabel(node);const view=this.views.get(node.id);if(view?.icon)view.icon.text=node.icon;if(view)this.drawLabelBackground(view);}const collisionRadiusChanged=syncCollision&&this.syncCollisionWeights();this.lensGeometryDirty=true;this.labelLayoutDirty=true;void this.plugin.persistData();this.changedFor("node-presentation",{collisionRadiusChanged})}
  private applyGroupChanges():void {
    this.syncFallbackColor();
    this.plugin.settings.otherVisible = this.plugin.settings.other.visible;
    const before = activeNodeIds(this.model.nodes);
    this.applyPresentationChanges(false);
    this.refreshScopeVisibility();
    const topologyChanged = !sameNodeIds(before, activeNodeIds(this.model.nodes));
    if (!topologyChanged) this.syncCollisionWeights();
    this.createPanels();
    this.changedFor("auto-group",{topologyChanged});
    this.scheduleFraming(true);
  }
  private analyzeAndAutoGroup():void{const started=performance.now(),before=this.plugin.settings.groups.map(g=>`${g.origin}:${g.root}`).join("\n"),result=analyzeAutoGroups(this.model.nodes,this.model.edges,this.plugin.settings.groups,this.plugin.settings.groupPalette);this.pushHistory();this.plugin.settings.groups=result.groups;this.activeLenses=new Set([...this.activeLenses].filter(path=>result.groups.some(g=>g.root===path)));this.applyGroupChanges();const elapsed=Math.round(performance.now()-started),after=result.groups.map(g=>`${g.origin}:${g.root}`).join("\n");new Notice(before===after?`No group changes needed (${elapsed} ms).`:`Groups: ${result.added} added, ${result.retained} retained, ${result.removed} removed, ${result.covered} nodes covered (${elapsed} ms).`)}
  private deleteAllGroups():void{const key="delete-all-groups",now=Date.now();if((this.presetOverwriteArmed.get(key)??0)<now){this.presetOverwriteArmed.set(key,now+5000);new Notice("Click delete all groups again within 5 seconds to confirm.");return}this.presetOverwriteArmed.delete(key);this.pushHistory();this.plugin.settings.groups=[];this.activeLenses.clear();this.applyGroupChanges();new Notice("All groups deleted. Nodes now use everything styling.")}
  private createForcesPanel():void {this.createPanel("forces","Forces",body=>{
    type ForceKey=keyof BeautifulGraphSettings["forces"];
    const handles=new Map<ForceKey,NumericControlHandle>(),add=(host:HTMLElement,key:ForceKey,label:string,min:number,max:number,step:number)=>handles.set(key,this.numericControl(host,{label,value:this.plugin.settings.forces[key]??1,resetValue:DEFAULT_FORCES[key]??1,min,max,step,onChange:(value,final)=>{this.plugin.settings.forces[key]=value;this.labelLayoutDirty=true;if(final)void this.plugin.persistData();this.updateForces()}}));
    add(body,"center","Center Force",0,1,.001);add(body,"repel","Repel Force",0,20,.01);add(body,"link","Link Force",0,1,.001);add(body,"distance","Link Distance",30,500,1);
    add(body,"aspect","Horizontal Stretch",1,16/9,.01);
    const sync=()=>{for(const [key,handle] of handles)handle.setValue(this.plugin.settings.forces[key]??1)};
    const reset=body.createEl("button",{cls:"beautiful-panel-reset",text:"Reset forces"});reset.onclick=()=>{this.pushHistory();this.plugin.settings.forces={...DEFAULT_FORCES};sync();void this.plugin.persistData();this.updateForces()};this.addPresetControls(body,"forces",sync);
  })}
  private createDisplayPanel():void {this.createPanel("display","Display",body=>{
    type DisplayKey="textFade"|"nodeSize"|"linkThickness"|"glow"|"glowSize"|LabelDisplayKey;
    const controls=new Map<DisplayKey,()=>void>();
    const add=(key:DisplayKey,label:string,min:number,max:number|(()=>number),step:number,percentage=false)=>{
      const units=percentage?100:1;
      const read=()=>this.plugin.settings.display[key]??DEFAULT_DISPLAY[key];
      const shown=()=>percentage?Math.round(read()*units):read();
      const handle=this.numericControl(body,{label,value:shown(),resetValue:DEFAULT_DISPLAY[key]*units,min,max,step,onChange:(value,final)=>{
        const previous=read(),next=value/units;
        this.plugin.settings.display[key]=next;
        if(key==="nodeSize"){this.clampTextFade();controls.get("textFade")?.();this.updateNodeScale(final)}
        if(final)void this.plugin.persistData();
        if(percentage){if(previous!==next)this.changedFor("label-presentation")}
        else this.renderGraph();
      }});
      controls.set(key,()=>handle.setValue(shown()));
    };
    add("textFade","Text Fade",0,()=>this.textFadeMaximum(),.1);add("nodeSize","Node Size",0,16,.01);add("linkThickness","Link Size",0,32,.01);add("glow","Glow",0,4,.01);add("glowSize","Glow Size",0,12,.01);
    for(const key of LABEL_DISPLAY_KEYS){
      const {label,min,max}=LABEL_DISPLAY_CONTROLS[key];
      add(key,label,min*100,max*100,1,true);
    }
    const sibling=this.toggle(body,"Show Sibling Links",this.plugin.settings.display.showSiblingLinks,v=>{this.plugin.settings.display.showSiblingLinks=v;void this.plugin.persistData();this.changedFor("link-presentation")});
    const orphans=this.toggle(body,"Show Orphans",this.plugin.settings.display.showOrphans,v=>{this.plugin.settings.display.showOrphans=v;this.applyGroupChanges()});
    const sync=()=>{for(const control of controls.values())control();sibling.checked=this.plugin.settings.display.showSiblingLinks;orphans.checked=this.plugin.settings.display.showOrphans};
    const reset=body.createEl("button",{cls:"beautiful-panel-reset",text:"Reset display"});reset.onclick=()=>{this.pushHistory();this.plugin.settings.display={...DEFAULT_DISPLAY};this.clampTextFade();sync();this.updateNodeScale(true);void this.plugin.persistData();this.applyGroupChanges();this.renderGraph()};this.addPresetControls(body,"display",sync);
  })}
  private createAmbiencePanel():void {this.createPanel("ambience","Ambience",body=>{
    type AmbienceKey=keyof BeautifulGraphSettings["ambience"];
    const handles=new Map<AmbienceKey,NumericControlHandle>(),add=(key:AmbienceKey,label:string,min:number,max:number,step:number)=>handles.set(key,this.numericControl(body,{label,value:this.plugin.settings.ambience[key],resetValue:DEFAULT_AMBIENCE[key],min,max,step,onChange:(value,final)=>{this.plugin.settings.ambience[key]=value;this.ambientDust?.settingsChanged();if(final)void this.plugin.persistData()}}));
    add("vignette","Vignette",0,1,.01);add("brightness","Brightness",0,2,.01);add("hue","Hue",-180,180,1);add("saturation","Saturation",0,5,.01);add("speed","Speed",0,2,.01);add("count","Count",0,800,1);add("irregularity","Irregularity",0,3,.01);add("particleSize","Particle Size",.25,5,.01);add("dustFade","Dust Fade",0,1,.01);add("dustBoost","Dust Boost",0,1,.01);
    const sync=()=>{for(const [key,handle] of handles)handle.setValue(this.plugin.settings.ambience[key])};
    const reset=body.createEl("button",{cls:"beautiful-panel-reset",text:"Reset ambience"});reset.onclick=()=>{this.pushHistory();this.plugin.settings.ambience={...DEFAULT_AMBIENCE};sync();this.ambientDust?.settingsChanged();void this.plugin.persistData()};this.addPresetControls(body,"ambience",sync);
  },global=>{const reset=global.createEl("button",{text:"Reset GUI",cls:"beautiful-gui-reset"}),collapse=global.createEl("button",{cls:"beautiful-gui-collapse"});reset.onclick=()=>this.resetGui();collapse.onclick=()=>this.toggleAllPanels()})}
  private createGuiDock():void{this.contentEl.querySelector(".beautiful-gui-dock")?.remove();const dock=this.contentEl.createDiv({cls:"beautiful-gui-dock"}),switches=dock.createDiv({cls:"beautiful-panel-switches"});for(const [id,label] of [["groups","G"],["forces","F"],["display","D"],["ambience","A"]] as const)switches.createEl("button",{text:label,attr:{"aria-label":`Show ${id} panel`}}).onclick=()=>{this.activePanelId=id;this.layoutPanels()};this.layoutPanels()}
  private livePanelStates(){return ["groups","forces","display","ambience"].map(id=>this.plugin.settings.panels[id]!).filter(Boolean)}
  private toggleAllPanels():void{this.pushHistory();const states=this.livePanelStates(),collapseTo=!states.every(state=>state.collapsed);for(const state of states)state.collapsed=collapseTo;if(collapseTo)this.activePanelId="ambience";void this.plugin.persistData();this.createPanels()}
  private refreshGlobalGuiControls():HTMLElement|null {
    const states=this.livePanelStates(),all=states.length>0&&states.every(state=>state.collapsed);
    if(all)this.activePanelId="ambience";
    const panel=this.contentEl.querySelector<HTMLElement>(".beautiful-panel-ambience");
    if(!panel)return null;
    const geometryChanged=panel.classList.contains("is-all-collapsed")!==all;
    if(geometryChanged)panel.toggleClass("is-all-collapsed",all);
    const button=panel.querySelector<HTMLButtonElement>(".beautiful-gui-collapse");
    const reset=panel.querySelector<HTMLElement>(".beautiful-gui-reset");
    const title=all?"Expand All":"Collapse All";
    if(button&&button.textContent!==title)button.textContent=title;
    if(reset&&reset.hidden!==all)reset.hidden=all;
    return geometryChanged?panel:null;
  }
  private resetGui():void{this.pushHistory();for(const id of ["groups","forces","display","ambience"]){const state=this.plugin.settings.panels[id]??={visible:true,collapsed:false};Object.assign(state,{x:.03,y:.03,width:.13,collapsed:false,pinned:true,autoHeight:true});delete state.height;delete state.legacyPixels;this.plugin.settings.panels[id]=state}void this.plugin.persistData();this.createPanels()}
  private panelDefaults(_id:string):{x:number;y:number;width:number;height:number}{return{x:.03,y:.03,width:.13,height:.4}}
  private applyPanelGeometry(panel:HTMLElement,id:string,anchorId=id):void {
    const state=this.plugin.settings.panels[id],w=this.contentEl.clientWidth,h=this.contentEl.clientHeight;
    if(!state||w<=0||h<=0)return;
    const migrated=resolveLegacyPanelGeometry(state,w,h),fallback=this.panelDefaults(id);
    const minWidth=Math.min(190,w*.94),width=Math.max(minWidth,Math.min(w*.94,(state.width??fallback.width)*w));
    const collapsedHeight=id==="ambience"&&panel.classList.contains("is-all-collapsed")?70:42;
    panel.style.width=`${width}px`;
    panel.style.height=state.collapsed?`${collapsedHeight}px`:state.autoHeight!==false?"auto":`${Math.max(42,Math.min(h*.94,(state.height??fallback.height)*h))}px`;
    const body=panel.querySelector<HTMLElement>(".beautiful-panel-body");
    if(body)body.style.height=state.autoHeight!==false?"auto":"calc(100% - 41px)";
    if(state.pinned!==false){
      const anchor=panelAnchor(anchorId),right=anchor.endsWith("right"),bottom=anchor.startsWith("bottom");
      const margin=`${PANEL_MARGIN*100}%`;
      // Keep the actual edge pinned so auto-height can grow inward without measuring a transient placement.
      Object.assign(panel.style,{left:right?"auto":margin,right:right?margin:"auto",top:bottom?"auto":margin,bottom:bottom?margin:"auto"});
    }else{
      const position=resolvePanelPosition(anchorId,false,state.x??fallback.x,state.y??fallback.y,w,h,panel.offsetWidth,panel.offsetHeight);
      Object.assign(panel.style,{left:`${position.x}px`,top:`${position.y}px`,right:"auto",bottom:"auto"});
    }
    if(migrated)void this.plugin.persistData();
  }
  private isSinglePanelLayout():boolean{return this.contentEl.clientWidth<900||this.contentEl.clientHeight<600}
  private layoutPanels():void{const w=this.contentEl.clientWidth,h=this.contentEl.clientHeight,single=this.isSinglePanelLayout(),compact=single||w<1100||h<720;this.contentEl.toggleClass("is-single-panel",single);this.contentEl.toggleClass("is-compact-layout",compact);for(const panel of Array.from(this.contentEl.querySelectorAll<HTMLElement>(".beautiful-graph-panel[data-panel-id]"))){const id=panel.dataset.panelId!,active=id===this.activePanelId;panel.toggleClass("is-active-panel",active);panel.style.display=single&&!active?"none":"";if(!single||active)this.applyPanelGeometry(panel,id,single?"groups":id)}for(const name of Array.from(this.contentEl.querySelectorAll<HTMLElement>(".beautiful-group-name"))){const label=name.querySelector<HTMLElement>(".beautiful-group-name-text");if(label)this.updateGroupNameOverflow(name,label)}}
  private createPanel(id:string,title:string,fill:(body:HTMLElement)=>void,fillGlobal?:(global:HTMLElement)=>void):void {
    const state=this.plugin.settings.panels[id]??={visible:true,collapsed:false};
    const panel=this.contentEl.createDiv({cls:`beautiful-graph-panel beautiful-panel-${id}`,attr:{"data-panel-id":id}});panel.style.zIndex=String(state.z??10);panel.toggleClass("is-collapsed",state.collapsed);
    const head=panel.createDiv({cls:"beautiful-panel-head"});head.createSpan({text:title});const actions=head.createDiv({cls:"beautiful-panel-actions"}),pin=actions.createEl("button",{cls:"beautiful-panel-pin",attr:{"aria-label":state.pinned===false?"Pin panel to margin":"Unpin panel from margin","aria-pressed":String(state.pinned!==false)}}),collapse=actions.createEl("button",{cls:"beautiful-panel-collapse",text:state.collapsed?"+":"−"}),global=fillGlobal?panel.createDiv({cls:"beautiful-ambience-global"}):undefined,body=panel.createDiv({cls:"beautiful-panel-body"});setIcon(pin,"pin");pin.toggleClass("is-pinned",state.pinned!==false);if(global&&fillGlobal)fillGlobal(global);
    pin.onclick=e=>{e.stopPropagation();this.pushHistory();state.pinned=state.pinned===false;pin.toggleClass("is-pinned",state.pinned);pin.setAttr("aria-pressed",String(state.pinned));pin.setAttr("aria-label",state.pinned?"Unpin panel from margin":"Pin panel to margin");this.applyPanelGeometry(panel,id);if(!state.pinned){const w=this.contentEl.clientWidth,h=this.contentEl.clientHeight;if(w>0&&h>0){state.x=panel.offsetLeft/w;state.y=panel.offsetTop/h}}void this.plugin.persistData()};
    collapse.onclick=e=>{
      e.stopPropagation();
      this.pushHistory();
      state.collapsed=!state.collapsed;
      panel.toggleClass("is-collapsed",state.collapsed);
      collapse.textContent=state.collapsed?"+":"−";
      const previousActive=this.activePanelId,single=this.isSinglePanelLayout(),ambience=this.refreshGlobalGuiControls();
      if(single&&this.activePanelId!==previousActive)this.layoutPanels();
      else{
        this.applyPanelGeometry(panel,id,single?"groups":id);
        if(!single&&ambience&&ambience!==panel)this.applyPanelGeometry(ambience,"ambience");
      }
      this.changedFor("panel");
      void this.plugin.persistData();
    };
    let moving=false,pointerId:number|undefined,sx=0,sy=0,ox=0,oy=0;const finish=()=>{if(!moving)return;moving=false;if(pointerId!==undefined&&head.hasPointerCapture(pointerId))head.releasePointerCapture(pointerId);pointerId=undefined;const w=this.contentEl.clientWidth,h=this.contentEl.clientHeight;if(w>0&&h>0){state.x=panel.offsetLeft/w;state.y=panel.offsetTop/h}void this.plugin.persistData()};
    head.onpointerdown=e=>{if(actions.contains(e.target as Node)||state.pinned!==false)return;this.pushHistory();moving=true;pointerId=e.pointerId;sx=e.clientX;sy=e.clientY;const rect=panel.getBoundingClientRect(),host=this.contentEl.getBoundingClientRect();ox=rect.left-host.left;oy=rect.top-host.top;head.setPointerCapture(e.pointerId);state.z=++this.panelZ;panel.style.zIndex=String(state.z)};
    head.onpointermove=e=>{if(!moving)return;const x=Math.max(0,Math.min(this.contentEl.clientWidth-panel.offsetWidth,ox+e.clientX-sx)),y=Math.max(0,Math.min(this.contentEl.clientHeight-panel.offsetHeight,oy+e.clientY-sy));panel.setCssStyles({left:`${x}px`,top:`${y}px`,right:"auto",bottom:"auto"})};head.onpointerup=finish;head.onpointercancel=finish;head.onlostpointercapture=finish;window.addEventListener("blur",finish,{once:true});
    let pointerSize:{width:number;height:number}|undefined;panel.addEventListener("pointerdown",()=>{this.activePanelId=id;pointerSize={width:panel.offsetWidth,height:panel.offsetHeight}},{capture:true});panel.onpointerup=()=>{const w=this.contentEl.clientWidth,h=this.contentEl.clientHeight,resized=pointerSize&&(Math.abs(pointerSize.width-panel.offsetWidth)>1||Math.abs(pointerSize.height-panel.offsetHeight)>1);pointerSize=undefined;if(resized&&!state.collapsed&&w>0&&h>0){this.pushHistory();state.width=panel.offsetWidth/w;state.height=panel.offsetHeight/h;state.autoHeight=false;this.applyPanelGeometry(panel,id);void this.plugin.persistData()}};fill(body);this.applyPanelGeometry(panel,id);
  }
  private numericControl(body:HTMLElement,config:ViewNumericControlSpec):NumericControlHandle {
    const row=body.createDiv({cls:"beautiful-numeric-row"}),label=row.createSpan({cls:"beautiful-numeric-label",text:config.label}),readout=row.createEl("input",{type:"text",cls:"beautiful-numeric-readout",attr:{"aria-label":`${config.label} value`,"data-graph-editor":"",inputmode:"decimal",spellcheck:"false"}}),reset=row.createEl("button",{cls:"beautiful-numeric-reset",attr:{"aria-label":`Reset ${config.label} to default`}});setIcon(reset,"rotate-ccw");readout.readOnly=true;
    let current=config.value,editing=false,cancelEdit=false,scrubbing=false,pointerId:number|undefined,lastX=0;
    const specification=():NumericControlSpec=>({min:config.min,max:typeof config.max==="function"?config.max():config.max,step:config.step});
    const render=(value:number):number=>{const spec=specification(),next=clampNumericValue(value,spec);current=next;readout.value=formatNumericValue(next);readout.title=`${formatNumericValue(next)} (${formatNumericValue(spec.min)} to ${formatNumericValue(spec.max)})`;return next};
    const apply=(value:number,final:boolean,quantize=true)=>{const spec=specification(),next=render(quantize?quantizeNumericValue(value,spec):clampNumericValue(value,spec));config.onChange(next,final)};
    const finishScrub=()=>{if(!scrubbing)return;scrubbing=false;if(pointerId!==undefined&&readout.hasPointerCapture(pointerId))readout.releasePointerCapture(pointerId);pointerId=undefined;apply(current,true,false)};
    readout.onpointerdown=event=>{if(editing||event.button!==0)return;event.preventDefault();this.restoreSearchFocus({leaveEditor:true});this.pushHistory();scrubbing=true;pointerId=event.pointerId;lastX=event.clientX;readout.setPointerCapture(event.pointerId)};
    readout.onpointermove=event=>{if(!scrubbing||event.pointerId!==pointerId)return;const delta=event.clientX-lastX;if(!delta)return;lastX=event.clientX;apply(current+delta*specification().step*numericDragMultiplier(event.shiftKey,event.ctrlKey),false)};
    readout.onpointerup=finishScrub;readout.onpointercancel=finishScrub;readout.onlostpointercapture=finishScrub;
    readout.ondblclick=event=>{event.preventDefault();finishScrub();editing=true;cancelEdit=false;this.beginPanelTextEdit(readout)};
    const finishEdit=()=>{if(!editing)return;editing=false;readout.readOnly=true;const raw=readout.value.trim(),parsed=raw===""?Number.NaN:Number(raw);if(cancelEdit||!Number.isFinite(parsed))render(current);else apply(parsed,true)};
    readout.onblur=finishEdit;
    readout.onkeydown=event=>{
      if(!editing||(event.key!=="Enter"&&event.key!=="Escape"))return;
      event.preventDefault();
      cancelEdit=event.key==="Escape";
      this.finishPanelEdit(readout);
    };
    reset.onclick=()=>{this.pushHistory();apply(config.resetValue,true)};label.title=`${config.label} (${formatNumericValue(specification().min)} to ${formatNumericValue(specification().max)})`;
    const synchronize=(value:number)=>{const next=render(value);if(next!==value)config.onChange(next,true);return next};synchronize(config.value);return{readout,setValue:synchronize};
  }
  private textFadeMaximum():number{return textFadeMaximum(Math.max(0,...this.model.nodes.filter(node=>node.visible).map(node=>node.baseRadius)),this.plugin.settings.display.nodeSize)}
  private clampTextFade():void{const maximum=this.textFadeMaximum();if(this.plugin.settings.display.textFade>maximum)this.plugin.settings.display.textFade=maximum;if(this.plugin.settings.display.textFade<0)this.plugin.settings.display.textFade=0}
  private toggle(body:HTMLElement,label:string,value:boolean,onChange:(v:boolean)=>void):HTMLInputElement {const row=body.createEl("label");row.createSpan({text:label});const input=row.createEl("input",{type:"checkbox"});input.checked=value;input.onchange=()=>{this.pushHistory();onChange(input.checked)};return input}
  private addPresetControls(body:HTMLElement,kind:"forces"|"display"|"ambience",sync:()=>void):void {
    const settings=this.plugin.settings;
    if(kind==="forces"){
      this.createPresetControls(body,"Forces",settings.forcePresets,()=>settings.forces,preset=>{
        settings.forces={...DEFAULT_FORCES,...preset};
        this.updateForces();
        sync();
        void this.plugin.persistData();
      });
    }else if(kind==="display"){
      this.createPresetControls(body,"Display",settings.displayPresets,()=>settings.display,preset=>{
        settings.display=normalizeDisplay(preset);
        this.clampTextFade();
        this.updateNodeScale(true);
        this.renderGraph();
        sync();
        this.applyGroupChanges();
      });
    }else{
      this.createPresetControls(body,"Ambience",settings.ambiencePresets,()=>settings.ambience,preset=>{
        settings.ambience=normalizeAmbience(preset);
        this.ambientDust?.settingsChanged();
        sync();
        void this.plugin.persistData();
      });
    }
  }

  private createPresetControls<T>(body:HTMLElement,panel:string,presets:Record<string,T>,snapshot:()=>T,load:(preset:T)=>void):void {
    const row=body.createDiv({cls:"beautiful-preset-row"});
    const fields=row.createDiv({cls:"beautiful-preset-fields"});
    const nameInput=fields.createEl("input",{type:"text",placeholder:"Name custom preset…",attr:{"aria-label":`${panel} preset name`,"data-graph-editor":""}});
    const picker=fields.createEl("select",{attr:{"aria-label":`Saved ${panel} presets`,title:`Choose a saved ${panel} preset`,"data-graph-editor":""}});
    const setName=(name:string)=>{nameInput.value=name;this.presetDrafts.set(panel,name)};
    nameInput.value=this.presetDrafts.get(panel)??"";
    nameInput.oninput=()=>this.presetDrafts.set(panel,nameInput.value);
    const has=(name:string)=>Object.prototype.hasOwnProperty.call(presets,name);
    const refresh=()=>{
      picker.empty();
      picker.createEl("option",{value:"",text:"Saved"});
      const names=Object.keys(presets).sort();
      for(const name of names)picker.createEl("option",{value:name,text:name});
      picker.disabled=names.length===0;
    };
    refresh();
    picker.onchange=()=>{
      if(has(picker.value))setName(picker.value);
      picker.value="";
      this.finishPanelEdit(picker);
    };
    picker.onkeydown=event=>{if(event.key==="Escape")this.finishPanelEdit(picker)};
    nameInput.onkeydown=event=>{
      if(event.isComposing||(event.key!=="Enter"&&event.key!=="Escape"))return;
      event.preventDefault();
      this.finishPanelEdit(nameInput);
    };
    row.createEl("button",{text:"Load"}).onclick=()=>{
      const name=nameInput.value.trim();
      if(!has(name))return;
      this.pushHistory();
      load(structuredClone(presets[name]!));
    };
    row.createEl("button",{text:"Save preset"}).onclick=()=>{
      const name=nameInput.value.trim();
      if(!name){new Notice("Enter a preset name first.");return}
      const key=`${panel}:${name}`,exists=has(name),now=Date.now();
      if(exists&&(this.presetOverwriteArmed.get(key)??0)<now){
        this.presetOverwriteArmed.set(key,now+5000);
        new Notice(`Preset “${name}” exists. Click Save Preset again within 5 seconds to overwrite.`);
        return;
      }
      this.presetOverwriteArmed.delete(key);
      this.pushHistory();
      Object.defineProperty(presets,name,{value:structuredClone(snapshot()),enumerable:true,writable:true,configurable:true});
      setName(name);
      refresh();
      void this.plugin.persistData();
      new Notice(`${panel} preset “${name}” ${exists?"updated":"saved"}.`);
    };
    row.createEl("button",{text:"Delete"}).onclick=()=>{
      const name=nameInput.value.trim();
      if(!has(name)){new Notice("Select a saved preset first.");return}
      const key=`delete:${panel}:${name}`,now=Date.now();
      if((this.presetOverwriteArmed.get(key)??0)<now){
        this.presetOverwriteArmed.set(key,now+5000);
        new Notice(`Click Delete again within 5 seconds to remove “${name}”.`);
        return;
      }
      this.presetOverwriteArmed.delete(key);
      this.pushHistory();
      delete presets[name];
      setName("");
      refresh();
      void this.plugin.persistData();
      new Notice(`${panel} preset “${name}” deleted.`);
    };
  }
  private moveNodeDrag(event:PointerEvent):void{const host=this.canvasHost,node=this.dragged,state=this.dragState;if(!host||!node||!state)return;const disposition=dragPointerDisposition(state.pointerId,event.pointerId,event.buttons);if(disposition==="foreign")return;this.dragButtons=event.buttons;if(disposition==="release"){this.releaseNode(event.pointerId);return}const moved=moveDrag(state,{x:event.clientX,y:event.clientY},host.getBoundingClientRect(),{scale:this.scale,x:this.offset.x,y:this.offset.y}),started=startsPhysicsDrag(state.moved,moved.state.moved);this.dragState=moved.state;if(!moved.state.moved)return;if(this.search)this.searchChangedLayout=true;this.physicsFrozen=false;node.x=moved.position.x;node.y=moved.position.y;if(started)this.worker?.postMessage({type:"dragStart",version:WORKER_PROTOCOL_VERSION,id:node.id,x:node.x,y:node.y});this.pendingDrag={id:node.id,...moved.position};if(!this.dragFrame)this.dragFrame=window.requestAnimationFrame(()=>{this.dragFrame=0;if(this.pendingDrag)this.worker?.postMessage({type:"dragMove",version:WORKER_PROTOCOL_VERSION,...this.pendingDrag});this.pendingDrag=undefined});this.hovered=node;this.focusTarget=1;this.queueRender()}
  private bindNavigation(host:HTMLElement):void {
    let panning=false,last={x:0,y:0};
    host.oncontextmenu=e=>{if(e.button===1)e.preventDefault()};
    host.onpointerdown=e=>{if(this.isPointerOccluded(e.clientX,e.clientY))return;if(e.button===0&&!this.dragged)this.unpinFocus();if((e.button===0&&!this.dragged)||e.button===1){e.preventDefault();panning=true;last={x:e.clientX,y:e.clientY};host.setPointerCapture(e.pointerId);this.restoreSearchFocus({leaveEditor:true})}};
    host.onpointermove=e=>{
      const rect=host.getBoundingClientRect();
      if(this.dragged&&this.dragState?.pointerId===e.pointerId){panning=false;this.moveNodeDrag(e);return}
      if(this.isPointerOccluded(e.clientX,e.clientY)){this.cancelHoverIntent();this.clearHoverImmediate();return}
      if(this.hovered){const gx=(e.clientX-rect.left-this.offset.x)/this.scale,gy=(e.clientY-rect.top-this.offset.y)/this.scale,r=this.nodeWorldRadius(this.hovered)+6/this.scale;if(Math.hypot(gx-this.hovered.x,gy-this.hovered.y)>r)this.clearHover()}
      if(!panning)return;if(e.clientX===last.x&&e.clientY===last.y)return;this.takeManualCamera();this.zoomTarget=undefined;this.offset.x+=e.clientX-last.x;this.offset.y+=e.clientY-last.y;last={x:e.clientX,y:e.clientY};this.applyCameraTransform();
    };
    host.onpointerup=e=>{if(e.button===0||e.button===1)panning=false;if(e.button===0)this.releaseNode(e.pointerId);this.focusSearchSoon()};
    host.onpointercancel=e=>{panning=false;this.releaseNode(e.pointerId,true)};
    host.onlostpointercapture=()=>{panning=false};
    host.onpointerleave=()=>{panning=false;if(!this.dragged){this.cancelHoverIntent();this.clearHover()}};
    host.onwheel=e=>{if(this.isPointerOccluded(e.clientX,e.clientY))return;e.preventDefault();this.takeManualCamera();this.focusSearchSoon();this.clearHoverImmediate();this.lastZoomInputAt=performance.now();this.zoomTailLayoutComplete=false;this.labelLayoutDirty=true;const rect=host.getBoundingClientRect(),px=e.clientX-rect.left,py=e.clientY-rect.top,target=Math.max(.08,Math.min(5,(this.zoomTarget?.scale??this.scale)*Math.exp(-e.deltaY*.001)));const base=this.zoomTarget??{scale:this.scale,x:this.offset.x,y:this.offset.y},gx=(px-base.x)/base.scale,gy=(py-base.y)/base.scale;this.moveCamera({scale:target,x:px-gx*target,y:py-gy*target},"manual")};
  }
  private startupCameraTarget():{scale:number;x:number;y:number}|undefined{const bounds=this.visibleBounds();if(!bounds)return;const center=viewportCenter(this.cameraViewport());return{scale:this.scale,x:center.x-(bounds.minX+bounds.maxX)/2*this.scale,y:center.y-(bounds.minY+bounds.maxY)/2*this.scale}}
  private startupCameraResidual():number{const target=this.startupCameraTarget();return target?Math.hypot(target.x-this.offset.x,target.y-this.offset.y):0}
  private applyCameraTransform(parallax = this.cameraMode !== "automatic", schedule = true):void {
    for(const layer of [this.world,this.focusWorld,this.tetherWorld,this.labelWorld]){
      layer.position.set(this.offset.x,this.offset.y);
      layer.scale.set(this.scale);
    }
    this.ambientDust?.cameraChanged({scale:this.scale,x:this.offset.x,y:this.offset.y},parallax);
    this.lensGeometryDirty=true;
    if(schedule)this.changedFor("camera");
    else this.presentationInvalidation.mark(graphEventContract("camera").dirty);
  }

  private animateZoom():void {
    if(!this.zoomAnimating)this.zoomTailLayoutComplete=false;
    this.zoomAnimating=true;
    this.changedFor("camera");
  }

  private advanceCamera(now:number,delta:number):void {
    const following=now<this.framingUntil&&this.cameraMode==="automatic"&&!this.cameraManual;
    if(following&&now>=this.nextFrameSample){
      this.nextFrameSample=now+(this.startupPhase==="settling"?65:34);
      const bounds=this.visibleBounds();
      if(bounds){
        const target=this.fittedCamera(bounds),current=this.zoomTarget??this.cameraTransform();
        if(Math.hypot(target.x-current.x,target.y-current.y)>3||Math.abs(Math.log(target.scale/current.scale))>.012){
          this.zoomTarget=target;
          this.zoomAnimating=true;
        }
      }
    }
    const target=this.zoomTarget;
    if(!target){this.zoomAnimating=false;if(following)this.renderIdle.changed();return}
    const current=this.cameraTransform(),reduced=this.graphWindow().matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const blend=1-Math.exp(-delta/160);
    const next=reduced?target:this.cameraMode==="manual"?{
      scale:current.scale+(target.scale-current.scale)*blend,
      x:current.x+(target.x-current.x)*blend,
      y:current.y+(target.y-current.y)*blend,
    }:stepCamera(current,target,delta);
    const moving=Math.abs(Math.log(target.scale/next.scale))>.001||Math.hypot(target.x-next.x,target.y-next.y)>.2;
    const camera=moving?next:target;
    this.scale=camera.scale;this.offset={x:camera.x,y:camera.y};
    this.applyCameraTransform(!reduced&&this.cameraMode!=="automatic",false);
    if(!moving){
      this.zoomTarget=undefined;
      this.zoomAnimating=false;
      if(!this.zoomTailLayoutComplete)this.labelLayoutDirty=true;
    }
    if(following||moving)this.renderIdle.changed();
  }
  private setCategoryVisible(category:string,shown:boolean):void {
    this.pushHistory();
    this.plugin.settings.categoryVisibility[category]=shown;
    void this.plugin.persistData();
    this.refreshScopeVisibility();
    this.createPanels();
    this.scheduleFraming(true);
  }
  private pushHistory():void {this.plugin.recordSettingsHistory()}
  private undoSettings():void {this.plugin.undoGraphSettings()}
  private redoSettings():void {this.plugin.redoGraphSettings()}
  applySettingsFromHistory(previous:BeautifulGraphSettings):void {
    const forceChanged=JSON.stringify(previous.forces)!==JSON.stringify(this.plugin.settings.forces),groupChanged=JSON.stringify([previous.groups,previous.other,previous.rootIndex,previous.categoryVisibility])!==JSON.stringify([this.plugin.settings.groups,this.plugin.settings.other,this.plugin.settings.rootIndex,this.plugin.settings.categoryVisibility]),displayChanged=JSON.stringify(previous.display)!==JSON.stringify(this.plugin.settings.display),ambienceChanged=JSON.stringify(previous.ambience)!==JSON.stringify(this.plugin.settings.ambience),orphanChanged=previous.display.showOrphans!==this.plugin.settings.display.showOrphans;
    const display=this.plugin.settings.display;
    if(previous.display.nodeSize!==display.nodeSize){this.clampTextFade();this.updateNodeScale(true)}
    if(previous.display.showLinkedInSearch!==display.showLinkedInSearch){
      if(this.linkedSearchInput)this.linkedSearchInput.checked=display.showLinkedInSearch;
      if(this.search&&this.searchTimer===undefined)void this.applySearch(this.search);
    }
    if(groupChanged||orphanChanged)this.applyGroupChanges();else this.createPanels();
    if(forceChanged)this.updateForces();
    if(ambienceChanged)this.ambientDust?.settingsChanged();
    if(displayChanged||groupChanged||forceChanged)this.renderGraph();
  }
  private syncCollisionWeights():boolean {
    if(!this.worker)return false;
    const changed=changedCollisionWeights(this.model.nodes,this.plugin.settings.display.nodeSize,this.workerCollisionRadii,node=>this.nodeWorldRadius(node));
    if(!changed)return false;
    this.workerCollisionRadii=changed.snapshot;
    for(const weight of changed.weights)weight.degree=this.workerDegrees.get(weight.id)??weight.degree;
    this.physicsFrozen=false;
    this.worker.postMessage({type:"weights",version:WORKER_PROTOCOL_VERSION,weights:changed.weights,heat:AUTOMATIC_WAKE_ALPHA});
    return true;
  }
  private updateNodeScale(_final=false):void {

    this.lensGeometryDirty=true;
    this.labelLayoutDirty=true;
    if(this.nodeScaleFrame)return;
    this.nodeScaleFrame=window.requestAnimationFrame(()=>{
      this.nodeScaleFrame=0;
      const collisionRadiusChanged=this.syncCollisionWeights();
      if(this.search&&!this.searchPreview)this.updateSearchForces()
      this.changedFor("node-size",{collisionRadiusChanged});
      this.scheduleFraming(true);
    });
  }

  private scheduleModelRefresh():void {
    if(this.closed)return;if(this.startupPhase!=="complete"&&this.startupPhase!=="degraded"&&!(this.startupPhase==="settling"&&this.worker)){if(this.startupPhase==="building"||this.startupPhase==="prepared"||this.startupPhase==="settling")this.pendingModelRefresh=true;return}
    if(this.modelRefreshTimer)window.clearTimeout(this.modelRefreshTimer);
    this.modelRefreshTimer=window.setTimeout(()=>{
      this.modelRefreshTimer=undefined;
      if(this.closed||this.startupPhase!=="complete"&&this.startupPhase!=="degraded"&&this.startupPhase!=="settling")return;
      const next=buildGraphModel(this.app,this.plugin.settings),sameTopology=sameWorkerTopology(this.model.nodes,this.model.edges,next.nodes,next.edges,true);
      if(sameTopology){
        const fresh=new Map(next.nodes.map(node=>[node.id,node]));
        for(const node of this.model.nodes){
          const update=fresh.get(node.id);
          if(!update)continue;
          const{x,y,visible,...presentation}=update;
          Object.assign(node,presentation);
          const view=this.views.get(node.id);
          if(view)this.syncNodeLabel(view);
          if(view?.icon)view.icon.text=node.icon;
        }
        this.model.edges=next.edges;
        for(const edge of next.edges)this.edgeIndex.set(this.edgeKey(edge.source,edge.target),edge);
        this.minRadius=Math.min(...this.model.nodes.map(node=>node.radius));
        this.maxRadius=Math.max(...this.model.nodes.map(node=>node.radius));
        this.renderGraph();
      }
      else{this.startupMetrics.topologyRebuilds++;this.reconcileTopology(next);this.scheduleFraming(false)}
      this.refreshScopeVisibility();this.createPanels();this.updateBreadcrumb();this.updateGraphCount();
    },120);
  }
  private reconcileTopology(next:GraphModel):void{
    const visibleBefore = activeNodeIds(this.model.nodes);
    const reconciliation=reconcileGraphNodes(this.model.nodes,next.nodes);
    for(const id of reconciliation.removedIds){const view=this.views.get(id);if(view)this.destroyNodeView(view);this.views.delete(id);this.visibility.delete(id);this.visibilityTransitions.delete(id);this.searchOrigin?.delete(id);this.searchRoles.delete(id);this.fadingRoles.delete(id);this.searchMatches.delete(id);this.pendingLabels.delete(id);this.animatingLabelReveals.delete(id);this.labelOffsets.delete(id);this.labelLayoutTargets.delete(id);this.labelDirections.delete(id);this.labelMotion.delete(id)}
    for(const node of reconciliation.nodes){node.visible=this.search?visibleBefore.has(node.id):this.nodeDisplayAllowed(node);const view=this.views.get(node.id);if(view){view.node=node;this.syncNodeLabel(view);if(view.icon)view.icon.text=node.icon}}
    for(const node of reconciliation.added)this.visibility.set(node.id,node.visible?1:0);
    this.model={nodes:reconciliation.nodes,edges:next.edges};this.nodeIndex=new Map(this.model.nodes.map(node=>[node.id,node]));const wantedEdges=new Set(this.model.edges.map(edge=>this.edgeKey(edge.source,edge.target)));for(const [key,view] of this.edgeViews)if(!wantedEdges.has(key)){this.destroyEdgeView(view);this.edgeViews.delete(key)}this.minRadius=Math.min(...this.model.nodes.map(node=>node.radius));this.maxRadius=Math.max(...this.model.nodes.map(node=>node.radius));this.admissionOrder=undefined;this.admissionCursor=0;this.rebuildAdjacency();this.admitEdgeViews();this.startActiveWorker(true);this.renderGraph();
  }
  private destroyNodeView(view:NodeView):void{for(const child of [view.glow,view.surface,view.icon,view.label,view.labelBg,view.leader])child?.destroy()}
  private beginNodeDrag(node:GraphNode,pointerId:number,clientX:number,clientY:number,additive:boolean):void {const host=this.canvasHost;if(!host)return;this.takeManualCamera();this.cancelHoverIntent();this.pendingFocusAdditive=additive;this.dragged=node;this.dragButtons=1;this.dragState=beginDrag(pointerId,{x:clientX,y:clientY},node,host.getBoundingClientRect(),{scale:this.scale,x:this.offset.x,y:this.offset.y});this.ensureLabel(node);this.hovered=node;this.setFocusLayers();this.renderGraph();this.animateFocus(1);try{host.setPointerCapture(pointerId)}catch{/** Window fallbacks retain ownership when capture is unavailable. */}this.restoreSearchFocus({leaveEditor:true})}
  private releaseNode(pointerId?:number,cancelled=false):void {if(!this.dragged||pointerId!==undefined&&this.dragState?.pointerId!==pointerId)return;const node=this.dragged,moved=this.dragState?.moved===true,captured=this.dragState?.pointerId,host=this.canvasHost,additive=this.pendingFocusAdditive;this.pendingFocusAdditive=false;if(this.dragFrame){window.cancelAnimationFrame(this.dragFrame);this.dragFrame=0}if(endsPhysicsDrag(moved)){if(this.pendingDrag)this.worker?.postMessage({type:"dragMove",version:WORKER_PROTOCOL_VERSION,...this.pendingDrag});this.worker?.postMessage({type:"dragEnd",version:WORKER_PROTOCOL_VERSION,id:node.id})}this.pendingDrag=undefined;this.dragged=undefined;this.dragState=undefined;this.dragButtons=0;if(captured!==undefined&&host?.hasPointerCapture(captured))host.releasePointerCapture(captured);const now=performance.now(),click=registerNodeClick(this.nodeClickState,node.id,now,moved);this.nodeClickState=click.next;this.suppressNodeTapUntil=now+500;if(cancelled){this.nodeClickState=undefined;this.clearHoverImmediate();return}if(click.doubleClick){this.openNode(node);return}this.focusSearchSoon();this.pinFocus(node,moved?false:additive)}
  private cameraViewport():CameraViewport {const width=this.contentEl.clientWidth,height=this.contentEl.clientHeight,toolbar=this.contentEl.querySelector<HTMLElement>(".beautiful-graph-toolbar");if(!toolbar)return{width,height};const contentRect=this.contentEl.getBoundingClientRect(),toolbarRect=toolbar.getBoundingClientRect(),insetBottom=Math.max(0,Math.min(height,contentRect.bottom-toolbarRect.top));return{width,height,insetBottom}}
  private syncRendererViewport():void {const pixi=this.pixi;if(!pixi)return;const width=Math.max(1,this.contentEl.clientWidth),height=Math.max(1,this.contentEl.clientHeight);if(pixi.screen.width!==width||pixi.screen.height!==height||pixi.renderer.resolution!==this.rasterResolution.canvas)pixi.renderer.resize(width,height,this.rasterResolution.canvas);Object.assign(pixi.canvas.style,{display:"block",width:`${width}px`,height:`${height}px`});this.scene.filterArea=pixi.screen}
  private baseNodeRadius(node: Pick<GraphNode, "radius">): number {
    return worldNodeRadius(node.radius, this.plugin.settings.display.nodeSize, this.minRadius, false);
  }

  private presentedRole(id: string): SearchRole | undefined {
    return this.fadingRoles?.get(id) ?? this.searchRoles.get(id);
  }

  private refreshNodeSizing():void {
    let count=0,min=Infinity,max=0;
    for(const node of this.model.nodes){
      if(!node.visible||this.search&&!this.searchMatches.has(node.id))continue;
      count++;
      min=Math.min(min,node.radius);
      max=Math.max(max,node.radius);
    }
    const density=searchDensity(count,this.model.nodes.length);
    this.visibleRadiusRange=density>0?{min,max,density}:undefined;
  }

  private nodeWorldRadius(node:Pick<GraphNode,"id"|"radius">):number {
    const role=this.presentedRole(node.id);
    const range=!this.search||role==="match"?this.visibleRadiusRange:undefined;
    return worldNodeRadius(node.radius,this.plugin.settings.display.nodeSize,this.minRadius,role==="context",range)*this.logicalNodeScale;
  }

  private visibleBounds():GraphBounds|undefined {
    return radiusAwareBounds(this.model.nodes.filter(node=>node.visible&&(!this.search||this.searchMatches.has(node.id))).map(node=>({
      x:node.x,y:node.y,radius:this.nodeWorldRadius(node),
    })));
  }

  private overviewBounds(): GraphBounds | undefined {
    if (!this.searchOrigin) return this.visibleBounds();
    return radiusAwareBounds(this.model.nodes.filter(node => this.nodeDisplayAllowed(node)).map(node => ({
      ...(this.searchOrigin?.get(node.id) ?? node), radius: this.baseNodeRadius(node) * this.logicalNodeScale,
    })));
  }

  private cameraTransform(): CameraTransform { return { scale: this.scale, ...this.offset }; }

  private fittedCamera(bounds: GraphBounds, viewport = this.cameraViewport()): CameraTransform {
    const multiplier = this.plugin.settings.display.recenterMultiplier;
    const fitted = fitOverviewCamera(bounds, viewport, multiplier);
    if (!this.search) return fitted;
    const overview = this.overviewBounds();
    if (!overview) return fitted;
    const scale = Math.min(fitted.scale, fitOverviewCamera(overview, viewport, multiplier).scale);
    const center = viewportCenter(viewport);
    return { scale, x: center.x - (bounds.minX + bounds.maxX) * scale / 2, y: center.y - (bounds.minY + bounds.maxY) * scale / 2 };
  }

  private moveCamera(target: CameraTransform, mode: BeautifulGraphView["cameraMode"], animate = true): void {
    this.cameraMode = mode;
    if (animate && !this.graphWindow().matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      this.zoomTarget = target;
      this.animateZoom();
    } else {
      this.zoomTarget = undefined;
      this.scale = target.scale;
      this.offset = { x: target.x, y: target.y };
      this.applyCameraTransform(false);
    }
  }

  private allowAutomaticFraming(): void {
    this.cameraManual = false;
    this.cameraMode = "automatic";
  }

  private cancelAutomaticFraming(): void {
    this.framingUntil=0;
    if(this.cameraMode==="automatic")this.zoomTarget=undefined;
  }

  private takeManualCamera(): void {
    this.cancelAutomaticFraming();
    if (this.cameraMode !== "manual") this.zoomTarget = undefined;
    this.cameraManual = true;
    this.cameraMode = "manual";
  }

  private scheduleFraming(deliberate:boolean):void {
    if(deliberate)this.allowAutomaticFraming();
    if(this.cameraManual||this.cameraMode!=="automatic"||this.closed)return;
    this.framingUntil=performance.now()+(this.startupPhase==="settling"&&!this.search?2200:1900);
    this.nextFrameSample=0;
    this.changedFor("camera");
  }

  private fit(animate = true): void {
    this.cancelAutomaticFraming();
    this.allowAutomaticFraming();
    const bounds = this.visibleBounds();
    if (!bounds) return;
    const viewport = this.cameraViewport();
    const target = this.fittedCamera(bounds, viewport);
    if (!animate && this.startupPhase === "building") {
      const usable = viewportCenter(viewport);
      this.startupMetrics.initialCameraOccupancy = Math.max((bounds.maxX - bounds.minX) * target.scale / usable.width, (bounds.maxY - bounds.minY) * target.scale / usable.height);
    }
    this.moveCamera(target, "automatic", animate);
  }

  private queueViewportUpdate():void {
    if(this.viewportPending||this.closed)return;
    this.viewportPending=true;
    this.changed(PresentationDirty.None);
  }

  private applyPendingViewport():void {
    if(!this.viewportPending)return;
    this.viewportPending=false;
    const viewport=this.cameraViewport();
    if(viewport.width<=0||viewport.height<=0)return;
    const previous=this.lastViewport;
    const geometryChanged=!previous||previous.width!==viewport.width||previous.height!==viewport.height||previous.insetBottom!==viewport.insetBottom;
    const resolution=graphRasterResolution(this.graphWindow().devicePixelRatio,viewport);
    const rasterChanged=resolution.canvas!==this.rasterResolution.canvas||resolution.text!==this.rasterResolution.text;
    if(!geometryChanged&&!rasterChanged)return;
    this.lastViewport=viewport;
    if(resolution.text!==this.rasterResolution.text){
      const visible:Text[]=[], offscreen:Text[]=[];
      for(const view of this.views.values())for(const text of [view.label,view.icon])
        if(text&&text.resolution!==resolution.text)(text.visible?visible:offscreen).push(text);
      this.textRasterPending=visible.concat(offscreen);
    }
    this.rasterResolution=resolution;
    this.syncRasterOnPaint=true;
    if(geometryChanged){
      if(previous)this.handleViewportResize(previous,viewport);
      else this.logicalNodeScale=responsiveLogicalScale(viewport);
      this.snapRadiiOnPaint=true;
      this.ambientDust?.viewportChanged();
      if(this.viewportLayoutTimer!==undefined)window.clearTimeout(this.viewportLayoutTimer);
      this.viewportLayoutTimer=window.setTimeout(()=>{
        this.viewportLayoutTimer=undefined;
        if(this.closed)return;
        this.layoutPanels();
        if(this.search&&!this.searchPreview){this.updateSearchForces();this.refreshSearchLabels()}
        this.syncCollisionWeights();
      },95);
    }
    this.presentationInvalidation.mark(geometryChanged?PresentationDirty.All:PresentationDirty.Labels);
  }

  private handleViewportResize(previous: CameraViewport, next: CameraViewport): void {
    const reference = this.overviewBounds();
    const preserve = this.cameraMode !== "automatic" || this.cameraManual || this.search && !this.searchMatches.size;
    const state = reference && preserve ? captureResponsiveCamera(this.cameraTransform(), previous, reference) : undefined;
    this.logicalNodeScale = responsiveLogicalScale(next);
    this.framingUntil=0;
    this.zoomTarget=undefined;
    this.zoomAnimating=false;
    const nextReference = preserve ? this.overviewBounds() : undefined;
    if (state && nextReference) this.moveCamera(restoreResponsiveCamera(state, next, nextReference), this.cameraMode, false);
    else {
      const bounds = this.visibleBounds();
      if(bounds)this.moveCamera(this.fittedCamera(bounds,next),"automatic",false);
    }
    this.labelLayoutDirty = true;
  }
  private isPointerOccluded(clientX:number,clientY:number):boolean {const top=this.contentEl.ownerDocument.elementFromPoint(clientX,clientY) as HTMLElement|null;return !!top?.closest(".beautiful-graph-panel,.beautiful-gui-dock,.beautiful-graph-toolbar,.beautiful-graph-breadcrumb,.beautiful-graph-tooltip")}
  private showTooltip(n:GraphNode):void {let tip=this.contentEl.querySelector<HTMLElement>(".beautiful-graph-tooltip");if(!tip)tip=this.contentEl.createDiv({cls:"beautiful-graph-tooltip"});tip.empty();tip.createDiv({cls:"beautiful-tooltip-title",text:n.label});tip.createDiv({cls:"beautiful-tooltip-meta",text:`${n.category} · ${n.degree} connections`});const path=tip.createDiv({cls:"beautiful-tooltip-path",text:formatTooltipPath(n.path)});path.title=this.prettyPath(n.path);if(n.description)tip.createDiv({cls:"beautiful-tooltip-description",text:n.description});tip.show();}
  private prettyPath(path:string):string{return path.replaceAll("_"," ").split("/").map(part=>part.replace(/\b[a-z]/g,c=>c.toUpperCase())).join("  >  ")}
  private hideTooltip():void {this.contentEl.querySelector<HTMLElement>(".beautiful-graph-tooltip")?.hide();}
  private contextMenu(node:GraphNode,x:number,y:number):void {const menu=new Menu();menu.addItem(i=>i.setTitle("Open note").onClick(()=>this.openNode(node)));if(node.path.endsWith("/index.md")&&node.folder&&!this.plugin.settings.groups.some(g=>g.root===node.folder))menu.addItem(i=>i.setTitle("Create group from folder").setIcon("folder-plus").onClick(()=>{this.pushHistory();this.plugin.settings.groups.push(this.makeManualGroup(node.folder));this.applyGroupChanges()}));menu.onHide(()=>this.focusSearchSoon());menu.showAtPosition({x,y});}
  private openNode(node:GraphNode):void {const file=this.app.vault.getAbstractFileByPath(node.path);if(file instanceof TFile)void this.app.workspace.getLeaf(false).openFile(file)}
  private openNodeInTab(node:GraphNode):void {const file=this.app.vault.getAbstractFileByPath(node.path);if(file instanceof TFile)void this.app.workspace.getLeaf("tab").openFile(file)}
  private saveCooledPositions(ids:string[],coords:Float32Array):void {const points=new Map<string,{x:number;y:number}>();for(let index=0;index<ids.length;index++){const x=coords[index*2],y=coords[index*2+1];if(x!==undefined&&y!==undefined&&Number.isFinite(x)&&Number.isFinite(y))points.set(ids[index]!,{x,y})}const candidates=this.model.nodes.filter(node=>points.has(node.id)).map(node=>({...node,...points.get(node.id)!}));this.plugin.data.positions=rankedPositionSnapshot(candidates,this.plugin.settings.storedNodeCount);void this.plugin.persistData();}
}
