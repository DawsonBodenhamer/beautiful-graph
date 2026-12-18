import { groupLookup } from "./groups.ts";
import type { BeautifulGraphSettings, GraphEdge, GraphNode } from "./types";

type PresentationSettings = Pick<BeautifulGraphSettings, "groups" | "other" | "rootIndex">;

export function activeNodeIds(nodes: GraphNode[]): Set<string> {
  return new Set(nodes.filter((node) => node.visible).map((node) => node.id));
}

export function sameNodeIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

export function applyDerivedNodePresentation(
  nodes: GraphNode[],
  edges: GraphEdge[],
  settings: PresentationSettings,
): number {
  let ordinaryMax=0;
  const rootPath = nodes.some((node) => node.path === "index.md") ? "index.md" : undefined;
  const rootStyled = new Set<string>();
  if (settings.rootIndex.enabled && rootPath) {
    rootStyled.add(rootPath);
    if (settings.rootIndex.includeLinked) {
      for (const edge of edges) {
        if (edge.source === rootPath) rootStyled.add(edge.target);
        else if (edge.target === rootPath) rootStyled.add(edge.source);
      }
    }
  }

  const lookup=groupLookup(settings.groups);
  for (const node of nodes) {
    const {group} = lookup(node.path);
    const isRoot = node.path === rootPath;
    const isGroupIndex = !!group && node.path === `${group.root}/index.md`;
    node.alwaysLabel = isRoot || isGroupIndex;
    node.rootIndexStyled = rootStyled.has(node.path);
    node.color = node.rootIndexStyled ? settings.rootIndex.color : (group?.color ?? settings.other.color);
    node.icon = node.rootIndexStyled ? settings.rootIndex.icon : (group?.icon ?? settings.other.icon);
    if(!node.alwaysLabel)ordinaryMax=Math.max(ordinaryMax,node.baseRadius);
    node.radius=node.baseRadius;
  }
  if(!ordinaryMax)ordinaryMax=3.5;
  for(const node of nodes){
    if(node.alwaysLabel)node.radius=ordinaryMax;
  }
  return ordinaryMax;
}
