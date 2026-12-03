export const GRAPH_LABEL_FONT = { fontFamily: "Arial", fontSize: 14, fontWeight: "600" } as const;

export interface DisplayLabel { text:string; width:number }

const graphemes = new Intl.Segmenter(undefined,{granularity:"grapheme"});

export function fitGraphLabel(title:string,measure:(text:string)=>number,maxWidth=224):DisplayLabel {
  const width=measure(title);
  if(width<=maxWidth)return{text:title,width};
  const ellipsis="…";
  if(measure(ellipsis)>maxWidth)return{text:"",width:0};
  const starts=Array.from(graphemes.segment(title),part=>part.index);
  let low=0,high=starts.length-1;
  while(low<high){
    const middle=Math.ceil((low+high)/2);
    if(measure(title.slice(0,starts[middle]).trimEnd()+ellipsis)<=maxWidth)low=middle;
    else high=middle-1;
  }
  const boundary=starts[low];
  const retained=title.slice(0,boundary),prefix=retained.trimEnd();
  const wholeWord=retained===prefix&&!/\s/u.test(title[boundary??0]??"")?prefix.replace(/\s+\S+$/u,""):prefix;
  const text=(wholeWord!==prefix&&measure(prefix)-measure(wholeWord)<=36?wholeWord:prefix)+ellipsis;
  return{text,width:measure(text)};
}

export function formatGraphLabel(
  path: string,
  replaceUnderscores: boolean,
  maxDirectories = Number.POSITIVE_INFINITY,
): string {
  const normalized = path.replace(/\\/g, "/");
  const isIndex = /(^|\/)index\.md$/i.test(normalized);
  let parts = normalized.split("/").filter(Boolean);

  if (isIndex) {
    parts = parts.slice(0, -1);
  } else {
    const filename = parts.at(-1) ?? normalized;
    parts = [filename.replace(/\.md$/i, "")];
  }

  if (replaceUnderscores) {
    parts = parts.map((part) => part.replace(/_/g, " "));
  }

  if (isIndex && parts.length > maxDirectories && maxDirectories >= 3) {
    const retained = maxDirectories - 1;
    const leadingCount = Math.ceil(retained / 2);
    const trailingCount = Math.floor(retained / 2);
    parts = [
      ...parts.slice(0, leadingCount),
      "...",
      ...parts.slice(parts.length - trailingCount),
    ];
  }

  return parts.join(" > ") || "index";
}

export function formatTooltipPath(path: string, maxCharacters = 86): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean).map((part) =>
    part.replace(/_/g, " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase()),
  );
  const full = parts.join(" > ");
  if (full.length <= maxCharacters || parts.length < 3) return full;
  const kept = [parts[0]!, "...", parts.at(-1)!];
  let left = 1;
  let right = parts.length - 2;
  while (left <= right) {
    const nextLeft = [...kept.slice(0, -2), parts[left]!, ...kept.slice(-2)];
    if (nextLeft.join(" > ").length <= maxCharacters) {
      kept.splice(kept.length - 2, 0, parts[left++]!);
    } else break;
    if (left > right) break;
    const nextRight = [...kept.slice(0, -1), parts[right]!, kept.at(-1)!];
    if (nextRight.join(" > ").length <= maxCharacters) {
      kept.splice(kept.length - 1, 0, parts[right--]!);
    } else break;
  }
  return kept.join(" > ");
}
