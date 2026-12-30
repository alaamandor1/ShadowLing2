/* Local speech-to-text fallback, separate from the native transcript extension. */
(()=>{
 'use strict';
 let session=null,serial=0;
 const language=$('sourceLanguage'),box=$('asrBox'),start=$('asrStart'),stop=$('asrStop'),progress=$('asrProgress');
 const wanted={es:'الإسبانية',de:'الألمانية',fr:'الفرنسية',en:'الإنجليزية',auto:'لغة الصوت الأصلية'};
 const stopWords={
  es:'el la los las un una de del en para por con que como pero porque es son está esta este esto hay tengo muy más también yo tú ustedes nosotros al se su sus lo me mi sin cuando español',
  de:'der die das den dem des ein eine einer einem einen und oder mit für von zu im in auf ist sind nicht ich du wir sie es sich hat haben war werden auch aber wie was wenn weil deutsch',
  fr:"le la les une un des du de dans pour avec est sont pas ne nous vous ils elles je tu il elle c'est que qui mais donc parce aussi très plus cette ce ces sur au aux mon français",
  en:'the a an and or of in on for with is are was were be been being not you your he she they we it this that these those have has had will would can could should from english'
 };
 function languageMismatch(list){
  if(language.value==='auto')return false;
  const words=list.map(x=>x.text).join(' ').toLowerCase().match(/[\p{L}']+/gu)||[];
  if(words.length<25)return false;
  const scores=Object.entries(stopWords).map(([key,v])=>[key,words.reduce((n,w)=>n+Number(v.split(' ').includes(w)),0)]).sort((a,b)=>b[1]-a[1]);
  const own=scores.find(x=>x[0]===language.value)[1];
  return scores[0][0]!==language.value&&scores[0][1]>=7&&scores[0][1]>own*2+3;
 }
 function message(t,error=false){$('asrStatus').textContent=t;$('asrStatus').classList.toggle('error',error)}
 function offer(missing){
  if(session)return;
  box.hidden=false;
  message(missing?'لم يتوفر النص المطلوب. استخرج الكلام تلقائيًا بنفس لغة الفيديو.':'النص متاح. لو كانت لغته مختلفة عن الصوت، استخرج الكلام الأصلي بدلًا منه.');
  start.textContent='استخراج النص من الصوت';
 }
 function refresh(){
  const s=session;
  start.hidden=!!s;
  stop.hidden=!s;
  stop.textContent=s?.phase==='loading'?'إلغاء التحميل':s?.phase==='finishing'?'إلغاء المعالجة':'إيقاف واستخراج المسجل';
  progress.hidden=!s;
  updateControls();
 }
 function release(s){
  if(s.capture){s.capture.getTracks().forEach(t=>t.stop());s.capture=null}
  if(s.node){try{s.node.disconnect()}catch{}s.node.port.onmessage=null;s.node=null}
  if(s.context){s.context.close().catch(()=>{});s.context=null}
 }
 function reset(){
  serial++;
  if(session){release(session);session.worker?.terminate();session=null}
  box.hidden=true;progress.value=0;refresh()
 }
 function abort(s,reason,error=true){
  if(session!==s)return;
  release(s);s.worker?.terminate();session=null;
  if(s.phase==='recording'||s.phase==='finishing'){try{yt.pauseVideo();setRate(s.previousRate)}catch{}}
  if(s.rows?.length){applyTranscript(s.rows,{cache:false});autoState('نص جزئي من الصوت — لم يكتمل الفيديو.','',{retry:true})}
  message(reason,error);refresh();
 }
 function resample(data,rate){
  if(rate===16000)return data;
  const out=new Float32Array(Math.round(data.length*16000/rate));
  for(let i=0;i<out.length;i++){let a=i*rate/16000,k=Math.floor(a),f=a-k;out[i]=(data[k]||0)*(1-f)+(data[Math.min(k+1,data.length-1)]||0)*f}
  return out;
 }
 function flush(s){
  if(s.samples<3200){s.parts=[];s.samples=0;s.base=null;return}
  const audio=new Float32Array(s.samples);let offset=0,energy=0;
  for(const part of s.parts){audio.set(part,offset);offset+=part.length;for(let i=0;i<part.length;i++)energy+=part[i]*part[i]}
  const base=s.base,seconds=audio.length/16000;
  s.parts=[];s.samples=0;s.base=null;
  // Silence is not sent to Whisper, reducing hallucinated text.
  if(energy/audio.length<0.0000007){s.silentSeconds+=seconds;return}
  if(s.queue.length>=100){finish(s,false,'تم إيقاف التسجيل لتجنب امتلاء ذاكرة الجهاز.');return}
  s.queue.push({job:++s.job,base,seconds,audio});s.total++;pump(s);
 }
 function pump(s){
  if(session!==s||!s.ready||s.pending)return;
  const item=s.queue.shift();
  if(!item){if(s.phase==='finishing')complete(s);return}
  s.pending=item;
  s.worker.postMessage({type:'chunk',job:item.job,language:s.language,audio:item.audio.buffer},[item.audio.buffer])
 }
 function renderRows(s){
  if(!s.rows.length)return;
  segments=s.rows.slice();selected=active=findSegment(yt.getCurrentTime());renderTranscript();updateRowState(true);
 }
 function handle(s,evt){
  if(session!==s)return;
  const d=evt.data;
  if(d.type==='progress'&&s.phase==='loading'){
   progress.removeAttribute('value');
   message('جاري تنزيل محرك التعرف المجاني لأول مرة… قد يستغرق بعض الوقت.');
  }else if(d.type==='ready'){
   s.ready=true;
   if(s.phase==='loading')beginRecording(s);
  }else if(d.type==='result'){
   const item=s.pending;if(!item||item.job!==d.job)return;
   let r=[];
   for(const c of d.chunks||[]){
    const text=String(c.text||'').trim(),a=Number(c.timestamp?.[0]??0),b=c.timestamp?.[1]==null?item.seconds:Number(c.timestamp[1]);
    if(!text||!Number.isFinite(a)||!Number.isFinite(b))continue;
    let from=item.base+Math.max(0,Math.min(item.seconds,a)),to=item.base+Math.max(0,Math.min(item.seconds,b));
    if(to>from+.07)r.push({start:from,end:to,text});
   }
   if(!r.length&&String(d.text||'').trim())r.push({start:item.base,end:item.base+item.seconds,text:String(d.text).trim()});
   s.rows.push(...r);s.rows.sort((a,b)=>a.start-b.start);s.pending=null;s.done++;renderRows(s);
   if(s.phase==='finishing')message('جاري استخراج النص… '+s.done+' / '+s.total+' مقاطع صوتية');
   pump(s);
  }else if(d.type==='error'){console.warn('ShadowLing speech recognition:',d.message);abort(s,'تعذر تشغيل نموذج التعرف المحلي. تحقق من اتصال الإنترنت والمساحة المتوفرة ثم حاول مرة أخرى.')}
 }
 async function begin(){
  if(session||!ytReady||!ytId){message('انتظر حتى يصبح الفيديو جاهزًا للتشغيل.',true);return}
  if(!navigator.mediaDevices?.getDisplayMedia||!window.AudioContext||!window.Worker||!window.AudioWorkletNode){message('استخدم Chrome أو Edge على الكمبيوتر لتحويل صوت تبويب الفيديو إلى نص.',true);return}
  const s={id:++serial,video:ytId,language:language.value,phase:'loading',previousRate:rate(),parts:[],samples:0,base:null,queue:[],rows:[],silentSeconds:0,total:0,done:0,job:0,ready:false,pending:null,lastT:null,hasPlayed:false,full:false};
  session=s;refresh();message('اختر تبويب ShadowLing الحالي وفعل مشاركة صوت التبويب.');
  try{
   const captured=await navigator.mediaDevices.getDisplayMedia({video:{displaySurface:'browser'},audio:true,preferCurrentTab:true,selfBrowserSurface:'include',surfaceSwitching:'exclude',systemAudio:'exclude',monitorTypeSurfaces:'exclude'});
   if(session!==s){captured.getTracks().forEach(t=>t.stop());return}
   s.capture=captured;
   if(!captured.getAudioTracks().length){abort(s,'لم تتم مشاركة صوت التبويب. أعد المحاولة واختر تبويب ShadowLing مع مشاركة الصوت.');return}
   const surface=captured.getVideoTracks()[0]?.getSettings().displaySurface;
   if(surface&&surface!=='browser'){abort(s,'اختر تبويب المتصفح الحالي، وليس الشاشة أو النافذة.');return}
   for(const track of captured.getTracks())track.onended=()=>{if(session!==s)return;if(s.phase==='loading')abort(s,'تم إيقاف مشاركة التبويب.');else if(s.phase==='recording')finish(s,false,'تم إيقاف مشاركة التبويب.')};
   cancelRepeat(true);
   s.context=new AudioContext();
   await s.context.resume();
   await s.context.audioWorklet.addModule('asr-capture.js');
   if(session!==s)return;
   const src=s.context.createMediaStreamSource(captured),node=new AudioWorkletNode(s.context,'shadowling-capture');
   const mute=s.context.createGain();mute.gain.value=0;src.connect(node);node.connect(mute);mute.connect(s.context.destination);s.node=node;
   node.port.onmessage=({data})=>captureBlock(s,data);
   s.worker=new Worker('asr-worker.js',{type:'module'});
   s.worker.onmessage=e=>handle(s,e);
   s.worker.onerror=e=>{console.warn(e);abort(s,'تعذر تحميل محرك التعرف. تحقق من الاتصال بالإنترنت وجرب مرة أخرى.')};
   s.worker.postMessage({type:'init'});progress.removeAttribute('value');message('جاري تجهيز Whisper المجاني على جهازك…');
  }catch(e){if(session===s)abort(s,e?.name==='NotAllowedError'?'لم يتم السماح بمشاركة صوت التبويب. اضغط مرة أخرى واسمح بالمشاركة.':'تعذر بدء مشاركة الصوت. استخدم Chrome أو Edge وحاول مرة أخرى.')}
 }
 function beginRecording(s){
  if(session!==s)return;
  ++autoSeq;cancelRepeat(true);s.phase='recording';
  segments=[];selected=active=-1;searchQuery='';$('transcriptSearch').value='';renderTranscript();
  autoState('جاري إنشاء النص من الصوت الأصلي…','loading',{retry:false});
  setRate(1);progress.value=0;refresh();
  try{yt.seekTo(0,true);yt.playVideo()}catch{abort(s,'تعذر تشغيل الفيديو.');return}
  message('جاري الاستماع بلغة '+wanted[s.language]+'… إذا لم يبدأ الفيديو اضغط تشغيل. اتركه بسرعة 1×.');
 }
 function captureBlock(s,{audio,sampleRate}){
  if(session!==s||s.phase!=='recording'||!ytReady)return;
  const state=yt.getPlayerState(),t=yt.getCurrentTime(),part=resample(audio,sampleRate),duration=part.length/16000;
  if(state!==1){if(s.samples)flush(s);return}
  if(!s.hasPlayed){if(t>2.5)return;s.hasPlayed=true;s.lastT=null}
  if(s.lastT!==null){
   const delta=t-s.lastT;
   if(delta<-.2||delta>2.5){finish(s,false,'تغيّر موضع الفيديو أثناء التفريغ.');return}
   if(delta<.05)return;
   if(delta>duration+.35&&s.samples)flush(s);
  }
  if(s.phase!=='recording')return;
  s.lastT=t;
  if(s.base===null)s.base=Math.max(0,t-duration);
  s.parts.push(part);s.samples+=part.length;
  if(s.samples>=320000)flush(s);
 }
 function tick(t,state,d){
  const s=session;if(!s||s.phase!=='recording')return;
  if(s.video!==ytId){reset();return}
  if(s.hasPlayed&&Math.abs(yt.getPlaybackRate()-1)>.05){finish(s,false,'تم تغيير السرعة أثناء التفريغ.');return}
  if(d>0&&s.hasPlayed){progress.value=Math.min(100,t/d*100);message('جاري استخراج النص الأصلي · '+stamp(t)+' / '+stamp(d)+' · '+s.rows.length+' جملة')}
  if(state===0&&s.hasPlayed)finish(s,!!d&&s.lastT>=d-2);
 }
 function finish(s,full=false,reason=''){
  if(session!==s||s.phase!=='recording')return;
  s.phase='finishing';s.full=full;s.reason=reason;
  release(s);flush(s);
  try{yt.pauseVideo();setRate(s.previousRate)}catch{}
  progress.removeAttribute('value');message('جاري إنهاء استخراج الكلام المسجل…');refresh();pump(s)
 }
 function complete(s){
  if(session!==s)return;
  release(s);s.worker?.terminate();session=null;refresh();
  if(s.rows.length){
   applyTranscript(s.rows,{cache:s.full});
   autoState((s.full?'تم إنشاء النص الأصلي من الصوت.':'تم استخراج النص للجزء المسجل فقط.'),'success',{retry:true});
   message((s.reason?s.reason+' ':'')+'جاهز: '+s.rows.length+' مقطعًا بنفس لغة الصوت. يمكنك الضغط على كل جملة لتكرارها.');
  }else{
   autoState('لم يتم العثور على كلام واضح في الصوت.','error',{retry:true});
   message('لم يتم التعرف على كلام. تأكد من مشاركة صوت تبويب الفيديو ومن أن الصوت مسموع، ثم حاول مرة أخرى.',true)
  }
 }
 start.onclick=begin;
 stop.onclick=()=>{if(!session)return;if(session.phase==='recording')finish(session,false);else abort(session,'تم إلغاء التحويل.',false)};
 language.onchange=()=>{if(ytId)refreshSourceLanguage()};
 window.ShadowLingASR={offer,reset,busy:()=>!!session,tick,languageMismatch,videoError:()=>{if(session)abort(session,'تعذر تشغيل الفيديو داخل الموقع.')}};
})();
