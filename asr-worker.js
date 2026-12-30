/* On-device, multilingual speech recognition. Never sends recorded audio over a network. */
let transcriber;
const languages={es:'spanish',de:'german',fr:'french',en:'english'};
self.onmessage=async ({data})=>{
 try{
  if(data.type==='init'){
   const {pipeline,env}=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1');
   env.allowLocalModels=false;
   env.useBrowserCache=true;
   env.backends.onnx.wasm.numThreads=1;
   transcriber=await pipeline('automatic-speech-recognition','onnx-community/whisper-tiny',{
    device:'wasm',dtype:'q8',
    progress_callback:p=>self.postMessage({type:'progress',status:p.status,progress:p.progress,file:p.file})
   });
   self.postMessage({type:'ready'});
  }else if(data.type==='chunk'){
   if(!transcriber)throw new Error('Model not ready');
   const audio=new Float32Array(data.audio);
   const options={task:'transcribe',return_timestamps:true,max_new_tokens:256};
   if(languages[data.language])options.language=languages[data.language];
   const output=await transcriber(audio,options);
   self.postMessage({type:'result',job:data.job,chunks:output.chunks||[],text:output.text||''});
  }
 }catch(e){self.postMessage({type:'error',job:data.job,message:String(e?.message||e).slice(0,250)})}
};
