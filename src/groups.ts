import type { BeautifulGraphSettings, GraphEdge, GraphGroup, GraphNode } from "./types";

export const GROUP_PALETTES:Record<string,string[]>={
  "Beautiful Default":["#FB4934","#3AB738","#62CBC4","#FE8019","#FABD2F","#549BFF","#E74D94","#96CA41","#00B690","#D87438"],
  "Catppuccin Mocha":["#89B4FA","#A6E3A1","#FAB387","#CBA6F7","#F38BA8","#94E2D5","#F9E2AF","#B4BEFE"],
  "Tokyo Night Moon":["#FF757F","#4FD6BE","#FFC777","#82AAFF","#C099FF","#86E1FC","#C3E88D","#FCA7EA"],
  "Nord Aurora":["#5E81AC","#BF616A","#A3BE8C","#D08770","#B48EAD","#88C0D0","#EBCB8B","#81A1C1"],
  "High Discrimination":["#E31A1C","#33A02C","#1F78B4","#FF7F00","#6A3D9A","#B15928","#00BFC4","#F781BF"],
  "Gruvbox Dark":["#FB4934","#B8BB26","#83A598","#FE8019","#D3869B","#8EC07C","#FABD2F","#CC241D"]
};
export const GROUP_PALETTE=GROUP_PALETTES["Beautiful Default"]!;
export const ROOT_INDEX_COLOR="#D1D1D1";
export const LEGACY_OTHER_COLORS=new Set(["#454A53","#65635D"]);
const BEAUTIFUL_DEFAULT="Beautiful Default",BEAUTIFUL_OTHER_COLOR="#E0E0E0";
const orderedGroups=(groups:GraphGroup[])=>groups.slice().sort((a,b)=>a.order-b.order||a.root.localeCompare(b.root));
export function paletteGroupColor(groups:GraphGroup[],group:GraphGroup,paletteId:string):string {
  const colors=GROUP_PALETTES[paletteId]??GROUP_PALETTE;
  return colors[Math.max(0,orderedGroups(groups).findIndex(candidate=>candidate.id===group.id))%colors.length]!;
}
export function applyPaletteColors(groups:GraphGroup[],paletteId:string):void {
  const colors=GROUP_PALETTES[paletteId]??GROUP_PALETTE;
  orderedGroups(groups).forEach((group,index)=>group.color=colors[index%colors.length]!);
}
export function paletteFallbackColor(groups:GraphGroup[],paletteId:string):string {const colors=GROUP_PALETTES[paletteId]??GROUP_PALETTE;return paletteId===BEAUTIFUL_DEFAULT?BEAUTIFUL_OTHER_COLOR:colors[orderedGroups(groups).length%colors.length]!}
export function fallbackColorMode(color:string|undefined):"palette"|"custom" {return !color||LEGACY_OTHER_COLORS.has(color.toUpperCase())?"palette":"custom"}
export const inFolder=(path:string,root:string):boolean=>!root||path===root||path.startsWith(`${root}/`);
export function effectiveGroup(path:string,groups:GraphGroup[]):GraphGroup|undefined{return groups.filter(g=>inFolder(path,g.root)).sort((a,b)=>b.root.length-a.root.length||a.order-b.order)[0]}
export function nodeAllowed(path:string,groups:GraphGroup[],otherVisible:boolean):boolean{const matches=groups.filter(g=>inFolder(path,g.root));if(!matches.length)return otherVisible;return matches.every(g=>g.visible)}
export function displayDirectory(value:string,replaceUnderscores:boolean,capitalize:boolean):string{let out=replaceUnderscores?value.replaceAll("_"," "):value;return capitalize?out.replace(/(^|[ _-])[a-z]/g,m=>m.toUpperCase()):out}
export function normalizeIcon(value:string):string{const text=value.trim();if(!text)return "";const Segmenter=(Intl as unknown as {Segmenter?:new(...args:unknown[])=>{segment:(s:string)=>Iterable<{segment:string}>}}).Segmenter;return Segmenter?[...new Segmenter(undefined,{granularity:"grapheme"}).segment(text)][0]?.segment??"":[...text][0]??""}
export const DEFAULT_ROOT_ICON = "🪾";
export function defaultGroupIcon(root:string):string{const name=root.split("/")[0]?.toLowerCase();return name==="dev"?"🛠️":name==="outputs"?"📦":name==="raw"?"🪨":name==="wiki"?"🔗":"📁"}
export function inferGroups(nodes:GraphNode[],paletteId=BEAUTIFUL_DEFAULT):GraphGroup[]{
  return analyzeAutoGroups(nodes,[],[],paletteId).groups;
}

export function analyzeAutoGroups(nodes:Iterable<{path:string}>,_edges:GraphEdge[],existing:GraphGroup[],paletteId=BEAUTIFUL_DEFAULT,excluded:readonly string[]=[],reset=false){
  const counts=new Map<string,number>(),hidden=new Set(excluded);
  let covered=0;
  for(const {path} of nodes){
    const slash=path.indexOf("/");
    if(slash<1)continue;
    const root=path.slice(0,slash);
    if(!hidden.has(root)){counts.set(root,(counts.get(root)??0)+1);covered++}
  }
  const manual=existing.filter(group=>group.origin==="manual");
  for(const group of manual)counts.delete(group.root);
  const automatic=existing.filter(group=>group.origin==="auto");
  const prior=new Map(automatic.map(group=>[group.root,group]));
  const roots=[...counts.keys()].sort();
  const colors=GROUP_PALETTES[paletteId]??GROUP_PALETTE;
  let added=0;
  const occupied=new Set(reset?[]:automatic.filter(g=>counts.has(g.root)).map(g=>g.color));
  let cursor=0;
  const auto=roots.map((root,order):GraphGroup=>{
    const old=prior.get(root);
    if(old&&!reset)return {...old,order};
    if(!old)added++;
    while(cursor<colors.length&&occupied.has(colors[cursor]!))cursor++;
    const color=colors[cursor++%colors.length]!;
    return {id:old?.id??"auto:"+root,root,color,icon:old?.icon??defaultGroupIcon(root),visible:true,origin:"auto",order};
  });
  const groups=[...auto,...manual.map((group,index)=>({...group,order:auto.length+index}))];
  return {groups,added,retained:groups.length-added,removed:automatic.length-auto.length+added,covered};
}

export function inventoryGroups(paths:Iterable<string>,settings:Pick<BeautifulGraphSettings,"groups"|"groupPalette"|"excludedRoots">,reset=false){
  function* entries(){for(const path of paths)yield {path}}
  return analyzeAutoGroups(entries(),[],settings.groups,settings.groupPalette,reset?[]:settings.excludedRoots,reset);
}

export function groupLookup(groups:GraphGroup[]){
  const byRoot=new Map<string,GraphGroup>();
  for(const group of groups)if(!byRoot.has(group.root))byRoot.set(group.root,group);
  return (path:string)=>{
    let group:GraphGroup|undefined,visible=true;
    for(let i=path.indexOf("/");i>=0;i=path.indexOf("/",i+1)){
      const match=byRoot.get(path.slice(0,i));
      if(match){group=match;visible=visible&&match.visible}
    }
    return {group,visible};
  };
}
