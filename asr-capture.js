class ShadowLingCapture extends AudioWorkletProcessor {
 constructor(){super();this.buffer=new Float32Array(Math.round(sampleRate/2));this.offset=0}
 process(inputs){
  const input=inputs[0];if(!input?.length)return true;
  const length=input[0].length;
  for(let i=0;i<length;i++){
   let sample=0;for(const channel of input)sample+=channel[i]||0;
   this.buffer[this.offset++]=sample/input.length;
   if(this.offset===this.buffer.length){
    this.port.postMessage({audio:this.buffer,sampleRate},[this.buffer.buffer]);
    this.buffer=new Float32Array(Math.round(sampleRate/2));this.offset=0;
   }
  }
  return true;
 }
}
registerProcessor('shadowling-capture',ShadowLingCapture);
