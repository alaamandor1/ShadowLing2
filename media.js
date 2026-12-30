/* Local file playback; files stay on the device. */
(function(global){
'use strict';
function cuesFromTracks(video,language='auto'){
 const tracks=Array.from(video?.textTracks||[]).filter(t=>['subtitles','captions'].includes(t.kind)&&t.cues?.length);
 const matching=language==='auto'?tracks.find(t=>t.mode==='showing')||tracks[0]:tracks.find(t=>t.language?.toLowerCase().split('-')[0]===language);
 if(!matching)return [];
 return Array.from(matching.cues).slice(0,10000).map(c=>({start:c.startTime,end:c.endTime,text:String(c.text||'').replace(/<[^>]+>/g,'').trim()})).filter(c=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.end>c.start&&c.text);
}
const rates=[.25,.5,.75,1,1.25,1.5,1.75,2];
function nativePlayer(container,source,events){
 const video=document.createElement('video');
 video.controls=true;video.playsInline=true;video.preload='metadata';video.className='native-video';
 video.setAttribute('aria-label','مشغل الفيديو');video.disablePictureInPicture=false;
 let disposed=false,ready=false;
 const state=()=>video.ended?0:video.paused?2:video.readyState<3?3:1;
 function notify(){if(!disposed)events.state(state())}
 video.addEventListener('loadedmetadata',()=>{if(disposed)return;if(Number.isFinite(video.duration)&&video.duration>0){if(!ready){ready=true;events.ready()}notify()}else events.error('هذا بث مباشر أو فيديو بلا مدة محددة. اختر فيديو مسجلًا.');});
 for(const event of ['playing','pause','waiting','ended','seeked'])video.addEventListener(event,notify);
 video.addEventListener('ratechange',()=>{if(!disposed)events.rate(video.playbackRate)});
 video.addEventListener('error',()=>{if(!disposed)events.error('صيغة الفيديو أو الترميز غير مدعوم في متصفحك. جرّب ملف MP4 أو WebM متوافقًا.')});
 container.replaceChildren(video);
 const adapter={
  supportsSpeed:true,
  getCurrentTime:()=>Number(video.currentTime)||0,getDuration:()=>Number.isFinite(video.duration)?video.duration:0,
  getPlayerState:state,getVideoData:()=>({title:source.title||'فيديو من جهازك'}),
  getPlaybackRate:()=>video.playbackRate,getAvailablePlaybackRates:()=>rates,
  setPlaybackRate:r=>{video.playbackRate=r},seekTo:t=>{video.currentTime=Math.max(0,Math.min(adapter.getDuration()||t,t))},
  playVideo:()=>{video.play().catch(()=>{if(!disposed)events.blocked()})},pauseVideo:()=>video.pause(),
  getCues:language=>cuesFromTracks(video,language),
  destroy:()=>{disposed=true;video.pause();video.removeAttribute('src');video.load();video.remove();if(source.kind==='file')URL.revokeObjectURL(source.url)}
 };
 video.src=source.url;
 return adapter;
}
global.ShadowLingMedia={nativePlayer};
})(window);
