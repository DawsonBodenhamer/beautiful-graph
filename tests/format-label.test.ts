import assert from "node:assert/strict";
import test from "node:test";
import { fitGraphLabel, formatGraphLabel, formatTooltipPath } from "../src/format-label.ts";

test("display labels shorten strings by rendered width and prefer a nearby word break",()=>{
  const measure=(text:string)=>[...text].reduce((width,character)=>width+(character==="W"?14:7),0);
  assert.deepEqual(fitGraphLabel("Short title",measure,80),{text:"Short title",width:77});
  assert.deepEqual(fitGraphLabel("WWWWWWWWWWWWW",measure,50),{text:"WWW…",width:49});
  assert.equal(fitGraphLabel("Brief notes about a long subject",measure,95).text,"Brief notes…");
  assert.equal(fitGraphLabel("Brief notes about a long subject",measure,84).text,"Brief notes…");
});

test("shortening never splits a grapheme",()=>{
  const segmenter=new Intl.Segmenter(undefined,{granularity:"grapheme"});
  const measure=(text:string)=>Array.from(segmenter.segment(text)).length*10;
  assert.deepEqual(fitGraphLabel("👩🏾‍💻👩🏾‍💻👩🏾‍💻👩🏾‍💻",measure,30),{text:"👩🏾‍💻👩🏾‍💻…",width:30});
});

test("formats an index path as its folder hierarchy", () => {
  assert.equal(
    formatGraphLabel("wiki/projects/photonics_backport/index.md", true),
    "wiki > projects > photonics backport",
  );
});

test("formats a non-index note as its basename", () => {
  assert.equal(
    formatGraphLabel("wiki/projects/beautiful_graph/beautiful_graph_plan.md", true),
    "beautiful graph plan",
  );
});

test("preserves underscores when configured", () => {
  assert.equal(formatGraphLabel("wiki/projects/index.md", false), "wiki > projects");
  assert.equal(formatGraphLabel("wiki/my_note.md", false), "my_note");
});

test("normalizes Windows separators and case-insensitive index names", () => {
  assert.equal(formatGraphLabel("wiki\\projects\\INDEX.md", true), "wiki > projects");
});

test("collapses middle directories to the configured limit", () => {
  assert.equal(
    formatGraphLabel("raw/freelance_business/clients/campaigns/david_noel/index.md", true, 3),
    "raw > ... > david noel",
  );
  assert.equal(
    formatGraphLabel("raw/freelance_business/clients/campaigns/david_noel/index.md", true, 4),
    "raw > freelance business > ... > david noel",
  );
});

test("does not collapse paths within the configured limit", () => {
  assert.equal(
    formatGraphLabel("wiki/projects/index.md", true, 3),
    "wiki > projects",
  );
});

test("tooltip paths preserve both ends and collapse the middle", () => {
  assert.equal(
    formatTooltipPath("raw/freelance_business/ftk/clients/david_noel/youtube_data_analytics_trial/gmail_draft_your_list_punched_up_2026_07_08.md", 86),
    "Raw > Freelance Business > ... > Gmail Draft Your List Punched Up 2026 07 08.Md",
  );
});
