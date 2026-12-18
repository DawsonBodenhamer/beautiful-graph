import { extension, isNative } from "./file-types.ts";
import type { App, TFile } from "obsidian";
import type { BeautifulGraphSettings, GraphEdge, GraphModel, GraphNode } from "./types";
import { groupLookup, inventoryGroups } from "./groups.ts";
import { applyDerivedNodePresentation } from "./node-presentation.ts";
import { deriveGraphRelationships, measureNodeConnections } from "./graph-relationships.ts";
import { nodeConnectionSize } from "./graph-metrics.ts";
import { orphanAllowed } from "./presentation.ts";
import { externalReferenceRoots, referenceAllowed } from "./reference-filter.ts";

const CATEGORY = {
  Wiki: ["#44D7B6", "📜"], Raw: ["#FF8A4C", "🧺"], Development: ["#9B87F5", "🛠️"],
  Outputs: ["#66C56C", "📦"], Root: ["#F5B82E", "◆"], Other: ["#454A53", ""],
} as const;

function classify(path: string): keyof typeof CATEGORY {
  if (path.startsWith("wiki/")) return "Wiki";
  if (path.startsWith("raw/")) return "Raw";
  if (path.startsWith("dev/")) return "Development";
  if (path.startsWith("outputs/")) return "Outputs";
  if (!path.includes("/")) return "Root";
  return "Other";
}

function title(file: TFile, replace: boolean, capitalize: boolean): string {
  if(extension(file.path)!=="md")return file.path.split("/").at(-1)!;
  const value = file.basename === "index" && file.parent?.name ? file.parent.name : file.basename;
  const readable = replace ? value.replaceAll("_", " ") : value;
  return capitalize ? readable.replace(/(^|[ _-])[a-z]/g, (value) => value.toUpperCase()) : readable;
}

function stringMetadata(value:unknown):string|undefined {
  return typeof value==="string"||typeof value==="number"||typeof value==="boolean"?String(value):undefined;
}

export function buildGraphModel(app: App, settings: BeautifulGraphSettings, groupsChanged?:()=>void): GraphModel {
  const allFiles = app.vault.getFiles?.()??app.vault.getMarkdownFiles();
  const referenceRoots = externalReferenceRoots(allFiles.filter(file=>extension(file.path)==="md").map(file => ({
    path: file.path, frontmatter: app.metadataCache.getFileCache(file)?.frontmatter,
  })));
  const inventory=new Map<string,string>();
  const viewers=(app as App & {viewRegistry?:{typeByExtension?:Record<string,string>}}).viewRegistry?.typeByExtension;
  const enabled=new Set(settings.display.fileTypes??["md"]);
  const files=allFiles.filter(file=>{
    if(inventory.has(file.path)||!isNative(file.path)||!referenceAllowed(file.path,referenceRoots))return false;
    const type=extension(file.path);
    if(viewers&&type!=="md"&&!viewers[type])return false;
    inventory.set(file.path,type);
    return enabled.has(type);
  });
  if(settings.automaticGroups){
    const {groups}=inventoryGroups(inventory.keys(),settings);
    if(JSON.stringify(groups)!==JSON.stringify(settings.groups)){
      settings.groups=groups;
      groupsChanged?.();
    }
  }
  const lookup=groupLookup(settings.groups);
  const paths = new Set(files.map((file) => file.path));
  const directedLinks:{source:string;target:string}[]=[];
  for (const source of files) {
    const links = app.metadataCache.resolvedLinks[source.path] ?? {};
    for (const target of Object.keys(links)) {
      if(paths.has(target))directedLinks.push({source:source.path,target});
    }
  }
  const relationships=deriveGraphRelationships(paths,directedLinks),edges:GraphEdge[]=relationships.edges;
  const connections=measureNodeConnections(paths,edges);
  const nodes: GraphNode[] = files.map((file) => {
    const category = classify(file.path);
    const [, icon] = CATEGORY[category];
    const frontmatter:unknown = extension(file.path)==="md"?app.metadataCache.getFileCache(file)?.frontmatter:undefined;
    const metadata=typeof frontmatter==="object"&&frontmatter!==null?frontmatter as Record<string,unknown>:undefined;
    const {degree:d,importance}=connections.get(file.path)!;
    const {group,visible}=lookup(file.path),{radius,hub}=nodeConnectionSize(importance,category);
    return {
      id: file.path, path: file.path, label: title(file, settings.replaceUnderscores,settings.capitalizeDirectories), folder: file.parent?.path ?? "",
      family:relationships.familyByNode.get(file.path)??`folder:${file.parent?.path??""}`,
      category, color: group?.color??settings.other.color, icon:stringMetadata(metadata?.graph_icon)??group?.icon??settings.other.icon??icon, degree: d,
      baseRadius:radius, radius, description:stringMetadata(metadata?.description)??"", visible: (group?visible:settings.other.visible)&&orphanAllowed(d,settings.display.showOrphans), hub,
      alwaysLabel:false,rootIndexStyled:false,
      x:0,y:0,
    };
  });
  applyDerivedNodePresentation(nodes,edges,settings);
  return { nodes, edges, inventory };
}

export const CATEGORY_ORDER = Object.keys(CATEGORY);
