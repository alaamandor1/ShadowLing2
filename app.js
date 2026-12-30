'use strict';
const $=id=>document.getElementById(id);
const allowedRates=[.25,.5,.75,1,1.25,1.5,1.75,2];
let yt=null,ytReady=false,ytId='',ytLoading=false,loadTimer=null,playerState=-1,videoDuration=0;
let currentSource=null;
let segments=[],selected=-1,active=-1,manualSelected=false,startMark=null,endMark=null,manualSegment=null,clip=null,lastSeek=0,awaitSeek=false,played=0;
let recorder=null,stream=null,chunks=[],audioUrl=null,importOpen=true,panelOpen=true;
let searchQuery='',transcriptRows=new Map();
const EXTENSION_ID='kbpjpcflenifcommmnfebdeaohcacadb';let autoSeq=0;
function numText(t){return String(t??'').replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))}
function normalize(t){return numText(t).toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f\u064b-\u065f]/g,'').trim()}
function stamp(t){t=Math.max(0,Math.floor(Number(t)||0));let h=Math.floor(t/3600),m=Math.floor(t%3600/60),s=t%60;return (h?h+':':'')+String(m).padStart(h?2:1,'0')+':'+String(s).padStart(2,'0')}
function status(s,error=false){$('videoStatus').textContent=s;$('videoStatus').classList.toggle('error',error)}
function result(s){$('loopStatus').textContent=s}
function importStatus(s,type=''){$('importStatus').textContent=s;$('importStatus').className='import-status '+type}
function rate(){return Number($('speed').value)||1}
function count(){let n=Math.round(Number($('repeatCount').value));return n>0?Math.min(n,50):1}
function setPlaying(on){$('playBtn').textContent=on?'❚❚':'▶';$('playBtn').setAttribute('aria-label',on?'إيقاف مؤقت':'تشغيل');$('playBtn').title=on?'إيقاف مؤقت':'تشغيل'}
function updateControls(){const ready=ytReady;const capture=window.ShadowLingASR?.busy()||false;['playBtn','prevBtn','nextBtn','markStart','markEnd','repeatBtn','cancelBtn'].forEach(id=>{$(id).disabled=!ready});for(const id of ['prevBtn','nextBtn','markStart','markEnd','repeatBtn','cancelBtn','speed','sourceLanguage','retryAuto','pasteImport','subtitleFile'])if(capture)$(id).disabled=true;else if(!['prevBtn','nextBtn','markStart','markEnd','repeatBtn','cancelBtn'].includes(id))$(id).disabled=false;for(const id of ['markStartTime','markEndTime'])$(id).disabled=!ready||capture;$('speed').disabled=capture}
function setPanel(open){panelOpen=open;$('transcriptPanel').hidden=!open;$('workspace').classList.toggle('panel-closed',!open);$('showTranscriptBtn').setAttribute('aria-expanded',String(open));$('showTranscriptBtn').querySelector('span').textContent=open?'إخفاء النص':'إظهار النص'}
function setImport(open){importOpen=open;$('importContent').hidden=!open;$('toggleImport').textContent=open?'إخفاء':'إضافة أو تغيير'}
function autoState(message,kind='',{install=false,retry=false}={}){$('autoStatus').textContent=message;$('autoStatus').className='auto-status '+kind;$('installExtension').hidden=!install;$('retryAuto').hidden=!retry}
function extensionRequest(message,timeout=45000){return new Promise(resolve=>{const api=window.chrome?.runtime;if(!api?.sendMessage){resolve({ok:false,code:'EXTENSION_MISSING'});return}let done=false;const finish=value=>{if(done)return;done=true;clearTimeout(timer);resolve(value)};const timer=setTimeout(()=>finish({ok:false,code:'TIMEOUT'}),timeout);try{api.sendMessage(EXTENSION_ID,message,response=>{if(api.lastError){finish({ok:false,code:'EXTENSION_MISSING'});return}finish(response||{ok:false,code:'ACCESS_ERROR'})})}catch{finish({ok:false,code:'EXTENSION_MISSING'})}})}
async function checkExtension(){const response=await extensionRequest({type:'SHADOWLING_PING'},4000);if(ytId)return;if(response.ok)autoState('الإضافة متصلة. حمّل فيديو لبدء التدريب.','success');else autoState('ثبّت الإضافة المجانية مرة واحدة على Chrome ثم حدّث الصفحة.','',{install:true})}
function parseExtensionRows(rows,knownDuration=0){if(!Array.isArray(rows))return [];const clean=rows.filter(x=>Number.isFinite(x?.start)&&x.start>=0&&typeof x.text==='string'&&x.text.trim()).map(x=>({start:x.start,text:x.text.trim()})).sort((a,b)=>a.start-b.start);let unique=[];for(const x of clean){const last=unique[unique.length-1];if(last&&Math.abs(last.start-x.start)<.04){if(!last.text.includes(x.text))last.text+=' '+x.text}else unique.push(x)}return unique.map((x,i)=>({text:x.text,start:x.start,end:i+1<unique.length?unique[i+1].start:(knownDuration>x.start?Math.min(knownDuration,x.start+6):x.start+5),...(i===unique.length-1?{estimated:true}:{})})).filter(x=>x.end>x.start)}
async function autoFetch(id){const seq=++autoSeq;if(!id||window.ShadowLingASR?.busy())return;if(currentSource?.kind==='file'){await fetchLocalTranscript(seq,id);return}autoState('جاري جلب النص تلقائيًا من يوتيوب…','loading');const reply=await extensionRequest({type:'SHADOWLING_TRANSCRIPT',videoId:id});if(seq!==autoSeq||id!==ytId)return;if(reply.ok){const list=parseExtensionRows(reply.segments,videoDuration);if(list.length){if(window.ShadowLingASR?.languageMismatch(list)){autoState('النص المتاح في يوتيوب يبدو بلغة مختلفة عن اللغة المختارة.','error',{retry:true});window.ShadowLingASR.offer(true);return}applyTranscript(list);autoState('تم جلب '+list.length+' مقطعًا تلقائيًا.','success',{retry:true});window.ShadowLingASR?.offer(false);return}}
const messages={EXTENSION_MISSING:'الإضافة غير متصلة. ثبّتها على Chrome وحدّث الصفحة.',NO_TRANSCRIPT:'لم نجد نصًا متاحًا لهذا الفيديو في يوتيوب.',TRANSCRIPT_NOT_READY:'لم يظهر النص داخل يوتيوب. جرّب إعادة الجلب إذا كان النص متاحًا.',YOUTUBE_RESTRICTED:'يوتيوب قيّد الوصول للفيديو. لا يمكن جلب النص تلقائيًا.',PAGE_NOT_READY:'لم تكتمل صفحة يوتيوب. تحقّق من الاتصال ثم أعد الجلب.',TIMEOUT:'استغرق جلب النص وقتًا طويلًا. جرّب إعادة الجلب.',CANCELLED:'تم إلغاء الطلب السابق.',VIDEO_CHANGED:'تغيّر عنوان الفيديو أثناء الجلب.',ACCESS_ERROR:'تعذّر الوصول إلى النص من يوتيوب.'};const code=reply.code||'NO_TRANSCRIPT';autoState(messages[code]||messages.ACCESS_ERROR,'error',{install:code==='EXTENSION_MISSING',retry:true});window.ShadowLingASR?.offer(true)}

