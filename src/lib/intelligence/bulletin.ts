// Only editorial fields cross the server boundary. Never map raw worker payloads.
export type Copy = {title:string; summary:string; impact:string; result:string};
export type Bulletin = {
  slug:string; severity:"high"|"critical"; publishedAt:string; updatedAt:string;
  en:Copy; ar:Copy; he:Copy; sources:string[];
};
export type Headline = Pick<Bulletin,"slug"|"severity"|"updatedAt"> & {en:string; ar:string; he:string};

export function validSlug(v:unknown): v is string {
  return typeof v==="string" && v.length>=4 && v.length<=96 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v);
}

function safeSource(v:unknown): v is string {
  if(typeof v!=="string" || v.length>2048 || !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\//.test(v)
    || /[\s<>@\\\p{Cc}\p{Cf}]/u.test(v)) return false;
  try {
    const link=new URL(v);
    return !link.username && !link.password && !link.port && !link.search && !link.hash
      && !/(^|\.)(internal|local|localhost|invalid|test)$/.test(link.hostname);
  } catch { return false; }
}

const object=(v:unknown):v is Record<string,unknown>=>!!v && typeof v==="object" && !Array.isArray(v);
const plain=(v:unknown,max:number):v is string=>typeof v==="string" && !!v.trim() && v.length<=max
  && !/[<>\p{Cc}\p{Cf}]|https?:\/\/|www\.|[\w.+-]+@[\w.-]+/iu.test(v);
function copy(v:unknown):Copy|null {
  if(!object(v))return null;
  const {title,summary,impact,result}=v;
  if(!plain(title,180)||!plain(summary,1600)||!plain(impact,600)||!plain(result,600))return null;
  return {title,summary,impact,result};
}
function stamp(v:unknown):v is string {
  return typeof v==="string" && Number.isFinite(Date.parse(v)) && new Date(v).toISOString()===v;
}
export function toBulletin(v:unknown,now=Date.now()):Bulletin|null {
  if(!object(v))return null;
  const {slug,severity,publishedAt,updatedAt,sources}=v;
  if(!validSlug(slug)||(severity!=="high"&&severity!=="critical")||
    !stamp(publishedAt)||!stamp(updatedAt)||updatedAt<publishedAt||Date.parse(updatedAt)>now||
    !Array.isArray(sources)||!sources.length||sources.length>5||!sources.every(safeSource))return null;
  const en=copy(v.en),ar=copy(v.ar),he=copy(v.he);
  if(!en||!ar||!he||!/[A-Za-z]/.test(en.title)||!/[ا-ي]/.test(ar.title)||!/[א-ת]/.test(he.title))return null;
  return {slug,severity,publishedAt,updatedAt,en,ar,he,sources:[...new Set<string>(sources)]};
}

export function bulletinHeadlines(rows:Bulletin[],start:number,end:number,search:string):Headline[] {
  const q=search.toLowerCase();
  return rows.filter(b=>{
    const time=Date.parse(b.updatedAt);
    return time>=start && time<end && (!q ||
      [b.en.title,b.ar.title,b.he.title,...b.sources].some(s=>s.toLowerCase().includes(q)));
  }).slice(0,3).map(({slug,severity,updatedAt,en,ar,he})=>(
    {slug,severity,updatedAt,en:en.title,ar:ar.title,he:he.title}
  ));
}
