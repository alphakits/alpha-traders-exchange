import { Pool } from "pg";
import { Engine } from "../../src/lib/intelligence/engine";
import { sources } from "./sources";

async function main(){
  if(process.env.ALPHA_INTELLIGENCE_ENABLED!=="true"||!process.env.INTELLIGENCE_DATABASE_URL)
    throw Error("Intelligence disabled");
  const url=new URL(process.env.INTELLIGENCE_DATABASE_URL);
  if(!["postgres:","postgresql:"].includes(url.protocol)||url.search||!url.hostname) throw Error("Invalid database URL");
  const pool=new Pool({connectionString:url.href,ssl:{rejectUnauthorized:true,ca:process.env.INTELLIGENCE_DATABASE_CA||undefined},
    max:2,connectionTimeoutMillis:5000,query_timeout:12000,statement_timeout:10000,application_name:"alpha_intelligence"});
  pool.on("error",()=>console.error("intelligence_database_disconnected"));
  try{
    const access=await pool.query(`select pg_has_role(current_user,'alpha_intelligence_worker','member') and
      not has_schema_privilege(current_user,'alpha_exchange','usage') ok`);
    if(!access.rows[0]?.ok)throw Error("Expected dedicated worker login");
    const {pollers,streams}=sources();
    const engine=new Engine(pool,pollers,streams);
    process.once("SIGTERM",()=>engine.stop());
    process.once("SIGINT",()=>engine.stop());
    await engine.run();
  }finally{await pool.end();}
}
main().catch(()=>{console.error("intelligence_worker_stopped");process.exitCode=1;});
