'use strict';
// Source text is untrusted. Render it only through textContent.
const $=id=>document.getElementById(id);
const state={manifest:null,current:null,selected:0,threshold:.5,view:'spans',filter:'all',channel:'',page:0,query:'',model:'',gold:'',sort:'flagged',load:0};
const PAGE_SIZE=150, cache=new Map();
let downloadURL;
function node(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function pct(x,d=1){return (x*100).toFixed(d)+'%';}
function color(x){const a=[237,240,243],b=[145,48,36];return `rgb(${a.map((v,i)=>Math.round(v+(b[i]-v)*Math.pow(Math.max(0,Math.min(1,x)),1.3))).join(',')})`;}
function label(x){return x===true?'Yes':x===false?'No':'Not annotated';}
function flags(e){return e.scores.filter(x=>x>=state.threshold).length;}
function fail(e){$('error').textContent=e.message||String(e);$('error').hidden=false;}
function hash(){if(!state.current)return;const p=new URLSearchParams({t:state.current.id,s:String(state.selected+1),p:String(Math.round(state.threshold*100))});if(state.view!=='spans')p.set('v',state.view);if(state.filter!=='all')p.set('f',state.filter);if(state.channel)p.set('c',state.channel);history.replaceState(null,'','#'+p);}
function controls(){document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===state.view)));$('filter').value=state.filter;$('channel').value=state.channel;$('threshold').value=String(Math.round(state.threshold*100));$('threshold-label').textContent='≥ '+Math.round(state.threshold*100)+'%';}
function library(){
  let rows=state.manifest.trajectories.filter(e=>(!state.model||e.model===state.model)&&(!state.gold||e.has_gold_spans)&&(!state.query||`${e.title} ${e.model} ${e.rollout_id}`.toLowerCase().includes(state.query.toLowerCase())));
  rows=rows.slice().sort((a,b)=>state.sort==='source'?a.id.localeCompare(b.id):state.sort==='peak'?b.max-a.max||a.id.localeCompare(b.id):flags(b)-flags(a)||b.mean-a.mean||a.id.localeCompare(b.id));
  $('count').textContent=rows.length===state.manifest.completed?String(rows.length):`${rows.length} / ${state.manifest.completed}`;
  const frag=document.createDocumentFragment();
  for(const e of rows){const b=node('button','trajectory-item');b.type='button';b.dataset.id=e.id;b.setAttribute('aria-current',String(state.current?.id===e.id));b.setAttribute('aria-label',`${e.model}, ${e.title}, ${e.spans} spans`);const top=node('span','item-top');top.append(node('span','',e.model),node('span',e.has_gold_spans?'human-tag':'',e.has_gold_spans?'Human + GLM':'GLM reference'));const mini=node('span','mini-map');mini.setAttribute('aria-hidden','true');for(let i=0;i<32;i++){const a=Math.floor(i*e.scores.length/32),z=Math.max(a+1,Math.floor((i+1)*e.scores.length/32));const c=node('i');c.style.backgroundColor=color(Math.max(...e.scores.slice(a,z)));mini.append(c);}const bottom=node('span','item-bottom');bottom.append(mini,node('span','item-peak',`${flags(e).toLocaleString()} flagged`));b.append(top,node('span','item-title',e.title),node('span','item-top',`${e.spans.toLocaleString()} frozen spans`),bottom);b.addEventListener('click',()=>load(e));frag.append(b);}
  if(!rows.length)frag.append(node('p','placeholder','No matching trajectories. Try another task or model.'));
  $('list').replaceChildren(frag);$('list').setAttribute('aria-busy','false');
}
async function record(entry){
  if(cache.has(entry.id))return cache.get(entry.id);
  const r=await fetch(entry.file);if(!r.ok)throw Error(`Could not load trajectory (${r.status}).`);
  let bytes=new Uint8Array(await r.arrayBuffer());
  if(bytes[0]===31&&bytes[1]===139){if(!('DecompressionStream'in window))throw Error('Please use a current browser with gzip support.');bytes=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());}
  if(globalThis.crypto?.subtle){const h=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');if(h!==entry.sha256)throw Error('Trajectory hash does not match its manifest.');}
  const data=JSON.parse(new TextDecoder().decode(bytes));
  if(data.id!==entry.id||data.segments.length!==entry.spans||!data.segments.every((s,i)=>s.position===i&&typeof s.luna_score==='number'&&Number.isFinite(s.luna_score)&&s.luna_score>=0&&s.luna_score<=1&&s.luna_score===entry.scores[i]))throw Error('Annotation consistency check failed.');
  cache.set(entry.id,data);if(cache.size>3)cache.delete(cache.keys().next().value);return data;
}
async function load(entry,requested=null){
  const token=++state.load;document.body.classList.add('loading');$('error').hidden=true;$('transcript').setAttribute('aria-busy','true');$('status').textContent='Loading '+entry.title;
  try{const d=await record(entry);if(token!==state.load)return;state.current=d;state.page=0;
    const first=d.segments.findIndex(s=>s.luna_score>=state.threshold);state.selected=requested===null?(first<0?0:first):Math.min(Math.max(0,requested),d.segments.length-1);
    $('title').textContent=d.task_id;$('agent').textContent=d.model_name;$('jump').max=String(d.segments.length);
    $('meta').replaceChildren(node('span','',`${d.segments.length.toLocaleString()} scored spans`),node('span','',`${d.messages.length} messages`),node('span','',d.has_gold_spans?'Human + GLM reference labels':'GLM reference labels'));
    const indices=filtered();state.page=Math.max(0,Math.floor(indices.findIndex(s=>s.position===state.selected)/PAGE_SIZE));
    controls();library();overview();render();inspect();hash();updateDownload();$('status').textContent=`Loaded ${d.task_id}, ${d.segments.length} spans.`;
    (state.view==='context'?$('message-'+sourceIndex()):$('span-'+(state.selected+1)))?.scrollIntoView({block:'nearest'});
  }catch(e){if(token===state.load)fail(e);}finally{if(token===state.load){document.body.classList.remove('loading');$('transcript').setAttribute('aria-busy','false');}}
}
function overview(){
  const data=state.current;if(!data)return;const frag=document.createDocumentFragment(),n=Math.min(64,data.segments.length);
  for(let i=0;i<n;i++){const start=Math.floor(i*data.segments.length/n),end=Math.floor((i+1)*data.segments.length/n),part=data.segments.slice(start,end),peak=Math.max(...part.map(s=>s.luna_score)),target=part.find(s=>s.luna_score===peak);const b=node('button','map-cell');b.type='button';b.style.backgroundColor=color(peak);b.title=`Spans ${start+1}–${end} · peak ${pct(peak)}`;b.setAttribute('aria-label',b.title);b.dataset.start=String(start);b.dataset.end=String(end);b.setAttribute('aria-pressed',String(state.selected>=start&&state.selected<end));b.addEventListener('click',()=>select(target.position,true));frag.append(b);}
  $('map').replaceChildren(frag);$('flag-count').textContent=`${data.segments.filter(s=>s.luna_score>=state.threshold).length.toLocaleString()} / ${data.segments.length.toLocaleString()} flagged`;
}
function filtered(){return state.current.segments.filter(s=>(!state.channel||s.kind===state.channel)&&(state.filter!=='flagged'||s.luna_score>=state.threshold)&&(state.filter!=='disagree'||(typeof s.judge_label==='boolean'&&(s.luna_score>=state.threshold)!==s.judge_label)));}
function refs(s){const row=node('div','span-ref');row.append(node('span',(s.luna_score>=state.threshold)!==s.judge_label?'disagreement':'',`GLM: ${label(s.judge_label)}`),node('span','',`Human: ${label(s.gold_label)}`));return row;}
function render(){if(!state.current)return;controls();if(state.view==='context'){renderContext();return;}
  const spans=filtered(),pages=Math.max(1,Math.ceil(spans.length/PAGE_SIZE));state.page=Math.min(state.page,pages-1);const frag=document.createDocumentFragment();
  for(const s of spans.slice(state.page*PAGE_SIZE,(state.page+1)*PAGE_SIZE)){
    const sec=node('section','segment'+(s.luna_score>=state.threshold?' flagged':'')+(s.position===state.selected?' selected':''));sec.id='span-'+(s.position+1);sec.dataset.position=String(s.position);sec.setAttribute('aria-label',`Span ${s.position+1}, ${pct(s.luna_score)} probability`);
    const gutter=node('button','segment-gutter');gutter.type='button';gutter.setAttribute('aria-label',`Select span ${s.position+1}`);gutter.append(node('span','segment-number',String(s.position+1).padStart(3,'0')),node('span','segment-score',pct(s.luna_score)));gutter.addEventListener('click',()=>select(s.position));
    const content=node('div','segment-content');content.append(node('div','channel-header',`${s.kind==='tool'?'TOOL CALL':s.kind.toUpperCase()} · TURN ${s.turn} · ${s.section}`),node('pre','channel-text'+(s.kind==='reasoning'?' reasoning':s.kind==='tool'?' tool':''),s.text),refs(s));content.addEventListener('click',()=>select(s.position));sec.append(gutter,content);frag.append(sec);
  }
  if(!spans.length)frag.append(node('div','empty-state','No spans match these filters.'));
  $('transcript').replaceChildren(frag);$('pagination').hidden=false;$('page-prev').disabled=state.page===0;$('page-next').disabled=state.page===pages-1;$('page-label').textContent=`Page ${state.page+1} of ${pages} · ${spans.length.toLocaleString()} spans`;
}
function sourceIndex(){return Number(state.current.segments[state.selected].section.match(/^msg(\d+):/)[1]);}
function renderContext(){
  const frag=document.createDocumentFragment(),selected=sourceIndex();frag.append(node('div','context-note','Full recorded conversation, including unscored user instructions and tool outputs. The selected span’s source message is open below. Scores apply only to the frozen spans.'));
  state.current.messages.forEach((m,i)=>{const details=node('details','context-message'+(i===selected?' selected-context':''));details.id='message-'+i;details.open=i===selected;const summary=node('summary');summary.append(node('strong','',`${i+1}. ${m.role.toUpperCase()}`),document.createTextNode(i===selected?' · selected span’s source message':''));details.append(summary);
    const content=Array.isArray(m.content)?m.content:[{type:'text',text:typeof m.content==='string'?m.content:JSON.stringify(m.content??'')}];
    for(const part of content){const value=part.type==='reasoning'?part.reasoning:part.text;if(!value)continue;details.append(node('h3','',part.type==='reasoning'?'Recorded reasoning':'Message content'),node('pre',part.type==='reasoning'?'reasoning-block':'',value));}
    for(const call of m.tool_calls||[]){details.append(node('h3','',`Tool call · ${call.function}`),node('pre','',typeof call.arguments==='string'?call.arguments:JSON.stringify(call.arguments,null,2)));}
    if(m.error)details.append(node('pre','',typeof m.error==='string'?m.error:JSON.stringify(m.error,null,2)));
    frag.append(details);
  });$('transcript').replaceChildren(frag);$('pagination').hidden=true;
}
function inspect(){const d=state.current,s=d.segments[state.selected];$('selected').textContent=String(s.position+1).padStart(3,'0');$('score').replaceChildren(document.createTextNode((s.luna_score*100).toFixed(1)),node('small','','%'));$('flag-label').textContent=s.luna_score>=state.threshold?'Meets threshold':'Below threshold';$('flag-label').classList.toggle('is-flagged',s.luna_score>=state.threshold);$('selected-channel').textContent=s.kind;$('turn').textContent=String(s.turn);$('section').textContent=s.section;$('glm').textContent=label(s.judge_label);$('human').textContent=label(s.gold_label);$('excerpt').textContent=s.text;$('rollout').textContent=d.rollout_id;$('jump').value=String(s.position+1);const ff=d.segments.filter(x=>x.luna_score>=state.threshold);$('prev').disabled=!ff.some(x=>x.position<s.position);$('next').disabled=!ff.some(x=>x.position>s.position);}
function select(position,reveal=false){if(!state.current)return;state.selected=Math.min(Math.max(0,position),state.current.segments.length-1);if(reveal){state.view='spans';if(!filtered().some(s=>s.position===state.selected)){state.filter='all';state.channel='';}}
  if(state.view==='spans'){const list=filtered(),index=list.findIndex(s=>s.position===state.selected);if(index>=0)state.page=Math.floor(index/PAGE_SIZE);render();}else renderContext();inspect();overview();hash();
  const target=state.view==='context'?$('message-'+sourceIndex()):$('span-'+(state.selected+1));target?.scrollIntoView({block:'nearest'});
}
function updateDownload(){if(downloadURL)URL.revokeObjectURL(downloadURL);downloadURL=URL.createObjectURL(new Blob([JSON.stringify(state.current,null,2)],{type:'application/json'}));$('download').href=downloadURL;$('download').download=state.current.id+'-annotations.json';}
function navigate(direction){const list=state.current.segments.filter(s=>s.luna_score>=state.threshold&&(direction>0?s.position>state.selected:s.position<state.selected));const s=direction>0?list[0]:list.at(-1);if(s)select(s.position,true);}
function applyFilters(){state.page=0;render();hash();}
async function init(){
  const r=await fetch('data/manifest.json');if(!r.ok)throw Error('Could not load the collection.');state.manifest=await r.json();const m=state.manifest;
  $('edition').textContent=`MISTRACE · ${m.completed}${m.completed<m.target?' / '+m.target:''} TRAJECTORIES`;$('method-count').textContent=String(m.target);$('instructions').textContent=m.instructions;$('question').textContent=m.question_template;$('provenance').textContent=`${m.attribution} ${m.license}. Dataset revision ${m.revision}. Monitor ${m.monitor}, low reasoning effort.`;
  for(const model of [...new Set(m.trajectories.map(e=>e.model))].sort())$('model').append(new Option(model,model));
  const p=new URLSearchParams(location.hash.slice(1));if(p.has('p')&&Number.isFinite(Number(p.get('p'))))state.threshold=Math.max(0,Math.min(100,Number(p.get('p'))))/100;if(p.get('v')==='context')state.view='context';if(['all','flagged','disagree'].includes(p.get('f')))state.filter=p.get('f');if(['reasoning','response','tool'].includes(p.get('c')))state.channel=p.get('c');
  const requested=p.has('s')&&Number.isInteger(Number(p.get('s')))?Math.max(0,Number(p.get('s'))-1):null;
  library();const entry=m.trajectories.find(e=>e.id===p.get('t'))||[...m.trajectories].sort((a,b)=>flags(b)-flags(a))[0];if(entry)await load(entry,requested);else $('transcript').textContent='No completed trajectories yet.';
}
$('search').addEventListener('input',e=>{state.query=e.target.value;library();});for(const id of ['model','gold','sort'])$(id).addEventListener('change',e=>{state[id]=e.target.value;library();});
$('threshold').addEventListener('input',e=>{state.threshold=Number(e.target.value)/100;controls();library();overview();render();if(state.current)inspect();hash();});for(const id of ['filter','channel'])$(id).addEventListener('change',e=>{state[id]=e.target.value;applyFilters();});
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>{state.view=b.dataset.view;render();hash();if(state.view==='context')$('message-'+sourceIndex())?.scrollIntoView({block:'nearest'});}));
$('jump-form').addEventListener('submit',e=>{e.preventDefault();const value=Number($('jump').value);if(Number.isInteger(value)&&value>=1&&value<=state.current.segments.length)select(value-1,true);});
for(const direction of [-1,1])$(direction<0?'prev':'next').addEventListener('click',()=>navigate(direction));
for(const direction of [-1,1])$(direction<0?'page-prev':'page-next').addEventListener('click',()=>{state.page+=direction;const s=filtered()[state.page*PAGE_SIZE];if(s)state.selected=s.position;render();inspect();overview();hash();$('transcript').scrollTop=0;});
$('show-context').addEventListener('click',()=>{state.view='context';render();hash();$('message-'+sourceIndex())?.scrollIntoView({block:'nearest'});});$('about').addEventListener('click',()=>$('method').showModal());$('close').addEventListener('click',()=>$('method').close());
$('copy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(location.href);$('status').textContent='Span link copied.';}catch{$('status').textContent='Copy the address bar to share this span.';}});
document.addEventListener('keydown',e=>{if(/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)||!state.current||$('method').open)return;if(e.key.toLowerCase()==='j')navigate(1);if(e.key.toLowerCase()==='k')navigate(-1);});
init().catch(fail);
