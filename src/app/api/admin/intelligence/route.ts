import { NextResponse } from "next/server";
import { requireApiOwner } from "@/lib/api-auth";
import { getCurrentSessionToken } from "@/lib/auth";
import { getRuntimePostgresPool } from "@/lib/postgres-runtime";
import { browserPushConfiguration, parseBrowserPushSubscription, pushHash } from "@/lib/push-signing";
import { intelligenceOwner } from "@/lib/intelligence/access";
import { snapshot } from "@/lib/intelligence/snapshot";
import { z } from "zod";

export const dynamic = "force-dynamic";
const command=z.union([
  z.strictObject({sensitivity:z.enum(["maximum","moderate","high","critical"])}),
  z.strictObject({push:z.literal(true),subscription:z.unknown()}),
  z.strictObject({push:z.literal(false)}),
  z.strictObject({test:z.literal(true)})
]);
function json(data:unknown,status=200) {
  return NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store, max-age=0",Vary:"Cookie"}});
}
const reject=(status:number)=>json({ok:false},status);

async function handle(request:Request, write:boolean) {
  if(process.env.ALPHA_INTELLIGENCE_ENABLED!=="true") return reject(404);
  const {user,unauthorized}=await requireApiOwner();
  if(unauthorized)return unauthorized;
  if(!user||!intelligenceOwner(user)) return reject(403);
  const url=new URL(request.url);
  if(write&&(request.headers.get("origin")!==url.origin ||
    request.headers.get("sec-fetch-site")==="cross-site"||
    request.headers.get("content-type")?.split(";")[0]!=="application/json")) return reject(403);
  try{
    const pool=getRuntimePostgresPool();
    if(!pool)return reject(503);
    if(!write){
      const response=json(await snapshot(pool,url.searchParams,user.id));
      response.headers.set("X-Alpha-News-Time",String(Date.now()));
      return response;
    }
    const size=Number(request.headers.get("content-length"));
    if(!(size>0&&size<=4096))return reject(413);
    const parsed=command.safeParse(await request.json().catch(()=>null));
    if(!parsed.success)return reject(400);
    const data=parsed.data;
    if("sensitivity" in data){
      await pool.query("update alpha_intelligence.settings set sensitivity=$1",[data.sensitivity]);
    } else if("test" in data) {
      const queued=await pool.query(`with ready as (
        update alpha_intelligence.settings set last_test=now()
        where owner_id=$1 and (last_test is null or last_test<now()-interval '30 seconds')
        and exists(select from alpha_intelligence.active_device) returning enrolled)
        insert into alpha_intelligence.outbox(id,kind,expires,enrolled,available)
        select gen_random_uuid()::text,'test',now()+interval '2 minutes',enrolled,now()+interval '30 seconds' from ready`,[user.id]);
      if(!queued.rowCount)return reject(429);
    } else if(data.push){
      const subscription=parseBrowserPushSubscription(data.subscription);
      const token=await getCurrentSessionToken();
      if(!subscription || !token || !browserPushConfiguration())return reject(400);
      await pool.query(`update alpha_intelligence.settings set owner_id=$1,token_hash=$2,subscription=$3,owner_email_hash=$4,enrolled=now()`,
        [user.id,pushHash(token),subscription,pushHash(user.email.trim().toLowerCase())]);
    }else{
      await pool.query("update alpha_intelligence.settings set owner_id=null,owner_email_hash=null,token_hash=null,subscription=null,enrolled=null");
    }
    return json({ok:true});
  }catch(error){return reject(error instanceof RangeError?400:503);}
}
export const GET=(request:Request)=>handle(request,false);
export const POST=(request:Request)=>handle(request,true);
