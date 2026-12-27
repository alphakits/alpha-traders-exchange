import type { Pool } from "pg";
import { getRuntimePostgresPool } from "@/lib/postgres-runtime";
import { toBulletin, validSlug, type Bulletin } from "./bulletin";

const projection = `select slug, severity, en, ar, he, sources,
  to_char(published_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "publishedAt",
  to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "updatedAt"
  from alpha_intelligence.bulletins
  where withdrawn_at is null and published_at<=now() and updated_at<=now()`;

export async function readBulletins(slug?:string,pool:Pool|null=getRuntimePostgresPool()):Promise<Bulletin[]> {
  if(slug!==undefined&&!validSlug(slug))return [];
  if(!pool)throw new Error("Intelligence store unavailable");
  const {rows}=slug===undefined
    ? await pool.query(projection+" order by updated_at desc, slug limit 24")
    : await pool.query(projection+" and slug=$1 limit 1",[slug]);
  const result:Bulletin[]=[];
  for(const row of rows){
    const item=toBulletin(row);
    if(item) result.push(item);
  }
  return result;
}
