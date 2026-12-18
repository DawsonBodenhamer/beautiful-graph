import { OverviewGlow } from "./overview-glow";
import { OverviewLinks } from "./overview-links";
import { MIN_GRAPH_SCALE } from "./camera";
import { ItemView, Menu, Notice, Scope, setIcon, setTooltip, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import "pixi.js/unsafe-eval";
import { containsSelectionPoint, markdownPaths, marqueeCorners, type SelectionPoint } from "./graph-selection";
import { Application, BlurFilter, CanvasSource, Container, Graphics, Rectangle, Sprite, Text, TextStyle, Texture } from "pixi.js";
import { extension, scopeTypes } from "./file-types";
import { buildGraphModel } from "./graph-model";
import { createPhysicsWorker, type PhysicsWorker } from "./physics-worker";
import { AUTOMATIC_WAKE_ALPHA, STARTUP_COOLING_TICKS, TOPOLOGY_COOLING_TICKS, TOPOLOGY_WARMUP_TICKS, WORKER_PROTOCOL_VERSION, type WorkerCoordinateMessage } from "./worker-protocol";
import {LatestCoordinateResult,readSharedCoordinates} from "./coordinate-transport";
import type BeautifulGraphPlugin from "./main";
import type { BeautifulGraphSettings, GraphForces, GraphModel, GraphNode, GraphPoint } from "./types";
import { NODE_RADIUS_UNIT, DEFAULT_AMBIENCE, DEFAULT_DISPLAY, DEFAULT_DRIFT_FORCE, DEFAULT_FORCES, MAX_DRIFT_FORCE, MAX_HORIZONTAL_STRETCH, MAX_LABEL_THRESHOLD, LABEL_DISPLAY_CONTROLS, LABEL_DISPLAY_KEYS, normalizeDisplay, normalizeLabelSetting, type LabelDisplayKey } from "./defaults";
import { folderDisplayName, isPathInFolder, isPathInFolderScope } from "./folder-lens";
import { fitGraphLabel, formatTooltipPath, GRAPH_LABEL_FONT, type DisplayLabel } from "./format-label";
import { advanceBubbleProgress, bubbleEase, bubbleRadiusEase, LensFieldCache, traceLensField, type LensMemberPoint } from "./lens-contour";
import { panelAnchor, PANEL_MARGIN, resolvePanelPosition } from "./panel-layout";
import { DEFAULT_ROOT_ICON, inventoryGroups, groupLookup, applyPaletteColors, defaultGroupIcon, displayDirectory, GROUP_PALETTES, normalizeIcon, paletteFallbackColor, paletteGroupColor } from "./groups";
import { activeNodeIds, applyDerivedNodePresentation, sameNodeIds } from "./node-presentation";
import { resolveLegacyPanelGeometry } from "./settings-migration";
import { cameraScreenDelta, cameraTransitionProgress, medianCameraTarget, panGlide, RECENTER_DURATION_MS, captureResponsiveCamera, fitOverviewCamera, radiusAwareBounds, restoreResponsiveCamera, stepCamera, viewportCenter, type CameraTransform, type CameraViewport, type GraphBounds } from "./camera";
import { overviewSizing, overviewRadius, graphRasterResolution, nodeConnectionSize, responsiveLogicalScale, searchNodeSizeMultiplier, sparseSearchRadiusLift, worldNodeRadius, type ResultRadiusRange } from "./graph-metrics";
import { measureNodeConnections } from "./graph-relationships";
import { searchArrival, searchFamilyCenters } from "./search-return";
import { searchDensity, searchForceProfile } from "./search-layout";
import { acceptsHoverWhileDragging, beginDrag, dragPointerDisposition, endsPhysicsDrag, moveDrag, shouldClearHoverOnPointerOut, startsPhysicsDrag, type HostRect,  type DragState } from "./drag-state";
import { LABEL_PILL_STROKE_WIDTH, labelTetherWidth, maskedTether, roundedRectRayDistance } from "./tether-geometry";
import { clampNumericValue, formatNumericValue, numericDragMultiplier, quantizeNumericValue, type NumericControlSpec } from "./numeric-control";
import { rankedPositionSnapshot, prunePositionSnapshot } from "./layout-persistence";
import { expandedFocusIds, toggledFocusRoots } from "./focus-selection";
import { chooseLabelDirection, interpolateLabelOffset, interpolateLabelReveal, labelAnchorOffset, labelPill, labelScreenPosition, labelShadowStyle, labelTextOpacity, limitLabelTether, resizeLabelOffset, retainLabelAnchor, scaledLabelPill, type LabelAdjustment, type LabelEnvelope, type LabelMotion, type LabelPill } from "./label-layout";
import {PointGrid} from "./spatial-grid";
import { LabelFootprints, relaxLabelCollisions } from "./label-collision";
import { labelPassesThreshold, orphanAllowed } from "./presentation";
import { admitStartup, metadataGraphReady } from "./startup-admission";
import { prepareWorkerTopology, reconcileGraphNodes, sameWorkerTopology, type WorkerTopology } from "./graph-reconcile";
import {circleIntersectsViewport,MAX_NODE_VIEWS_PER_FRAME,nearestMissing,RenderIdleWindow,segmentIntersectsViewport,worldViewport,type WorldViewport} from "./renderer-lifecycle";
import {changedCollisionWeights,graphEventContract,PresentationDirty,PresentationInvalidation,type GraphEventContext,type RetainedGraphEvent} from "./presentation-events";
import { GLOW_CORE_CONTACT, GLOW_CORE_SIZE, GLOW_EDGE_STEPS, GLOW_FRAME_SIZE, GLOW_NOISE_LEVELS, glowEdgeFraction, glowEdgeFrame, glowNoiseLevel, glowStrength, paintGlowAtlas, paintGlowCore } from "./node-glow";
import { NODE_ART_RADIUS, NODE_ART_SIZE, paintedNodeRadius, textureCircleContains } from "./node-hit-area";
import {ICON_RASTER_RADIUS, ICON_TEXTURE_RESOLUTION, drawIconCanvas, iconPixelOpacity, loadGraphEmoji} from "./icon-style";
import { AmbientDustController } from "./ambient-dust";
import { MAX_AMBIENCE_BRIGHTNESS, MAX_AMBIENCE_SATURATION, MAX_DUST_COUNT, normalizeAmbience } from "./ambience";
import { registerNodeClick, type NodeClickState } from "./node-click";

export const BEAUTIFUL_GRAPH_VIEW = "beautiful-graph";
const MAX_ZOOM_LABEL_CREATIONS_PER_FRAME=4;
const MAX_IDLE_LABEL_CREATIONS_PER_FRAME=12;
const RETURNING_LINK_FADE_MS=500;
const GRAPH_EDITOR="[data-graph-editor]:not([readonly])";
const GRAPH_CONTROLS=".beautiful-graph-panel, .beautiful-gui-dock, .beautiful-graph-toolbar, .beautiful-graph-breadcrumb";
type NodeView = {
  surfaceSize?:number;
  surfaceColor?:string;
  haloSize?:number;
  coreSize?:number;
  linkAlpha?:number;
  linkContext?:boolean;
  linkRoot?:boolean;
  glowStyle?:GlowStyle; node: GraphNode; surface: Sprite; glow: Sprite; glowCore?: Sprite; glowPhase?: number; glowTwinkles?: boolean; icon?:Sprite; label?: Text; labelBg?: Graphics; leader?:Graphics; tetherShape?:number[]; labelMetrics?:LabelPill; labelReveal?:number; labelRevealTarget?:number; labelCandidate?:boolean; labelThresholdPass?:boolean; labelThresholdValue?:number; labelRequestedOpacity?:number; labelPlaced?:boolean; labelPlacementPending?:{admitted:boolean;since:number}; labelDirectionAdjustment?:LabelAdjustment; labelOffsetAdjustment?:LabelAdjustment; renderedRadius?:number };
type SearchBodyRead = "cached" | "unavailable" | "superseded";
type NumericControlHandle={readout:HTMLInputElement;setValue:(value:number)=>number};
type ViewNumericControlSpec={label:string;value:number;resetValue:number;min:number;max:number|(()=>number);step:number;onChange:(value:number,final:boolean)=>void};
type GlowStyle={
  level:number;ratio:number;selected:boolean;context:boolean;
  amount:number;noise:number;coreAlpha:number;
  color:string;tint:number;
  paintedRadius?:number;reach?:number;frameIndex?:number;diameter?:number;
};
type EdgeView={edge:GraphModel["edges"][number];source:NodeView;target:NodeView;line:Sprite;focus:Sprite;arrow:Graphics};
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
let graphDiagnosticInstance=0;
type WatchedContact={a:string;b:string;revision:number};
type PaintedContact={gapPx:number;screenX:number;screenY:number;colors:string[];diametersPx:number[]};
type RendererProgress={
  packets:number;accepted:number;applied:number;positionUpdates:number;missed:number;draws:number;
  lastPacketAt?:number;lastApplyAt?:number;reportedAt?:number;longestFrameMs:number;longestRenderMs:number;slowFrames:number;
  longestPopulateMs:number;longestUpdateMs:number;longestSubmitMs:number;
  paintedPairChecks:number;paintedOverlapChecks:number;nearestPaintedContact?:PaintedContact;
};
type FolderBubble = { shape:Graphics; cache:LensFieldCache; progress:number; drawnPadding?:number; drawnColor?:string; drawnOpacity?:number; drawnScale?:number; morphing?:boolean };
type RuntimeDiagnostics={engine?:"wasm"|"javascript";transport?:"shared"|"transfer";tickMs?:number;heapBytes?:number;nodes?:number;links?:number;windActive?:boolean};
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
  private focusMembers = new Set<string>();
  private nextLayerOrder = 0;
  private focusLabelLayer = new Container();
  private links = new Container();
  private overviewLinks?:OverviewLinks;
  private overviewGlow?:OverviewGlow;
  private batchingGlow=false;
  private plainOverview=false;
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
  private nodeDragBounds?: HostRect;
  private canvasHost?:HTMLElement;
  private ambientDust?:AmbientDustController;
  private startupCurtain?: HTMLElement;
  private pinnedLabelPaths = new Set<string>();
  private dragFrame=0;
  private pendingDrag?:{id:string;x:number;y:number};
  private dragButtons=0;
  private nodeClickState?:NodeClickState;
  private physicsTicks = 0;
  private runtimeDiagnostics:RuntimeDiagnostics={};
  private reportedWindActive?: boolean;
  private physicsFrozen=false;
  private physicsActive=true;
  private visibility = new Map<string, number>();
  private zoomTarget?: { scale:number; x:number; y:number };
  private lastZoomInputAt=0;
  private zoomTailLayoutComplete=false;
  private zoomAnimating = false;
  private glowAtlas?: Texture;
  private glowFrames: Texture[][] = [];
  private iconTextures = new Map<string,Texture>();
  private iconShadowIntensity?:number;
  private glowCoreTextures?: readonly [Texture, Texture];
  private lastGlowTwinkle = 0;
  private glowReducedMotion?: MediaQueryList;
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
  private lensShapes = new Map<string,FolderBubble>();
  private lensAnimating = false;
  private lensStrength = 0;
  private activeLenses = new Set<string>();
  private previewLens?: string;
  private groupShortcuts?: HTMLElement;
  private groupShortcutButtons = new Map<string, HTMLButtonElement>();
  private lensMembers = new Set<string>();
  private lastTerritoryUpdate = 0;
  private lensGeometryDirty = true;
  private folderTapTimers = new Map<string,number>();
  private scopeHistory: {scope:string;scale:number;offset:{x:number;y:number}}[] = [];
  private searchTimer?: number;
  private searchResizeTimer?: number;
  private searchNodeScale=1;
  private confirmedSearchNodeScale=1;
  private searchPeakRadius=0;
  private searchRadiusLift=0;
  private confirmedSearchRadiusLift=0;
  private searchConnectionSizes?:Map<string,ReturnType<typeof nodeConnectionSize>&{degree:number}>;
  private searchSizeAnchor?:string;
  private searchFallbackLabel?:string;
  private searchGeneration=0;
  private searchRoles = new Map<string, SearchRole>();
  private fadingRoles = new Map<string, SearchRole>();
  private pendingRespawn = new Set<string>();
  private searchOrigin?: Map<string, GraphPoint>;
  private searchChangedLayout = false;
  private searchPreview = false;
  private searchMatches = new Set<string>();
  private resultDensity = 0;
  private visibleRadiusRange?: ResultRadiusRange;
  private ordinaryPeak=0;
  private overviewSize?: ReturnType<typeof overviewSizing>;

  private get radiusMultiplier():number {
    const display=this.plugin.settings.display;
    return display.nodeSize*(display.sizeUnit==="calibrated"?NODE_RADIUS_UNIT:1);
  }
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
  private motionInput?: HTMLInputElement;
  private movingSelection = false;
  private panTransformPending = false;
  private cameraTransition?: { transform: CameraTransform; elapsed: number; duration:number; mode:"pan"|"recenter" };
  private persistentMotionActive = false;
  private sentDriftForce?: number;
  private sentDriftQuery?: boolean;
  private cancelNavigation?: () => void;
  private pressedNode?: { pointerId: number; node: GraphNode };
  private gestureHint?: HTMLElement;
  private visibilityTransitions = new Map<string, { from: number; to: number; started: number }>();
  private returningLinkFades = new Map<string,number>();
  private panelZ=20;
  private activePanelId="groups";
  private panelResizeObserver?:ResizeObserver;
  private lastViewport?:CameraViewport;
  private viewportPending = false;
  private readonly diagnosticInstance=++graphDiagnosticInstance;
  private rendererProgress:RendererProgress={packets:0,accepted:0,applied:0,positionUpdates:0,missed:0,draws:0,longestFrameMs:0,longestRenderMs:0,slowFrames:0,longestPopulateMs:0,longestUpdateMs:0,longestSubmitMs:0,paintedPairChecks:0,paintedOverlapChecks:0};
  private watchedContacts:WatchedContact[]=[];
  private owningWindow?: Window;
  private disposeWindowListeners?: () => void;
  private disposeWindowMigration?: () => void;
  private logicalNodeScale = 1;
  private rasterResolution = { canvas: 1, text: 2 };
  private syncRasterOnPaint = false;
  private textRasterPending: Text[] = [];
  private viewportLayoutTimer?: number;
  private framingUntil = 0;
  private dustWheelPivot?: GraphPoint;
  private searchReturnFitRevision?: number;
  private searchOverviewOrigin?: { bounds: GraphBounds; started: number };
  private easingOverview = false;
  private nextFrameSample = 0;
  private settledOverviewSamples:CameraTransform[]=[];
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
  private labelLayoutDirty=true;
  private physicsSettling=false;
  private pendingLabels=new Set<string>();
  private labelCreationFrame=0;
  private pendingFocusAdditive=false;
  private awaitingInitialCoordinates = false;
  private startupLastFrame?:number;
  private startupFirstBatchRecorded=false;

  constructor(leaf: WorkspaceLeaf, private plugin: BeautifulGraphPlugin) {
    super(leaf);
    this.scope = new Scope(this.app.scope);
    this.scope.register([], "Escape", event => {
      return this.handleSearchEscape(event) ? false : undefined;
    });
  }
  getViewType(): string { return BEAUTIFUL_GRAPH_VIEW; }
  getDisplayText(): string { return "Beautiful Graph"; }
  getIcon(): string { return "orbit"; }
  getStartupMetrics():Readonly<StartupMetrics>{return {...this.startupMetrics}}
  getRuntimeDiagnostics():Readonly<RuntimeDiagnostics>{return {...this.runtimeDiagnostics}}

  async onOpen(): Promise<void> {
    this.closed=false;this.setStartupPhase("waiting");this.startupMetrics={phase:"waiting",openedAt:performance.now(),firstNodeCount:0,firstEdgeCount:0,firstGroupLabelCount:0,firstPaintReady:false,finalNodeCount:0,workerGenerations:0,topologyRebuilds:0};this.startupLastFrame=undefined;this.startupFirstBatchRecorded=false;
    this.previewLens=undefined;
    this.groupShortcuts=undefined;
    this.groupShortcutButtons.clear();
    this.contentEl.empty();
    this.contentEl.addClass("beautiful-graph-view");
    const curtain = this.contentEl.createDiv({cls:"beautiful-graph-startup-curtain",attr:{"aria-hidden":"true"}});
    this.startupCurtain = curtain;
    curtain.addEventListener("animationend", () => {
      curtain.remove();
      if (this.startupCurtain === curtain) this.startupCurtain = undefined;
    }, { once: true });
    this.pinnedLabelPaths = new Set(this.plugin.settings.pinnedLabelPaths);
    const canvasHost = this.contentEl.createDiv({ cls: "beautiful-graph-canvas" });this.canvasHost=canvasHost;canvasHost.tabIndex=0;this.ambientDust=new AmbientDustController(this.contentEl,canvasHost,()=>this.plugin.settings.ambience);
    canvasHost.addClass("is-preparing");
    this.pixi = new Application();
    this.rasterResolution = graphRasterResolution(this.contentEl.ownerDocument.defaultView?.devicePixelRatio ?? 1, this.cameraViewport());
    try {
      await Promise.all([this.pixi.init({width:Math.max(1,this.contentEl.clientWidth),height:Math.max(1,this.contentEl.clientHeight),resolution:this.rasterResolution.canvas,antialias:true,backgroundAlpha:0,preference:"webgl",autoStart:false,sharedTicker:false}), loadGraphEmoji(this.contentEl.ownerDocument).catch(() => {})]);
    } catch (error) {
      curtain.remove();
      throw error;
    }
    this.pixi.ticker.stop();
    this.registerEvent(this.app.workspace.on("active-leaf-change",()=>{this.syncPhysicsActivity();this.queueViewportUpdate();this.focusSearchSoon();this.changed();this.ambientDust?.lifecycleChanged()}));
    this.registerEvent(this.app.workspace.on("layout-change",()=>{this.syncPhysicsActivity();this.queueViewportUpdate();this.changed();this.ambientDust?.lifecycleChanged()}));
    this.registerEvent(this.app.workspace.on("css-change",()=>this.changed()));
    this.registerDomEvent(this.contentEl,"pointermove",event=>{if(!this.dragged&&this.isPointerOccluded(event.clientX,event.clientY)){this.cancelHoverIntent();this.clearHoverImmediate()}},true);
    this.bindGraphFocus();
    canvasHost.appendChild(this.pixi.canvas);this.syncRendererViewport();
    this.createGlowTextures();
    // Only surfaces process Pixi input. Avoid traversing thousands of decorative children.
    for(const layer of [this.territoryLayer,this.links,this.glowLayer,this.leaderLayer,this.labelLayer,this.focusLinks,this.focusGlowLayer,this.focusLeaderLayer,this.focusLabelLayer])layer.eventMode="none";
    // Separate live batches so glow motion and label visibility do not invalidate
    // every sprite buffer. Keep the scene blur around the entire unfocused world.
    for(const layer of [this.links,this.glowLayer,this.nodeLayer,this.focusWorld])layer.enableRenderGroup();
    if("gl" in this.pixi.renderer&&typeof this.pixi.renderer.gl.drawElementsInstanced==="function"){
      this.overviewLinks=new OverviewLinks();
    }
    this.world.addChild(this.territoryLayer,this.links,this.glowLayer,this.nodeLayer,this.leaderLayer,this.labelLayer);
    this.focusWorld.addChild(this.focusLinks,this.focusGlowLayer,this.focusNodeLayer,this.focusLeaderLayer,this.focusLabelLayer);
    if(this.overviewLinks){
      this.world.addChildAt(this.overviewLinks.layer,this.world.getChildIndex(this.links));
      this.focusWorld.addChildAt(this.overviewLinks.focused,0);
    }
    this.scene.addChild(this.world);this.pixi.stage.addChild(this.scene,this.focusWorld);
    this.folderScope="";
    this.createToolbar();
    this.plugin.registerGraph(this);
    this.registerInterval(window.setInterval(()=>this.logRendererProgress(),2000));
    this.updateBreadcrumb();
    this.createPanels();
    this.createGuiDock();
    this.bindNavigation(canvasHost);
    this.bindOwningWindow(this.contentEl.ownerDocument.defaultView ?? window);
    this.disposeWindowMigration = this.contentEl.onWindowMigrated(next => this.bindOwningWindow(next));
    this.changed();
    this.cancelStartupAdmission=admitStartup(this.app.workspace.layoutReady,ready=>this.app.workspace.onLayoutReady(ready),true,()=>{},()=>this.waitForGraphMetadata());
  }

  private metadataWaitStarted?:number;

  private metadataAvailable():boolean {
    const cache=this.app.metadataCache as typeof this.app.metadataCache&{initialized?:boolean;isCacheClean?:()=>boolean};
    const clean=cache.isCacheClean?.();
    const ready=cache.initialized!==false&&clean!==false&&metadataGraphReady(
      this.app.vault.getMarkdownFiles().map(file=>file.path),cache.resolvedLinks,cache.unresolvedLinks
    );
    if(ready){this.metadataWaitStarted=undefined;return true}
    this.metadataWaitStarted??=performance.now();
    // A host with missing link records or interrupted indexing must remain usable.
    // Keep listening for completion and correct the provisional model afterwards.
    if(performance.now()-this.metadataWaitStarted>=30000){
      this.metadataWaitStarted=undefined;
      new Notice("Graph indexing is incomplete. Showing available files until resolution finishes.");
      return true;
    }
    return false;
  }

  private waitForGraphMetadata():void {
    if(this.closed||this.startupPhase!=="waiting")return;
    if(this.metadataAvailable()){void this.beginStartup();return}
    this.modelRefreshTimer=window.setTimeout(()=>this.waitForGraphMetadata(),250);
  }

  async onClose(): Promise<void> { this.closed=true;this.startupCurtain?.remove();this.startupCurtain=undefined;this.cancelStartupAdmission?.();this.setStartupPhase("cancelled");this.workerGeneration++;this.searchGeneration++;this.plugin.unregisterGraph(this);this.disposeWindowMigration?.();this.disposeWindowListeners?.();this.cancelNavigation?.();this.ambientDust?.dispose();this.ambientDust=undefined;if(this.renderFrame)this.graphWindow().cancelAnimationFrame(this.renderFrame);if(this.nodeScaleFrame)window.cancelAnimationFrame(this.nodeScaleFrame);if(this.labelCreationFrame)window.cancelAnimationFrame(this.labelCreationFrame);if(this.modelRefreshTimer)window.clearTimeout(this.modelRefreshTimer);if(this.searchTimer)window.clearTimeout(this.searchTimer);if(this.searchResizeTimer!==undefined)window.clearTimeout(this.searchResizeTimer);this.searchResizeTimer=undefined;for(const timer of this.folderTapTimers.values())window.clearTimeout(timer);this.cancelHoverIntent();this.worker?.postMessage({type:"dispose",version:WORKER_PROTOCOL_VERSION});this.worker?.terminate(); this.overviewGlow?.destroy();this.overviewGlow=undefined;this.overviewLinks?.destroy();this.overviewLinks=undefined;this.pixi?.destroy(true);for(const texture of this.nodeTextures.values())texture.destroy(true);this.nodeTextures.clear();for(const texture of this.iconTextures.values())texture.destroy(true);this.iconTextures.clear();for(const band of this.glowFrames)for(const frame of band)frame.destroy();this.glowCoreTextures?.forEach(texture => texture.destroy(true));this.glowAtlas?.destroy(true); }

  private graphWindow(): Window { return this.owningWindow ?? window; }

  private bindOwningWindow(owner: Window): void {
    this.disposeWindowListeners?.();
    this.cancelNavigation?.();
    this.handlingSearchEscape = false;
    if (this.renderFrame) this.graphWindow().cancelAnimationFrame(this.renderFrame);
    this.renderFrame = 0;
    this.lastFrame = 0;
    if(this.owningWindow&&this.owningWindow!==owner)void loadGraphEmoji(owner.document).catch(() => {});
    this.owningWindow = owner;
    this.glowReducedMotion = owner.matchMedia?.("(prefers-reduced-motion: reduce)");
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
    owner.addEventListener("blur", () => { this.cancelNavigation?.(); this.handlingSearchEscape = false; this.releaseNode(undefined, true); this.cancelHoverIntent(); this.clearHover(); this.changed(); }, options);
    owner.document.addEventListener("visibilitychange", () => { this.syncPhysicsActivity(); this.queueViewportUpdate(); this.changed(); }, options);
    owner.addEventListener("keydown", event => this.handleGraphKey(event), { ...options, capture: true });
    owner.addEventListener("keyup", event => {
      if (event.key === "Escape" && this.handlingSearchEscape) {
        this.handlingSearchEscape = false;
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, { ...options, capture: true });
    owner.addEventListener("pointermove", event => {
      if (!this.dragged || this.dragState?.pointerId !== event.pointerId) return;
      this.dragButtons = event.buttons;
      if ((event.buttons & 1) === 0) this.releaseNode(event.pointerId,false,event.timeStamp);
      else if (!this.canvasHost?.contains(event.target as Node | null)) this.moveNodeDrag(event);
    }, options);
    owner.addEventListener("pointerup", event => { if (event.button === 0) this.releaseNode(event.pointerId,false,event.timeStamp); }, options);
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
    const model=buildGraphModel(this.app,this.plugin.settings,()=>void this.plugin.persistData());if(this.closed)return;this.model=model;this.nodeIndex=new Map(model.nodes.map(node=>[node.id,node]));this.startupMetrics.modelCompleteAt=performance.now();this.startupMetrics.finalNodeCount=model.nodes.length;await new Promise<void>(resolve=>window.requestAnimationFrame(()=>resolve()));if(this.closed||this.startupPhase!=="building")return;
    const pruned=prunePositionSnapshot(this.plugin.data.positions,Array.from(model.inventory!.keys()));if(Object.keys(pruned).length!==Object.keys(this.plugin.data.positions).length){this.plugin.data.positions=pruned;void this.plugin.persistData()}
    if(this.folderScope&&!this.app.vault.getFolderByPath(this.folderScope))this.folderScope="";this.applyScopeFlags();this.preparedInitialTopology=prepareWorkerTopology(this.model.nodes.filter(node=>node.visible),this.model.edges,new Set(),this.plugin.data.positions,Math.random,node=>this.nodeWorldRadius(node),false);
    await new Promise<void>(resolve=>window.requestAnimationFrame(()=>resolve()));if(this.closed||this.startupPhase!=="building")return;
    if(this.pendingModelRefresh){
      this.pendingModelRefresh=false;
      this.setStartupPhase("waiting");
      this.modelRefreshTimer=window.setTimeout(()=>this.waitForGraphMetadata(),250);
      return;
    }
    this.updateGraphCount();this.createPanels();
    this.prepareScene();if(this.closed||this.startupPhase!=="building")return;
    const initialBounds = radiusAwareBounds(this.preparedInitialTopology.nodes.map(node => ({
      x:node.x ?? 0,y:node.y ?? 0,radius:node.radius,
    })));
    this.fit(false,initialBounds);this.setStartupPhase("prepared");this.startupMetrics.firstNodeCount=0;this.startupMetrics.firstEdgeCount=0;this.startupMetrics.firstGroupLabelCount=0;this.startupMetrics.firstPaintReady=this.model.nodes.length===0;
    this.revealStartup();
  }

  private revealStartup():void{
    if(this.startupPhase!=="prepared")return;
    this.awaitingInitialCoordinates=(this.preparedInitialTopology?.nodes.length??0)>0;
    if(this.awaitingInitialCoordinates){this.scene.visible=false;this.focusWorld.visible=false}
    this.populateScene();this.renderFrameBody();this.pixi?.renderer.render(this.pixi.stage);
    this.startupMetrics.firstRevealAt=performance.now();this.startupMetrics.initialCameraScale=this.scale;this.setStartupPhase("settling");
    this.canvasHost?.removeClass("is-preparing");this.renderGraph();window.requestAnimationFrame(()=>{if(this.closed||this.startupPhase!=="settling")return;if(!this.awaitingInitialCoordinates)this.startupMetrics.firstPaintAt=performance.now();window.requestAnimationFrame(()=>{if(this.closed||this.startupPhase!=="settling")return;this.startupMetrics.workerStartedAt=performance.now();this.startActiveWorker(true,{heat:1,startup:true});if(this.search)void this.applySearch(this.search)})});
  }

  private revealInitialCoordinates():void {
    if(!this.awaitingInitialCoordinates)return;
    this.awaitingInitialCoordinates=false;
    this.scene.visible=true;
    this.focusWorld.visible=true;
    const metrics=this.startupMetrics;
    metrics.firstPaintAt=performance.now();
    const elapsed=(from:number|undefined,to:number|undefined)=>from===undefined||to===undefined?undefined:Math.round(to-from);
    this.plugin.logDiagnostic("startup-first-coordinates",{
      view:this.diagnosticInstance,nodes:metrics.finalNodeCount,
      paneToReadinessMs:elapsed(metrics.openedAt,metrics.readinessAt),
      modelMs:elapsed(metrics.readinessAt,metrics.modelCompleteAt),
      prepareMs:elapsed(metrics.modelCompleteAt,metrics.firstRevealAt),
      workerToCoordinatesMs:elapsed(metrics.workerStartedAt,metrics.firstPaintAt),
      totalMs:elapsed(metrics.openedAt,metrics.firstPaintAt),
    });
  }

  rebuild(rebuildModel = true, fitInitial = true,initialOpen=false): void {
    this.cancelHoverIntent();this.focusAnimation++;this.focusProgress=0;this.focusTarget=0;this.focusPinned=false;this.selectedFocusIds.clear();this.hovered=undefined;this.hideTooltip();this.scene.filters=[];
    this.physicsTicks = 0;
    this.coordinateResults.clear();
    this.labelLayoutTargets.clear();this.labelDirections.clear();this.labelMotion.clear();this.nextLabelAdjustmentAt=Infinity;
    if (rebuildModel){this.model = buildGraphModel(this.app, this.plugin.settings,()=>void this.plugin.persistData());this.nodeIndex=new Map(this.model.nodes.map(node=>[node.id,node]))}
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
    if(generation!==this.workerGeneration||this.startupPhase!=="settling")return;
    this.followLiveOverview();
    this.completeStartup(metrics);
  }

  private recordTerminalMetrics(reason:"warm"|"sleep"|"worker-error",metrics:Record<string,number>={}):void{this.startupMetrics.workerTerminal=reason;this.startupMetrics.physicsTicks=metrics.physicsTicks??this.physicsTicks;this.startupMetrics.cameraScaleDrift=this.startupMetrics.initialCameraScale?Math.abs(this.scale/this.startupMetrics.initialCameraScale-1):0}
  private completeStartup(metrics:Record<string,number>):void{const now=performance.now();this.recordTerminalMetrics("warm",metrics);this.setStartupPhase("complete");this.startupMetrics.presentationStableAt=now;if(!this.zoomTarget)this.recordStartupCameraStable(now);this.plugin.markLayoutCurrent();this.renderGraph();if(this.pendingModelRefresh){this.pendingModelRefresh=false;this.scheduleModelRefresh()}}
  private degradeStartup(reason:"worker-error",metrics:Record<string,number>={}):void{this.revealInitialCoordinates();const now=performance.now();this.recordTerminalMetrics(reason,metrics);this.setStartupPhase("degraded");this.startupMetrics.presentationStableAt=now;this.startupMetrics.cameraStableAt=now;this.startupMetrics.finalCameraResidual=this.startupCameraResidual();this.renderGraph();new Notice("Graph startup degraded after a physics worker error. The last cooled stored positions were preserved.");if(this.pendingModelRefresh){this.pendingModelRefresh=false;this.scheduleModelRefresh()}}

  private startActiveWorker(force=false,initial:{heat?:number;startup?:boolean;searching?:boolean;restore?:boolean;returning?:string[]}={}):void {
    this.physicsFrozen=false;
    const active=this.model.nodes.filter(node=>node.visible),ids=activeNodeIds(this.model.nodes);if(!force&&this.worker&&sameNodeIds(ids,this.workerNodeIds))return;
    const hadWorker=!!this.worker;
    const survivingIds=new Set(initial.restore ? [] : [...this.workerNodeIds].filter(id=>ids.has(id)));
    const seeds=this.searchOrigin
      ? Object.fromEntries(active.filter(node=>!survivingIds.has(node.id)&&this.searchOrigin?.has(node.id)).map(node=>[node.id,initial.restore?this.searchOrigin!.get(node.id)!:{x:node.x,y:node.y}]))
      : hadWorker ? {} : this.plugin.data.positions;
    const input=initial.restore?active.map(node=>({...node})):active;
    const topology=!hadWorker&&initial.startup&&this.preparedInitialTopology?this.preparedInitialTopology:prepareWorkerTopology(input,this.model.edges,survivingIds,seeds,Math.random,node=>this.collisionNodeRadius(node),false);
    const {nodes,edges}=topology;
    const arrivingIds = new Set(initial.returning);
    const arrivalViewport = arrivingIds.size ? this.cameraViewport() : undefined;
    const destinationBounds = arrivalViewport ? this.overviewBounds() : undefined;
    const arrivalCamera = arrivalViewport && destinationBounds ? this.fittedCamera(destinationBounds, arrivalViewport) : undefined;
    const familyCenters=arrivalCamera&&this.searchOrigin?searchFamilyCenters(active,this.searchOrigin):undefined;
    const familiesById=familyCenters?new Map(active.map(node=>[node.id,familyCenters.get(node.family)])):undefined;
    const arrivals = arrivalCamera && arrivalViewport ? nodes.filter(node => arrivingIds.has(node.id)).map((node, index) =>
      searchArrival(node.id,index,arrivalCamera,arrivalViewport,node.radius,familiesById?.get(node.id))) : undefined;
    if (arrivalCamera) {
      this.setOverviewTarget(arrivalCamera);
    }
    const overviewBounds = this.search ? undefined : destinationBounds ?? (initial.startup
      ? radiusAwareBounds(nodes.map(node => ({x:node.x ?? 0,y:node.y ?? 0,radius:node.radius})))
      : this.visibleBounds());
    const overviewScale = overviewBounds ? this.fittedCamera(overviewBounds).scale : undefined;
    this.pendingRespawn = new Set(arrivals?.map(node => node.id));
    this.preparedInitialTopology=undefined;this.workerNodeIds=ids;const revision=++this.workerGeneration;this.coordinateResults.clear();
    if(!this.worker){
      let worker:PhysicsWorker;try{worker=createPhysicsWorker()}catch(error){this.physicsFrozen=true;if(this.startupPhase==="settling")this.degradeStartup("worker-error");new Notice("Beautiful Graph physics could not be started.");this.plugin.logDiagnostic("worker-create-failure",{error:String(error)});return}this.worker=worker;this.startupMetrics.workerGenerations++;
      worker.onmessage=event=>{const message=event.data;if(message.version!==WORKER_PROTOCOL_VERSION)return;if(message.type==="failure"){this.failPhysicsWorker(worker,message.message);return}if(message.type==="ready"){this.runtimeDiagnostics.engine=message.engine;this.plugin.logDiagnostic(message.engine==="javascript"?"physics-engine-fallback":"physics-engine-selected",{engine:message.engine,revision:message.revision});return}if(message.revision!==this.workerGeneration)return;
        const progress=this.rendererProgress;
        progress.packets++;
        progress.lastPacketAt=performance.now();
        if(message.metrics.physicsSample)this.logWorkerPhysicsSample(message);
        if(this.physicsFrozen)return;this.runtimeDiagnostics={...this.runtimeDiagnostics,transport:message.transport,...message.metrics};this.recordMotionStatus(message);this.acceptCoordinateResult(message)};
      worker.onerror=event=>this.failPhysicsWorker(worker,`Physics worker failed: ${event.message||"embedded worker error"}`);worker.onmessageerror=()=>this.failPhysicsWorker(worker,"Physics worker returned an unreadable message.");
    }
    this.workerCollisionRadii=new Map(nodes.map(node=>[node.id,node.radius]));
    this.workerDegrees = new Map(nodes.map(node => [node.id, node.degree]));
    const message={type:hadWorker?"topology":"init",version:WORKER_PROTOCOL_VERSION,revision,nodes,edges,forces:this.plugin.settings.forces,overviewScale,...(arrivals?{arrivals}:{}),heat:initial.heat??(initial.startup||hadWorker?1:AUTOMATIC_WAKE_ALPHA),...(initial.startup?{coolingTicks:STARTUP_COOLING_TICKS}:hadWorker&&!initial.searching?{coolingTicks:TOPOLOGY_COOLING_TICKS,warmupTicks:TOPOLOGY_WARMUP_TICKS}:{})} as const;
    this.plugin.logDiagnostic("physics-request",{
      view:this.diagnosticInstance,revision:message.revision,
      phase:initial.startup?"startup":arrivals?.length?"search-return":initial.searching?"search":"topology",
      nodes:nodes.length,links:edges.length,arrivalCount:arrivals?.length??0,
      heat:message.heat,forces:this.plugin.settings.forces,
    });
    this.worker.postMessage(message);
    if (!hadWorker) {
      this.persistentMotionActive = false;
      this.sentDriftForce = undefined;
      this.sentDriftQuery = undefined;
      this.syncPersistentMotion();
    }
    this.physicsActive=this.physicsVisible();this.worker.postMessage({type:"activity",version:WORKER_PROTOCOL_VERSION,active:this.physicsActive});
    if(this.pendingModelRefresh&&this.startupPhase==="settling"){this.pendingModelRefresh=false;this.scheduleModelRefresh()}
  }

  updateForces(previous?: GraphForces): void {
    const forces=this.plugin.settings.forces;
    if(previous && previous.center===forces.center && previous.repel===forces.repel &&
      previous.link===forces.link && previous.distance===forces.distance && previous.aspect===forces.aspect){
      this.syncPersistentMotion();
      return;
    }
    this.scheduleFraming(true);if(this.physicsFrozen&&!this.worker)return;this.physicsFrozen=false;if(!this.worker){this.startActiveWorker(true,{heat:1});return}this.worker.postMessage({type:"forces",version:WORKER_PROTOCOL_VERSION,forces:this.plugin.settings.forces,heat:AUTOMATIC_WAKE_ALPHA}); }

  private buildScene(): void {
    this.prepareScene();
    for(const node of this.model.nodes)this.visibility.set(node.id,node.visible?1:0);
  }

  private prepareScene():void{
    this.nextLayerOrder=0;
    this.focusMembers=this.focusedNodeIds();
    for(const layer of [this.glowLayer,this.nodeLayer,this.leaderLayer,this.labelLayer,this.focusGlowLayer,this.focusNodeLayer,this.focusLeaderLayer,this.focusLabelLayer])layer.sortableChildren=true;
    if(this.labelCreationFrame)window.cancelAnimationFrame(this.labelCreationFrame);this.labelCreationFrame=0;this.pendingLabels.clear();
    for(const view of this.edgeViews.values())this.destroyEdgeView(view);this.edgeViews.clear();
    this.territoryLayer.removeChildren().forEach(child=>child.destroy({children:true}));this.lensShapes.clear();this.lensAnimating=false;this.lensStrength=0;this.lastTerritoryUpdate=0;this.lensGeometryDirty=true;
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

  private indexRenderedEdge(key:string,edge:GraphModel["edges"][number]):void {
    this.edgeIndex.set(key,edge);
    // The same endpoints may gain a reverse arrow or change relationship.
    const retained=this.edgeViews.get(key);
    if(retained)retained.edge=edge;
  }

  private rebuildAdjacency():void{
    this.adjacency.clear();this.edgeIndex.clear();this.incidentEdgeKeys.clear();this.pendingEdgeViews.clear();
    for (const edge of this.model.edges) {
      const key=this.edgeKey(edge.source,edge.target);
      this.indexRenderedEdge(key,edge);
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
      // An omitted argument means a full topology scan, never needed for an isolate.
      const incident=this.incidentEdgeKeys.get(node.id);
      if(incident)this.admitEdgeViews(incident);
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
      const source=this.views.get(edge.source),target=this.views.get(edge.target);
      if(!source||!target)continue;
      const line=new Sprite(Texture.WHITE),focus=new Sprite(Texture.WHITE),arrow=new Graphics();
      for(const sprite of [line,focus]){sprite.anchor.set(0,.5);sprite.eventMode="none"}
      arrow.eventMode="none";
      this.links.addChild(line,arrow);this.focusLinks.addChild(focus);
      this.edgeViews.set(key,{edge,source,target,line,focus,arrow});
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

  private placeLinkSprite(sprite:Sprite,from:GraphNode,to:GraphNode,width:number,color:number,alpha:number):void{
    const dx=to.x-from.x,dy=to.y-from.y;
    const retained=sprite as Sprite&{graphDx?:number;graphDy?:number;graphWidth?:number};
    sprite.position.set(from.x,from.y);
    // Pan and focus change transforms on the parent or opacity, not edge vectors.
    if(retained.graphDx!==dx||retained.graphDy!==dy){
      retained.graphDx=dx;retained.graphDy=dy;
      sprite.rotation=Math.atan2(dy,dx);
      sprite.width=Math.hypot(dx,dy);
    }
    if(retained.graphWidth!==width){retained.graphWidth=width;sprite.height=width}
    if(sprite.tint!==color)sprite.tint=color;sprite.alpha=alpha;
  }

  private createNodeView(node: GraphNode): void {
    const glow=new Sprite(this.glowFrames[0]?.[0]);glow.anchor.set(.5);glow.eventMode="none";
    let orientation = 0;
    for (let index = 0; index < node.id.length; index++) orientation = (Math.imul(31, orientation) + node.id.charCodeAt(index)) >>> 0;
    const glowPhase = orientation / 0x100000000 * Math.PI * 2;
    glow.rotation = glowPhase;
    const glowCore = new Sprite(this.glowCoreTextures?.[0]);
    glowCore.anchor.set(.5);
    glowCore.eventMode = "none";
    const order=this.nextLayerOrder;
    this.nextLayerOrder+=2;
    const crisp=this.focusMembers.has(node.id);
    glow.zIndex=order;
    glowCore.zIndex=order+1;
    (crisp?this.focusGlowLayer:this.glowLayer).addChild(glow, glowCore);
    const surface=new Sprite(this.getNodeTexture(node.color));surface.anchor.set(.5);surface.eventMode="static";surface.cursor="pointer";surface.hitArea={contains:(x:number,y:number)=>textureCircleContains(x,y,surface.texture.width,surface.texture.height)};
    surface.on("pointerover", (e) => {if(!this.isPointerOccluded(e.clientX,e.clientY))this.setHover(node)});
    surface.on("pointerout", () => {if(!shouldClearHoverOnPointerOut(this.dragged?.id))return;this.cancelHoverIntent(node);this.clearHover()});
    const press = (event: { button: number; pointerId: number; clientX: number; clientY: number; ctrlKey: boolean; shiftKey: boolean }) => {
      if (this.isPointerOccluded(event.clientX, event.clientY)) return;
      this.pressedNode = { pointerId: event.pointerId, node };
      if (event.button === 0 && !event.ctrlKey)
        this.beginNodeDrag(node, event.pointerId, event.clientX, event.clientY, event.shiftKey);
    };
    surface.on("pointerdown", press);
    surface.on("rightdown", press);
    surface.zIndex=order;
    (crisp?this.focusNodeLayer:this.nodeLayer).addChild(surface);
    this.views.set(node.id,{node,surface,glow,glowCore,glowPhase});
    if(this.hasPermanentLabel(node))this.ensureLabel(node);
  }

  private iconTexture(glyph:string):Texture {
    if(!glyph)return Texture.EMPTY;
    const cached=this.iconTextures.get(glyph);
    if(cached)return cached;
    const resource=drawIconCanvas(this.contentEl.ownerDocument,glyph,this.iconShadowIntensity??DEFAULT_DISPLAY.labelShadowIntensity);
    const texture=new Texture({source:new CanvasSource({
      resource,resolution:ICON_TEXTURE_RESOLUTION,autoGenerateMipmaps:true,scaleMode:"linear",mipmapFilter:"linear",
    })});
    this.iconTextures.set(glyph,texture);
    return texture;
  }

  private ensureIcon(view:NodeView):Sprite|undefined {
    if(view.icon||!view.node.icon)return view.icon;
    const icon=new Sprite(this.iconTexture(view.node.icon));
    icon.anchor.set(.5);
    icon.eventMode="none";
    icon.roundPixels=false;
    icon.zIndex=view.surface.zIndex+1;
    (this.focusMembers?.has(view.node.id)?this.focusNodeLayer:this.nodeLayer).addChild(icon);
    view.icon=icon;
    return icon;
  }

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
      .stroke({color:0xffffff,alpha:.58,width:LABEL_PILL_STROKE_WIDTH})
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
    label.visible=labelBg.visible=leader.visible=false;
    const crisp=this.focusMembers?.has(node.id);
    labelBg.zIndex=leader.zIndex=view.surface.zIndex;
    label.zIndex=labelBg.zIndex+1;
    (crisp?this.focusLabelLayer:this.labelLayer).addChild(labelBg,label);
    (crisp?this.focusLeaderLayer:this.leaderLayer).addChild(leader);
    Object.assign(view,{label,labelBg,leader,labelReveal:0,labelRevealTarget:0});
    this.drawLabelBackground(view);
    this.labelLayoutDirty=true;
  }
  private hasPermanentLabel(node: GraphNode): boolean {
    return node.alwaysLabel || this.pinnedLabelPaths.has(node.path);
  }

  refreshPinnedLabels(): void {
    this.pinnedLabelPaths = new Set(this.plugin.settings.pinnedLabelPaths);
    for (const { node } of this.views.values()) {
      if (this.hasPermanentLabel(node)) this.ensureLabel(node);
    }
    this.labelLayoutDirty = true;
    this.changed(PresentationDirty.Labels);
  }

  private labelThresholdOpacity(view:NodeView,radius:number,context:boolean,lens:number,focused:boolean):number {
    if (this.startupPhase==="waiting" || this.startupPhase==="building") return 0;
    if (focused || this.hasPermanentLabel(view.node)) return 1;
    if (context || lens<.2) return 0;
    const threshold=this.plugin.settings.display.labelThreshold??DEFAULT_DISPLAY.labelThreshold;
    const previous=view.labelThresholdValue===threshold?view.labelThresholdPass:undefined;
    view.labelThresholdValue=threshold;
    view.labelThresholdPass=labelPassesThreshold(2*paintedNodeRadius(radius)*this.scale,threshold,previous);
    return view.labelThresholdPass||this.searchFallbackLabel===view.node.id?1:0;
  }

  private updateSearchFallbackLabel(viewport:WorldViewport):void {
    const previous=this.searchFallbackLabel;
    this.searchFallbackLabel=undefined;
    if(this.search&&this.usesSearchLabels()&&this.searchSizeAnchor){
      const threshold=this.plugin.settings.display.labelThreshold??DEFAULT_DISPLAY.labelThreshold;
      let anchorVisible=false,hasReadableLabel=false;
      for(const id of this.searchMatches){
        const node=this.nodeIndex.get(id);
        if(!node?.visible||this.lensAlpha(id)<.2)continue;
        const radius=this.nodeWorldRadius(node);
        if(!circleIntersectsViewport(node.x,node.y,radius,viewport))continue;
        anchorVisible ||= id===this.searchSizeAnchor;
        const view=this.views.get(id);
        if(this.hasPermanentLabel(node)||this.isFocusRoot(id)||labelPassesThreshold(2*paintedNodeRadius(radius)*this.scale,
          threshold,view?.labelThresholdValue===threshold?view.labelThresholdPass:undefined)){
          hasReadableLabel=true;
          break;
        }
      }
      if(anchorVisible&&!hasReadableLabel)this.searchFallbackLabel=this.searchSizeAnchor;
    }
    if(this.searchFallbackLabel!==previous)this.labelLayoutDirty=true;
  }

  private labelCreationEligible(node:GraphNode,viewport?:WorldViewport):boolean {
    const view=this.views.get(node.id);
    if(!view||view.label||(this.visibility.get(node.id)??0)<=.01)return false;
    const radius=view.renderedRadius??this.nodeWorldRadius(node);
    const context=this.presentedRole(node.id)==="context",lens=this.lensAlpha(node.id);
    if(this.labelThresholdOpacity(view,radius,context,lens,this.isFocusRoot(node.id))<=.001)return false;
    return circleIntersectsViewport(node.x,node.y,radius,viewport??worldViewport(this.contentEl.clientWidth,this.contentEl.clientHeight,this.scale,this.offset,180));
  }
  private usesSearchLabels():boolean {
    return !this.searchPreview && this.searchMatches.size>0 && this.searchMatches.size<=120
      && (this.resultDensity>.12 || this.searchMatches.size===1);
  }

  private searchLabelPriority(node:GraphNode):boolean {
    return this.usesSearchLabels() && this.searchRoles.get(node.id)==="match" &&
      (this.searchMatches.size===1 || node.id===this.searchSizeAnchor || this.presentedHub(node) || this.hasPermanentLabel(node));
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

  private labelGeometry(view:NodeView,envelope:LabelEnvelope,size:number,reveal=view.labelReveal??1){
    const pill=scaledLabelPill(this.getLabelMetrics(view),size,reveal,envelope),node=view.node;
    return {pill,sx:this.offset.x+node.x*this.scale,sy:this.offset.y+node.y*this.scale,radius:this.displayRadius(node)*this.scale};
  }

  private getNodeTexture(color:string):Texture {const cached=this.nodeTextures.get(color);if(cached)return cached;const canvas=document.createElement("canvas");canvas.width=canvas.height=NODE_ART_SIZE;const ctx=canvas.getContext("2d")!,rgb=/^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color),r=rgb?Number.parseInt(rgb[1]!,16):138,g=rgb?Number.parseInt(rgb[2]!,16):148,b=rgb?Number.parseInt(rgb[3]!,16):166;ctx.save();ctx.beginPath();ctx.arc(128,128,NODE_ART_RADIUS,0,Math.PI*2);ctx.clip();ctx.fillStyle=`rgb(${r},${g},${b})`;ctx.fillRect(0,0,256,256);const wash=ctx.createLinearGradient(0,8,0,248);wash.addColorStop(0,"rgba(255,255,255,.42)");wash.addColorStop(.42,"rgba(255,255,255,.08)");wash.addColorStop(.7,"rgba(0,0,0,.04)");wash.addColorStop(1,"rgba(0,0,0,.28)");ctx.fillStyle=wash;ctx.fillRect(0,0,256,256);const sheen=ctx.createRadialGradient(78,61,3,82,66,92);sheen.addColorStop(0,"rgba(255,255,255,.72)");sheen.addColorStop(.2,"rgba(255,255,255,.38)");sheen.addColorStop(1,"rgba(255,255,255,0)");ctx.fillStyle=sheen;ctx.fillRect(0,0,190,170);ctx.restore();const texture=new Texture({source:new CanvasSource({resource:canvas,autoGenerateMipmaps:true,scaleMode:"linear",mipmapFilter:"linear"})});this.nodeTextures.set(color,texture);return texture}

  private createGlowTextures(): void {
    const canvas = this.contentEl.ownerDocument.createElement("canvas");
    canvas.width = GLOW_FRAME_SIZE * GLOW_EDGE_STEPS;
    canvas.height = GLOW_FRAME_SIZE * GLOW_NOISE_LEVELS;
    const ctx = canvas.getContext("2d")!;
    paintGlowAtlas(ctx);
    this.glowAtlas = Texture.from(canvas);
    this.glowFrames = Array.from({ length: GLOW_NOISE_LEVELS }, (_, row) =>
      Array.from({ length: GLOW_EDGE_STEPS }, (_, index) => new Texture({
        source: this.glowAtlas!.source,
        frame: new Rectangle(index * GLOW_FRAME_SIZE, row * GLOW_FRAME_SIZE, GLOW_FRAME_SIZE, GLOW_FRAME_SIZE),
      })));
    const coreTexture = (selected: boolean): Texture => {
      const core = this.contentEl.ownerDocument.createElement("canvas");
      core.width = core.height = GLOW_CORE_SIZE;
      paintGlowCore(core.getContext("2d")!, selected);
      return new Texture({ source: new CanvasSource({
        resource: core, autoGenerateMipmaps: true, scaleMode: "linear", mipmapFilter: "linear",
      }) });
    };
    this.glowCoreTextures = [coreTexture(false), coreTexture(true)];
  }

  private physicsVisible():boolean{return !this.closed&&!this.contentEl.ownerDocument.hidden&&this.contentEl.isShown()}
  private syncPhysicsActivity():void{const active=this.physicsVisible();if(active!==this.physicsActive){this.physicsActive=active;this.worker?.postMessage({type:"activity",version:WORKER_PROTOCOL_VERSION,active})}}
  private changed(dirty=PresentationDirty.All):void {this.presentationInvalidation.mark(dirty);this.renderIdle.changed();if(!this.renderFrame&&this.physicsVisible())this.renderFrame=this.graphWindow().requestAnimationFrame(now=>this.renderOnDemand(now))}
  private changedFor(event:RetainedGraphEvent,context:GraphEventContext={}):void{this.changed(graphEventContract(event,context).dirty)}
  private queueRender(): void {this.changed(PresentationDirty.Coordinates|PresentationDirty.Nodes|PresentationDirty.Links|PresentationDirty.Labels|PresentationDirty.Lens)}
  private logWorkerPhysicsSample(message:WorkerCoordinateMessage):void {
    const sample=message.metrics.physicsSample;
    if(!sample)return;
    const ids=message.ids??this.sharedCoordinateIds;
    const nodeAt=(index:number)=>this.nodeIndex.get(ids[index]??"");
    const px=(value:number)=>Math.round(value*this.scale*100)/100;
    this.watchedContacts=sample.contact?.hotContacts?.flatMap(({a,b})=>{
      const left=ids[a],right=ids[b];
      return left&&right?[{a:left,b:right,revision:message.revision}]:[];
    })??[];
    const contact=sample.contact&&{
      ...sample.contact,
      hotContacts:sample.contact.hotContacts?.map(pair=>{
        const a=nodeAt(pair.a),b=nodeAt(pair.b);
        const relationship=a&&b?(this.edgeIndex.get(this.edgeKey(a.id,b.id))??this.edgeIndex.get(this.edgeKey(b.id,a.id)))?.relationship:undefined;
        return {
          screenX:Math.round(pair.x*this.scale+this.offset.x),screenY:Math.round(pair.y*this.scale+this.offset.y),
          colors:[a?.color,b?.color],diametersPx:[px(pair.radiusA*2),px(pair.radiusB*2)],relationship,
          corrections:pair.corrections,correctionPx:px(pair.correction),
          bodyOverlapBeforePx:px(pair.before),bodyOverlapAfterPx:px(pair.after),
        };
      }),
    };
    const trackedMotion=sample.trackedMotion?.map(track=>{
      const node=nodeAt(track.index);
      return {
        color:node?.color,diameterPx:node?px(this.displayRadius(node)*2):undefined,
        screenX:node?Math.round(node.x*this.scale+this.offset.x):undefined,
        screenY:node?Math.round(node.y*this.scale+this.offset.y):undefined,
        steps:track.steps,reversals:track.reversals,peakStepPx:px(track.peakStep),
      };
    });
    this.plugin.logDiagnostic("physics-sample",{
      view:this.diagnosticInstance,revision:message.revision,transport:message.transport,alpha:message.alpha,
      nodes:message.metrics.nodes,links:message.metrics.links,settled:message.settled,frozen:this.physicsFrozen,
      ...sample,contact,trackedMotion,
    });
  }

  private inspectPaintedContacts():void {
    const progress=this.rendererProgress;
    if(!progress)return;
    for(const pair of this.watchedContacts){
      if(pair.revision!==this.workerGeneration)continue;
      const a=this.views.get(pair.a),b=this.views.get(pair.b);
      if(!a?.surface.visible||!b?.surface.visible)continue;
      const ar=this.displayRadius(a.node),br=this.displayRadius(b.node);
      const gapPx=(Math.hypot(a.node.x-b.node.x,a.node.y-b.node.y)-ar-br)*this.scale;
      progress.paintedPairChecks++;
      if(gapPx<-.05)progress.paintedOverlapChecks++;
      if(gapPx<(progress.nearestPaintedContact?.gapPx??Infinity)){
        progress.nearestPaintedContact={
          gapPx,colors:[a.node.color,b.node.color],diametersPx:[2*ar*this.scale,2*br*this.scale],
          screenX:Math.round((a.node.x+b.node.x)*this.scale/2+this.offset.x),
          screenY:Math.round((a.node.y+b.node.y)*this.scale/2+this.offset.y),
        };
      }
    }
  }

  private logRendererProgress():void {
    if(this.closed||!this.physicsVisible())return;
    const now=performance.now(),progress=this.rendererProgress;
    const busy=this.startupPhase==="settling"||!!this.pendingRespawn?.size||!!this.dragged||this.physicsSettling;
    if(!busy&&progress.reportedAt!==undefined&&now-progress.reportedAt<6000)return;
    let visibleNodes=0;
    for(const value of this.visibility.values())if(value>.01)visibleNodes++;
    this.plugin.logDiagnostic("renderer-sample",{
      view:this.diagnosticInstance,revision:this.workerGeneration,phase:this.startupPhase,
      windowMs:progress.reportedAt===undefined?undefined:Math.round(now-progress.reportedAt),
      packets:progress.packets,accepted:progress.accepted,applied:progress.applied,positionUpdates:progress.positionUpdates,sharedReadMisses:progress.missed,draws:progress.draws,
      lastPacketAgeMs:progress.lastPacketAt===undefined?undefined:Math.round(now-progress.lastPacketAt),
      lastAppliedAgeMs:progress.lastApplyAt===undefined?undefined:Math.round(now-progress.lastApplyAt),
      longestFrameMs:Math.round(progress.longestFrameMs),longestRenderMs:Math.round(progress.longestRenderMs),slowFrames:progress.slowFrames,
      longestPopulateMs:Math.round(progress.longestPopulateMs),longestUpdateMs:Math.round(progress.longestUpdateMs),
      longestSubmitMs:Math.round(progress.longestSubmitMs),longestAmbienceMs:this.ambientDust?.takePeakFrameMs(),visibleNodes,pendingVisibleArrivals:this.pendingRespawn?.size??0,
      workerRunning:!!this.worker,search:!!this.search,dragging:!!this.dragged,frozen:this.physicsFrozen,
      zoom:this.scale,maximumTravelPx:this.projectedMotion,
      paintedPairChecks:progress.paintedPairChecks,paintedOverlapChecks:progress.paintedOverlapChecks,
      nearestPaintedContact:progress.nearestPaintedContact,
    });
    progress.reportedAt=now;
    progress.packets=progress.accepted=progress.applied=progress.positionUpdates=progress.missed=progress.draws=progress.longestFrameMs=progress.longestRenderMs=0;
    progress.paintedPairChecks=progress.paintedOverlapChecks=0;
    progress.slowFrames=progress.longestPopulateMs=progress.longestUpdateMs=progress.longestSubmitMs=0;
    progress.nearestPaintedContact=undefined;
  }

  private recordMotionStatus(message: WorkerCoordinateMessage): void {
    const active = message.metrics.windActive;
    if (!message.settled || active === undefined || active === this.reportedWindActive) return;
    this.reportedWindActive = active;
    this.plugin.logDiagnostic("persistent-motion-state", {
      active,
      enabled: this.persistentMotionActive,
      nodes: message.metrics.nodes,
      transport: message.transport,
    });
  }

  private contactRadii = new Map<string,number>();
  private pendingContactRadii?: {revision:number;radii:Map<string,number>};

  private coordinateOrder?: {
    revision:number;
    index:Map<string,GraphNode>;
    ids:readonly string[];
    nodes:(GraphNode|undefined)[];
  };

  private orderedCoordinateNodes(ids:readonly string[]):readonly (GraphNode|undefined)[] {
    const cached=this.coordinateOrder;
    // Reconciliation replaces the index even when every path survives. Shared
    // publications retain the order array, while transfers clone it per tick.
    if(cached&&cached.index===this.nodeIndex&&cached.revision===this.workerGeneration&&
       (cached.ids===ids||(cached.ids.length===ids.length&&ids.every((id,i)=>id===cached.ids[i])))){
      return cached.nodes;
    }
    const nodes=ids.map(id=>this.nodeIndex.get(id));
    this.coordinateOrder={revision:this.workerGeneration,index:this.nodeIndex,ids,nodes};
    return nodes;
  }

  private acceptCoordinateResult(message:WorkerCoordinateMessage):void {
    if(message.transport==="shared"){
      if(message.buffer)this.sharedCoordinateBuffer=message.buffer;
      if(message.ids){this.sharedCoordinateIds=message.ids;this.sharedCoordinateRevision=message.revision}
    }
    const ids=message.transport==="shared"?this.sharedCoordinateIds:message.ids;
    if(message.radii&&ids.length===message.radii.length){
      this.pendingContactRadii={revision:message.revision,radii:new Map(ids.map((id,i)=>[id,message.radii![i]!]))};
    }
    this.coordinateResults.push(message);
    if(this.rendererProgress)this.rendererProgress.accepted++;
    this.changed(PresentationDirty.None);
  }
  private consumeCoordinateResult():boolean{
    const message=this.coordinateResults.take();if(!message||message.revision!==this.workerGeneration||this.physicsFrozen)return false;
    let ids:string[],coords:Float32Array;
    if(message.transport==="transfer"){ids=message.ids;coords=message.coords}
    else{if(!this.sharedCoordinateBuffer||this.sharedCoordinateRevision!==message.revision||this.sharedCoordinateIds.length!==message.count)return false;if(this.sharedCoordinateScratch.length!==message.count*2)this.sharedCoordinateScratch=new Float32Array(message.count*2);if(!readSharedCoordinates({buffer:this.sharedCoordinateBuffer,publication:message.publication,count:message.count},this.sharedCoordinateScratch)){if(this.rendererProgress)this.rendererProgress.missed++;return false;}ids=this.sharedCoordinateIds;coords=this.sharedCoordinateScratch}
    const radiusUpdate=this.pendingContactRadii?.revision===message.revision?this.pendingContactRadii:undefined;
    if(radiusUpdate){
      this.contactRadii=radiusUpdate.radii;
      this.pendingContactRadii=undefined;
    }
    const ordered=this.orderedCoordinateNodes(ids);
    let coordinatesChanged=!!radiusUpdate||this.awaitingInitialCoordinates,motion=0;
    const subpixel=.07/Math.max(MIN_GRAPH_SCALE,this.scale);
    const valid=(x:number|undefined,y:number|undefined)=>x!==undefined&&y!==undefined&&
      Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=500000&&Math.abs(y)<=500000;
    for(let index=0;index<ids.length;index++){
      const id=ids[index]!,node=ordered[index],x=coords[index*2],y=coords[index*2+1];
      if(!node||!valid(x,y))continue;
      if(this.pendingRespawn?.has(id)||((this.visibility.get(id)??0)>.01&&
        Math.max(Math.abs(node.x-x!),Math.abs(node.y-y!))>=subpixel)){coordinatesChanged=true;break}
    }
    // Present a coherent snapshot; keeping individual old positions introduces
    // false contacts even when the simulation separated the pair.
    const arrivalTime=this.pendingRespawn?.size?performance.now():undefined;
    if(coordinatesChanged)for(let index=0;index<ids.length;index++){
      const id=ids[index]!,node=ordered[index],x=coords[index*2],y=coords[index*2+1];
      if(!node||!valid(x,y))continue;
      if(this.pendingRespawn?.delete(id)&&node.visible){
        this.visibility.set(id,1);
        if(!this.search&&arrivalTime!==undefined)this.returningLinkFades.set(id,arrivalTime);
      }
      if((this.visibility.get(id)??0)>.01)motion=Math.max(motion,Math.abs(node.x-x!),Math.abs(node.y-y!));
      node.x=x!;node.y=y!;
    }
    this.revealInitialCoordinates();
    if(this.rendererProgress){
      this.rendererProgress.applied++;
      if(coordinatesChanged)this.rendererProgress.positionUpdates++;
      this.rendererProgress.lastApplyAt=performance.now();
    }
    this.projectedMotion=motion*this.scale;
    if(coordinatesChanged){this.labelLayoutDirty=true;if(this.hasDisplayedLenses())this.lensGeometryDirty=true}
    const wasSettling=this.physicsSettling;this.physicsSettling=message.type!=="sleep"&&!message.settled;
    if(message.type==="coordinates")this.physicsTicks++;
    if((message.settled||message.type==="sleep")&&(wasSettling||this.startupPhase==="settling")){
      this.lastLabelLayout=0;if(this.hasDisplayedLenses()){this.lensGeometryDirty=true;this.presentationInvalidation.mark(PresentationDirty.Lens)}
      if(!this.search){this.plugin.markLayoutCurrent();this.saveCooledPositions(ids,coords)}
      if(this.startupPhase==="settling"){this.startupMetrics.workerTerminalAt=performance.now();this.finishInitialLayout(message.revision,{physicsTicks:this.physicsTicks})}

    }
    if ((message.settled || message.type==="sleep") && this.searchReturnFitRevision===message.revision && !this.pendingRespawn?.size) {
      this.searchReturnFitRevision=undefined;
      this.searchOverviewOrigin=undefined;
      this.followLiveOverview();
    }
    return coordinatesChanged;
  }
  private renderOnDemand(now:number):void {
    this.renderFrame=0;
    if(this.startupPhase==="waiting"||this.startupPhase==="building"||!this.physicsVisible()||!this.renderIdle.nextFrame())return;
    const started=performance.now();
    const frameDelta=this.lastFrame?now-this.lastFrame:16.67;
    const deltaMS=Math.min(50,Math.max(1,frameDelta));
    this.lastFrame=now;
    this.renderedDelta=deltaMS;
    const progress=this.rendererProgress;
    if(progress){
      progress.longestFrameMs=Math.max(progress.longestFrameMs,frameDelta);
      if(frameDelta>32)progress.slowFrames++;
    }
    const frameGap=this.startupLastFrame===undefined?0:now-this.startupLastFrame;
    if(this.startupPhase==="settling"){this.startupMetrics.maxFrameGap=Math.max(this.startupMetrics.maxFrameGap??0,frameGap);this.startupLastFrame=now}
    if(this.consumeCoordinateResult())this.presentationInvalidation.mark(PresentationDirty.Coordinates);
    if(this.awaitingInitialCoordinates)return;
    this.applyPendingViewport();
    if(this.syncRasterOnPaint){this.syncRasterOnPaint=false;this.syncRendererViewport()}
    const animationTime=performance.now();
    if (this.panTransformPending) {
      this.panTransformPending = false;
      this.applyCameraTransform(true, false);
    }
    this.advanceCamera(animationTime,deltaMS);
    if(this.advanceNodeVisibility(animationTime)){
      this.presentationInvalidation.mark(PresentationDirty.Nodes|PresentationDirty.Links|PresentationDirty.Labels);
      this.renderIdle.changed();
    }
    if(this.advanceReturningLinkFades(animationTime)){
      this.presentationInvalidation.mark(PresentationDirty.Links);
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
    if(this.lensAnimating)this.presentationInvalidation.mark(PresentationDirty.Lens);
    const populateAt=performance.now();
    const dirty=this.presentationInvalidation.take(),before=this.views.size,beforeEdges=this.edgeViews.size,moreNodes=this.populateScene();
    const populatedAt=performance.now();
    if(progress)progress.longestPopulateMs=Math.max(progress.longestPopulateMs,populatedAt-populateAt);
    const graphDirty=dirty&~PresentationDirty.Panels;
    const graphChanged=graphDirty!==0||this.views.size!==before||this.edgeViews.size!==beforeEdges;
    if(graphChanged){
      const populated=this.views.size!==before||this.edgeViews.size!==beforeEdges;
      const passes=populated?PresentationDirty.All:graphDirty;
      this.renderFrameBody(passes);
      if(passes&(PresentationDirty.Nodes|PresentationDirty.Camera|PresentationDirty.Coordinates|PresentationDirty.Lens))this.inspectPaintedContacts();
    }
    const twinkled = this.advanceGlowTwinkle(animationTime);
    if(graphChanged||twinkled||(dirty&PresentationDirty.Panels)!==0||rerasterized?.length){
      const submitAt=performance.now();
      this.pixi?.renderer.render(this.pixi.stage);
      if(progress){
        progress.draws++;
        progress.longestUpdateMs=Math.max(progress.longestUpdateMs,submitAt-populatedAt);
        progress.longestSubmitMs=Math.max(progress.longestSubmitMs,performance.now()-submitAt);
      }
    }
    if(this.rendererProgress)this.rendererProgress.longestRenderMs=Math.max(this.rendererProgress.longestRenderMs,performance.now()-started);
    if(moreNodes||this.textRasterPending.length||this.lensAnimating)this.renderIdle.changed();
    if(!this.renderFrame)this.renderFrame=this.graphWindow().requestAnimationFrame(next=>this.renderOnDemand(next));
  }

  private advanceGlowTwinkle(now: number): boolean {
    if (this.dragState?.moved || now - this.lastGlowTwinkle < 75 || this.glowReducedMotion?.matches) return false;
    this.lastGlowTwinkle = now;
    let changed=this.batchingGlow&&this.overviewGlow?this.overviewGlow.twinkle(now):false;
    const targets=this.batchingGlow?this.focusMembers:this.views.keys();
    for(const id of targets){
      const view=this.views.get(id);
      if(!view)continue;
      if (view.glowPhase === undefined || !view.glowTwinkles || !view.glow.visible) continue;
      view.glow.rotation = view.glowPhase + .23 * Math.sin(now * .00135 + view.glowPhase);
      changed = true;
    }
    return changed;
  }

  private renderGraph(): void {this.changed()}

  private renderFrameBody(dirty=PresentationDirty.All): void {
    this.world.position.set(this.offset.x, this.offset.y); this.world.scale.set(this.scale);
    this.focusWorld.position.set(this.offset.x,this.offset.y);this.focusWorld.scale.set(this.scale);
    this.tetherWorld.position.set(this.offset.x,this.offset.y);this.tetherWorld.scale.set(this.scale);this.labelWorld.position.set(this.offset.x,this.offset.y);this.labelWorld.scale.set(this.scale);
    this.focusBlur.strength=this.focusProgress*1.4;const blur=this.focusProgress>.01&&!this.dragged;
    if(!!this.scene.filters?.length!==blur)this.scene.filters=blur?[this.focusBlur]:[];
    if(this.pixi)this.scene.filterArea=this.pixi.screen;
    const now=performance.now();
    this.iconCreationsRemaining=6;
    const shadow=normalizeLabelSetting("labelShadowIntensity",this.plugin.settings.display.labelShadowIntensity);
    if(shadow!==this.iconShadowIntensity){
      this.iconShadowIntensity=shadow;
      for(const [glyph,texture] of this.iconTextures){
        drawIconCanvas(this.contentEl.ownerDocument,glyph,shadow,texture.source.resource as HTMLCanvasElement);
        texture.source.update();
      }
    }
    if((dirty&(PresentationDirty.Lens|PresentationDirty.Coordinates|PresentationDirty.Camera))&&(this.lensGeometryDirty||this.lensAnimating)){
      if(!this.hasDisplayedLenses()&&!this.lensShapes.size)this.lensGeometryDirty=false;
      else if(this.lastTerritoryUpdate===0||now-this.lastTerritoryUpdate>=(this.lensAnimating?32:100))this.updateFolderLens(now);
      else if(this.lensGeometryDirty){this.presentationInvalidation.mark(PresentationDirty.Lens);this.renderIdle.changed()}
    }
    const viewportWidth=this.contentEl.clientWidth,viewportHeight=this.contentEl.clientHeight,focusRoots=this.activeFocusRoots(),focusedNodes=this.focusedNodeIds(focusRoots),hasFocus=focusRoots.size>0,linkViewport=worldViewport(viewportWidth,viewportHeight,this.scale,this.offset,24),circleViewport=worldViewport(viewportWidth,viewportHeight,this.scale,this.offset,12),labelViewport=worldViewport(viewportWidth,viewportHeight,this.scale,this.offset,180);
    this.updateSearchFallbackLabel(labelViewport);
    const shared=PresentationDirty.Camera|PresentationDirty.Coordinates|PresentationDirty.Focus|PresentationDirty.Lens;
    if(dirty&(shared|PresentationDirty.Nodes)){
      // Only the full overview has a shared mapping from base to requested radius.
      // Fresh per pass so viewport, sizing and settings changes take effect immediately.
      const radii=!this.search&&!this.searchConnectionSizes&&!this.fadingRoles?.size&&!this.searchRoles.size?new Map<number,number>():undefined;
      if(!this.overviewGlow&&this.views.size>1000&&this.glowAtlas&&this.glowCoreTextures&&this.overviewLinks){
        this.overviewGlow=new OverviewGlow(this.glowAtlas,this.glowCoreTextures[0]);
        this.world.addChildAt(this.overviewGlow.mesh,this.world.getChildIndex(this.glowLayer));
      }
      if(this.overviewGlow){
        this.batchingGlow=this.views.size>1000&&!this.search&&!this.lensStrength;
        this.glowLayer.visible=!this.batchingGlow;
        if(this.batchingGlow)this.overviewGlow.begin(this.views.size);
        else this.overviewGlow.mesh.visible=false;
      }
      this.plainOverview=!!radii&&this.batchingGlow&&!hasFocus&&!this.focusProgress&&!this.focusPinned&&!this.visibilityTransitions.size;
      for (const view of this.views.values()) this.updateNodeView(view,!hasFocus||focusedNodes.has(view.node.id),circleViewport,labelViewport,radii);
      if(this.batchingGlow)this.overviewGlow?.finish();
    }else if(dirty&PresentationDirty.Labels){
      for(const view of this.views.values()){
        if((this.visibility.get(view.node.id)??0)<=.01)continue;
        if(view.label)this.updateLabelPresentation(view,!hasFocus||focusedNodes.has(view.node.id),labelViewport,view.renderedRadius);
        else if(this.labelCreationEligible(view.node,labelViewport))this.scheduleLabelCreation(view.node);
      }
    }
    this.snapRadiiOnPaint=false;
    const display=this.plugin.settings.display,width=display.linkThickness/this.scale;
    const returning=!!this.returningLinkFades?.size;
    if(dirty&(shared|PresentationDirty.Links)){
      const batch=this.overviewLinks;
      const useBatch=batch&&this.edgeViews.size>=1000&&!display.arrows
        &&!this.search&&!returning&&!this.lensStrength&&!this.visibilityTransitions.size&&!this.fadingRoles.size
        &&!this.searchRoles.size;
      if(batch){
        this.links.visible=this.focusLinks.visible=!useBatch;
        if(useBatch)batch.begin(hasFocus,this.focusProgress);
        else batch.hide();
      }
      if(useBatch){
        // The GPU clips straight lines. Keep per-edge fades on the sprite path.
        for(const {edge,source,target} of this.edgeViews.values()){
          if(source.linkAlpha===undefined||target.linkAlpha===undefined)continue;
          if(!display.showSiblingLinks&&edge.relationship==="sibling")continue;
          const related=!hasFocus||!!source.linkRoot||!!target.linkRoot;
          const dimmed=hasFocus&&(source.linkAlpha<1||target.linkAlpha<1);
          batch.line(source.node.x,source.node.y,target.node.x,target.node.y,width,hasFocus,related,dimmed);
        }
        batch.finish();
      }else for (const view of this.edgeViews.values()) {
        const {edge,source:from,target:to}=view,source=from.node,target=to.node;
        const a=from.linkAlpha,b=to.linkAlpha;
        if(a===undefined||b===undefined||(from.linkContext&&to.linkContext)
          ||(!display.showSiblingLinks&&edge.relationship==="sibling")
          ||!segmentIntersectsViewport(source,target,linkViewport)){
          view.line.visible = view.focus.visible = view.arrow.visible = false;
          continue;
        }
        const opacity=Math.min(a,b)*(returning?this.returningLinkOpacity(source.id,target.id,now):1);
        const related=!hasFocus||from.linkRoot||to.linkRoot;
        const color = related ? 0x668899 : 0x334455, alpha = .32 * opacity;
        view.line.visible = true;
        this.placeLinkSprite(view.line, source, target, width, color, alpha);
        view.focus.visible = hasFocus && !!related;
        if (view.focus.visible) this.placeLinkSprite(view.focus, source, target, width, 0x7da8b8, .42 * opacity);
        view.arrow.visible = this.plugin.settings.display.arrows && (edge.forward || edge.reverse);
        if (view.arrow.visible) {
          view.arrow.clear();
          if (edge.forward) this.drawArrow(view.arrow, source, target, color, alpha);
          if (edge.reverse) this.drawArrow(view.arrow, target, source, color, alpha);
        }
      }
    }
    if((dirty&(PresentationDirty.Labels|PresentationDirty.Coordinates|PresentationDirty.Camera|PresentationDirty.Focus))||this.labelLayoutDirty||this.zoomAnimating)this.layoutLabels();
    this.applyFocusFrame();
  }

  private drawArrow(graphics:Graphics,from:GraphNode,to:GraphNode,color:number,alpha:number):void {const angle=Math.atan2(to.y-from.y,to.x-from.x),radius=this.displayRadius(to),size=6/this.scale,tipX=to.x-Math.cos(angle)*radius,tipY=to.y-Math.sin(angle)*radius,baseX=tipX-Math.cos(angle)*size,baseY=tipY-Math.sin(angle)*size,normalX=-Math.sin(angle)*size*.55,normalY=Math.cos(angle)*size*.55;graphics.moveTo(tipX,tipY).lineTo(baseX+normalX,baseY+normalY).lineTo(baseX-normalX,baseY-normalY).closePath().fill({color,alpha})}

  private updateNodeView(view: NodeView, related: boolean, circleViewport=worldViewport(this.contentEl.clientWidth,this.contentEl.clientHeight,this.scale,this.offset,12),labelViewport=worldViewport(this.contentEl.clientWidth,this.contentEl.clientHeight,this.scale,this.offset,180),radii?:Map<number,number>): void {
    const {node,surface,glow:glowSprite}=view;
    const plain=this.plainOverview&&node.visible;
    const isContext=!radii&&this.presentedRole(node.id)==="context";
    const focused=!plain&&this.isFocusRoot(node.id);
    const visibility=plain?1:this.visibility.get(node.id)??0;
    const focusAlpha=related?1:1-this.focusProgress*.85;
    const lensAlpha=plain?1:this.lensAlpha(node.id);
    const roleAlpha=isContext&&!focused?.5:1;
    // Link-only frames change appearance or fades. Endpoint state changes always
    // invalidate nodes as well, including search, camera, focus and lens motion.
    view.linkAlpha=visibility>.01?visibility*lensAlpha*focusAlpha*roleAlpha:undefined;
    view.linkRoot=focused;
    view.linkContext=isContext;
    if(visibility<=.01){surface.visible=glowSprite.visible=false;if(view.glowCore)view.glowCore.visible=false;if(view.icon)view.icon.visible=false;if(view.label){view.label.visible=false;view.labelCandidate=false;view.labelPlaced=undefined;view.labelPlacementPending=undefined;view.labelRequestedOpacity=0;view.labelRevealTarget=0;view.labelReveal=0;this.animatingLabelReveals.delete(node.id)}if(view.labelBg)view.labelBg.visible=false;if(view.leader)view.leader.visible=false;return}
    const r = this.advanceNodeRadius(view,radii);
    const radiusT = this.maxRadius === this.minRadius ? 1 : Math.max(0, Math.min(1, (node.radius-this.minRadius)/(this.maxRadius-this.minRadius)));
    const selected = this.focusPinned && this.selectedFocusIds.has(node.id);
    const { glow, glowSize } = this.plugin.settings.display;
    let style=view.glowStyle;
    if(!style||style.level!==glow||style.ratio!==radiusT||style.selected!==selected||style.context!==isContext||style.color!==node.color){
      const amount=!selected&&isContext?0:glowStrength(glow,radiusT,selected);
      style=view.glowStyle={level:glow,ratio:radiusT,selected,context:isContext,amount,
        color:node.color,tint:isContext?0x8a94a6:Number.parseInt(node.color.slice(1),16),
        noise:glowNoiseLevel(glow,amount),coreAlpha:1-(1-amount)**(selected?3.8:2.1)};
    }
    const glowAmount=style.amount;
    const paintedRadius = paintedNodeRadius(r);
    const requestedReach = Math.max(paintedRadius + 1.1 / this.scale, paintedRadius * (1 + (4 - 3 * radiusT) * glowSize));
    const circleVisible = circleIntersectsViewport(node.x, node.y, r, circleViewport);
    surface.visible = circleVisible;
    if (circleVisible) {
      surface.position.set(node.x, node.y);
      const color=isContext?"#8A94A6":node.color;
      if(view.surfaceColor!==color){
        surface.texture=this.getNodeTexture(color);
        view.surfaceColor=color;
      }
      if(view.surfaceSize!==r){surface.width=surface.height=r*2;view.surfaceSize=r}
      if(surface.alpha!==view.linkAlpha)surface.alpha=view.linkAlpha??0;
    }
    const haloVisible=glowAmount>0&&circleIntersectsViewport(node.x,node.y,requestedReach*1.15,circleViewport);
    // Focused members still use their original sharp foreground layer.
    const batchHalo=this.batchingGlow&&(plain||!this.focusMembers.has(node.id));
    if(!batchHalo)glowSprite.visible=haloVisible;
    if(haloVisible){
      // During physics motion positions change independently of the halo geometry.
      if(style.paintedRadius!==paintedRadius||style.reach!==requestedReach){
        style.paintedRadius=paintedRadius;
        style.reach=requestedReach;
        style.frameIndex=glowEdgeFrame(paintedRadius,requestedReach);
        style.diameter=2*paintedRadius/glowEdgeFraction(style.frameIndex);
      }
      const noise = style.noise;
      view.glowTwinkles = noise > 0;
      if(batchHalo&&this.overviewGlow){
        this.overviewGlow.add(node.x,node.y,style.diameter!,paintedRadius,style.frameIndex!,noise,view.glowPhase??0,style.tint,visibility*focusAlpha*glowAmount,visibility*focusAlpha*style.coreAlpha);
      }else{
        const frame = this.glowFrames[noise]?.[style.frameIndex!];
        const glowDiameter = style.diameter!;
        if (frame && frame !== glowSprite.texture) glowSprite.texture = frame;
        glowSprite.position.set(node.x, node.y);
        if (glowSprite.tint !== style.tint) glowSprite.tint = style.tint;
        if(view.haloSize!==glowDiameter){glowSprite.width=glowSprite.height=glowDiameter;view.haloSize=glowDiameter}
        glowSprite.alpha = visibility * focusAlpha * lensAlpha * glowAmount;
      }
    }
    if (!batchHalo&&view.glowCore) {
      const hot = view.glowCore;
      hot.visible = glowSprite.visible;
      if (hot.visible) {
        const core = this.glowCoreTextures?.[selected ? 1 : 0];
        if (core && hot.texture !== core) hot.texture = core;
        hot.position.copyFrom(glowSprite.position);
        const diameter = 2 * paintedRadius / GLOW_CORE_CONTACT;
        if(view.coreSize!==diameter){hot.width=hot.height=diameter;view.coreSize=diameter}
        hot.alpha = visibility * focusAlpha * lensAlpha * style.coreAlpha;
      }
    }
    // At overview scale, most nodes cannot reach either reveal threshold.
    // Keep the normal path for labels, visible icons and pinned nodes.
    const px=r*this.scale;
    if(plain&&!view.label&&!view.icon&&!node.alwaysLabel&&!this.pinnedLabelPaths.size&&
      px*.9*Math.max(.1,this.rasterResolution.canvas)<=4&&
      px*2<this.plugin.settings.display.labelThreshold-Math.max(2,this.plugin.settings.display.labelThreshold*.055)){
      view.labelThresholdPass=false;
      view.labelThresholdValue=this.plugin.settings.display.labelThreshold;
      return;
    }
    if(!view.icon&&circleVisible&&!isContext&&node.icon&&iconPixelOpacity(r*this.scale,this.rasterResolution.canvas,this.presentedHub(node))>0){
      if(this.iconCreationsRemaining>0){this.iconCreationsRemaining--;this.ensureIcon(view)}
      else{this.presentationInvalidation.mark(PresentationDirty.Nodes);this.renderIdle.changed()}
    }if(view.icon){this.updateIconPresentation(view,related,r,isContext,lensAlpha,visibility,focusAlpha);view.icon.visible=view.icon.visible&&circleVisible}
    if(!view.label&&this.labelThresholdOpacity(view,r,isContext,lensAlpha,focused)>.001&&circleIntersectsViewport(node.x,node.y,r,labelViewport))this.scheduleLabelCreation(node);if(view.label)this.updateLabelPresentation(view,related,labelViewport,r,isContext,lensAlpha,visibility,focusAlpha,focused);
  }

  private advanceNodeRadius(view:NodeView,radii?:Map<number,number>):number {
    const node=view.node,approved=this.contactRadii?.get(node.id);
    let requested=node.alwaysLabel?undefined:radii?.get(node.radius);
    if(requested===undefined){
      requested=this.nodeWorldRadius(node);
      if(!node.alwaysLabel)radii?.set(node.radius,requested);
    }
    if(!view.node.visible)return view.renderedRadius=view.renderedRadius??requested;
    const target=Math.min(requested,approved??Infinity);
    const current=Math.min(view.renderedRadius??target,approved??Infinity);
    if(current===target||this.snapRadiiOnPaint)return view.renderedRadius=target;
    const next=current+(target-current)*(1-Math.exp(-this.renderedDelta/(this.searchResizeTimer!==undefined||this.search?175:95)));
    if(Math.abs(target-next)*this.scale>.06){
      this.presentationInvalidation.mark(PresentationDirty.Nodes|PresentationDirty.Links|PresentationDirty.Labels);
      this.renderIdle.changed();
      return view.renderedRadius=next;
    }
    return view.renderedRadius=target;
  }

  private displayRadius(node:Pick<GraphNode,"id"|"radius">):number {
    return paintedNodeRadius(this.views.get(node.id)?.renderedRadius ?? this.nodeWorldRadius(node));
  }

  private updateIconPresentation(view:NodeView,related:boolean,r?:number,isContext?:boolean,lensAlpha?:number,visibility?:number,focusAlpha?:number):void {
    const {node,icon}=view;if(!icon)return;const role=this.presentedRole(node.id),context=isContext??role==="context",lens=lensAlpha??this.lensAlpha(node.id),shown=visibility??(this.visibility.get(node.id)??0),focus=focusAlpha??(related?1:1-this.focusProgress*.85),radius=r??this.nodeWorldRadius(node),fade=iconPixelOpacity(radius*this.scale,this.rasterResolution.canvas,this.presentedHub(node)),visible=!!node.icon&&!context&&shown>.01&&fade>.001;icon.position.set(node.x,node.y);icon.scale.set(radius/ICON_RASTER_RADIUS);icon.alpha=shown*focus*lens*fade;icon.visible=visible;
  }

  private updateLabelPresentation(view:NodeView,related:boolean,labelViewport:WorldViewport,r?:number,isContext?:boolean,lensAlpha?:number,visibility?:number,focusAlpha?:number,focused?:boolean):void {
    const {node,label,labelBg,leader}=view;if(!label)return;
    const context=isContext??this.presentedRole(node.id)==="context",isFocused=focused??this.isFocusRoot(node.id);
    const lens=lensAlpha??this.lensAlpha(node.id);
    const shown=visibility??(this.visibility.get(node.id)??0),focus=focusAlpha??(related?1:1-this.focusProgress*.85);
    const radius=r??this.nodeWorldRadius(node);
    const inViewport=circleIntersectsViewport(node.x,node.y,radius,labelViewport);
    const requested=inViewport?shown*focus*this.labelThresholdOpacity(view,radius,context,lens,isFocused):0;
    const reveal=view.labelReveal??0,wasCandidate=view.labelCandidate,wasEligible=(view.labelRequestedOpacity??0)>.001;
    const opacity=normalizeLabelSetting("labelOpacity",this.plugin.settings.display.labelOpacity),visibilityAlpha=Math.min(reveal,shown)*lens;
    view.labelRequestedOpacity=requested;
    view.labelCandidate=inViewport&&(requested>.001||reveal>.002);
    this.setLabelRevealTarget(view,view.labelPlaced===false&&!this.hasPermanentLabel(node)?0:requested);
    label.alpha=visibilityAlpha*labelTextOpacity(opacity);
    label.visible=inViewport&&(reveal>.002||(view.labelRevealTarget??0)>.001);
    if(view.labelCandidate&&label.alpha>0){
      const style=this.labelTextStyle();
      if(label.style!==style){
        label.style=style;
        view.labelMetrics=undefined;
        this.drawLabelBackground(view);
        this.labelLayoutDirty=true;
      }
    }
    if(labelBg){labelBg.alpha=visibilityAlpha*opacity;labelBg.visible=label.visible}
    if(wasCandidate!==view.labelCandidate||wasEligible!==(requested>.001))this.labelLayoutDirty=true;
    if(!view.labelCandidate){view.labelPlaced=undefined;view.labelPlacementPending=undefined;view.labelDirectionAdjustment=undefined;view.labelOffsetAdjustment=undefined;if(leader)leader.visible=false}
  }

  private setLabelRevealTarget(view:NodeView,target:number):void {
    view.labelRevealTarget=target;
    if(Math.abs((view.labelReveal??0)-target)>.002){
      this.animatingLabelReveals.add(view.node.id);
      this.renderIdle.changed();
    }else this.animatingLabelReveals.delete(view.node.id);
  }

  private settleLabelPlacement(view:NodeView,admitted:boolean,now:number):void {
    if(view.labelPlaced===undefined||admitted===view.labelPlaced){
      if(view.labelPlaced===undefined)view.labelPlaced=admitted;
      view.labelPlacementPending=undefined;
      return;
    }
    const pending=view.labelPlacementPending;
    if(pending?.admitted!==admitted)view.labelPlacementPending={admitted,since:now};
    else if(now-pending.since>=110){
      view.labelPlaced=admitted;
      view.labelPlacementPending=undefined;
      return;
    }
    this.presentationInvalidation.mark(PresentationDirty.Labels);
    this.renderIdle.changed();
  }

  private labelEnvelope() {
    const pane=this.lastViewport??this.cameraViewport();
    const {x,y,width,height}=viewportCenter(pane);
    return {x,y,rx:width*Math.SQRT1_2,ry:height*Math.SQRT1_2};
  }

  private layoutLabels():void {
    const envelope=this.labelEnvelope(),size=this.labelSize(),previousSize=this.layoutLabelSize,sizeChanged=size!==previousSize;
    const now=performance.now(),interval=this.projectedMotion>7?320:this.model.nodes.length>500&&!this.usesSearchLabels()?150:80;
    // Keep drawing the retained placements during navigation. The expensive
    // obstacle solve uses the final camera, where its geometry is meaningful.
    const navigating=this.zoomAnimating&&(this.cameraMode==="manual"||this.cameraTransition!==undefined);
    const recompute=sizeChanged||!navigating&&!this.dragState?.moved&&this.labelLayoutDirty&&now-this.lastLabelLayout>=interval;
    if(recompute){
      this.layoutLabelSize=size;
      this.lastLabelLayout=now;this.labelLayoutDirty=false;this.nextLabelAdjustmentAt=Infinity;if(this.zoomAnimating)this.zoomTailLayoutComplete=true;
      const viewportWidth=this.contentEl.clientWidth,viewportHeight=this.contentEl.clientHeight;
      const labels=[...this.views.values()].filter((v):v is NodeView&{label:Text;labelBg:Graphics}=>!!v.label&&!!v.labelBg&&(v.labelRequestedOpacity===undefined?v.label.visible:v.labelRequestedOpacity>.001))
        .sort((a,b)=>Number(this.hasPermanentLabel(b.node))-Number(this.hasPermanentLabel(a.node))||
          Number(this.searchLabelPriority(b.node))-Number(this.searchLabelPriority(a.node))||this.displayRadius(b.node)-this.displayRadius(a.node)||a.node.id.localeCompare(b.node.id)).map(v=>{
        const {radius,sx,sy,pill:{width:pillWidth,height:pillHeight,radius:pillRadius}}=this.labelGeometry(v,envelope,size,1);
        return{v,sx,sy,radius,w:pillWidth+8,h:pillHeight+6,pillWidth,pillHeight,pillRadius,x:sx,y:sy,homeX:sx,homeY:sy};
      });
      // Fading labels still need their final placement, but no new collision solve.
      if(!labels.length){
        this.positionLabelsAndLeaders(envelope,size);
        return;
      }
      const obstacles=this.model.nodes.filter(node=>(this.visibility.get(node.id)??0)>.01&&this.searchRoles.get(node.id)!=="hidden")
        .map(node=>({id:node.id,x:this.offset.x+node.x*this.scale,y:this.offset.y+node.y*this.scale,radius:this.displayRadius(node)*this.scale}));
      const grid=new PointGrid(obstacles);
      const edge=radiusAwareBounds(obstacles);
      const overflow=(item:typeof labels[number],offset:GraphPoint)=>{
        if(!edge)return 0;
        const x=item.sx+offset.x,y=item.sy+offset.y;
        const halfWidth=item.pillWidth/2,halfHeight=item.pillHeight/2;
        return Math.max(0,edge.minX-(x-halfWidth),x+halfWidth-edge.maxX)+
          Math.max(0,edge.minY-(y-halfHeight),y+halfHeight-edge.maxY);
      };
      const maxRadius=obstacles.reduce((maximum,node)=>Math.max(maximum,node.radius),0);
      const directions=Array.from({length:16},(_,index)=>{const angle=-Math.PI/2+index*Math.PI/8;return{x:Math.cos(angle),y:Math.sin(angle)}});
      const anchor=(item:typeof labels[number],direction:{x:number;y:number})=>labelAnchorOffset(direction,item.radius,item.pillWidth/2,item.pillHeight/2,item.pillRadius);
      const pressure=(item:typeof labels[number],direction:{x:number;y:number})=>{
        const offset=anchor(item,direction),x=item.sx+offset.x,y=item.sy+offset.y;
        let score=overflow(item,offset)*24+Math.max(0,8-(y-item.h/2),y+item.h/2-(viewportHeight-8))+Math.max(0,8-(x-item.w/2),x+item.w/2-(viewportWidth-8));
        const reachX=item.w/2+maxRadius+4,reachY=item.h/2+maxRadius+4;
        grid.visit(x-reachX,y-reachY,x+reachX,y+reachY,other=>{
          if(other.id===item.v.node.id||other.radius<item.radius*.75)return;
          const ox=item.w/2+other.radius-Math.abs(x-other.x),oy=item.h/2+other.radius-Math.abs(y-other.y);
          if(ox>0&&oy>0)score+=Math.min(32,ox*oy*.10);
        });
        return score;
      };
      for(const item of labels){
        const id=item.v.node.id,priorDirection=this.labelDirections.get(id);
        const proposed=chooseLabelDirection(priorDirection??{x:0,y:-1},directions,candidate=>pressure(item,candidate),1.25,8);
        const {anchor:direction,pending}=retainLabelAnchor(priorDirection,proposed,item.v.labelDirectionAdjustment,now,480,.01,.4);
        const home=anchor(item,direction);
        item.v.labelDirectionAdjustment=pending;
        this.labelDirections.set(id,direction);
        // Solve from stable anchors; rendered interpolation and collision displacement must not feed back into the next solve.
        item.homeX=item.sx+home.x;item.homeY=item.sy+home.y;item.x=item.homeX;item.y=item.homeY;
      }
      const collisionLabels=labels.map(item=>Object.assign(item,{ownerId:item.v.node.id,ownerRadius:item.radius,weight:this.presentedHub(item.v.node)?.25:.45}));
      relaxLabelCollisions(collisionLabels,{maxOffsetX:13,maxOffsetY:13,obstacles,obstacleRatio:.75,nodeGap:2,obstacleStrength:.1,attractionStrength:.8,attractionPasses:4,cleanupPasses:2});
      const footprints=new LabelFootprints();
      for(const item of labels){
        const id=item.v.node.id, current=this.labelLayoutTargets.get(id);
        const occupiable=(offset:GraphPoint)=>footprints.fits(item.sx+offset.x,item.sy+offset.y,item.pillWidth,item.pillHeight);
        const home={x:item.homeX-item.sx,y:item.homeY-item.sy};
        let candidate=home;
        if(!occupiable(home)||overflow(item,home)>.5){
          const nudged=limitLabelTether({x:item.x-item.sx,y:item.y-item.sy},item.radius,item.pillWidth/2,item.pillHeight/2,item.pillRadius,14);
          let packed=occupiable(home)?home:occupiable(nudged)?nudged:undefined;
          let score=packed?overflow(item,packed)*24+8:Infinity;
          if(!packed||overflow(item,packed)>.5){
            for(const gap of [12,20,30]){
              for(const direction of directions){
                const offset=labelAnchorOffset(direction,item.radius,item.pillWidth/2,item.pillHeight/2,item.pillRadius,gap);
                if(!occupiable(offset))continue;
                const cost=overflow(item,offset)*24+2*(gap-12)+
                  .12*Math.hypot(offset.x-(current??home).x,offset.y-(current??home).y);
                if(cost<score){packed=offset;score=cost}
              }
              if(packed&&overflow(item,packed)<=.5)break;
            }
          }
          candidate=packed??nudged;
        }
        // Preserve a nearby free target while the new arrangement proves stable.
        // An overlapping target may change immediately, but drawing only uses
        // the eased position below.
        const retain=!sizeChanged&&current!==undefined&&occupiable(current)&&overflow(item,current)<=overflow(item,candidate)+1;
        const {anchor:offset,pending}=retainLabelAnchor(retain?current:undefined,candidate,item.v.labelOffsetAdjustment,now,550,2,6);
        footprints.admit(item.sx+offset.x,item.sy+offset.y,item.pillWidth,item.pillHeight);
        item.v.labelOffsetAdjustment=pending;
        if(pending||item.v.labelDirectionAdjustment)this.nextLabelAdjustmentAt=now+interval;
        this.labelLayoutTargets.set(id,offset);
        const displayed=this.labelOffsets.get(id);
        if(!displayed)this.labelOffsets.set(id,offset);
        else{
          if(sizeChanged&&previousSize!==undefined&&Math.hypot(displayed.x,displayed.y)>item.radius){
            const previous=scaledLabelPill(this.getLabelMetrics(item.v),previousSize,1,envelope);
            this.labelOffsets.set(id,resizeLabelOffset(displayed,previous,{width:item.pillWidth,height:item.pillHeight,radius:item.pillRadius}));
          }
          if(current!==offset)this.renderIdle.changed();
        }
      }
    }
    this.positionLabelsAndLeaders(envelope,size);
  }

  private advanceLabelOffsets(deltaMS:number):boolean {
    let moving=false;
    for(const [id,target] of this.labelLayoutTargets){
      const current=this.labelOffsets.get(id)??target;
      if(current===target||this.views.get(id)?.labelCandidate===false)continue;
      const motion=this.labelMotion.get(id)??{vx:0,vy:0};
      const next=interpolateLabelOffset(current,target,deltaMS,670,85,motion);
      const settled=Math.hypot(next.x-target.x,next.y-target.y)<.02&&Math.hypot(motion.vx,motion.vy)<.2;
      if(settled)this.labelMotion.delete(id);
      else this.labelMotion.set(id,motion);
      this.labelOffsets.set(id,settled?target:next);
      moving ||= !settled;
    }
    return moving;
  }

  private advanceLabelReveals(deltaMS:number):boolean {let moving=false,completedVisible=false;for(const id of [...this.animatingLabelReveals]){const view=this.views.get(id);if(!view?.label){this.animatingLabelReveals.delete(id);continue}const current=view.labelReveal??0,target=view.labelRevealTarget??0,next=interpolateLabelReveal(current,target,deltaMS);view.labelReveal=next;if(next!==target)moving=true;else{this.animatingLabelReveals.delete(id);if(current!==target&&target>.001)completedVisible=true}}if(completedVisible){this.lastLabelLayout=0;this.labelLayoutDirty=true;this.renderIdle.changed()}return moving}

  private positionLabelsAndLeaders(envelope=this.labelEnvelope(),size=this.labelSize()):void {
    const candidates=[];
    for(const view of this.views.values()){
      if(!view.label||!(view.labelCandidate??view.label.visible))continue;
      const required=this.hasPermanentLabel(view.node);
      const priority=Number(required)*16+Number(this.isFocusRoot(view.node.id))*8+Number(this.searchLabelPriority(view.node))*4+
        Number((view.labelRequestedOpacity??1)>.001)*2+Number(view.labelPlaced===true);
      candidates.push({view,priority,required});
    }
    candidates.sort((a,b)=>b.priority-a.priority||this.displayRadius(b.view.node)-this.displayRadius(a.view.node));
    const footprints=new LabelFootprints(),now=performance.now();
    for(const {view,required} of candidates){
      const {node,label,labelBg,leader}=view;if(!label||!labelBg)continue;
      const {radius,sx,sy,pill:{width:pillWidth,height:pillHeight,radius:pillRadius,scale}}=this.labelGeometry(view,envelope,size);
      label.scale.set(scale/this.scale);
      labelBg.scale.set(scale/this.scale);
      const placedOffset=this.labelOffsets.get(node.id);
      const moving=placedOffset!==undefined&&placedOffset!==this.labelLayoutTargets.get(node.id);
      const desiredOffset=placedOffset&&!moving&&view.labelReveal!==undefined&&view.labelReveal<1
        ? resizeLabelOffset(placedOffset,scaledLabelPill(this.getLabelMetrics(view),size,1,envelope),{width:pillWidth,height:pillHeight,radius:pillRadius})
        : placedOffset??labelAnchorOffset({x:0,y:-1},radius,pillWidth/2,pillHeight/2,pillRadius);
      const offset=moving?desiredOffset:limitLabelTether(desiredOffset,radius,pillWidth/2,pillHeight/2,pillRadius,22);
      const {x:labelX,y:labelY}=moving?{x:sx+offset.x,y:sy+offset.y}:
        labelScreenPosition({x:sx,y:sy},radius,pillWidth/2,pillHeight/2,pillRadius,offset);
      const wanted=view.labelRequestedOpacity??1;
      if(wanted>.001){
        const full=scaledLabelPill(this.getLabelMetrics(view),size,1,envelope);
        const admitted=footprints.admit(labelX,labelY,full.width,full.height,required);
        this.settleLabelPlacement(view,admitted,now);
      }else view.labelPlacementPending=undefined;
      const target=view.labelPlaced===false&&!required?0:wanted;
      if(view.labelRequestedOpacity!==undefined)this.setLabelRevealTarget(view,target);
      const shown=target>.001||(view.labelReveal??0)>.002;
      label.visible=labelBg.visible=shown;
      if(leader){leader.visible=shown&&labelBg.alpha>0;if(!leader.visible)leader.alpha=0;}
      if(!shown)continue;
      label.position.set((labelX-this.offset.x)/this.scale,(labelY-this.offset.y)/this.scale);labelBg.position.copyFrom(label.position);
      if(!leader||labelBg.alpha<=0)continue;
      const dx=labelX-sx,dy=labelY-sy,distance=Math.max(.001,Math.hypot(dx,dy)),nx=dx/distance,ny=dy/distance;
      const pressure=Math.min(1,Math.max(0,Math.hypot(offset.x,offset.y)-radius)/36);
      const curve=(offset.x*ny-offset.y*nx)*.08;
      const color=Number.parseInt(node.color.slice(1),16),width=labelTetherWidth(size);
      const border=LABEL_PILL_STROKE_WIDTH*scale/2;
      const geometry=[dx,dy,radius,pillWidth,pillHeight,pillRadius,curve,width,border,this.scale,color];
      leader.position.set(node.x,node.y);
      const gap=distance-radius-roundedRectRayDistance({x:nx,y:ny},pillWidth/2,pillHeight/2,pillRadius)-border;
      const tetherOpacity=Math.max(0,Math.min(1,gap/8));
      leader.alpha=(.85+pressure*.15)*labelBg.alpha*tetherOpacity;
      if(tetherOpacity===0){leader.visible=false;continue;}
      if(view.tetherShape?.every((value,index)=>index>=9 ? value===geometry[index] : Math.abs(value-geometry[index]!)<.025))continue;
      view.tetherShape=geometry;
      leader.clear();
      const fragments=maskedTether({node:{x:0,y:0},label:{x:dx,y:dy},nodeRadius:radius,
        pillHalfWidth:pillWidth/2,pillHalfHeight:pillHeight/2,pillRadius},width,curve,border);
      for(const fragment of fragments)leader.poly(fragment.flatMap(point=>[point.x/this.scale,point.y/this.scale])).fill({color});
    }
  }

  private visibilityGroups?:BeautifulGraphSettings["groups"];
  private visibilityLookup?:ReturnType<typeof groupLookup>;

  private nodeDisplayAllowed(node:GraphNode):boolean{
    const settings=this.plugin.settings;
    if(!this.visibilityLookup||this.visibilityGroups!==settings.groups){
      this.visibilityGroups=settings.groups;
      this.visibilityLookup=groupLookup(settings.groups);
    }
    const {group,visible}=this.visibilityLookup(node.path);
    return (group?visible:settings.other.visible)&&isPathInFolderScope(node.path,this.folderScope)&&orphanAllowed(node.degree,settings.display.showOrphans);
  }
  private applyScopeFlags():void {
    for(const node of this.model.nodes)node.visible=this.nodeDisplayAllowed(node);
    this.refreshNodeSizing();
  }
  private lensAlpha(id:string):number {
    return !this.lensStrength||this.lensMembers.has(id)?1:1-.825*this.lensStrength;
  }

  private updateFolderLens(now:number):void {
    const requested=new Set(this.activeLenses);
    if(this.previewLens!==undefined)requested.add(this.previewLens);
    const wanted=new Map(this.plugin.settings.groups.filter(group=>group.root&&group.visible&&requested.has(group.root))
      .map(group=>[group.root,group.color]));
    const elapsed=this.lastTerritoryUpdate?now-this.lastTerritoryUpdate:0;
    this.lastTerritoryUpdate=now;
    this.lensGeometryDirty=false;
    const folders=new Set([...this.lensShapes.keys(),...wanted.keys()]);
    const members=new Set<string>();
    let animating=false,strength=0;
    const opacity=Math.max(.04,Math.min(.6,this.plugin.settings.display.lensOpacity));
    const targetPadding=Math.max(4,28*this.plugin.settings.display.lensRadius);
    const visible=this.model.nodes.filter(node=>node.visible);
    const viewport=worldViewport(this.contentEl.clientWidth,this.contentEl.clientHeight,this.scale,this.offset,96);
    const colors=new Map(this.plugin.settings.groups.map(group=>[group.root,group.color]));
    for(const folder of folders){
      const color=colors.get(folder)??this.lensShapes.get(folder)?.drawnColor;
      const show=wanted.has(folder);
      let bubble=this.lensShapes.get(folder);
      const points:LensMemberPoint[]=[];
      for(const node of visible)if(isPathInFolder(node.path,folder)){
        points.push({id:node.id,x:node.x,y:node.y,radius:this.displayRadius(node)});
      }
      if(!color||!points.length){
        bubble?.shape.destroy();
        this.lensShapes.delete(folder);
        continue;
      }
      if(!bubble){
        const shape=new Graphics();
        shape.eventMode="none";
        this.territoryLayer.addChild(shape);
        bubble={shape,cache:new LensFieldCache(),progress:0};
        this.lensShapes.set(folder,bubble);
      }
      bubble.progress=advanceBubbleProgress(bubble.progress,show,elapsed);
      if(!show&&bubble.progress===0){
        bubble.shape.destroy();
        this.lensShapes.delete(folder);
        continue;
      }
      for(const point of points)members.add(point.id);
      animating ||= bubble.progress!==(show?1:0);
      const eased=bubbleEase(bubble.progress);
      strength=Math.max(strength,eased);
      const padding=4+(targetPadding-4)*bubbleRadiusEase(bubble.progress);
      const {shape}=bubble;
      shape.alpha=eased;
      shape.visible=eased>0&&points.some(point=>circleIntersectsViewport(point.x,point.y,point.radius+targetPadding,viewport));
      if(!shape.visible)continue;
      const rebuilt=bubble.cache.update(points,targetPadding*1.08,this.scale,now);
      const field=bubble.cache.sample(now),morphing=field!==bubble.cache.field;
      animating ||= morphing;
      const finalized=bubble.morphing&&!morphing;
      bubble.morphing=morphing;
      if(!rebuilt&&!morphing&&!finalized&&bubble.drawnPadding===padding&&bubble.drawnColor===color&&bubble.drawnOpacity===opacity&&Math.abs(Math.log(this.scale/(bubble.drawnScale??0)))<.12)continue;
      bubble.drawnPadding=padding;bubble.drawnColor=color;bubble.drawnOpacity=opacity;bubble.drawnScale=this.scale;
      shape.clear();
      const style={color:Number.parseInt(color.slice(1),16)};
      const stroke={...style,alpha:Math.min(.82,opacity*2.8+.18),width:1.6/this.scale};
      if(field){
        const {contours,holes}=traceLensField(field,padding,0);
        const drawPath=(points:typeof contours[number])=>{
          // Keep the actual vertices. Index-based decimation shifted long
          // sections whenever a new vertex entered near the start of a loop.
          const first=points[0]!,last=points[points.length-1]!;
          shape.moveTo((first.x+last.x)/2,(first.y+last.y)/2);
          for(const [index,point] of points.entries()){
            const next=points[(index+1)%points.length]!;
            shape.quadraticCurveTo(point.x,point.y,(point.x+next.x)/2,(point.y+next.y)/2);
          }
          shape.closePath();
        };
        for(const contour of contours){
          drawPath(contour);
          shape.fill({...style,alpha:opacity});
          const inner=holes.filter(hole=>this.lensContainsPoint(contour,hole[0]!));
          if(inner.length){
            for(const hole of inner)drawPath(hole);
            shape.cut();
          }
          drawPath(contour);
          for(const hole of inner)drawPath(hole);
          shape.stroke(stroke);
        }
      }
    }
    this.lensAnimating=animating;
    this.lensStrength=strength;
    this.lensMembers=members;
  }
  private lensContainsPoint(points:readonly GraphPoint[],point:GraphPoint):boolean {
    let inside=false;
    for(let i=0,j=points.length-1;i<points.length;j=i++){
      const a=points[i]!,b=points[j]!;
      if((a.y>point.y)!==(b.y>point.y)&&point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x)inside=!inside;
    }
    return inside;
  }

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
    this.setFolderLensPreview(undefined);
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
  private returningLinkOpacity(source:string,target:string,now:number):number {
    if(!this.returningLinkFades?.size)return 1;
    const started=Math.max(this.returningLinkFades.get(source)??-Infinity,this.returningLinkFades.get(target)??-Infinity);
    const t=Math.max(0,Math.min(1,(now-started)/RETURNING_LINK_FADE_MS));
    return t*t*(3-2*t);
  }
  private advanceReturningLinkFades(now:number):boolean {
    if(!this.returningLinkFades?.size)return false;
    for(const [id,started] of this.returningLinkFades)if(now-started>=RETURNING_LINK_FADE_MS)this.returningLinkFades.delete(id);
    return true;
  }
  private updateGraphCount():void {const count=this.contentEl.querySelector<HTMLElement>(".beautiful-graph-count"),visible=this.model.nodes.filter(node=>node.visible).length,total=this.model.nodes.length;if(count)count.textContent=!visible?"No nodes · Check Display → File types and filters":visible<total?`${visible} / ${total} Nodes`:`${total} Nodes`}
  private updateBreadcrumb():void {this.contentEl.querySelector(".beautiful-graph-breadcrumb")?.remove();if(!this.folderScope)return;const bar=this.contentEl.createDiv({cls:"beautiful-graph-breadcrumb"}),parts=this.folderScope.split("/");const home=bar.createEl("button",{text:"Vault"});home.onclick=()=>this.leaveFolderScope("");let path="";for(let index=0;index<parts.length;index++){bar.createSpan({text:"›"});path=path?`${path}/${parts[index]}`:parts[index]!;if(index===parts.length-1)bar.createSpan({cls:"is-current",text:folderDisplayName(path)});else{const target=path,button=bar.createEl("button",{text:folderDisplayName(path)});button.onclick=()=>this.leaveFolderScope(target)}}}

  private setHover(node: GraphNode): void {if(this.movingSelection||!acceptsHoverWhileDragging(this.dragged?.id)||this.focusPinned||this.hoverCandidate===node.id||(this.hovered?.id===node.id&&this.focusTarget===1))return;this.cancelHoverIntent();this.hoverCandidate=node.id;this.hoverTimer=window.setTimeout(()=>{if(this.hoverCandidate!==node.id||!acceptsHoverWhileDragging(this.dragged?.id)||this.focusPinned)return;this.hoverTimer=undefined;this.hoverCandidate=undefined;this.ensureLabel(node);this.hovered=node;this.setFocusLayers();this.showTooltip(node);this.renderGraph();this.animateFocus(1)},200)}
  private cancelHoverIntent(node?:GraphNode):void {if(node&&this.hoverCandidate!==node.id)return;if(this.hoverTimer)window.clearTimeout(this.hoverTimer);this.hoverTimer=undefined;this.hoverCandidate=undefined}
  private activeFocusRoots():ReadonlySet<string>{return this.focusPinned?this.selectedFocusIds:this.hovered?new Set([this.hovered.id]):new Set()}
  private isFocusRoot(id:string):boolean{return this.focusPinned?this.selectedFocusIds.has(id):this.hovered?.id===id}
  private focusedNodeIds(roots:ReadonlySet<string>=this.activeFocusRoots()):Set<string>{return expandedFocusIds(roots,this.adjacency)}
  private pinFocus(node:GraphNode,additive=false):void {this.cancelHoverIntent();this.selectedFocusIds=toggledFocusRoots(this.focusPinned?this.selectedFocusIds:new Set(),node.id,additive);if(!this.selectedFocusIds.size){this.focusPinned=false;this.hovered=node;this.setFocusLayers();this.clearHover();return}this.focusPinned=true;this.ensureLabel(node);this.hovered=node;this.setFocusLayers();this.showTooltip(node);this.renderGraph();this.animateFocus(1)}
  private unpinFocus():void {if(!this.focusPinned)return;this.focusPinned=false;this.selectedFocusIds.clear();if(this.hovered){this.clearHover();return}this.setFocusLayers();this.animateFocus(0)}
  private clearHover(): void { if (this.focusPinned||!this.hovered||this.focusTarget===0) return;this.hideTooltip();this.animateFocus(0,()=>{this.hovered=undefined;this.setFocusLayers();this.renderGraph()}); }
  private clearHoverImmediate():void {this.cancelHoverIntent();if(this.focusPinned||!this.hovered)return;this.focusAnimation++;this.focusTarget=0;this.focusProgress=0;this.hovered=undefined;this.hideTooltip();this.setFocusLayers();this.scene.filters=[];this.renderGraph()}
  private animateFocus(target:number,done?:()=>void):void {this.focusTarget=target;const token=++this.focusAnimation,start=this.focusProgress,begin=performance.now();const tick=(now:number)=>{if(token!==this.focusAnimation)return;const p=Math.min(1,(now-begin)/110),ease=p*p*(3-2*p);this.focusProgress=start+(target-start)*ease;this.renderFocusFrame();if(p<1)window.requestAnimationFrame(tick);else done?.()};window.requestAnimationFrame(tick)}
  private renderFocusFrame():void {this.changedFor("focus")}
  private applyFocusFrame():void {const active=this.activeFocusRoots().size>0;this.focusBlur.strength=this.focusProgress*1.4;const blur=this.focusProgress>.01&&!this.dragged;
    if(!!this.scene.filters?.length!==blur)this.scene.filters=blur?[this.focusBlur]:[];
    if(this.pixi)this.scene.filterArea=this.pixi.screen;this.links.alpha=active?1-this.focusProgress*.88:1;this.focusLinks.alpha=active?this.focusProgress:0}
  private setFocusLayers():void {
    const focused=this.focusedNodeIds(),previous=this.focusMembers;
    const move=(id:string,crisp:boolean)=>{
      const view=this.views.get(id);
      if(!view)return;
      const glow=crisp?this.focusGlowLayer:this.glowLayer;
      const nodes=crisp?this.focusNodeLayer:this.nodeLayer;
      const labels=crisp?this.focusLabelLayer:this.labelLayer;
      glow.addChild(view.glow);
      if(view.glowCore)glow.addChild(view.glowCore);
      if(view.leader)(crisp?this.focusLeaderLayer:this.leaderLayer).addChild(view.leader);
      nodes.addChild(view.surface);
      if(view.icon)nodes.addChild(view.icon);
      if(view.labelBg)labels.addChild(view.labelBg);
      if(view.label)labels.addChild(view.label);
    };
    // Pixi removes and appends even same-parent children. Move only the difference.
    for(const id of previous)if(!focused.has(id))move(id,false);
    for(const id of focused)if(!previous.has(id))move(id,true);
    this.focusMembers=focused;
  }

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
    const motion = bar.createEl("input", { type: "checkbox", cls: "beautiful-persistent-motion" });
    setTooltip(motion, "Persistent motion · Keep the graph moving when no search is active");
    this.motionInput = motion;
    motion.checked = this.plugin.settings.persistentMotion;
    motion.onchange = () => {
      this.pushHistory();
      this.plugin.settings.persistentMotion = motion.checked;
      this.syncPersistentMotion();
      void this.plugin.persistData();
    };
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
    this.syncPersistentMotion();
    this.cancelSearchTimer();
    this.allowAutomaticFraming();
    this.searchTimer = window.setTimeout(() => {
      this.searchTimer = undefined;
      void this.applySearch(input.value);
    }, 65);
  }

  private selectedNotePaths(): string[] {
    if (!this.focusPinned) return [];
    return [...this.selectedFocusIds].flatMap(id => {
      const node = this.nodeIndex.get(id);
      const path = node?.visible ? this.plugin.absoluteNotePath(node.path) : undefined;
      return path ? [path] : [];
    });
  }

  private syncPersistentMotion(): void {
    const queryActive=Boolean(this.search||this.searchInput?.value.trim());
    const active=this.plugin.settings.persistentMotion===true&&!this.movingSelection&&!queryActive;
    const force = this.plugin.settings.forces.drift ?? DEFAULT_DRIFT_FORCE;
    if(!this.worker||(active===this.persistentMotionActive&&force===this.sentDriftForce&&queryActive===this.sentDriftQuery))return;
    this.persistentMotionActive=active;
    this.sentDriftForce=force;
    this.sentDriftQuery=queryActive;
    this.worker.postMessage({type:"persistent-motion",version:WORKER_PROTOCOL_VERSION,active,force,queryActive});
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

  private handleSearchEscape(event: KeyboardEvent): boolean {
    const input = this.searchInput;
    if (!input || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !this.graphCanHandleKey(event.target)) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (this.handlingSearchEscape && event.repeat) return true;
    this.handlingSearchEscape = true;
    this.cancelNavigation?.();
    this.cancelSearchTimer();
    if (this.linkedSearchInput) this.linkedSearchInput.hidden = true;
    input.value = "";
    this.allowAutomaticFraming();
    void this.applySearch("");
    this.restoreSearchFocus();
    return true;
  }

  private handleGraphKey(event: KeyboardEvent): void {
    const input = this.searchInput;
    if (!input || event.defaultPrevented || event.isComposing || !this.graphCanHandleKey(event.target)) return;
    if (event.key === "Escape" && this.handleSearchEscape(event)) return;
    const inSearch = event.target === input;
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    const consume = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    if (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "c") {
      const hasSearchSelection = inSearch && input.selectionStart !== input.selectionEnd;
      if (hasSearchSelection && !event.shiftKey) return;
      const paths = this.selectedNotePaths();
      if (paths.length) {
        consume();
        if (!event.repeat) void this.graphWindow().navigator.clipboard.writeText(markdownPaths(paths)).catch(() => {
          new Notice("Could not copy the selected note paths.");
        });
      }
      return;
    }
    if (event.code === "Space" && !modified && !input.value.length) {
      consume();
      this.fit();
      return;
    }
    const key = event.key.toLowerCase();
    if (event.ctrlKey && !event.altKey && !event.metaKey && (key === "z" || key === "y")) {
      const redo = key === "y" || event.shiftKey;
      if (inSearch && (redo ? this.contentEl.querySelector<HTMLButtonElement>(".beautiful-history-redo")?.disabled : this.contentEl.querySelector<HTMLButtonElement>(".beautiful-history-undo")?.disabled)) return;
      consume();
      if (redo) this.redoSettings();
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
  private hasDisplayedLenses(): boolean {
    return this.activeLenses.size>0||this.previewLens!==undefined;
  }

  private setFolderLensPreview(path: string | undefined): void {
    if(this.previewLens===path)return;
    this.previewLens=path;
    this.lastTerritoryUpdate=0;
    this.lensGeometryDirty=true;
    this.changedFor("folder-lens");
  }

  public toggleFolderLens(path:string):void{if(!this.plugin.settings.groups.some(g=>g.root===path))return;const selecting=!this.activeLenses.has(path);if(selecting)this.activeLenses.add(path);else this.activeLenses.delete(path);this.lastTerritoryUpdate=0;this.lensGeometryDirty=true;this.plugin.logDiagnostic("lens-toggle",{path,selecting,activeLenses:[...this.activeLenses],modelNodes:this.model.nodes.length});this.createPanels();this.changedFor("folder-lens")}
  public enterLensScope(path:string):void{this.enterFolderScope(path)}
  public hasFolderLens(path:string):boolean{return this.activeLenses.has(path)}
  public useOnlyFolderLens(path:string):void{this.activeLenses.clear();this.activeLenses.add(path);this.lensGeometryDirty=true;this.syncFileExplorerLensRows();this.createPanels();this.changedFor("folder-lens");this.retainInteractionFocus()}
  public toggleFolderGroup(path:string):void{const found=this.plugin.settings.groups.find(g=>g.root===path);this.pushHistory();if(found)this.removeFolderGroup(found.root);else this.plugin.settings.groups.push(this.makeManualGroup(path));this.applyGroupChanges();this.retainInteractionFocus()}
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
    const source=file instanceof TFile&&extension(path)==="md"?this.app.vault.cachedRead(file):Promise.resolve("");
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
    if(query){
      this.returningLinkFades?.clear();
      this.searchReturnFitRevision=undefined;
      this.searchOverviewOrigin=undefined;
    }
    this.syncPersistentMotion();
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
      this.resultDensity=0;
      this.refreshNodeSizing();
      const restore=this.searchChangedLayout&&!!this.searchOrigin;
      this.updateSearchForces(undefined,true);
      this.cancelAutomaticFraming();
      this.allowAutomaticFraming();
      this.nextFrameSample=0;
      const origin=this.overviewBounds();
      const previousRevision=this.workerGeneration;
      const returning = changed.length > 0 && this.worker && !this.graphWindow().matchMedia?.("(prefers-reduced-motion: reduce)").matches ? changed : undefined;
      const returnHeat=.38+.48*(returning?.length??0)/Math.max(1,this.model.nodes.filter(node=>node.visible).length);
      this.syncWorkerVisibility(changed,restore,{
        searching:true, restore:restore && !returning, returning, heat:returning ? returnHeat : restore ? .48 : AUTOMATIC_WAKE_ALPHA,
      });
      if (this.worker && this.workerGeneration!==previousRevision) {
        this.searchReturnFitRevision=this.workerGeneration;
        this.searchOverviewOrigin=returning?.length&&origin?{bounds:origin,started:performance.now()}:undefined;
      }
      if (!returning?.length && origin) this.setOverviewTarget(this.fittedCamera(origin));
      this.syncCollisionWeights();
      this.searchOrigin=undefined;
      this.searchChangedLayout=false;
      this.renderGraph();
      this.updateGraphCount();
      return;
    }
    if (!this.searchOrigin) this.searchOrigin = new Map(this.model.nodes.map(node => [node.id, { x: node.x, y: node.y }]));
    const eligible=this.model.nodes.filter(node=>this.nodeDisplayAllowed(node));
    const missing=eligible.filter(node=>!this.searchBodies.has(node.path));
    if(!missing.length){this.applySearchResults(eligible,query);return}
    // A new query may preview title matches. Re-running the same query keeps
    // the current results on screen until any updated note bodies are ready.
    const newQuery=previous!==query||!this.searchRoles.size;
    if(newQuery)this.applySearchResults(eligible,query,true);
    const started=performance.now(),unavailable=new Set<string>();
    let index=0,superseded=false;
    const readBatch=async()=>{
      while(index<missing.length&&!this.closed&&generation===this.searchGeneration){
        const node=missing[index++]!;
        const result=await this.readSearchBody(node.path);
        if(result==="superseded")superseded=true;
        if(result==="unavailable")unavailable.add(node.id);
      }
    };
    await Promise.all(Array.from({length:Math.min(16,missing.length)},readBatch));
    if(this.closed||generation!==this.searchGeneration||superseded)return;
    this.plugin.logDiagnostic("search-content-ready",{view:this.diagnosticInstance,files:missing.length,ms:Math.round(performance.now()-started)});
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
    const density=searchDensity(matches.size,eligible.length);
    if(!rolesChanged&&!changed.length&&density===previousDensity&&preview===wasPreview)return;
    this.searchPreview=preview;
    this.searchMatches=matches;
    this.resultDensity=density;
    this.refreshNodeSizing(rolesChanged,eligible);
    const topologyChanged=!sameNodeIds(activeNodeIds(this.model.nodes),this.workerNodeIds);
    this.searchChangedLayout ||= changed.length>0 || topologyChanged;
    const heat=AUTOMATIC_WAKE_ALPHA+.36*Math.sqrt(density);
    this.syncWorkerVisibility(changed,topologyChanged,{searching:true,heat});
    this.syncCollisionWeights();
    this.updateSearchForces(eligible);
    this.plugin.logDiagnostic(preview?"search-preview-reflow":"search-results-sized",{
      view:this.diagnosticInstance,matches:matches.size,total:this.model.nodes.length,changed:changed.length,
      revision:this.workerGeneration,nodeSizeMultiplier:this.searchNodeScale,
    });
    this.renderGraph();
    this.updateGraphCount();
    if(!preview){
      if(matches.size)this.scheduleFraming(false);
      else this.cancelAutomaticFraming();
    }
  }

  private updateSearchForces(eligible=this.model.nodes.filter(node=>this.nodeDisplayAllowed(node)),reassessMotion=false):void {
    const overview=this.search&&this.overviewBounds();
    const search=overview?searchForceProfile(
      eligible.filter(node=>node.visible).length,eligible.length,overview,this.cameraViewport(),this.plugin.settings.display.recenterMultiplier,
    ):undefined;
    this.worker?.postMessage({type:"search-forces",version:WORKER_PROTOCOL_VERSION,search,queryActive:!!this.search,reassessMotion});
  }

  private syncWorkerVisibility(changed:string[], force=false, options:{searching?:boolean;heat?:number;restore?:boolean;returning?:string[]}={}):void {
    if(!changed.length&&!force)return;
    this.lensGeometryDirty=true;
    this.startActiveWorker(force,options);
    const returning = new Set(options.returning);
    for (const id of returning) {
      this.visibility.set(id,0);
      this.visibilityTransitions.delete(id);
    }
    this.animateNodeVisibility(changed.filter(id => !returning.has(id)));
  }

  private createPanels(): void {
    if(this.graphEditor(this.contentEl.ownerDocument?.activeElement??null)){this.panelRefreshPending=true;return}
    this.panelRefreshPending=false;
    this.contentEl.querySelectorAll(".beautiful-graph-panel").forEach(el=>el.remove());
    this.createGroupsPanel();
    this.createForcesPanel();
    this.createDisplayPanel();
    this.createAmbiencePanel();
    this.syncGroupShortcuts();
    this.layoutPanels();
    window.requestAnimationFrame(()=>this.layoutPanels());
  }
  private createGroupsPanel():void{this.createPanel("groups","Groups",body=>{
    body.addClass("beautiful-groups-body");const all=body.createEl("label",{cls:"beautiful-groups-all"}),allBox=all.createEl("input",{type:"checkbox",attr:{"aria-label":`Toggle all Groups (${this.model.nodes.length} nodes)`}}),visible=this.plugin.settings.groups.filter(g=>g.visible).length+(this.plugin.settings.other.visible?1:0),total=this.plugin.settings.groups.length+1;allBox.checked=visible===total;allBox.indeterminate=visible>0&&visible<total;all.createSpan({text:"All Groups"});const deleteAll=all.createEl("button",{cls:"beautiful-groups-clear",text:"X",attr:{"aria-label":"Delete all groups"}});allBox.onchange=()=>{this.pushHistory();for(const g of this.plugin.settings.groups)g.visible=allBox.checked;this.plugin.settings.other.visible=allBox.checked;this.plugin.settings.otherVisible=allBox.checked;this.applyGroupChanges()};deleteAll.onclick=event=>{event.preventDefault();this.deleteAllGroups();const update=()=>{const seconds=Math.ceil(((this.presetOverwriteArmed.get("delete-all-groups")??0)-Date.now())/1000);if(seconds>0&&deleteAll.isConnected){deleteAll.addClass("is-armed");deleteAll.textContent=String(seconds);window.setTimeout(update,250)}else if(deleteAll.isConnected){deleteAll.removeClass("is-armed");deleteAll.textContent="X"}};update()};
    const lenses=body.createDiv({cls:"beautiful-groups-lenses"});this.numericControl(lenses,{label:"Lens Opacity",value:this.plugin.settings.display.lensOpacity,resetValue:DEFAULT_DISPLAY.lensOpacity,min:0,max:1,step:.01,onChange:(value,final)=>{this.plugin.settings.display.lensOpacity=value;this.lensGeometryDirty=true;if(final)void this.plugin.persistData();this.changedFor("folder-lens")}});this.numericControl(lenses,{label:"Lens Radius",value:this.plugin.settings.display.lensRadius,resetValue:DEFAULT_DISPLAY.lensRadius,min:0,max:64,step:.01,onChange:(value,final)=>{this.plugin.settings.display.lensRadius=value;this.lensGeometryDirty=true;if(final)void this.plugin.persistData();this.changedFor("folder-lens")}});
    const tree=body.createDiv({cls:"beautiful-groups-tree"}),groups=this.orderedGroups();
    const counts=new Map<string,number>(),lookup=groupLookup(groups);
    let ungrouped=0;
    for(const node of this.model.nodes){
      const group=lookup(node.path).group;
      if(group)counts.set(group.id,(counts.get(group.id)??0)+1);else ungrouped++;
    }
    for(const group of groups)this.renderGroupRow(tree,group,counts.get(group.id)??0);
    this.renderOtherGroupRow(tree,ungrouped);this.renderRootIndexRow(tree);
    const footer=body.createDiv({cls:"beautiful-groups-footer"}),paletteRow=footer.createDiv({cls:"beautiful-palette-row"}),paletteNames=Object.keys(GROUP_PALETTES),theme=paletteRow.createEl("button",{cls:"beautiful-palette-theme",text:this.plugin.settings.groupPalette}),applyPalette=(index:number)=>{this.pushHistory();const name=paletteNames[(index+paletteNames.length)%paletteNames.length]!;this.plugin.settings.groupPalette=name;applyPaletteColors(this.plugin.settings.groups,name);this.plugin.settings.other.colorMode="palette";this.syncFallbackColor();theme.textContent=name;this.applyPresentationChanges();this.createPanels()};theme.onclick=()=>applyPalette(paletteNames.indexOf(this.plugin.settings.groupPalette)+1);paletteRow.createEl("button",{text:"←",attr:{"aria-label":"Previous group palette"}}).onclick=()=>applyPalette(paletteNames.indexOf(this.plugin.settings.groupPalette)-1);paletteRow.createEl("button",{text:"→",attr:{"aria-label":"Next group palette"}}).onclick=()=>applyPalette(paletteNames.indexOf(this.plugin.settings.groupPalette)+1);const actions=footer.createDiv({cls:"beautiful-group-actions"});actions.createEl("button",{text:"Analyze & auto group"}).onclick=()=>this.analyzeAndAutoGroup();this.addGroupsPresetControls(footer);
  })}
  private syncFallbackColor():void{const other=this.plugin.settings.other;if(other.colorMode==="palette")other.color=paletteFallbackColor(this.plugin.settings.groups,this.plugin.settings.groupPalette)}
  private makeManualGroup(path:string){const group={id:`manual:${Date.now()}`,root:path,color:"",icon:defaultGroupIcon(path),visible:true,origin:"manual" as const,order:this.plugin.settings.groups.length},groups=[...this.plugin.settings.groups,group];group.color=paletteGroupColor(groups,group,this.plugin.settings.groupPalette);return group}
  private renderGroupRow(tree:HTMLElement,group:BeautifulGraphSettings["groups"][number],count:number):void{const row=tree.createDiv({cls:"beautiful-group-row",attr:{"data-group-id":group.id,"data-group-path":group.root}});row.toggleClass("is-lens-active",this.activeLenses.has(group.root));row.style.setProperty("--group-color",group.color);const shown=row.createEl("input",{type:"checkbox",attr:{"aria-label":`${group.root}: ${count} nodes`}});shown.checked=group.visible;shown.onchange=()=>{this.pushHistory();group.visible=shown.checked;this.applyGroupChanges()};const swatch=row.createEl("button",{cls:"beautiful-group-swatch",attr:{"aria-label":`Change ${group.root} color`}});swatch.style.backgroundColor=group.color;const color=row.createEl("input",{type:"color",cls:"beautiful-group-color"});color.value=group.color;color.onpointerdown=()=>this.pushHistory();swatch.onclick=()=>color.click();color.oninput=()=>{group.color=color.value;row.style.setProperty("--group-color",group.color);swatch.style.backgroundColor=color.value;this.applyPresentationChanges()};const icon=row.createEl("input",{type:"text",cls:"beautiful-group-icon",value:group.icon||defaultGroupIcon(group.root),attr:{"aria-label":`${group.root} icon`}});this.bindIconEditor(icon,()=>group.icon,value=>group.icon=value,defaultGroupIcon(group.root));const name=row.createEl("button",{cls:"beautiful-group-name",attr:{"aria-label":`${group.root}: ${count} nodes`}}),nameText=name.createSpan({cls:"beautiful-group-name-text",text:this.groupDisplayName(group.root)});name.onclick=()=>this.toggleFolderLens(group.root);window.requestAnimationFrame(()=>this.updateGroupNameOverflow(name,nameText));const reset=row.createEl("button",{cls:"beautiful-group-color-reset",attr:{"aria-label":`Reset ${group.root} color to ${this.plugin.settings.groupPalette}`}});setIcon(reset,"rotate-ccw");reset.onclick=()=>{this.pushHistory();group.color=paletteGroupColor(this.plugin.settings.groups,group,this.plugin.settings.groupPalette);this.applyPresentationChanges();this.createPanels()};const remove=row.createEl("button",{cls:"beautiful-group-delete",text:"X",attr:{"aria-label":`Delete ${group.root} Group`}});remove.onclick=()=>{this.pushHistory();this.activeLenses.delete(group.root);this.removeFolderGroup(group.root);this.applyGroupChanges()}}
  private updateGroupNameOverflow(name:HTMLElement,text:HTMLElement):void{const distance=Math.max(0,text.scrollWidth-name.clientWidth+10);name.toggleClass("is-overflowing",distance>2);name.style.setProperty("--marquee-distance",`${distance}px`)}
  private renderOtherGroupRow(tree:HTMLElement,count:number):void{this.syncFallbackColor();const group=this.plugin.settings.other,name=this.plugin.settings.groups.length?"Everything Else":"Everything",row=tree.createDiv({cls:"beautiful-group-row beautiful-group-other",attr:{"data-group-id":"other"}});row.style.setProperty("--group-color",group.color);const shown=row.createEl("input",{type:"checkbox",attr:{"aria-label":`${name}: ${count} Nodes`}});shown.checked=group.visible;shown.onchange=()=>{this.pushHistory();group.visible=shown.checked;this.plugin.settings.otherVisible=shown.checked;this.applyGroupChanges()};const swatch=row.createEl("button",{cls:"beautiful-group-swatch",attr:{"aria-label":`Change ${name} Color`}});swatch.style.backgroundColor=group.color;const color=row.createEl("input",{type:"color",cls:"beautiful-group-color"});color.value=group.color;color.onpointerdown=()=>this.pushHistory();swatch.onclick=()=>color.click();color.oninput=()=>{group.color=color.value;group.colorMode="custom";row.style.setProperty("--group-color",group.color);swatch.style.backgroundColor=color.value;this.applyPresentationChanges()};const icon=row.createEl("input",{type:"text",cls:"beautiful-group-icon",value:group.icon||"📂",attr:{"aria-label":`${name} Icon`}});this.bindIconEditor(icon,()=>group.icon,value=>group.icon=value,"📂");const nameEl=row.createSpan({cls:"beautiful-group-name",attr:{"aria-label":`${name}: ${count} Nodes`}});nameEl.createSpan({cls:"beautiful-group-name-text",text:name});const reset=row.createEl("button",{cls:"beautiful-group-color-reset",attr:{"aria-label":`Reset ${name} color to ${this.plugin.settings.groupPalette}`}});setIcon(reset,"rotate-ccw");reset.onclick=()=>{this.pushHistory();group.colorMode="palette";this.syncFallbackColor();this.applyPresentationChanges();this.createPanels()}}
  private renderRootIndexRow(tree:HTMLElement):void{const setting=this.plugin.settings.rootIndex,row=tree.createDiv({cls:"beautiful-group-row beautiful-root-index"}),toggle=row.createEl("button",{cls:`beautiful-root-toggle${setting.enabled?" is-on":""}`,attr:{"aria-label":"Toggle root index styling"}});toggle.onclick=()=>{this.pushHistory();setting.enabled=!setting.enabled;toggle.toggleClass("is-on",setting.enabled);this.applyPresentationChanges()};const swatch=row.createEl("button",{cls:"beautiful-group-swatch"});swatch.style.backgroundColor=setting.color;const color=row.createEl("input",{type:"color",cls:"beautiful-group-color"});color.value=setting.color;color.onpointerdown=()=>this.pushHistory();swatch.onclick=()=>color.click();color.oninput=()=>{setting.color=color.value;swatch.style.backgroundColor=color.value;this.applyPresentationChanges()};const icon=row.createEl("input",{type:"text",cls:"beautiful-group-icon",value:setting.icon||DEFAULT_ROOT_ICON});this.bindIconEditor(icon,()=>setting.icon,value=>setting.icon=value,DEFAULT_ROOT_ICON);row.createSpan({cls:"beautiful-group-name",text:"Root"});const linked=row.createEl("label",{cls:"beautiful-root-linked"}),linkedBox=linked.createEl("input",{type:"checkbox"});linkedBox.checked=setting.includeLinked;linked.createSpan({text:"Include Linked"});linkedBox.onchange=()=>{this.pushHistory();setting.includeLinked=linkedBox.checked;this.applyPresentationChanges()}}
  private addGroupsPresetControls(body:HTMLElement):void {
    const settings=this.plugin.settings;
    this.createPresetControls(body,"Groups",settings.groupPresets,
      ()=>({groups:settings.groups,automaticGroups:settings.automaticGroups,excludedRoots:settings.excludedRoots,other:settings.other,rootIndex:settings.rootIndex,paletteId:settings.groupPalette,lensOpacity:settings.display.lensOpacity,lensRadius:settings.display.lensRadius}),
      preset=>{
        settings.groups=preset.groups;
        settings.automaticGroups=preset.automaticGroups??false;
        settings.excludedRoots=preset.excludedRoots??[];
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
  private applyPresentationChanges(syncCollision=true):void{applyDerivedNodePresentation(this.model.nodes,this.model.edges,this.plugin.settings);this.minRadius=Math.min(...this.model.nodes.map(node=>node.radius));this.maxRadius=Math.max(...this.model.nodes.map(node=>node.radius));for(const node of this.model.nodes){if(this.hasPermanentLabel(node))this.ensureLabel(node);const view=this.views.get(node.id);if(view?.icon)view.icon.texture=this.iconTexture(node.icon);if(view)this.drawLabelBackground(view);}const collisionRadiusChanged=syncCollision&&this.syncCollisionWeights();this.lensGeometryDirty=true;this.labelLayoutDirty=true;void this.plugin.persistData();this.changedFor("node-presentation",{collisionRadiusChanged})}
  private applyGroupChanges():void {
    this.visibilityLookup=undefined;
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
  private removeFolderGroup(root:string):void{
    const settings=this.plugin.settings;
    settings.groups=settings.groups.filter(group=>group.root!==root);
    if(!root.includes("/")&&settings.automaticGroups)
      settings.excludedRoots=[...new Set([...(settings.excludedRoots??[]),root])];
  }
  private analyzeAndAutoGroup():void{
    const settings=this.plugin.settings;
    const result=inventoryGroups(this.model.inventory?.keys()??this.model.nodes.map(n=>n.path),settings,true);
    this.pushHistory();
    settings.automaticGroups=true;
    settings.excludedRoots=[];
    settings.groups=result.groups;
    const roots=new Set(result.groups.map(group=>group.root));
    this.activeLenses=new Set([...this.activeLenses].filter(path=>roots.has(path)));
    this.applyGroupChanges();
    new Notice(`Groups refreshed: ${result.added} added, ${result.retained} retained, ${result.removed} removed.`);
  }
  private deleteAllGroups():void{const key="delete-all-groups",now=Date.now();if((this.presetOverwriteArmed.get(key)??0)<now){this.presetOverwriteArmed.set(key,now+5000);new Notice("Click delete all groups again within 5 seconds to confirm.");return}this.presetOverwriteArmed.delete(key);this.pushHistory();this.plugin.settings.groups=[];this.plugin.settings.automaticGroups=false;this.plugin.settings.excludedRoots=[];this.activeLenses.clear();this.applyGroupChanges();new Notice("All groups deleted. Nodes now use everything styling.")}
  private createForcesPanel():void {this.createPanel("forces","Forces",body=>{
    type ForceKey=keyof BeautifulGraphSettings["forces"];
    const handles=new Map<ForceKey,NumericControlHandle>(),add=(host:HTMLElement,key:ForceKey,label:string,min:number,max:number,step:number)=>handles.set(key,this.numericControl(host,{label,value:this.plugin.settings.forces[key]??1,resetValue:DEFAULT_FORCES[key]??1,min,max,step,onChange:(value,final)=>{this.plugin.settings.forces[key]=value;this.labelLayoutDirty=true;if(final)void this.plugin.persistData();if(key==="drift")this.syncPersistentMotion();else this.updateForces()}}));
    add(body,"center","Center Force",0,1,.001);add(body,"repel","Repel Force",0,20,.01);add(body,"link","Link Force",0,1,.001);add(body,"distance","Link Distance",30,500,1);
    add(body,"drift","Drift Force",0,MAX_DRIFT_FORCE,.01);
    add(body,"aspect","Horizontal Stretch",1,MAX_HORIZONTAL_STRETCH,.01);
    const sync=()=>{for(const [key,handle] of handles)handle.setValue(this.plugin.settings.forces[key]??1)};
    const reset=body.createEl("button",{cls:"beautiful-panel-reset",text:"Reset forces"});reset.onclick=()=>{this.pushHistory();const previous=this.plugin.settings.forces;this.plugin.settings.forces={...DEFAULT_FORCES};sync();void this.plugin.persistData();this.updateForces(previous)};this.addPresetControls(body,"forces",sync);
  })}
  private createDisplayPanel():void {this.createPanel("display","Display",body=>{
    body.createDiv({text:"File types"});
    const types=scopeTypes(this.model.inventory??new Map<string,string>(),this.folderScope);
    const row=body.createDiv({cls:"beautiful-group-shortcuts beautiful-file-types",attr:{role:"group","aria-label":"File types"}});
    if(!types.length)row.createSpan({text:"No supported files in this folder"});
    for(const type of types){
      const display=this.plugin.settings.display;
      const button=row.createEl("button",{type:"button",cls:"beautiful-group-shortcut",text:type.toUpperCase(),
        attr:{"aria-label":"Show ."+type+" files","aria-pressed":String(display.fileTypes.includes(type))}});
      if(type.length>4)button.setAttribute("data-long","");
      button.onclick=()=>{
        this.pushHistory();
        const enabled=new Set(display.fileTypes);
        if(enabled.has(type))enabled.delete(type);else enabled.add(type);
        display.fileTypes=[...enabled];
        button.setAttribute("aria-pressed",String(enabled.has(type)));
        this.scheduleModelRefresh();
        void this.plugin.persistData();
      };
    }
    type DisplayKey="labelThreshold"|"nodeSize"|"linkThickness"|"glow"|"glowSize"|LabelDisplayKey;
    const controls=new Map<DisplayKey,()=>void>();
    const add=(key:DisplayKey,label:string,min:number,max:number|(()=>number),step:number,percentage=false)=>{
      const units=percentage?100:1;
      const read=()=>this.plugin.settings.display[key]??DEFAULT_DISPLAY[key];
      const toPanelUnits=(value:number)=>percentage?Math.round(value*units):value;
      const shown=()=>toPanelUnits(read());
      const handle=this.numericControl(body,{label,value:shown(),resetValue:toPanelUnits(DEFAULT_DISPLAY[key]),min,max,step,onChange:(value,final)=>{
        const previous=read(),next=value/units;
        this.plugin.settings.display[key]=next;
        if(key==="nodeSize")this.updateNodeScale(final)
        if(final)void this.plugin.persistData();
        if(percentage){if(previous!==next)this.changedFor("label-presentation")}
        else this.renderGraph();
      }});
      controls.set(key,()=>handle.setValue(shown()));
    };
    add("labelThreshold","Label Threshold",0,MAX_LABEL_THRESHOLD,1);add("nodeSize","Node Size ×",0,5,.01);add("linkThickness","Link Size",0,32,.01);add("glow","Glow",0,4,.01);add("glowSize","Glow Size",0,12,.01);
    for(const key of LABEL_DISPLAY_KEYS){
      const {label,min,max}=LABEL_DISPLAY_CONTROLS[key];
      add(key,label,min*100,max*100,1,true);
    }
    const sibling=this.toggle(body,"Show Sibling Links",this.plugin.settings.display.showSiblingLinks,v=>{this.plugin.settings.display.showSiblingLinks=v;void this.plugin.persistData();this.changedFor("link-presentation")});
    const orphans=this.toggle(body,"Show Orphans",this.plugin.settings.display.showOrphans,v=>{this.plugin.settings.display.showOrphans=v;this.applyGroupChanges()});
    const sync=()=>{for(const control of controls.values())control();sibling.checked=this.plugin.settings.display.showSiblingLinks;orphans.checked=this.plugin.settings.display.showOrphans};
    const reset=body.createEl("button",{cls:"beautiful-panel-reset",text:"Reset display"});reset.onclick=()=>{this.pushHistory();this.plugin.settings.display=normalizeDisplay(undefined);this.scheduleModelRefresh();sync();this.updateNodeScale(true);void this.plugin.persistData();this.applyGroupChanges();this.renderGraph()};this.addPresetControls(body,"display",sync);
  })}
  private createAmbiencePanel():void {this.createPanel("ambience","Ambience",body=>{
    type AmbienceKey=Exclude<keyof BeautifulGraphSettings["ambience"],"colorReference">;
    const handles=new Map<AmbienceKey,NumericControlHandle>(),add=(key:AmbienceKey,label:string,min:number,max:number,step:number)=>handles.set(key,this.numericControl(body,{label,value:this.plugin.settings.ambience[key],resetValue:DEFAULT_AMBIENCE[key],min,max,step,onChange:(value,final)=>{this.plugin.settings.ambience[key]=value;this.ambientDust?.settingsChanged();if(final)void this.plugin.persistData()}}));
    add("vignette","Vignette",0,1,.01);add("brightness","Brightness",0,MAX_AMBIENCE_BRIGHTNESS,.01);add("hue","Hue",-180,180,1);add("saturation","Saturation",0,MAX_AMBIENCE_SATURATION,.01);add("speed","Speed",0,2,.01);add("count","Density",0,MAX_DUST_COUNT,1);add("irregularity","Irregularity",0,3,.01);add("particleSize","Particle Size",.25,5,.01);add("dustFade","Dust Fade",0,1,.01);add("dustBoost","Dust Boost",0,1,.01);
    const sync=()=>{for(const [key,handle] of handles)handle.setValue(this.plugin.settings.ambience[key])};
    const reset=body.createEl("button",{cls:"beautiful-panel-reset",text:"Reset ambience"});reset.onclick=()=>{this.pushHistory();this.plugin.settings.ambience={...DEFAULT_AMBIENCE};sync();this.ambientDust?.settingsChanged();void this.plugin.persistData()};this.addPresetControls(body,"ambience",sync);
  }, global => {
    global.createEl("button", { text: "Reset GUI" }).onclick = () => this.resetGui();
  })}
  private createGuiDock():void {
    this.contentEl.querySelector(".beautiful-gui-dock")?.remove();
    const dock=this.contentEl.createDiv({cls:"beautiful-gui-dock"}),switches=dock.createDiv({cls:"beautiful-panel-switches"});
    for(const [id,label] of [["groups","G"],["forces","F"],["display","D"],["ambience","A"]] as const)
      switches.createEl("button",{text:label,attr:{"aria-label":"Show "+id+" panel"}}).onclick=()=>{this.activePanelId=id;this.layoutPanels()};
    const hint = this.contentEl.createDiv({ cls: "beautiful-graph-gestures" });
    for (const [gesture, action] of [
      ["Wheel drag", "Pan"],
      ["Scroll", "Zoom"],
      ["Drag node", "Move node"],
      ["Left drag on canvas", "Lasso select"],
      ["Right drag", "Box select"],
      ["Ctrl+C", "Copy paths"],
    ]) {
      hint.createSpan({cls:"beautiful-graph-gesture-input",text:gesture});
      hint.createSpan({text:action});
    }
    this.gestureHint = hint;
    this.layoutPanels();
  }

  private orderedGroups() {
    return this.plugin.settings.groups.slice().sort((a,b)=>a.order-b.order||a.root.localeCompare(b.root));
  }

  private groupDisplayName(path: string): string {
    return displayDirectory(path.split("/").at(-1)??path,this.plugin.settings.replaceUnderscores,this.plugin.settings.capitalizeDirectories);
  }

  private syncGroupShortcuts(): void {
    const groups=this.orderedGroups().filter(group=>group.visible);
    const list=this.groupShortcuts??=this.contentEl.createDiv({
      cls:"beautiful-group-shortcuts",attr:{role:"group","aria-label":"Folder bubbles"},
    });
    const desired=new Set(groups.map(group=>group.root));
    for(const [path,button] of this.groupShortcutButtons){
      if(desired.has(path))continue;
      if(this.previewLens===path)this.setFolderLensPreview(undefined);
      button.remove();
      this.groupShortcutButtons.delete(path);
    }
    for(const [index,group] of groups.entries()){
      const path=group.root;
      let button=this.groupShortcutButtons.get(path);
      if(!button){
        button=list.createEl("button",{type:"button",cls:"beautiful-group-shortcut"});
        this.groupShortcutButtons.set(path,button);
        button.onpointerenter=event=>{if(event.pointerType!=="touch")this.setFolderLensPreview(path)};
        button.onpointerleave=()=>{if(this.previewLens===path)this.setFolderLensPreview(undefined)};
        button.onclick=()=>this.toggleFolderLens(path);
      }
      if(list.children.item(index)!==button)list.insertBefore(button,list.children.item(index));
      button.textContent=this.groupDisplayName(path);
      button.setAttribute("aria-pressed",String(this.activeLenses.has(path)));
      button.style.setProperty("--group-color",group.color);
    }
  }

  private positionPanelGuides(): void {
    const pane=this.contentEl.getBoundingClientRect();
    const dock=this.contentEl.querySelector<HTMLElement>(".beautiful-gui-dock");
    const visiblePanel=(selector:string)=>{
      const panel=this.contentEl.querySelector<HTMLElement>(selector);
      return panel?.getClientRects().length?panel:undefined;
    };
    const groups=visiblePanel(".beautiful-panel-groups"), ambience=visiblePanel(".beautiful-panel-ambience");
    const place=(guide:HTMLElement,rect:DOMRect,bottom=rect.bottom)=>{
      guide.style.left=Math.max(6,Math.min(rect.left-pane.left+8,pane.width-guide.offsetWidth-6))+"px";
      guide.style.top=Math.max(6,Math.min(bottom-pane.top+7,pane.height-guide.offsetHeight-6))+"px";
    };
    const shortcuts=this.groupShortcuts, groupAnchor=groups??dock;
    if(shortcuts&&groupAnchor){
      shortcuts.hidden=!shortcuts.childElementCount||!!groups&&!groups.classList.contains("is-collapsed");
      if(shortcuts.hidden)this.setFolderLensPreview(undefined);
      else {
        const rect=groupAnchor.getBoundingClientRect();
        shortcuts.style.width=Math.max(0,Math.min(pane.width-20,Math.max(170,rect.width-12)))+"px";
        place(shortcuts,rect);
      }
    }
    const hint=this.gestureHint, ambienceAnchor=ambience??dock;
    if(hint&&ambienceAnchor){
      const rect=ambienceAnchor.getBoundingClientRect();
      const bottom=!groups&&!ambience&&shortcuts&&!shortcuts.hidden?shortcuts.getBoundingClientRect().bottom:rect.bottom;
      hint.style.width=Math.max(0,Math.min(210,pane.width-16))+"px";
      place(hint,rect,bottom);
    }
  }

  private toggleAllPanels(collapsed: boolean): void {
    this.pushHistory();
    for (const id of ["groups", "forces", "display", "ambience"]) {
      const state = this.plugin.settings.panels[id];
      if (state) state.collapsed = collapsed;
    }
    this.createPanels();
    this.changedFor("panel");
    void this.plugin.persistData();
  }

  private resetGui():void{this.pushHistory();for(const id of ["groups","forces","display","ambience"]){const state=this.plugin.settings.panels[id]??={visible:true,collapsed:false};Object.assign(state,{x:.03,y:.03,width:.13,collapsed:false,pinned:true,autoHeight:true});delete state.height;delete state.legacyPixels;this.plugin.settings.panels[id]=state}void this.plugin.persistData();this.createPanels()}
  private panelDefaults(_id:string):{x:number;y:number;width:number;height:number}{return{x:.03,y:.03,width:.13,height:.4}}
  private applyPanelGeometry(panel:HTMLElement,id:string,anchorId=id):void {
    const state=this.plugin.settings.panels[id],w=this.contentEl.clientWidth,h=this.contentEl.clientHeight;
    if(!state||w<=0||h<=0)return;
    const migrated=resolveLegacyPanelGeometry(state,w,h),fallback=this.panelDefaults(id);
    const minWidth=Math.min(190,w*.94),width=Math.max(minWidth,Math.min(w*.94,(state.width??fallback.width)*w));
    const collapsedHeight=42;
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
  private layoutPanels():void{const w=this.contentEl.clientWidth,h=this.contentEl.clientHeight,single=this.isSinglePanelLayout(),compact=single||w<1100||h<720;this.contentEl.toggleClass("is-single-panel",single);this.contentEl.toggleClass("is-compact-layout",compact);for(const panel of Array.from(this.contentEl.querySelectorAll<HTMLElement>(".beautiful-graph-panel[data-panel-id]"))){const id=panel.dataset.panelId!,active=id===this.activePanelId;panel.toggleClass("is-active-panel",active);panel.style.display=single&&!active?"none":"";if(!single||active)this.applyPanelGeometry(panel,id,single?"groups":id)}for(const name of Array.from(this.contentEl.querySelectorAll<HTMLElement>(".beautiful-group-name"))){const label=name.querySelector<HTMLElement>(".beautiful-group-name-text");if(label)this.updateGroupNameOverflow(name,label)}this.positionPanelGuides()}
  private createPanel(id:string,title:string,fill:(body:HTMLElement)=>void,fillGlobal?:(global:HTMLElement)=>void):void {
    const state=this.plugin.settings.panels[id]??={visible:true,collapsed:false};
    const panel=this.contentEl.createDiv({cls:`beautiful-graph-panel beautiful-panel-${id}`,attr:{"data-panel-id":id}});panel.style.zIndex=String(state.z??10);panel.toggleClass("is-collapsed",state.collapsed);
    const head=panel.createDiv({cls:"beautiful-panel-head"});head.createSpan({text:title});const actions=head.createDiv({cls:"beautiful-panel-actions"}),pin=actions.createEl("button",{cls:"beautiful-panel-pin",attr:{"aria-label":state.pinned===false?"Pin panel to margin":"Unpin panel from margin","aria-pressed":String(state.pinned!==false)}}),collapse=actions.createEl("button",{cls:"beautiful-panel-collapse",text:state.collapsed?"+":"−",attr:{"aria-expanded":String(!state.collapsed),"aria-label":state.collapsed?"Expand all panels":"Collapse all panels"}}),global=fillGlobal?panel.createDiv({cls:"beautiful-ambience-global"}):undefined,body=panel.createDiv({cls:"beautiful-panel-body"});setIcon(pin,"pin");pin.toggleClass("is-pinned",state.pinned!==false);if(global&&fillGlobal)fillGlobal(global);
    pin.onclick=e=>{e.stopPropagation();this.pushHistory();state.pinned=state.pinned===false;pin.toggleClass("is-pinned",state.pinned);pin.setAttr("aria-pressed",String(state.pinned));pin.setAttr("aria-label",state.pinned?"Unpin panel from margin":"Pin panel to margin");this.applyPanelGeometry(panel,id);if(!state.pinned){const w=this.contentEl.clientWidth,h=this.contentEl.clientHeight;if(w>0&&h>0){state.x=panel.offsetLeft/w;state.y=panel.offsetTop/h}}void this.plugin.persistData()};
    collapse.onclick = event => {
      event.stopPropagation();
      this.toggleAllPanels(!state.collapsed);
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
    const render=(value:number):number=>{const spec=specification(),next=clampNumericValue(value,spec);current=next;readout.value=formatNumericValue(next);setTooltip(readout,`${config.label} · ${formatNumericValue(next)} (${formatNumericValue(spec.min)} to ${formatNumericValue(spec.max)})`);return next};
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
    reset.onclick=()=>{this.pushHistory();apply(config.resetValue,true)};setTooltip(label,`${config.label} (${formatNumericValue(specification().min)} to ${formatNumericValue(specification().max)})`);
    const synchronize=(value:number)=>{const next=render(value);if(next!==value)config.onChange(next,true);return next};synchronize(config.value);return{readout,setValue:synchronize};
  }
  private toggle(body:HTMLElement,label:string,value:boolean,onChange:(v:boolean)=>void):HTMLInputElement {const row=body.createEl("label");row.createSpan({text:label});const input=row.createEl("input",{type:"checkbox"});input.checked=value;input.onchange=()=>{this.pushHistory();onChange(input.checked)};return input}
  private addPresetControls(body:HTMLElement,kind:"forces"|"display"|"ambience",sync:()=>void):void {
    const settings=this.plugin.settings;
    if(kind==="forces"){
      this.createPresetControls(body,"Forces",settings.forcePresets,()=>settings.forces,preset=>{
        const previous=settings.forces;
        settings.forces={...DEFAULT_FORCES,...preset};
        this.updateForces(previous);
        sync();
        void this.plugin.persistData();
      });
    }else if(kind==="display"){
      this.createPresetControls(body,"Display",settings.displayPresets,()=>settings.display,preset=>{
        settings.display=normalizeDisplay(preset);this.scheduleModelRefresh();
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
    const picker=fields.createEl("select",{attr:{"data-graph-editor":""}});
    setTooltip(picker,`Choose a saved ${panel} preset`);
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
  private moveNodeDrag(event:PointerEvent):void{const bounds=this.nodeDragBounds,node=this.dragged,state=this.dragState;if(!bounds||!node||!state)return;const disposition=dragPointerDisposition(state.pointerId,event.pointerId,event.buttons);if(disposition==="foreign")return;this.dragButtons=event.buttons;if(disposition==="release"){this.releaseNode(event.pointerId,false,event.timeStamp);return}const moved=moveDrag(state,{x:event.clientX,y:event.clientY},bounds,{scale:this.scale,x:this.offset.x,y:this.offset.y}),started=startsPhysicsDrag(state.moved,moved.state.moved);this.dragState=moved.state;if(!moved.state.moved)return;if(this.search)this.searchChangedLayout=true;this.physicsFrozen=false;if(!this.worker){node.x=moved.position.x;node.y=moved.position.y}if(started)this.worker?.postMessage({type:"dragStart",version:WORKER_PROTOCOL_VERSION,id:node.id,...moved.position});this.pendingDrag={id:node.id,...moved.position};if(!this.dragFrame)this.dragFrame=window.requestAnimationFrame(()=>{this.dragFrame=0;if(this.pendingDrag)this.worker?.postMessage({type:"dragMove",version:WORKER_PROTOCOL_VERSION,...this.pendingDrag});this.pendingDrag=undefined});this.hovered=node;this.focusTarget=1;this.queueRender()}
  private applyShapeSelection(points: readonly SelectionPoint[], additive: boolean): void {
    const selected = additive ? new Set(this.selectedFocusIds) : new Set<string>();
    for (const { node, surface } of this.views.values()) {
      if (!node.visible || !surface.visible) continue;
      const center = { x: surface.x * this.scale + this.offset.x, y: surface.y * this.scale + this.offset.y };
      if (containsSelectionPoint(points, center)) selected.add(node.id);
    }
    if (!selected.size) {
      this.unpinFocus();
      return;
    }
    this.cancelHoverIntent();
    this.hideTooltip();
    this.selectedFocusIds = selected;
    this.focusPinned = true;
    this.hovered = undefined;
    this.setFocusLayers();
    this.renderGraph();
    this.animateFocus(1);
  }

  private bindNavigation(host: HTMLElement): void {
    const overlay = host.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
    const outline = host.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
    overlay.classList.add("beautiful-selection-overlay");
    overlay.setAttribute("aria-hidden", "true");
    overlay.append(outline);
    host.append(overlay);

    type Gesture = { id: number; button: number; start: SelectionPoint; last: SelectionPoint;
      moved: boolean; panSample?: { at:number; vx:number; vy:number }; points: SelectionPoint[]; node?: GraphNode; ctrl: boolean; additive: boolean };
    let gesture: Gesture | undefined;
    let origin: SelectionPoint | undefined;
    const point = (event: PointerEvent): SelectionPoint => {
      const bounds = origin ?? host.getBoundingClientRect();
      return { x: event.clientX - bounds.x, y: event.clientY - bounds.y };
    };
    const update = (event: PointerEvent, current: Gesture): void => {
      const next = point(event);
      if (!current.moved) {
        if (Math.hypot(next.x - current.start.x, next.y - current.start.y) < 4) return;
        current.moved = true;
        this.takeManualCamera();
        this.zoomTarget = undefined;
        if (current.button !== 1) {
          this.movingSelection = true;
          this.syncPersistentMotion();
        }
      }
      if (current.button === 1) {
        const dx=next.x-current.last.x,dy=next.y-current.last.y;
        if (dx || dy) {
          const now=event.timeStamp,previous=current.panSample,interval=Math.max(8,now-(previous?.at??now-16));
          const weight=previous&&interval<55?.55:1;
          current.panSample={at:now,vx:(previous?.vx??0)*(1-weight)+dx/interval*weight,vy:(previous?.vy??0)*(1-weight)+dy/interval*weight};
        }
        this.offset.x += dx;
        this.offset.y += dy;
        if (!this.panTransformPending) {
          this.panTransformPending = true;
          this.changedFor("camera");
        }
      } else {
        const last = current.points.at(-1)!;
        if (current.button === 0 && (last.x !== next.x || last.y !== next.y)) current.points.push(next);
        const points = current.button === 2 ? marqueeCorners(current.start, next) : current.points;
        outline.setAttribute("d", "M" + points.map(p => p.x + " " + p.y).join("L") + "Z");
      }
      current.last = next;
    };
    const finish = (event?: PointerEvent): void => {
      const current = gesture;
      if (!current) return;
      gesture = undefined;
      origin = undefined;
      outline.removeAttribute("d");
      if (host.hasPointerCapture(current.id)) host.releasePointerCapture(current.id);
      if (this.movingSelection) {
        this.movingSelection = false;
        this.syncPersistentMotion();
      }
      if (!event) {this.nodeClickState=undefined;return}
      if(current.ctrl||current.button!==0)this.nodeClickState=undefined;
      const { node } = current;
      if (current.moved) {
        this.nodeClickState = undefined;
        if (current.button === 1) {
          const sample=current.panSample;
          if (sample && event.timeStamp-sample.at<85) {
            const transform=this.cameraTransform(),glide=panGlide(transform,sample.vx,sample.vy);
            if(Math.hypot(glide.target.x-transform.x,glide.target.y-transform.y)>.2){
              this.moveCamera(glide.target,"manual");
              if(this.zoomTarget)this.cameraTransition={transform,elapsed:0,duration:glide.duration,mode:"pan"};
            }
          }
        } else {
          const points = current.button === 2 ? marqueeCorners(current.start, current.last) : current.points;
          this.applyShapeSelection(points, current.additive);
        }
      } else if (current.button === 2 && node) {
        this.contextMenu(node, event.clientX, event.clientY);
      } else if (current.button === 0) {
        if (!node) {
          this.nodeClickState = undefined;
          this.unpinFocus();
        } else if (current.ctrl) {
          this.openNodeInTab(node);
        } else {
          const click = registerNodeClick(this.nodeClickState, node.id, event.timeStamp, false);
          this.nodeClickState = click.next;
          if (click.doubleClick) this.openNode(node);
          else this.pinFocus(node, current.additive);
        }
      }
      this.focusSearchSoon();
    };
    this.cancelNavigation = finish;
    host.oncontextmenu = event => event.preventDefault();
    host.onpointerdown = event => {
      const pressed = this.pressedNode;
      this.pressedNode = undefined;
      if (gesture || this.dragged || event.button < 0 || event.button > 2 || this.isPointerOccluded(event.clientX, event.clientY)) return;
      event.preventDefault();
      if(event.button===1){this.takeManualCamera();this.zoomTarget=undefined;}
      const bounds = host.getBoundingClientRect();
      origin = { x: bounds.left, y: bounds.top };
      const start = point(event);
      gesture = { id: event.pointerId, button: event.button, start, last: start, points: [start], moved: false,
        node: pressed?.pointerId === event.pointerId ? pressed.node : event.button===0?this.nearbyHoveredNode(start.x,start.y):undefined, ctrl: event.ctrlKey, additive: event.shiftKey };
      this.cancelHoverIntent();
      this.clearHoverImmediate();
      host.setPointerCapture(event.pointerId);
      this.restoreSearchFocus({ leaveEditor: true });
    };
    host.onpointermove = event => {
      if (this.dragged && this.dragState?.pointerId === event.pointerId) { this.moveNodeDrag(event); return; }
      if (gesture?.id === event.pointerId) { update(event, gesture); return; }
      if (this.isPointerOccluded(event.clientX, event.clientY)) { this.clearHoverImmediate(); return; }
      if (this.hovered) {
        const p = point(event);
        const dx = (p.x - this.offset.x) / this.scale - this.hovered.x;
        const dy = (p.y - this.offset.y) / this.scale - this.hovered.y;
        if (Math.hypot(dx, dy) > this.nodeWorldRadius(this.hovered) + 6 / this.scale) this.clearHover();
      }
    };
    host.onpointerup = event => {
      if (gesture?.id === event.pointerId && gesture.button === event.button) {
        update(event, gesture);
        finish(event);
      }
      if (event.button === 0) this.releaseNode(event.pointerId,false,event.timeStamp);
    };
    host.onpointercancel = event => {
      if (gesture?.id === event.pointerId) finish();
      this.releaseNode(event.pointerId, true);
    };
    host.onlostpointercapture = event => { if (gesture?.id === event.pointerId) finish(); };
    host.onpointerleave = () => { if (!this.dragged && !gesture) { this.cancelHoverIntent(); this.clearHover(); } };
    host.onwheel=e=>{if(gesture){e.preventDefault();return}if(this.isPointerOccluded(e.clientX,e.clientY))return;e.preventDefault();this.takeManualCamera();this.focusSearchSoon();this.clearHoverImmediate();this.lastZoomInputAt=performance.now();this.zoomTailLayoutComplete=false;this.labelLayoutDirty=true;const rect=host.getBoundingClientRect(),px=e.clientX-rect.left,py=e.clientY-rect.top,target=Math.max(MIN_GRAPH_SCALE,Math.min(5,(this.zoomTarget?.scale??this.scale)*Math.exp(-e.deltaY*.001)));const base=this.zoomTarget??{scale:this.scale,x:this.offset.x,y:this.offset.y},gx=(px-base.x)/base.scale,gy=(py-base.y)/base.scale;this.moveCamera({scale:target,x:px-gx*target,y:py-gy*target},"manual");this.dustWheelPivot={x:px,y:py}};
  }
  private startupCameraTarget():{scale:number;x:number;y:number}|undefined{const bounds=this.visibleBounds();if(!bounds)return;const center=viewportCenter(this.cameraViewport());return{scale:this.scale,x:center.x-(bounds.minX+bounds.maxX)/2*this.scale,y:center.y-(bounds.minY+bounds.maxY)/2*this.scale}}
  private startupCameraResidual():number{const target=this.startupCameraTarget();return target?Math.hypot(target.x-this.offset.x,target.y-this.offset.y):0}
  private applyCameraTransform(parallax = this.cameraMode !== "automatic", schedule = true):void {
    for(const layer of [this.world,this.focusWorld,this.tetherWorld,this.labelWorld]){
      layer.position.set(this.offset.x,this.offset.y);
      layer.scale.set(this.scale);
    }
    this.ambientDust?.cameraChanged({scale:this.scale,x:this.offset.x,y:this.offset.y},parallax,this.dustWheelPivot);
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
    const followingOverview=!this.search&&
      (this.startupPhase==="settling"&&!this.awaitingInitialCoordinates ||
        this.searchReturnFitRevision!==undefined&&this.searchReturnFitRevision===this.workerGeneration);
    const readySearch=!!this.search&&!this.searchPreview&&this.searchMatches.size>0;
    const followingSettled=this.startupPhase==="complete"&&(!this.search||readySearch)&&!this.dragged;
    const automatic=this.cameraMode==="automatic"&&!this.cameraManual&&!this.cameraTransition;
    const following=(followingOverview||(!this.search||readySearch)&&now<this.framingUntil)&&automatic;
    if((following||followingSettled&&automatic)&&now>=this.nextFrameSample){
      this.nextFrameSample=now+(followingOverview?65:readySearch?180:followingSettled?350:34);
      if(followingOverview||followingSettled||readySearch)this.followLiveOverview(now);
      else {
        const bounds=this.visibleBounds();
        if(bounds){
          const target=this.fittedCamera(bounds),current=this.zoomTarget??this.cameraTransform();
          if(Math.hypot(target.x-current.x,target.y-current.y)>3||Math.abs(Math.log(target.scale/current.scale))>.012){
            this.zoomTarget=target;
            this.zoomAnimating=true;
          }
        }
      }
    }
    const target=this.zoomTarget;
    if(!target){this.zoomAnimating=false;if(following)this.renderIdle.changed();return}
    const current=this.cameraTransform(),reduced=this.graphWindow().matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const transition = this.cameraTransition;
    const start = transition?.transform ?? current;
    const progress = transition ? Math.min(1, (transition.elapsed += delta) / transition.duration) : undefined;
    const blend = transition && progress!==undefined ? cameraTransitionProgress(progress,transition.mode) : 1 - Math.exp(-delta / 160);
    const next = reduced ? target : this.cameraMode === "manual" || transition ? {
      scale: start.scale + (target.scale - start.scale) * blend,
      x: start.x + (target.x - start.x) * blend,
      y: start.y + (target.y - start.y) * blend,
    } : stepCamera(current, target, delta, this.easingOverview ? this.search?720:540 : 170);
    const moving=!reduced&&(progress!==undefined ? progress<1 : this.cameraMode==="automatic"
      ? cameraScreenDelta(next,target,this.lastViewport??this.cameraViewport())>.08
      : Math.abs(Math.log(target.scale/next.scale))>.001||Math.hypot(target.x-next.x,target.y-next.y)>.2);
    const camera=moving?next:target;
    this.scale=camera.scale;this.offset={x:camera.x,y:camera.y};
    this.applyCameraTransform(!reduced&&(this.cameraMode!=="automatic"||transition?.mode==="recenter"),false);
    if(!moving){
      this.zoomTarget=undefined;
      this.zoomAnimating=false;
      this.easingOverview=false;
      this.dustWheelPivot=undefined;
      this.cameraTransition=undefined;
      if(!this.zoomTailLayoutComplete)this.labelLayoutDirty=true;
      if(this.startupPhase==="complete"&&this.startupMetrics?.cameraStableAt===undefined)this.recordStartupCameraStable(now);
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
    if(this.motionInput)this.motionInput.checked=this.plugin.settings.persistentMotion;
    this.syncPersistentMotion();
    if(previous.display.nodeSize!==display.nodeSize){this.updateNodeScale(true)}
    if(previous.display.showLinkedInSearch!==display.showLinkedInSearch){
      if(this.linkedSearchInput)this.linkedSearchInput.checked=display.showLinkedInSearch;
      if(this.search&&this.searchTimer===undefined)void this.applySearch(this.search);
    }
    if(JSON.stringify(previous.pinnedLabelPaths)!==JSON.stringify(this.plugin.settings.pinnedLabelPaths))this.refreshPinnedLabels();
    if(JSON.stringify(previous.display.fileTypes)!==JSON.stringify(display.fileTypes))this.scheduleModelRefresh();
    if(groupChanged||orphanChanged)this.applyGroupChanges();else this.createPanels();
    if(forceChanged)this.updateForces(previous.forces);
    if(ambienceChanged)this.ambientDust?.settingsChanged();
    if(displayChanged||groupChanged||forceChanged)this.renderGraph();
  }
  private syncCollisionWeights():boolean {
    if(!this.worker)return false;
    const changed=changedCollisionWeights(this.model.nodes,this.radiusMultiplier,this.workerCollisionRadii,node=>this.collisionNodeRadius(node));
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

  private scheduleModelRefresh(delay=120):void {
    if(this.closed)return;if(this.startupPhase!=="complete"&&this.startupPhase!=="degraded"&&!(this.startupPhase==="settling"&&this.worker)){if(this.startupPhase==="building"||this.startupPhase==="prepared"||this.startupPhase==="settling")this.pendingModelRefresh=true;return}
    if(this.modelRefreshTimer)window.clearTimeout(this.modelRefreshTimer);
    this.modelRefreshTimer=window.setTimeout(()=>{
      this.modelRefreshTimer=undefined;
      if(this.closed||this.startupPhase!=="complete"&&this.startupPhase!=="degraded"&&this.startupPhase!=="settling")return;
      if(!this.metadataAvailable()){this.scheduleModelRefresh(500);return}
      const next=buildGraphModel(this.app,this.plugin.settings,()=>void this.plugin.persistData()),sameTopology=sameWorkerTopology(this.model.nodes,this.model.edges,next.nodes,next.edges,true);
      this.model.inventory=next.inventory;
      if(this.folderScope&&!this.app.vault.getFolderByPath(this.folderScope)){
        this.folderScope="";
        this.scopeHistory=[];
      }
      if(sameTopology){
        const fresh=new Map(next.nodes.map(node=>[node.id,node]));
        for(const node of this.model.nodes){
          const update=fresh.get(node.id);
          if(!update)continue;
          const{x,y,visible,...presentation}=update;
          Object.assign(node,presentation);
          const view=this.views.get(node.id);
          if(view)this.syncNodeLabel(view);
          if(view?.icon)view.icon.texture=this.iconTexture(node.icon);
        }
        this.model.edges=next.edges;
        for(const edge of next.edges)this.indexRenderedEdge(this.edgeKey(edge.source,edge.target),edge);
        this.minRadius=Math.min(...this.model.nodes.map(node=>node.radius));
        this.maxRadius=Math.max(...this.model.nodes.map(node=>node.radius));
        if(this.search){this.refreshNodeSizing();this.syncCollisionWeights();}
        this.renderGraph();
      }
      else{this.startupMetrics.topologyRebuilds++;this.reconcileTopology(next);this.scheduleFraming(false)}
      const focused=this.contentEl.querySelector<HTMLElement>(".beautiful-file-types button:focus")?.textContent;
      this.refreshScopeVisibility();this.createPanels();
      if(focused)Array.from(this.contentEl.querySelectorAll<HTMLButtonElement>(".beautiful-file-types button")).find(button=>button.textContent===focused)?.focus();this.updateBreadcrumb();this.updateGraphCount();
    },delay);
  }
  private reconcileTopology(next:GraphModel):void{
    const visibleBefore = activeNodeIds(this.model.nodes);
    const reconciliation=reconcileGraphNodes(this.model.nodes,next.nodes);
    for(const id of reconciliation.removedIds){const view=this.views.get(id);if(view)this.destroyNodeView(view);this.views.delete(id);this.visibility.delete(id);this.visibilityTransitions.delete(id);this.searchOrigin?.delete(id);this.searchRoles.delete(id);this.fadingRoles.delete(id);this.searchMatches.delete(id);this.pendingLabels.delete(id);this.animatingLabelReveals.delete(id);this.labelOffsets.delete(id);this.labelLayoutTargets.delete(id);this.labelDirections.delete(id);this.labelMotion.delete(id)}
    for(const node of reconciliation.nodes){node.visible=this.search?visibleBefore.has(node.id):this.nodeDisplayAllowed(node);const view=this.views.get(node.id);if(view){view.node=node;this.syncNodeLabel(view);if(view.icon)view.icon.texture=this.iconTexture(node.icon)}}
    for(const node of reconciliation.added)this.visibility.set(node.id,node.visible?1:0);
    this.model={inventory:next.inventory,nodes:reconciliation.nodes,edges:next.edges};this.nodeIndex=new Map(this.model.nodes.map(node=>[node.id,node]));const wantedEdges=new Set(this.model.edges.map(edge=>this.edgeKey(edge.source,edge.target)));for(const [key,view] of this.edgeViews)if(!wantedEdges.has(key)){this.destroyEdgeView(view);this.edgeViews.delete(key)}this.minRadius=Math.min(...this.model.nodes.map(node=>node.radius));this.maxRadius=Math.max(...this.model.nodes.map(node=>node.radius));this.admissionOrder=undefined;this.admissionCursor=0;this.rebuildAdjacency();this.admitEdgeViews();this.setFocusLayers();this.refreshNodeSizing();this.startActiveWorker(true);this.renderGraph();
  }
  private destroyNodeView(view:NodeView):void{for(const child of [view.glow,view.glowCore,view.surface,view.icon,view.label,view.labelBg,view.leader])child?.destroy()}
  // A moving, sub-pixel target may leave the pointer between hover and press.
  // Only bridge a small gap on the highlighted node when Pixi hit nothing.
  private nearbyHoveredNode(x:number,y:number):GraphNode|undefined{
    const node=this.hovered;
    if(!node?.visible||this.focusPinned&&!this.selectedFocusIds.has(node.id))return;
    const view=this.views.get(node.id);
    if(!view?.surface.visible||view.surface.alpha<=.01)return;
    const dx=x-this.offset.x-view.surface.position.x*this.scale;
    const dy=y-this.offset.y-view.surface.position.y*this.scale;
    const radius=paintedNodeRadius(view.renderedRadius??0)*this.scale;
    return radius<5&&dx*dx+dy*dy<=(radius+2)**2?node:undefined;
  }

  private beginNodeDrag(node:GraphNode,pointerId:number,clientX:number,clientY:number,additive:boolean):void {const host=this.canvasHost;if(!host)return;this.takeManualCamera();this.cancelHoverIntent();this.pendingFocusAdditive=additive;this.dragged=node;this.dragButtons=1;this.nodeDragBounds=host.getBoundingClientRect();this.dragState=beginDrag(pointerId,{x:clientX,y:clientY},node,this.nodeDragBounds,{scale:this.scale,x:this.offset.x,y:this.offset.y});this.ensureLabel(node);this.hovered=node;this.setFocusLayers();this.renderGraph();this.animateFocus(1);try{host.setPointerCapture(pointerId)}catch{/** Window fallbacks retain ownership when capture is unavailable. */}this.restoreSearchFocus({leaveEditor:true})}
  private releaseNode(pointerId?:number,cancelled=false,inputTime=performance.now()):void {if(!this.dragged||pointerId!==undefined&&this.dragState?.pointerId!==pointerId)return;const node=this.dragged,moved=this.dragState?.moved===true,captured=this.dragState?.pointerId,host=this.canvasHost,additive=this.pendingFocusAdditive;this.pendingFocusAdditive=false;if(this.dragFrame){window.cancelAnimationFrame(this.dragFrame);this.dragFrame=0}if(endsPhysicsDrag(moved)){if(this.pendingDrag)this.worker?.postMessage({type:"dragMove",version:WORKER_PROTOCOL_VERSION,...this.pendingDrag});this.worker?.postMessage({type:"dragEnd",version:WORKER_PROTOCOL_VERSION,id:node.id})}this.pendingDrag=undefined;this.dragged=undefined;this.dragState=undefined;this.nodeDragBounds=undefined;this.dragButtons=0;if(captured!==undefined&&host?.hasPointerCapture(captured))host.releasePointerCapture(captured);if(moved){this.lastLabelLayout=0;this.labelLayoutDirty=true;}const click=registerNodeClick(this.nodeClickState,node.id,inputTime,moved);this.nodeClickState=click.next;if(cancelled){this.nodeClickState=undefined;this.clearHoverImmediate();return}if(click.doubleClick){this.openNode(node);return}this.focusSearchSoon();this.pinFocus(node,moved?false:additive)}
  private cameraViewport():CameraViewport {const width=this.contentEl.clientWidth,height=this.contentEl.clientHeight,toolbar=this.contentEl.querySelector<HTMLElement>(".beautiful-graph-toolbar");if(!toolbar)return{width,height};const contentRect=this.contentEl.getBoundingClientRect(),toolbarRect=toolbar.getBoundingClientRect(),insetBottom=Math.max(0,Math.min(height,contentRect.bottom-toolbarRect.top));return{width,height,insetBottom}}
  private syncRendererViewport():void {const pixi=this.pixi;if(!pixi)return;const width=Math.max(1,this.contentEl.clientWidth),height=Math.max(1,this.contentEl.clientHeight);if(pixi.screen.width!==width||pixi.screen.height!==height||pixi.renderer.resolution!==this.rasterResolution.canvas)pixi.renderer.resize(width,height,this.rasterResolution.canvas);Object.assign(pixi.canvas.style,{display:"block",width:`${width}px`,height:`${height}px`});this.scene.filterArea=pixi.screen}
  private baseNodeRadius(node: Pick<GraphNode, "radius">): number {
    return worldNodeRadius(node.radius, this.radiusMultiplier, this.minRadius, false);
  }

  private presentedRole(id: string): SearchRole | undefined {
    return this.fadingRoles?.get(id) ?? this.searchRoles.get(id);
  }

  private presentedHub(node:Pick<GraphNode,"id"|"hub">):boolean {
    return this.searchConnectionSizes?.get(node.id)?.hub??node.hub;
  }

  private refreshNodeSizing(rolesChanged=false,eligible?:readonly GraphNode[]):void {
    const previousSizes=this.searchConnectionSizes;
    if(!this.search)this.overviewSize=overviewSizing(this.model.nodes,this.lastViewport??this.cameraViewport());
    const connections=this.search?measureNodeConnections(activeNodeIds(this.model.nodes),this.model.edges):undefined;
    this.searchConnectionSizes=connections?new Map():undefined;
    let sizesChanged=!!previousSizes!==!!connections||previousSizes?.size!==connections?.size;
    let count=0,min=Infinity,max=0,visiblePeak=0,peakNaturalRadius=0,anchor:string|undefined;
    for(const node of this.model.nodes){
      if(!node.visible)continue;
      const connection=connections?.get(node.id);
      const size=connection&&nodeConnectionSize(connection.importance,node.category);
      if(connection&&size){
        const previous=previousSizes?.get(node.id);
        this.searchConnectionSizes?.set(node.id,{...size,degree:connection.degree});
        sizesChanged ||= size.radius!==previous?.radius || connection.degree!==previous?.degree;
      }
      if(this.search&&!this.searchMatches.has(node.id))continue;
      count++;
      if(node.alwaysLabel)continue;
      min=Math.min(min,node.radius);
      max=Math.max(max,node.radius);
      const natural=node.baseRadius??node.radius;
      if(size&&(size.radius>visiblePeak||size.radius===visiblePeak&&
        (natural>peakNaturalRadius||natural===peakNaturalRadius&&(!anchor||node.id<anchor)))){
        visiblePeak=size.radius;
        peakNaturalRadius=natural;
        anchor=node.id;
      }
    }
    const density=searchDensity(count,this.model.nodes.length);
    const priorMax=this.visibleRadiusRange?.max;
    this.visibleRadiusRange=density>0&&max>0?{min,max,density}:undefined;
    const overview=this.search?(eligible??this.model.nodes.filter(node=>this.nodeDisplayAllowed(node))):undefined;
    const overviewPeak=overview?.reduce((peak,node)=>node.alwaysLabel?peak:Math.max(peak,node.baseRadius??node.radius),0)??0;
    const fittedScale=searchNodeSizeMultiplier(visiblePeak,overviewPeak);
    const fittedLift=sparseSearchRadiusLift(connections?.size??0,overview?.length??0);
    if(!this.searchPreview){
      this.confirmedSearchNodeScale=fittedScale;
      this.confirmedSearchRadiusLift=fittedLift;
    }
    const scale=this.searchPreview?Math.min(this.confirmedSearchNodeScale??1,fittedScale):fittedScale;
    const lift=this.searchPreview?Math.min(this.confirmedSearchRadiusLift??0,fittedLift):fittedLift;
    const peak=visiblePeak*scale;
    this.ordinaryPeak=this.search?peak:max;
    sizesChanged ||= anchor!==this.searchSizeAnchor||peak!==this.searchPeakRadius||lift!==this.searchRadiusLift;
    this.searchSizeAnchor=anchor;
    this.searchPeakRadius=peak;
    this.searchRadiusLift=lift;
    if(!rolesChanged&&!sizesChanged&&scale===(this.searchNodeScale??1)&&(!this.search||priorMax===this.visibleRadiusRange?.max))return;
    this.searchNodeScale=scale;
    if(this.searchResizeTimer!==undefined)window.clearTimeout(this.searchResizeTimer);
    // Retain the larger collision radius while existing sprites shrink. The
    // worker can safely release the padding once the visible transition ends.
    if(this.worker)this.searchResizeTimer=window.setTimeout(()=>{
      this.searchResizeTimer=undefined;
      if(!this.closed)this.syncCollisionWeights();
    },800);
  }

  private collisionNodeRadius(node:Pick<GraphNode,"id"|"radius">&Partial<Pick<GraphNode,"alwaysLabel">>):number {
    const target=this.nodeWorldRadius(node);
    return this.searchResizeTimer===undefined?target:Math.max(target,this.workerCollisionRadii.get(node.id)??0);
  }

  private nodeWorldRadius(node:Pick<GraphNode,"id"|"radius">&Partial<Pick<GraphNode,"alwaysLabel">>):number {
    const role=this.presentedRole(node.id);
    const range=this.search?undefined:this.visibleRadiusRange;
    const size=this.radiusMultiplier;
    const connection=this.searchConnectionSizes?.get(node.id);
    const natural=node.alwaysLabel?(this.ordinaryPeak||node.radius):(connection?.radius??node.radius);
    const radius=worldNodeRadius(natural,size,this.minRadius,role==="context",range);
    if(this.search&&role==="match"&&!node.alwaysLabel){
      const scale=this.searchNodeScale??1;
      const isolatedPeer=connection?.degree===0&&node.id!==this.searchSizeAnchor;
      const scaled=radius*(isolatedPeer?Math.min(scale,2.5):scale);
      const gap=Math.max(0,(this.searchPeakRadius??0)*size-scaled);
      return (scaled+gap*(this.searchRadiusLift??0))*this.logicalNodeScale;
    }
    return (this.search||!this.overviewSize?radius:overviewRadius(radius,this.overviewSize,size))*this.logicalNodeScale;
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
    this.cameraTransition = undefined;
    this.easingOverview = false;
    this.dustWheelPivot=undefined;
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
    this.settledOverviewSamples=[];
    if(this.cameraMode==="automatic")this.zoomTarget=undefined;
  }

  private takeManualCamera(): void {
    this.searchReturnFitRevision=undefined;
    this.searchOverviewOrigin=undefined;
    this.dustWheelPivot=undefined;
    this.easingOverview=false;
    this.cameraTransition = undefined;
    this.cancelAutomaticFraming();
    if (this.cameraMode !== "manual") this.zoomTarget = undefined;
    this.cameraManual = true;
    this.cameraMode = "manual";
  }

  private scheduleFraming(deliberate:boolean):void {
    if(deliberate)this.allowAutomaticFraming();
    if(this.cameraManual||this.cameraMode!=="automatic"||this.closed)return;
    this.framingUntil=performance.now()+1900;
    this.nextFrameSample=0;
    this.changedFor("camera");
  }

  private recordStartupCameraStable(now: number): void {
    this.startupMetrics.cameraStableAt=now;
    this.startupMetrics.finalCameraResidual=this.startupCameraResidual();
  }

  private setOverviewTarget(target: CameraTransform): void {
    this.cameraTransition=undefined;
    this.easingOverview=true;
    this.zoomTarget=target;
    this.animateZoom();
  }

  private followLiveOverview(now=performance.now()): void {
    if(this.cameraManual||this.cameraMode!=="automatic"||this.search&&this.searchPreview)return;
    const currentBounds=this.visibleBounds();
    if(!currentBounds)return;
    let bounds=currentBounds;
    const origin=this.searchOverviewOrigin;
    if(origin){
      // Returning nodes begin outside the pane. Gradually give their moving
      // extents control of the camera as they flow in.
      const t=Math.min(1,Math.max(0,(now-origin.started)/5200));
      const mix=.16+.84*t*t*(3-2*t);
      const extent=(key:keyof GraphBounds)=>origin.bounds[key]+(currentBounds[key]-origin.bounds[key])*mix;
      if(mix<1)bounds={minX:extent("minX"),maxX:extent("maxX"),minY:extent("minY"),maxY:extent("maxY")};
    }
    const fit=this.fittedCamera(bounds),current=this.zoomTarget??this.cameraTransform();
    const settled=this.startupPhase==="complete"&&!this.search&&!this.physicsSettling&&
      (this.searchReturnFitRevision===undefined||this.searchReturnFitRevision!==this.workerGeneration);
    let target=fit;
    if(settled){
      const samples=this.settledOverviewSamples??=[];
      samples.push(fit);
      if(samples.length>3)samples.shift();
      // A single displaced outer node should not momentarily reframe the whole graph.
      if(samples.length===3)target=medianCameraTarget(samples[0]!,samples[1]!,samples[2]!);
    }else if(this.settledOverviewSamples?.length)this.settledOverviewSamples=[];
    if(cameraScreenDelta(current,target,this.lastViewport??this.cameraViewport())>(settled?1.1:.22))
      this.setOverviewTarget(target);
  }

  private fit(animate = true, bounds = this.visibleBounds()): void {
    this.cancelAutomaticFraming();
    this.allowAutomaticFraming();
    if (!bounds) return;
    const viewport = this.cameraViewport();
    const target = this.fittedCamera(bounds, viewport);
    if (!animate && this.startupPhase === "building") {
      const usable = viewportCenter(viewport);
      this.startupMetrics.initialCameraOccupancy = Math.max((bounds.maxX - bounds.minX) * target.scale / usable.width, (bounds.maxY - bounds.minY) * target.scale / usable.height);
    }
    this.moveCamera(target, "automatic", animate);
    if (animate && this.zoomTarget) this.cameraTransition = {transform:this.cameraTransform(),elapsed:0,duration:RECENTER_DURATION_MS,mode:"recenter"};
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
    if(geometryChanged&&!this.search&&this.model?.nodes.length){
      this.overviewSize=overviewSizing(this.model.nodes,viewport);
    }
    if(resolution.text!==this.rasterResolution.text){
      const visible:Text[]=[], offscreen:Text[]=[];
      for(const {label} of this.views.values())
        if(label&&label.resolution!==resolution.text)(label.visible?visible:offscreen).push(label);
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
        if(this.search&&!this.searchPreview)this.updateSearchForces()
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
  private isPointerOccluded(clientX:number,clientY:number):boolean {const top=this.contentEl.ownerDocument.elementFromPoint(clientX,clientY) as HTMLElement|null;return !!top?.closest(".beautiful-graph-panel,.beautiful-group-shortcuts,.beautiful-gui-dock,.beautiful-graph-toolbar,.beautiful-graph-breadcrumb,.beautiful-graph-tooltip")}
  private showTooltip(n:GraphNode):void {let tip=this.contentEl.querySelector<HTMLElement>(".beautiful-graph-tooltip");if(!tip)tip=this.contentEl.createDiv({cls:"beautiful-graph-tooltip"});tip.empty();tip.createDiv({cls:"beautiful-tooltip-title",text:n.label});tip.createDiv({cls:"beautiful-tooltip-meta",text:`${n.category} · ${n.degree} connections`});tip.createDiv({cls:"beautiful-tooltip-path",text:formatTooltipPath(n.path)});if(n.description)tip.createDiv({cls:"beautiful-tooltip-description",text:n.description});tip.show();}
  private hideTooltip():void {this.contentEl.querySelector<HTMLElement>(".beautiful-graph-tooltip")?.hide();}
  private contextMenu(node: GraphNode, x: number, y: number): void {
    const menu = new Menu();
    menu.addItem(item => item.setTitle("Open note").onClick(() => this.openNode(node)));
    const pinned = this.pinnedLabelPaths.has(node.path);
    menu.addItem(item => {
      if (node.alwaysLabel && !pinned) {
        item.setTitle("Always show label").setChecked(true).setDisabled(true);
        return;
      }
      item.setTitle(pinned ? "Unpin label" : "Always show label")
        .setIcon(pinned ? "pin-off" : "pin").onClick(() => this.togglePinnedLabel(node.path));
    });
    if (node.path.endsWith("/index.md") && node.folder && !this.plugin.settings.groups.some(group => group.root === node.folder)) {
      menu.addItem(item => item.setTitle("Create group from folder").setIcon("folder-plus").onClick(() => {
        this.pushHistory();
        this.plugin.settings.groups.push(this.makeManualGroup(node.folder));
        this.applyGroupChanges();
      }));
    }
    menu.onHide(() => this.focusSearchSoon());
    menu.showAtPosition({ x, y });
  }

  private togglePinnedLabel(path: string): void {
    const settings = this.plugin.settings;
    this.pushHistory();
    settings.pinnedLabelPaths = settings.pinnedLabelPaths.includes(path)
      ? settings.pinnedLabelPaths.filter(pinned => pinned !== path)
      : [...settings.pinnedLabelPaths, path];
    this.plugin.refreshPinnedLabels();
  }
  private openNode(node:GraphNode):void {const file=this.app.vault.getAbstractFileByPath(node.path);if(file instanceof TFile)void this.app.workspace.getLeaf(false).openFile(file)}
  private openNodeInTab(node:GraphNode):void {const file=this.app.vault.getAbstractFileByPath(node.path);if(file instanceof TFile)void this.app.workspace.getLeaf("tab").openFile(file)}
  private saveCooledPositions(ids:string[],coords:Float32Array):void {const points=new Map<string,{x:number;y:number}>();for(let index=0;index<ids.length;index++){const x=coords[index*2],y=coords[index*2+1];if(x!==undefined&&y!==undefined&&Number.isFinite(x)&&Number.isFinite(y))points.set(ids[index]!,{x,y})}const candidates=this.model.nodes.filter(node=>points.has(node.id)).map(node=>({...node,...points.get(node.id)!}));this.plugin.data.positions=rankedPositionSnapshot(candidates,this.plugin.settings.storedNodeCount);void this.plugin.persistData();}
}
