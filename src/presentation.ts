export function thresholdFade(screenRadius:number,threshold:number):number {
  const band=Math.max(1.5,threshold*.075);
  const raw=Math.max(0,Math.min(1,(screenRadius-threshold)/band+.5));
  return raw*raw*(3-2*raw);
}

/** Keep the current decision while the apparent diameter moves through the threshold band. */
export function labelPassesThreshold(diameter:number,threshold:number,previous:boolean|undefined):boolean {
  if(threshold<=0)return true;
  const margin=Math.max(2,threshold*.055);
  const cutoff=threshold+(previous===undefined?0:previous?-margin:margin);
  return diameter>=cutoff;
}

export function orphanAllowed(degree:number,showOrphans:boolean):boolean {
  return showOrphans||degree>0;
}
