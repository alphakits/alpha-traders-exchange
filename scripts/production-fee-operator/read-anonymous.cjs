'use strict';
if(!require('./diagnostic-scope.cjs')(process.env))process.exit(0);
(async()=>{
   const response=await fetch('http://web.railway.internal:8080/api/alpha-exchange/commissions/checkout',{redirect:'error',signal:AbortSignal.timeout(10000)});
   const body=await response.json().catch(()=>({})),code=[body.code,body.error].find(v=>typeof v==='string'&&/^[A-Z_]{3,50}$/.test(v));
   console.log('ALPHA_PRIVATE_ANONYMOUS '+JSON.stringify({status:response.status,code:code||null}));
})().catch(()=>console.log('ALPHA_PRIVATE_ANONYMOUS '+JSON.stringify({condition:'UNAVAILABLE'})));
