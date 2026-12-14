'use strict';
const path=require('node:path');
const {spawn}=require('node:child_process');
const scope=require('./diagnostic-scope.cjs');
function runStartupDiagnostics(){
  if (!scope(process.env)) return;
  for(const lane of ['workflow','anonymous','evm','tron']){
    const child=spawn(process.execPath,[path.join(__dirname,'read-'+lane+'.cjs'),process.env.RAILWAY_DEPLOYMENT_ID],{stdio:['ignore','inherit','inherit'],windowsHide:true});
    const timer=setTimeout(()=>child.kill('SIGTERM'),lane==='tron'?375000:100000);timer.unref();
    child.once('error',()=>console.log('ALPHA_PRIVATE_DIAGNOSTIC '+JSON.stringify({lane,condition:'SPAWN_FAILED'})));
    child.once('exit',(code,signal)=>{clearTimeout(timer);if(code!==0)console.log('ALPHA_PRIVATE_DIAGNOSTIC '+JSON.stringify({lane,condition:signal?'TIME_LIMIT':'INCOMPLETE'}));});
  }
}
module.exports={runStartupDiagnostics};
