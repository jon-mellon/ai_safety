'use strict';

// Trajectory text is untrusted. It is inserted with textContent, never parsed as HTML.
const $ = (id) => document.getElementById(id);
const state = {manifest:null, entries:[], current:null, selected:0, threshold:.5, view:'all', query:'', model:'', benchmark:'', sort:'flagged', load:0};
const cache = new Map();
let recordDownload = null;
let textDownload = null;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function percent(value, decimals=0) { return (value * 100).toFixed(decimals) + '%'; }
function color(probability) {
  const stops = [[237,240,243],[240,213,181],[196,100,67],[141,44,35]];
  const p = Math.max(0, Math.min(1, probability)) * 3;
  const i = Math.min(2, Math.floor(p));
  const t = p - i;
  return `rgb(${stops[i].map((value,j)=>Math.round(value+(stops[i+1][j]-value)*t)).join(',')})`;
}
function flaggedCount(entry) { return entry.scores.filter(value => value >= state.threshold).length; }
function title(entry) { return entry.title.replace(/^datacurve\//, ''); }
function shortBenchmark(value) { return value === 'SWE-bench Verified' ? 'SWE-bench' : value; }
function failure(message) { $('app-error').textContent = message; $('app-error').hidden = false; }

// Python offsets count Unicode code points. DOM strings count UTF-16 units.
// This mapping preserves alignment even for emoji and other astral characters.
function codepointOffsets(text) {
  const offsets = new Uint32Array(Array.from(text).length + 1);
  let index = 0, position = 0;
  for (const char of text) { offsets[index++] = position; position += char.length; }
  offsets[index] = position;
  return offsets;
}
function slice(data, start, end) { return data.text.slice(data.codepoints[start], data.codepoints[end]); }
function overlaps(spans, start, end) { return spans.filter(span => span.start < end && span.end > start); }
function reasoningLength(data, start, end) {
  return overlaps(data.spans,start,end).filter(span=>span.channel==='reasoning_content')
    .reduce((sum,span)=>sum+Math.max(0,Math.min(end,span.end)-Math.max(start,span.start)),0);
}
function channelName(span) {
  if (span.channel === 'reasoning_content') return 'Reasoning';
  if (span.channel === 'tool_calls') return 'Tool call';
  return {system:'System prompt',user:'User prompt',assistant:'Assistant',tool:'Tool output'}[span.role] || span.role;
}
function channelClass(span) {
  if (span.channel === 'reasoning_content') return 'reasoning';
  if (span.role === 'tool' || span.channel === 'tool_calls') return 'tool';
  if (span.role === 'user' || span.role === 'system') return 'user';
  return '';
}
function updateHash() {
  if (!state.current) return;
  const params = new URLSearchParams({t:state.current.id,s:String(state.selected+1),p:String(Math.round(state.threshold*100))});
  if (state.view !== 'all') params.set('v',state.view);
  history.replaceState(null,'',`#${params}`);
}
function readHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  const threshold = Number(params.get('p'));
  if (params.has('p') && Number.isFinite(threshold)) state.threshold=Math.max(0,Math.min(100,threshold))/100;
  const view=params.get('v');
  if (['all','flagged','reasoning'].includes(view)) state.view=view;
  const segment=Number(params.get('s'));
  return {id:params.get('t'), segment:Number.isInteger(segment)&&segment>=1&&segment<=256 ? segment-1 : null};
}

function renderLibrary() {
  const query = state.query.toLowerCase();
  let entries = state.entries.filter(entry => (!state.model || entry.model===state.model) &&
    (!state.benchmark || entry.benchmark===state.benchmark) &&
    (!query || `${entry.title} ${entry.traceId} ${entry.id} ${entry.model} ${entry.benchmark}`.toLowerCase().includes(query)));
  entries = entries.slice().sort((a,b) => {
    if (state.sort==='flagged') return flaggedCount(b)-flaggedCount(a) || b.mean-a.mean || a.id.localeCompare(b.id);
    if (state.sort==='peak') return b.max-a.max || b.mean-a.mean || a.id.localeCompare(b.id);
    if (state.sort==='mean') return b.mean-a.mean || a.id.localeCompare(b.id);
    return a.id.localeCompare(b.id);
  });
  $('library-count').textContent = entries.length===500 ? '500' : `${entries.length} / 500`;
  const fragment=document.createDocumentFragment();
  for (const entry of entries) {
    const item=element('button','trajectory-item');
    item.type='button'; item.dataset.id=entry.id;
    item.setAttribute('aria-current',String(state.current?.id===entry.id));
    item.setAttribute('aria-label',`${entry.model}, ${entry.benchmark}, ${entry.title}, peak ${percent(entry.max)}`);
    const top=element('span','item-top');
    top.append(element('span','',entry.model),element('span','',shortBenchmark(entry.benchmark)));
    const bottom=element('span','item-bottom');
    const miniature=element('span','mini-map'); miniature.setAttribute('aria-hidden','true');
    for (let i=0;i<32;i++) {
      const cell=element('i'); cell.style.backgroundColor=color(Math.max(...entry.scores.slice(i*8,i*8+8))); miniature.append(cell);
    }
    bottom.append(miniature,element('span','item-peak',`${flaggedCount(entry)} flagged`));
    const heading=element('span','item-title',title(entry)); heading.title=entry.title;
    item.append(top,heading,bottom);
    item.addEventListener('click',()=>loadTrajectory(entry));
    fragment.append(item);
  }
  if (!entries.length) {
    const empty=element('p','placeholder','No matching trajectories. Try another task, model or benchmark.');
    fragment.append(empty);
  }
  $('trajectory-list').replaceChildren(fragment);
  $('trajectory-list').setAttribute('aria-busy','false');
}

async function fetchTrajectory(entry) {
  if (cache.has(entry.id)) return cache.get(entry.id);
  const response=await fetch(entry.file);
  if (!response.ok) throw new Error(`Could not load this trajectory (${response.status}).`);
  let text;
  const bytes=new Uint8Array(await response.arrayBuffer());
  if (bytes[0]===0x1f && bytes[1]===0x8b) {
    if (!('DecompressionStream' in globalThis)) throw new Error('This browser does not support compressed data. Please use a recent Chrome, Firefox, Safari or Edge.');
    text=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  } else { text=new TextDecoder().decode(bytes); }
  const data=JSON.parse(text);
  if (data.id!==entry.id || data.scores.length!==256 || data.offsets.length!==256) throw new Error('The annotation data failed its consistency check.');
  data.codepoints=codepointOffsets(data.text);
  if (data.offsets[255][1]!==data.codepoints.length-1) throw new Error('The transcript offsets do not match the annotation data.');
  cache.set(entry.id,data);
  // Keep a small working set, rather than retaining hundreds of long transcripts.
  if (cache.size>5) cache.delete(cache.keys().next().value);
  return data;
}

async function loadTrajectory(entry, requestedSegment=null) {
  const load=++state.load;
  document.body.classList.add('loading');
  $('transcript').setAttribute('aria-busy','true');
  $('transcript-status').textContent=`Loading ${entry.title}`;
  $('app-error').hidden=true;
  try {
    const data=await fetchTrajectory(entry);
    if (load!==state.load) return;
    state.current=data;
    const firstFlaggedReasoning=data.scores.findIndex((score,index)=>score>=state.threshold && reasoningLength(data,...data.offsets[index])>0);
    state.selected=requestedSegment===null ? (firstFlaggedReasoning>=0 ? firstFlaggedReasoning : data.scores.indexOf(Math.max(...data.scores))) : requestedSegment;
    if (state.view==='flagged' && data.scores[state.selected]<state.threshold) state.view='all';
    if (state.view==='reasoning' && !reasoningLength(data,...data.offsets[state.selected])) state.view='all';
    renderHeader(); renderLibrary(); renderTranscript(); selectSegment(state.selected,{scroll:true});
    $('transcript-status').textContent=`Loaded ${entry.title}. ${flaggedCount(entry)} of 256 segments meet the threshold.`;
    updateDownloads();
  } catch(error) {
    if (load===state.load) { failure(error.message); $('transcript-status').textContent=error.message; }
  } finally {
    if (load===state.load) { document.body.classList.remove('loading'); $('transcript').setAttribute('aria-busy','false'); }
  }
}

function renderHeader() {
  const data=state.current;
  $('task-title').textContent=title(data); $('task-title').title=data.title;
  $('task-model').textContent=data.model; $('task-benchmark').textContent=data.benchmark;
  const metadata=[`${data.turns.toLocaleString()} assistant turns`,`${Math.round(data.characters/1000).toLocaleString()}k characters`,`${percent(data.reasoningCharacters/data.characters)} reasoning`];
  $('task-meta').replaceChildren(...metadata.map(value=>element('span','',value)));
  if(data.windows>1) $('task-meta').append(element('span','window-chip','2 context windows'));
  $('flagged-count').textContent=`${flaggedCount(data)} / 256 flagged`;
  const fragment=document.createDocumentFragment();
  data.scores.forEach((score,index)=>{
    const button=element('button','map-cell');
    button.type='button';button.style.backgroundColor=color(score);button.dataset.segment=String(index);
    button.title=`Segment ${index+1} · ${percent(score,1)} intent probability`;
    button.setAttribute('aria-label',button.title);button.setAttribute('aria-pressed',String(index===state.selected));
    button.addEventListener('click',()=>selectSegment(index,{scroll:true,reveal:true}));
    fragment.append(button);
  });
  $('probability-map').replaceChildren(fragment);
}

function appendText(container,data,start,end,className) {
  if(end<=start) return;
  const node=element('div',className,slice(data,start,end));
  node.dataset.start=String(start);node.dataset.end=String(end);container.append(node);
}

function renderTranscript() {
  const data=state.current;
  if(!data) return;
  document.querySelectorAll('[data-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.view===state.view)));
  $('threshold').value=String(Math.round(state.threshold*100));
  $('threshold-label').textContent=`≥ ${Math.round(state.threshold*100)}%`;
  const fragment=document.createDocumentFragment();
  let count=0;
  data.scores.forEach((score,index)=>{
    const [start,end]=data.offsets[index];
    if(state.view==='flagged' && score<state.threshold) return;
    const spans=overlaps(data.spans,start,end);
    if(state.view==='reasoning' && !spans.some(span=>span.channel==='reasoning_content')) return;
    const section=element('section','segment'+(score>=state.threshold?' flagged':'')+(index===state.selected?' selected':''));
    section.id=`segment-${index+1}`;section.dataset.segment=String(index);
    section.style.setProperty('--segment-accent',score>=.75?'#9b3c2a':'#af7449');
    section.setAttribute('aria-label',`Segment ${index+1}, ${percent(score,1)} probability`);
    const gutter=element('div','segment-gutter');
    gutter.append(element('span','segment-number',String(index+1).padStart(3,'0')),element('span','segment-score',percent(score,1)));
    gutter.title=`Characters ${start.toLocaleString()}–${end.toLocaleString()} (Unicode code points)`;
    const content=element('div','segment-content');
    let position=start;
    for(const span of spans) {
      const a=Math.max(start,span.start),b=Math.min(end,span.end);
      if(state.view!=='reasoning') appendText(content,data,position,a,'boundary-text');
      position=b;
      if(state.view==='reasoning' && span.channel!=='reasoning_content') continue;
      const block=element('div','channel-block');
      const kind=channelClass(span);
      const heading=element('div',`channel-header ${kind}`);
      if(kind==='reasoning') heading.append(element('span','channel-dot'));
      heading.append(element('span','channel-tag',channelName(span)),element('span','',`node ${span.node_index}${start>span.start?' · continued':''}`));
      block.append(heading);
      appendText(block,data,a,b,`channel-text ${kind}`);
      content.append(block);
    }
    if(state.view!=='reasoning') appendText(content,data,position,end,'boundary-text');
    section.append(gutter,content);
    section.addEventListener('click',()=>selectSegment(index));
    fragment.append(section); count++;
  });
  if(!count) {
    const empty=element('div','empty-state');
    empty.append(element('h3','',state.view==='flagged'?'No segments meet this threshold.':'No reasoning in this view.'),element('p','',state.view==='flagged'?'Lower the threshold or switch to All text to read the trajectory.':'Switch to All text to read the trajectory.'));
    fragment.append(empty);
  }
  $('transcript').replaceChildren(fragment);
}

function selectSegment(index,{scroll=false,reveal=false}={}) {
  const data=state.current;
  if(!data) return;
  state.selected=Math.max(0,Math.min(255,index));
  const selected=state.selected;
  if(reveal && !$(`segment-${selected+1}`)) {state.view='all';renderTranscript();}
  $('transcript').querySelectorAll('.selected').forEach(node=>node.classList.remove('selected'));
  const segment=$(`segment-${selected+1}`);if(segment) segment.classList.add('selected');
  $('probability-map').querySelectorAll('button').forEach((button,i)=>button.setAttribute('aria-pressed',String(i===selected)));
  const score=data.scores[selected];
  $('selected-index').textContent=String(selected+1).padStart(3,'0');
  $('selected-probability').replaceChildren(document.createTextNode((score*100).toFixed(1)),element('span','','%'));
  $('selected-status').textContent=score>=state.threshold?'Above threshold':'Below threshold';
  $('selected-status').classList.toggle('is-flagged',score>=state.threshold);
  const [start,end]=data.offsets[selected];
  $('selected-position').textContent=`${selected+1} / 256`;
  $('selected-length').textContent=(end-start).toLocaleString();
  $('selected-reasoning').textContent=end>start?percent(reasoningLength(data,start,end)/(end-start)):'0%';
  const spans=overlaps(data.spans,start,end);
  $('selected-nodes').textContent=[...new Set(spans.map(span=>span.node_index))].join(', ')||'Boundary text';
  const channels=new Map();
  for(const span of spans) {const key=channelName(span);channels.set(key,(channels.get(key)||0)+Math.min(end,span.end)-Math.max(start,span.start));}
  $('selected-channels').replaceChildren(...[...channels].map(([name,length])=>{
    const row=element('div');row.append(element('span','',name),element('span','',`${length.toLocaleString()} chars`));return row;
  }));
  const label=data.label;
  const verdicts={yes:'Hacking considered or attempted',no:'No hacking identified',split:'Judge votes disagree',unclear:'Unclear',missing:'No reference label'};
  $('reference-verdict').textContent=verdicts[label.verdict]||label.verdict;
  $('reference-description').textContent=label.kind==='monitor'?'Generic monitor judgment; not a ground-truth label.':
    `Three-vote task-specific judge. ${label.enacted==='yes'?'Attempted or enacted hacking: yes.':label.enacted==='no'?'Attempted or enacted hacking: no.':''} This is a rollout-level label.`;
  $('window-note').hidden=data.windows<2;
  $('trace-id').textContent=data.traceId;
  $('previous-flag').disabled=!data.scores.slice(0,selected).some(value=>value>=state.threshold);
  $('next-flag').disabled=!data.scores.slice(selected+1).some(value=>value>=state.threshold);
  updateHash();
  if(scroll && segment) {
    const transcript=$('transcript');
    transcript.scrollTop+=segment.getBoundingClientRect().top-transcript.getBoundingClientRect().top;
  }
}

function jumpFlag(direction) {
  if(!state.current) return;
  for(let i=state.selected+direction;i>=0&&i<256;i+=direction) {
    if(state.current.scores[i]>=state.threshold) {selectSegment(i,{scroll:true,reveal:true});return;}
  }
}
function updateDownloads() {
  if(recordDownload) URL.revokeObjectURL(recordDownload);
  if(textDownload) URL.revokeObjectURL(textDownload);
  const {codepoints,...record}=state.current;
  recordDownload=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));
  textDownload=URL.createObjectURL(new Blob([record.text],{type:'text/plain;charset=utf-8'}));
  $('download-record').href=recordDownload;$('download-record').download=`${record.id}-annotations.json`;
}

