if(!require('./diagnostic-scope.cjs')(process.env))process.exit(0);
const {setTimeout:sleep}=require("node:timers/promises");
const verify=async (network,chainId,primary,witness) => {
  const {createEvmCommissionAdapter,httpsEvmRpc}=await import("/app/packages/evm-commission/evm-commission.mjs");
  const a=httpsEvmRpc(primary[0],primary[1]), b=httpsEvmRpc(witness[0],witness[1]), adapter=createEvmCommissionAdapter(a,b);
  const route=await adapter.issueRoute(network);
  const height=route.fromBlock-15;
  const first=await a.request("eth_getBlockByNumber",["0x"+height.toString(16),false]);
  const pinned={...route,fromBlock:height,fromBlockHash:first.hash};
  const start=Date.now();const page=await adapter.scanPage(pinned,null,48);
  if(page.status!=="complete")throw Error("incomplete_coverage");
  const even=await a.request("eth_getBlockByNumber",["0x"+page.coverage.throughBlock.toString(16),false]);
  const instantSeconds=(Date.now()-start)/1000, chainSeconds=Number(even.timestamp)-Number(first.timestamp);
  let progressed=page.cursor.nextBlock-height, cursor=page.cursor,elapsedWork=instantSeconds;
  // Two short resumptions exercise provider consistency at a moving finalized head.
  for(let sample=0;sample<2;sample++){
    await sleep(10_000);
    const then=Date.now(), next=await adapter.scanPage(pinned,cursor,48);
    if(next.status!=="complete")throw Error("incomplete_coverage");
    elapsedWork+=(Date.now()-then)/1000;progressed+=next.cursor.nextBlock-cursor.nextBlock;cursor=next.cursor;
  }
  return {network,chainId,complete:true,blocks:progressed,workSeconds:+elapsedWork.toFixed(2),sampleSeconds:+((Date.now()-start)/1000).toFixed(2),initialCapacityRatio:+(chainSeconds/instantSeconds).toFixed(2)};
};
exports.checkRails=async () => {
 const cases=[["ERC20",1,["PublicNode","https://ethereum-rpc.publicnode.com"],["Flashbots","https://rpc.flashbots.net"]],["BEP20",56,["BNB Chain","https://bsc-dataseed-public.bnbchain.org"],["PublicNode","https://bsc-rpc.publicnode.com"]]];
 const checked=await Promise.all(cases.map(async spec=>{
  try{const report=await verify(...spec);console.log("ALPHA_PRIVATE_EVM "+JSON.stringify(report));return report;}
  catch{const report={network:spec[0],complete:false};console.log("ALPHA_PRIVATE_EVM "+JSON.stringify(report));return report;}
 }));
 // This policy change is on the separately guarded synthetic-only database, never the original database.
 return checked.filter(report=>report.complete&&report.initialCapacityRatio>=1.25).map(report=>report.network);
};

exports.checkRails().catch(()=>console.log('ALPHA_PRIVATE_EVM_UNAVAILABLE'));