async function fetchLocalTranscript(seq,id){
 if(!currentSource||id!==ytId)return;
 if(!ytReady){
  autoState('حمّل فيديو صالحًا أو شغّله أولًا لجلب النص.','',{retry:true});
  return;
 }
 autoState('جاري البحث عن النص المتاح للفيديو…','loading');
 let list=[];
 try{
  const raw=await Promise.resolve(yt?.getCues?.($('sourceLanguage').value)||[]);
  list=raw.filter(x=>Number.isFinite(x.start)&&Number.isFinite(x.end)&&x.start>=0&&x.end>x.start&&typeof x.text==='string'&&x.text.trim()).sort((a,b)=>a.start-b.start);
 }catch{}
 if(seq!==autoSeq||id!==ytId||window.ShadowLingASR?.busy())return;
 if(list.length&&!window.ShadowLingASR?.languageMismatch(list)){
  applyTranscript(list);autoState('تم عرض النص المتاح · '+list.length+' مقطعًا.','success',{retry:true});window.ShadowLingASR?.offer(false);
 }else{
  autoState(segments.length?'لا يوجد نص إضافي متاح. النص الحالي محفوظ.':'لا يوجد نص موقّت في الملف. يمكنك تحديد مقطع يدويًا أو استيراد ترجمة أو استخراج الكلام من الصوت.','',{retry:true});
  window.ShadowLingASR?.offer(!segments.length);
 }
}
function textHighlight(el,text,q){el.replaceChildren();let i=q?text.toLocaleLowerCase().indexOf(q.toLocaleLowerCase()):-1;if(i<0){el.textContent=text;return}el.append(document.createTextNode(text.slice(0,i)));let m=document.createElement('mark');m.textContent=text.slice(i,i+q.length);el.append(m,document.createTextNode(text.slice(i+q.length)))}
function emptyTranscript(message){let e=document.createElement('div');e.className='empty-transcript';let icon=document.createElement('div');icon.className='doc-icon';icon.setAttribute('aria-hidden','true');for(let i=0;i<3;i++)icon.append(document.createElement('i'));let h=document.createElement('h3');h.textContent=segments.length?'لا توجد نتائج':'النص يظهر هنا';let p=document.createElement('p');p.textContent=message;e.append(icon,h,p);return e}
function renderTranscript(){let list=$('transcript');list.replaceChildren();transcriptRows=new Map();let norm=normalize(searchQuery);let found=0;list.classList.toggle('is-empty',!segments.length);segments.forEach((seg,i)=>{if(norm&&!normalize(seg.text).includes(norm))return;found++;let row=document.createElement('button');row.className='transcript-row';row.type='button';row.setAttribute('aria-label',stamp(seg.start)+' '+seg.text);let ts=document.createElement('span');ts.className='timestamp';ts.textContent=stamp(seg.start);let t=document.createElement('span');t.className='segment-text';t.dir='auto';textHighlight(t,seg.text,searchQuery);row.append(ts,t);row.classList.toggle('selected',i===selected);row.classList.toggle('active',i===active);row.addEventListener('click',()=>selectSegment(i));list.append(row);transcriptRows.set(i,row)});if(!found)list.append(emptyTranscript(segments.length?'جرّب البحث بكلمة أخرى.':'حمّل فيديو، وسيظهر النص المتاح أو يمكنك استخراجه من الصوت.'));$('transcriptMeta').textContent=segments.length?(norm?found+' من '+segments.length+' مقطع':segments.length+' مقطع'):'تابع الكلام مع الفيديو';$('transcriptSearch').disabled=!segments.length;updateControls()}
function updateRowState(scroll=false){for(let [i,row] of transcriptRows){row.classList.toggle('selected',i===selected);row.classList.toggle('active',i===active);if(i===active)row.setAttribute('aria-current','true');else row.removeAttribute('aria-current')}if(scroll&&$('followToggle').checked&&!searchQuery&&active>=0&&panelOpen){let row=transcriptRows.get(active);let list=$('transcript');if(row){const a=row.getBoundingClientRect(),b=list.getBoundingClientRect();if(a.top<b.top+10||a.bottom>b.bottom-10)list.scrollTo({top:list.scrollTop+a.top-b.top-50,behavior:'smooth'})}}}
/* YouTube IDs are accepted only from valid watch/share URLs or an 11-character ID. */
function videoId(s){s=s.trim();if(/^[a-zA-Z0-9_-]{11}$/.test(s))return s;try{if(!/^https?:\/\//i.test(s))s='https://'+s;let u=new URL(s);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return null;const h=u.hostname.replace(/^www\./,'');let id=h==='youtu.be'?u.pathname.split('/')[1]:['youtube.com','m.youtube.com','music.youtube.com','youtube-nocookie.com'].includes(h)?(u.searchParams.get('v')||u.pathname.match(/\/(?:shorts|embed|live|v)\/([^/?]+)/)?.[1]):null;return id&&/^[a-zA-Z0-9_-]{11}$/.test(id)?id:null}catch{return null}}
function readTime(raw){let v=numText(String(raw)).trim().replace(',','.');if(!/^\d+:\d{2}(?::\d{2})?(?:\.\d+)?$/.test(v))return NaN;let parts=v.split(':').map(Number);if(parts.slice(1).some(n=>n>=60))return NaN;return parts.reduce((a,b)=>a*60+b,0)}
function cleanText(s){return s.replace(/<[^>]+>/g,'').replace(/[\u200e\u200f\u2066-\u2069]/g,'').replace(/\s+/g,' ').trim()}
function parseCueFile(s){let out=[];let blocks=s.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split(/\n\s*\n/);for(let block of blocks){let ls=block.split('\n');let i=ls.findIndex(l=>l.includes('-->'));if(i<0)continue;let [a,b]=ls[i].split('-->');let start=readTime(a),end=readTime(b.trim().split(/\s+/)[0]),text=cleanText(ls.slice(i+1).join(' '));if(Number.isFinite(start)&&Number.isFinite(end)&&end>start&&text)out.push({start,end,text})}return out.sort((a,b)=>a.start-b.start)}
function parseCopied(s,knownDuration=0){
 if(s.includes('-->'))return parseCueFile(s);
 let out=[],current=null;
 const lines=numText(s).replace(/[\u200e\u200f\u2066-\u2069]/g,'').replace(/\r\n?/g,'\n').split('\n');
 const timePattern='(\\d{1,3}:\\d{2}(?::\\d{2})?(?:[.,]\\d+)?)';
 const atStart=new RegExp('^\\s*'+timePattern+'(?=\\s|[^\\d:]|$)\\s*(.*)$');
 const atEnd=new RegExp('^(.*?)\\s+'+timePattern+'\\s*$');
 function push(){if(current){current.text=cleanText(current.text);if(current.text)out.push(current)}}
 for(let raw of lines){let text=raw.trim();if(!text)continue;let m=text.match(atStart);if(m){const t=readTime(m[1]);if(Number.isFinite(t)){push();current={start:t,text:m[2]||''};continue}}let n=text.match(atEnd);if(n&&n[1].trim()){let t=readTime(n[2]);if(Number.isFinite(t)){push();current={start:t,text:n[1]};continue}}if(current)current.text+=(current.text?' ':'')+text}
 push();out.sort((a,b)=>a.start-b.start);
 let unique=[];for(let x of out){let last=unique[unique.length-1];if(last&&Math.abs(last.start-x.start)<.05){if(!last.text.includes(x.text))last.text+=' '+x.text}else unique.push(x)}
 for(let i=0;i<unique.length;i++){let x=unique[i];x.end=i+1<unique.length?unique[i+1].start:(knownDuration>x.start?Math.min(knownDuration,x.start+6):x.start+5);if(i===unique.length-1)x.estimated=true}
 return unique.filter(x=>x.end>x.start);
}
function cacheKey(){return 'shadowling.transcript.v3.'+ytId+'.'+$('sourceLanguage').value}
function saveTranscript(){if(!ytId||currentSource?.kind==='file'||!segments.length)return;try{localStorage.setItem(cacheKey(),JSON.stringify(segments))}catch{}}
function cachedTranscript(){if(!ytId||currentSource?.kind==='file')return [];try{let a=JSON.parse(localStorage.getItem(cacheKey())||'[]');return Array.isArray(a)?a.filter(x=>Number.isFinite(x.start)&&Number.isFinite(x.end)&&x.end>x.start&&typeof x.text==='string'):[]}catch{return []}}
function applyTranscript(list,{cache=true}={}){if(!manualSelected)cancelRepeat(false);segments=list;selected=segments.length?0:-1;active=-1;if(!manualSelected)manualSegment=null;searchQuery='';$('transcriptSearch').value='';if(cache)saveTranscript();renderTranscript();setPanel(true);if(segments.length){setImport(false);importStatus('تم عرض '+segments.length+' مقطعًا موقّتًا. '+(segments[segments.length-1].estimated?'نهاية المقطع الأخير تقديرية.':''),'success');if(!manualSelected)result('اختر جملة للتدريب.');$('progressText').textContent='النص جاهز'}}
function importText(text){if(window.ShadowLingASR?.busy())return;if(!text.trim()){importStatus('الصق النص الموقّت أو اختر ملف ترجمة.','error');return}let list=parseCopied(text,videoDuration);if(!list.length){importStatus('لم نجد توقيتات. الصق نصًا موقّتًا، أو استخدم SRT / VTT.','error');return}++autoSeq;applyTranscript(list);autoState('تم عرض النص المستورد يدويًا.','success',{retry:!!ytId});$('pasteText').value=''}
function sourceName(){return currentSource?.provider||'الفيديو'}
function prepareSource(source){
 const old=yt;
 ++autoSeq;window.ShadowLingASR?.reset();cancelRepeat(true);
 ytReady=false;yt=null;if(old){try{old.destroy?.()}catch{}}
 ytId=source.id;currentSource=source;
 document.body.classList.add('practice-active');
 $('ytFrame').replaceChildren();
 $('videoUrl').value=source.kind==='file'?'':source.url;
 $('videoUrl').placeholder=source.kind==='file'?(source.title||'فيديو من جهازك'):'https://www.youtube.com/watch?v=...';
 $('playerTitle').textContent=source.title||'فيديو '+source.provider;
 $('playerTitle').title=$('playerTitle').textContent;
 for(const name of ['sourceLink','openYouTube']){
  const link=$(name);link.hidden=source.kind==='file';
  if(!link.hidden)link.href=source.url;
  else link.removeAttribute('href');
 }
 $('asrHint').textContent='على الكمبيوتر، اختر تبويب ShadowLing الحالي وفعّل مشاركة صوت التبويب. لا يتم رفع الصوت لأي خادم. قد يستغرق تنزيل النموذج أول مرة بعض الوقت. على الموبايل يمكنك استخدام التحديد اليدوي أو استيراد ترجمة.';
 videoDuration=0;playerState=-1;setPlaying(false);segments=[];selected=active=-1;manualSegment=null;manualSelected=false;startMark=endMark=null;
 updateMarks();searchQuery='';$('transcriptSearch').value='';$('pasteText').value='';
 $('timeLabel').textContent='0:00 / 0:00';$('progressFill').style.width='0%';
 $('progressText').textContent='جاري التحميل';setPanel(true);setImport(false);result('');renderTranscript();
 const saved=cachedTranscript();
 if(saved.length){applyTranscript(saved,{cache:false});autoState('تم استرجاع النص المحفوظ تلقائيًا.','success',{retry:true})}
 else autoState('جاري تحميل الفيديو…','loading');
 requestAnimationFrame(()=>{if(currentSource!==source)return;syncVideoColumn();const box=$('workspace');const rect=box.getBoundingClientRect();if(innerWidth<=760||rect.top+document.querySelector('.video-col').getBoundingClientRect().height>innerHeight)box.scrollIntoView({block:'start',behavior:'smooth'})});
}
function playerEvents(source){
 const still=()=>currentSource===source;
 return {
  ready:()=>{if(!still())return;ytReady=true;status('الفيديو جاهز. شغّله أو اختر جملة من النص.');updateControls();setRate(rate());getVideoInfo();
   if(!segments.length)autoFetch(ytId);else window.ShadowLingASR?.offer(false);
  },
  waiting:message=>{if(!still())return;ytReady=false;cancelRepeat(false);setPlaying(false);status(message);updateControls();},
  state:state=>{if(!still())return;playerState=state;setPlaying(state===1);getVideoInfo();if(state===0&&clip)finishPass()},
  rate:r=>{if(still()&&allowedRates.includes(Number(r)))$('speed').value=String(r)},
  error:message=>{if(!still())return;window.ShadowLingASR?.videoError();ytReady=false;cancelRepeat(false);setPlaying(false);updateControls();status(message,true);autoState(message,'error',{retry:true});},
  blocked:()=>{if(still())status('اضغط تشغيل داخل مشغل الفيديو للسماح بالتشغيل.')},
  message:message=>{if(still())result(message)}
 };
}
function openSource(source){
 if(!source||!['youtube','file'].includes(source.kind)){status('الصق رابط فيديو يوتيوب صالحًا أو اختر ملفًا من جهازك.',true);return}
 if(window.ShadowLingASR?.busy()){if(source.kind==='file')URL.revokeObjectURL(source.url);status('أوقف استخراج النص أولًا.',true);return}
 prepareSource(source);const events=playerEvents(source);
 status(source.kind==='youtube'?'جاري تحميل فيديو يوتيوب…':'جاري فتح الفيديو من جهازك…');
 if(source.kind==='youtube'){loadYouTubePlayer(source,events);return}
 yt=ShadowLingMedia.nativePlayer($('ytFrame'),source,events);
}
function loadVideo(id){
 if(!id){status('رابط غير صالح. الصق رابط فيديو يوتيوب أو اضغط ملف.',true);return}
 openSource({kind:'youtube',id,provider:'YouTube',url:'https://www.youtube.com/watch?v='+id});
}
function loadYouTubePlayer(source,events){
 const create=()=>{
  if(currentSource!==source)return;
  $('ytFrame').replaceChildren();const node=document.createElement('div');node.id='youtubeEmbed';$('ytFrame').append(node);
  try{yt=new YT.Player('youtubeEmbed',{height:'100%',width:'100%',videoId:source.id,playerVars:{playsinline:1,rel:0,cc_load_policy:1,origin:location.origin},events:{
   onReady:events.ready,onStateChange:e=>events.state(e.data),onPlaybackRateChange:e=>events.rate(e.data),
   onError:()=>events.error('هذا الفيديو لا يسمح بالتشغيل داخل الموقع. افتحه على يوتيوب أو جرّب فيديو آخر.'),
   onAutoplayBlocked:events.blocked
  }});}catch{events.error('تعذر إنشاء مشغل يوتيوب.')}
 };
 if(window.YT?.Player){create();return}
 // One pending SDK, but always use the most recently requested source.
 window.onYouTubeIframeAPIReady=()=>{clearTimeout(loadTimer);ytLoading=false;create()};
 if(!ytLoading){
  ytLoading=true;let js=document.createElement('script');js.src='https://www.youtube.com/iframe_api';js.async=true;
  js.onerror=()=>{clearTimeout(loadTimer);ytLoading=false;if(currentSource?.kind==='youtube')playerEvents(currentSource).error('تعذر تحميل مشغل يوتيوب. تحقق من الاتصال أو افتح الفيديو الأصلي.');js.remove()};
  document.head.append(js);loadTimer=setTimeout(()=>{if(!window.YT?.Player){ytLoading=false;if(currentSource?.kind==='youtube')playerEvents(currentSource).error('لم يستجب مشغل يوتيوب. جرّب إعادة التحميل.');js.remove()}},18000)
 }
}
function refreshSourceLanguage(){
 if(!ytId||window.ShadowLingASR?.busy())return;
 ++autoSeq;cancelRepeat(false);segments=[];selected=active=-1;searchQuery='';$('transcriptSearch').value='';renderTranscript();
 const saved=cachedTranscript();if(saved.length){applyTranscript(saved,{cache:false});autoState('تم استرجاع النص المحفوظ.','success',{retry:true});window.ShadowLingASR?.offer(false)}else autoFetch(ytId)
}
function getVideoInfo(){if(!ytReady)return;try{let data=yt.getVideoData();if(data?.title){$('playerTitle').textContent=data.title;$('playerTitle').title=data.title}let d=yt.getDuration();if(d>0){videoDuration=d;let end=segments[segments.length-1];if(end?.estimated&&d>end.start)end.end=Math.min(d,end.start+6)}}catch{}}
function setRate(r){let out=allowedRates.reduce((a,b)=>Math.abs(b-r)<Math.abs(a-r)?b:a);if(ytReady){try{let a=yt.getAvailablePlaybackRates();if(a.length)out=a.reduce((x,y)=>Math.abs(y-out)<Math.abs(x-out)?y:x);yt.setPlaybackRate(out)}catch{}}if(allowedRates.includes(out))$('speed').value=String(out);return out}
function cancelRepeat(pause=false){clip=null;awaitSeek=false;if(ytReady&&pause){try{yt.pauseVideo()}catch{}}if(pause)setPlaying(false);result('')}
function startClip(seg,n){if(!ytReady){result('حمّل الفيديو أولًا وانتظر حتى يصبح جاهزًا.');return false}if(!seg||seg.end<=seg.start){result('اختر جملة أو حدّد بداية ونهاية المقطع.');return false}let end=videoDuration>seg.start?Math.min(seg.end,videoDuration):seg.end;clip={start:seg.start,end,total:n,done:0};lastSeek=Date.now();awaitSeek=true;try{yt.setPlaybackRate(rate());yt.seekTo(seg.start,true);yt.playVideo();result('التكرار 1 من '+n);return true}catch{clip=null;result('تعذر تشغيل المقطع.');return false}}
function finishPass(){if(!clip||awaitSeek)return;let current=clip;current.done++;played++;$('playedStat').textContent=played;if(current.done>=current.total){clip=null;try{yt.pauseVideo();yt.seekTo(current.end,true)}catch{}setPlaying(false);result('تم الاستماع '+current.done+(current.done===1?' مرة':' مرات'));return}awaitSeek=true;lastSeek=Date.now();try{yt.seekTo(current.start,true);yt.playVideo();result('التكرار '+(current.done+1)+' من '+current.total)}catch{cancelRepeat(false);result('تعذر استكمال التكرار.')}}
function selectSegment(i){if(window.ShadowLingASR?.busy()){result('انتظر انتهاء استخراج النص أولًا.');return}if(!segments[i])return;cancelRepeat(false);selected=active=i;manualSelected=false;updateRowState(true);if(ytReady)startClip(segments[i],1);else result('تم اختيار الجملة. حمّل الفيديو لتشغيلها.')}
// Relative seeking never requires a transcript and does not start a new loop.
function seekRelative(delta){
 if(!ytReady||!yt||window.ShadowLingASR?.busy())return;
 try{
  const t=Number(yt.getCurrentTime());
  const d=Number(yt.getDuration())||videoDuration;
  if(!Number.isFinite(t))return;
  const next=Math.max(0,d>0?Math.min(d,t+delta):t+delta);
  // A manual seek intentionally releases an active repeat so it cannot jump back.
  cancelRepeat(false);
  yt.seekTo(next,true);
  const i=findSegment(next);active=i;
  if(!manualSelected&&i>=0)selected=i;
  updateRowState(true);
  $('timeLabel').textContent=stamp(next)+' / '+stamp(d);
  $('progressFill').style.width=(d>0?Math.min(100,next/d*100):0)+'%';
  result(delta<0?'رجوع 10 ثوانٍ':'تقديم 10 ثوانٍ');
 }catch{result('تعذر الانتقال في الفيديو. حاول مرة أخرى.')}
}
function syncVideoColumn(){
 const col=document.querySelector('.video-col'),frame=$('ytFrame');
 if(!col||!frame)return;
 if(window.innerWidth>760&&document.body.classList.contains('practice-active')){
  // Deduct the real height of the surrounding controls and header.
  // The remaining area is the largest natural 16:9 player that fits.
  const others=col.getBoundingClientRect().height-frame.getBoundingClientRect().height;
  const header=document.querySelector('.header').getBoundingClientRect().height;
  const margin=Math.max(66,header+10);
  const limit=Math.max(200,Math.floor(window.innerHeight-margin-others-14));
  frame.style.setProperty('--desktop-video-height',limit+'px');
 }else{
  frame.style.removeProperty('--desktop-video-height');
 }
 col.classList.toggle('fits-viewport',col.getBoundingClientRect().height+62<=window.innerHeight);
}

// Editable timestamps accept m:ss, h:mm:ss, plain seconds and Arabic digits.
function readManualTime(raw){
 const value=numText(raw).trim().replace('٫','.').replace(',','.');
 if(!value)return null;
 if(/^\d+(?:\.\d+)?$/.test(value)){const n=Number(value);return Number.isFinite(n)?n:NaN}
 if(!/^\d+:\d{1,2}(?::\d{1,2})?(?:\.\d+)?$/.test(value))return NaN;
 const parts=value.split(':').map(Number);
 if(parts.slice(1).some(n=>n>=60))return NaN;
 const n=parts.reduce((a,b)=>a*60+b,0);return Number.isFinite(n)?n:NaN;
}
function formatMark(value){
 if(value===null||!Number.isFinite(value))return '';
 const ms=Math.round(value*100),whole=Math.floor(ms/100),frac=ms%100;
 return stamp(whole)+(frac?'.'+String(frac).padStart(2,'0').replace(/0$/,''):'');
}
function updateMarks(){
 $('markStartTime').value=formatMark(startMark);
 $('markEndTime').value=formatMark(endMark);
 for(const id of ['markStartTime','markEndTime'])$(id).removeAttribute('aria-invalid');
}
function validateMarks(show=false){
 const a=$('markStartTime'),b=$('markEndTime');
 startMark=readManualTime(a.value);endMark=readManualTime(b.value);
 let duration=videoDuration;try{const d=ytReady?yt.getDuration():0;if(d>0)duration=d}catch{}
 const badStart=Number.isNaN(startMark)||(startMark!==null&&duration>0&&startMark>=duration);
 const badEnd=Number.isNaN(endMark)||(endMark!==null&&duration>0&&endMark>duration);
 const badOrder=startMark!==null&&endMark!==null&&endMark<=startMark;
 a.setAttribute('aria-invalid',String(badStart));b.setAttribute('aria-invalid',String(badEnd||badOrder));
 manualSegment=null;
 let warning='';
 if(badStart||badEnd)warning='اكتب وقتًا صالحًا داخل مدة الفيديو، مثل 1:25.';
 else if(startMark===null||endMark===null)warning='اكتب وقت البداية والنهاية أو حددهما من الفيديو.';
 else if(badOrder)warning='وقت النهاية لازم يكون بعد وقت البداية.';
 else manualSegment={start:startMark,end:endMark,text:'مقطع مخصص'};
 if(show)result(warning||'تم حفظ المقطع. اضغط كرّر المقطع.');
 return !!manualSegment;
}
function editMarks(){
 cancelRepeat(false);manualSelected=true;
 validateMarks(true);
}
function setMarks(which){
 if(!ytReady||window.ShadowLingASR?.busy()){result('حمّل الفيديو أولًا.');return}
 let t=yt.getCurrentTime();cancelRepeat(false);manualSelected=true;
 if(which==='start'){
  $('markStartTime').value=formatMark(t);$('markEndTime').value='';
  validateMarks(false);result('تم تحديد البداية. حدّد النهاية أو اكتب وقتها.');
 }else{
  const a=readManualTime($('markStartTime').value);
  if(a===null||!Number.isFinite(a)||t<=a){result('حدّد بداية صحيحة أولًا، ثم انتقل إلى وقت لاحق.');return}
  $('markEndTime').value=formatMark(t);validateMarks(true);
 }
}
function repeat(){
 if(manualSelected){
  if(!validateMarks(true))return;
  startClip(manualSegment,count());return;
 }
 let seg=segments[selected]||segments[active]||manualSegment;
 startClip(seg,count())
}
function togglePlay(){if(!ytReady){result('حمّل فيديو أولًا.');return}try{if(playerState===1){yt.pauseVideo();setPlaying(false)}else{yt.playVideo();setPlaying(true)}}catch{result('تعذر تشغيل الفيديو.')}}
function findSegment(t){let low=0,high=segments.length-1,match=-1;while(low<=high){let mid=(low+high)>>1;if(segments[mid].start<=t+.06){match=mid;low=mid+1}else high=mid-1}return match>=0&&t<=segments[match].end+.08?match:-1}
function tick(){if(!ytReady)return;try{let t=yt.getCurrentTime(),d=yt.getDuration();playerState=yt.getPlayerState();window.ShadowLingASR?.tick(t,playerState,d);if(d>0&&d!==videoDuration)getVideoInfo();$('timeLabel').textContent=stamp(t)+' / '+stamp(d);$('progressFill').style.width=(d?Math.max(0,Math.min(100,t/d*100)):0)+'%';let i=findSegment(t);if(i!==active){active=i;if(!clip&&!manualSelected&&i>=0)selected=i;updateRowState(true)}$('progressText').textContent=i>=0?'المقطع '+(i+1)+' من '+segments.length:(segments.length?segments.length+' مقطع':sourceName());if(clip){if(awaitSeek){if(Date.now()-lastSeek>250&&t>=clip.start-.6&&t<clip.end)awaitSeek=false;else if(Date.now()-lastSeek>4000){cancelRepeat(false);result('تعذر الانتقال إلى بداية المقطع. جرّب مرة أخرى.')}}else if((playerState===1&&t>=clip.end-.055)||playerState===0){finishPass()}}}catch{}}
async function toggleRecord(){if(recorder?.state==='recording'){recorder.stop();return}if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){result('التسجيل غير مدعوم في هذا المتصفح.');return}try{stream=await navigator.mediaDevices.getUserMedia({audio:true});chunks=[];recorder=new MediaRecorder(stream);recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};recorder.onstop=()=>{if(audioUrl)URL.revokeObjectURL(audioUrl);audioUrl=URL.createObjectURL(new Blob(chunks,{type:recorder.mimeType||'audio/webm'}));$('recording').src=audioUrl;$('recording').hidden=false;$('recordBtn').classList.remove('active');$('recordBtn').innerHTML='<span></span> سجّل صوتي';stream.getTracks().forEach(t=>t.stop());result('التسجيل جاهز للاستماع.')};recorder.start();$('recordBtn').classList.add('active');$('recordBtn').innerHTML='<span></span> أوقف التسجيل';result('جاري تسجيل صوتك.')}catch{result('تعذر التسجيل. تأكد من إذن الميكروفون.')}}
$('videoForm').onsubmit=e=>{e.preventDefault();loadVideo(videoId($('videoUrl').value))};
$('chooseFile').onclick=()=>{if(window.ShadowLingASR?.busy()){status('أوقف استخراج النص أولًا.',true);return}$('videoFile').click()};
$('videoFile').onchange=e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;if(window.ShadowLingASR?.busy())return;if(!file.type.startsWith('video/')&&!/\.(mp4|webm|ogv|mov|m4v|ogg|avi|mkv|3gp|mpeg|mpg|wmv|mts|m2ts)$/i.test(file.name)){status('اختر ملف فيديو صالحًا.',true);return}openSource({kind:'file',provider:'ملف من جهازك',title:file.name,id:'file:'+file.name+':'+file.size+':'+file.lastModified,url:URL.createObjectURL(file)})};