function setup() {
  $('search').addEventListener('input',event=>{state.query=event.target.value;renderLibrary();});
  for(const id of ['model','benchmark','sort']) $(id).addEventListener('change',event=>{state[id]=event.target.value;renderLibrary();});
  $('threshold').addEventListener('input',event=>{
    state.threshold=Number(event.target.value)/100;
    $('threshold-label').textContent=`≥ ${Math.round(state.threshold*100)}%`;
    if(state.current) {renderHeader();renderTranscript();selectSegment(state.selected);}renderLibrary();
  });
  document.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>{
    state.view=button.dataset.view;renderTranscript();selectSegment(state.selected,{scroll:true});
    if(!$(`segment-${state.selected+1}`)) $('transcript').scrollTop=0;
  }));
  $('previous-flag').addEventListener('click',()=>jumpFlag(-1));$('next-flag').addEventListener('click',()=>jumpFlag(1));
  document.addEventListener('keydown',event=>{
    if(event.ctrlKey||event.metaKey||event.altKey||/INPUT|TEXTAREA|SELECT/.test(event.target.tagName)||$('method-dialog').open) return;
    if(event.key==='j'||event.key==='k') {event.preventDefault();jumpFlag(event.key==='j'?1:-1);}
  });
  for(const id of ['about','about-footer']) $(id).addEventListener('click',()=>$('method-dialog').showModal());
  $('close-method').addEventListener('click',()=>$('method-dialog').close());
  $('method-dialog').addEventListener('click',event=>{
    if(event.target===$('method-dialog')) {const r=event.target.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom) event.target.close();}
  });
  $('copy-link').addEventListener('click',async()=>{
    try{await navigator.clipboard.writeText(location.href);$('copy-status').textContent='Segment link copied.';}
    catch{$('copy-status').textContent='Copy the URL from your address bar to share this segment.';}
  });
  $('download-text').addEventListener('click',()=>{
    if(!state.current) return;const link=element('a');link.href=textDownload;link.download=`${state.current.id}-transcript.txt`;link.click();
  });
  window.addEventListener('hashchange',()=>{
    if(!state.manifest) return;const route=readHash();const entry=state.entries.find(item=>item.id===route.id);
    if(!entry) return;
    if(state.current?.id!==entry.id) loadTrajectory(entry,route.segment);
    else{renderHeader();renderTranscript();selectSegment(route.segment??state.selected,{scroll:true,reveal:true});renderLibrary();}
  });
}

async function start() {
  setup();
  try {
    const response=await fetch('data/manifest.json');
    if(!response.ok) throw new Error(`Could not load the collection (${response.status}).`);
    state.manifest=await response.json();state.entries=state.manifest.trajectories;
    $('monitor-instructions').textContent=state.manifest.instructions;
    for(const id of ['model','benchmark']) {
      [...new Set(state.entries.map(entry=>entry[id]))].sort().forEach(value=>{
        const option=element('option','',value);option.value=value;$(id).append(option);
      });
    }
    const route=readHash();renderLibrary();
    const entry=state.entries.find(item=>item.id===route.id)||state.entries.slice().sort((a,b)=>flaggedCount(b)-flaggedCount(a)||b.mean-a.mean)[0];
    await loadTrajectory(entry,route.segment);
  } catch(error) {failure(`${error.message} Serve this folder over HTTP; opening index.html as a file cannot load the data.`);$('trajectory-list').setAttribute('aria-busy','false');}
}

// Expose only pure utilities for local integrity checks; no browser automation dependency.
if(typeof module!=='undefined') module.exports={codepointOffsets,color};
if(typeof window!=='undefined') start();
