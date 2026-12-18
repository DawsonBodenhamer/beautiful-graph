const nativeTypes=new Set("md base canvas avif bmp gif jpeg jpg png svg webp flac m4a mp3 ogg wav webm 3gp mkv mov mp4 ogv pdf".split(" "));

export const allNativeTypes=()=>[...nativeTypes];

export function extension(path:string):string {
  return /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase()??"";
}

export function normalizeTypes(value:unknown):string[] {
  if(!Array.isArray(value))return allNativeTypes();
  const types=value.filter((item):item is string=>typeof item==="string").map(item=>item.toLowerCase());
  return [...new Set(types.filter(type=>nativeTypes.has(type)))];
}

export function scopeTypes(inventory:ReadonlyMap<string,string>,folder:string):string[] {
  const found=new Set<string>();
  for(const [path,type] of inventory)if(!folder||path.startsWith(folder+"/"))found.add(type);
  return [...found].sort();
}

export function isNative(path:string):boolean {
  return nativeTypes.has(extension(path));
}