$('showTranscriptBtn').onclick=()=>setPanel(!panelOpen);$('closeTranscript').onclick=()=>setPanel(false);
$('toggleImport').onclick=()=>setImport(!importOpen);$('pasteImport').onclick=()=>importText($('pasteText').value);
$('subtitleFile').onchange=async e=>{let f=e.target.files[0];if(!f)return;try{importText(await f.text())}catch{importStatus('تعذر قراءة الملف.','error')}e.target.value=''};
$('transcriptSearch').oninput=e=>{searchQuery=e.target.value.trim();renderTranscript()};
$('playBtn').onclick=togglePlay;$('prevBtn').onclick=()=>seekRelative(-10);$('nextBtn').onclick=()=>seekRelative(10);$('repeatBtn').onclick=repeat;$('cancelBtn').onclick=()=>{cancelRepeat(true);result('تم إلغاء التكرار.')};
$('plusCount').onclick=()=>{$('repeatCount').value=Math.min(50,count()+1)};$('minusCount').onclick=()=>{$('repeatCount').value=Math.max(1,count()-1)};$('repeatCount').onblur=()=>{$('repeatCount').value=count()};
$('speed').onchange=()=>{let r=setRate(rate());result('السرعة '+r+'×')};$('markStart').onclick=()=>setMarks('start');$('markEnd').onclick=()=>setMarks('end');$('recordBtn').onclick=toggleRecord;
for(const id of ['markStartTime','markEndTime']){
 const field=$(id);
 field.addEventListener('input',editMarks);
 field.addEventListener('blur',()=>{const t=readManualTime(field.value);if(t!==null&&Number.isFinite(t))field.value=formatMark(t);if(manualSelected)validateMarks(false)});
 field.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();field.blur();if(manualSelected)validateMarks(true)}});
}
$('practiceTab').onclick=()=>window.scrollTo({top:0,behavior:'smooth'});$('helpBtn').onclick=$('extensionHelp').onclick=()=>$('help').showModal();$('retryAuto').onclick=()=>{if(ytId)autoFetch(ytId);else checkExtension()};$('closeHelp').onclick=$('finishHelp').onclick=()=>$('help').close();
setInterval(tick,120);setPanel(true);setImport(false);updateControls();checkExtension();
window.addEventListener('resize',syncVideoColumn);
if(window.ResizeObserver){new ResizeObserver(syncVideoColumn).observe(document.querySelector('.video-col'))}
syncVideoColumn();
