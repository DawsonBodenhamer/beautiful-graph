export const GRAPH_LABEL_FONT = { fontFamily: "Arial", fontSize: 14, fontWeight: "600" } as const;

export interface DisplayLabel { text:string; width:number }

const identifierToken=/(?<![\p{L}\p{N}])(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-z0-9]{16,})(?![\p{L}\p{N}])/giu;

function isIdentifier(token:string):boolean {
  if(token.includes("-"))return true; // The token pattern only admits canonical UUIDs here.
  if(/^\d+$/u.test(token))return true;
  if(/^[a-f\d]+$/iu.test(token)&&/\d/u.test(token))return true;
  const digitRuns=token.match(/\d+/gu)??[];
  return digitRuns.length>=3&&/[a-z]/iu.test(token);
}

function fitIdentifier(token:string,measure:(text:string)=>number,maxWidth:number):string {
  if(!isIdentifier(token)||measure(token)<=maxWidth)return token;
  const ellipsis="…";
  let low=0,high=token.length-1;
  while(low<high){
    const middle=Math.ceil((low+high)/2);
    if(measure(token.slice(0,middle)+ellipsis)<=maxWidth)low=middle;
    else high=middle-1;
  }
  return token.slice(0,low)+ellipsis;
}

export function fitGraphLabel(title:string,measure:(text:string)=>number,maxWidth=224):DisplayLabel {
  const text=title.replace(identifierToken,token=>fitIdentifier(token,measure,maxWidth));
  return {text,width:measure(text)};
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
