// @vitest-environment node
import { expect, it, vi } from "vitest";
import { newsPollers } from "./news";

const now = Date.now();
const at = new Date(now-60_000).toISOString();
const address = "https://www.aljazeera.com/news/2026/12/16/test-story";
const row=(url=address, stamp=at, media="Al Jazeera", lang="en", title="Economic outlook") =>
  '<url><loc>'+url+'</loc><lastmod>'+new Date().toISOString()+'</lastmod>'+
  '<news:news><news:publication><news:name>'+media+'</news:name><news:language>'+lang+'</news:language></news:publication>'+
  '<news:publication_date>'+stamp+'</news:publication_date><news:title>'+title+'</news:title></news:news></url>';
const xml=(items:string)=>'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">'+items+'</urlset>';
const poller=(s="Al Jazeera")=>newsPollers().find(p=>p.name===s+" news index")!;

it("uses the publisher's date and link, never a modification time or a confirmed status",async()=>{
  const read=vi.fn(async()=>xml(row()));
  const p=poller();
  const data=await p.poll(read);
  expect(read.mock.calls[0]).toContain("https://www.aljazeera.com/news-sitemap.xml");
  expect(data.signals).toEqual([{source:"Al Jazeera",publishedAt:at,url:address,kind:"report",category:"politics",headline:"Economic outlook"}]);
  expect(data.refreshFloorSec).toBe(60);
});
it("only accepts dated English DW articles on the vetted host",async()=>{
  const url="https://www.dw.com/en/sample/a-12345678";
  const data=await poller("DW World").poll(async()=>xml(row(url,at,"Deutsche Welle")+row()+row(url,at,"Deutsche Welle","de")+row(url.replace("/a-","/v-"),at,"Deutsche Welle")));
  expect(data.signals).toHaveLength(1);
  expect(data.signals?.[0]).toMatchObject({source:"DW World",url,publishedAt:at,kind:"report"});
});
it.each([
  row(address.replace(".com",".com.example.org")),row(address+"?q=1"),row(address.replace("/news/","/sports/")),
  row(address.replace("https:","http:")),row(address,"2026-10-19"),row(address,new Date(now+7200000).toISOString()),
  row(address,at,"Other"),row(address,at,"Al Jazeera","ar"),row(address,at,"Al Jazeera","en",""),
])("rejects malformed or out-of-scope records %#",async invalid=>{
  await expect(poller().poll(async()=>xml(invalid))).rejects.toThrow();
});
it("requires a real news namespace and rejects declarations",async()=>{
  const p=poller();
  await expect(p.poll(async()=>xml(row()).replace("sitemap-news","other"))).rejects.toThrow();
  await expect(p.poll(async()=>"<!DOCTYPE test>"+xml(row()))).rejects.toThrow();
});
it("keeps an idle publisher healthy without replaying old headlines, honors cache minimums",async()=>{
  const data=await poller().poll(async(_url,_headers,_body,onCache)=>{
    onCache?.(420);return xml(row(address,new Date(now-86400000).toISOString()));
  });
  expect(data.signals).toEqual([]);
  expect(data.refreshFloorSec).toBe(420);
});
it("uses newest first, limits volume, and leaves the existing RSS route in place",async()=>{
  const body=xml(Array.from({length:48},(_,i)=>row(address+"-"+i,new Date(now-(50-i)*1000).toISOString())).join(""));
  const data=await poller().poll(async()=>body);
  expect(data.signals).toHaveLength(40);
  expect(data.signals?.[0].url).toBe(address+"-47");
  expect(newsPollers().find(p=>p.name==="Al Jazeera")?.intervalSec).toBe(300);
});
it("reads dated English newsfeed videos from the existing Al Jazeera index as reporting",async()=>{
  const url=address.replace("/news/","/video/newsfeed/");
  const data=await poller().poll(async()=>xml(row(url)));
  expect(data.signals).toEqual([{source:"Al Jazeera",url,publishedAt:at,kind:"report",category:"politics",headline:"Economic outlook"}]);
  expect(data.latestPublication).toEqual(at);
});
it.each(["/video/","/video/live/","/video/newsfeed/latest/","/video/newsfeed/extra/"])("excludes other video paths %s", async path=>{
  await expect(poller().poll(async()=>xml(row(address.replace("/news/",path))))).rejects.toThrow();
});
it("does not import old clips, foreign hosts or undated video entries",async()=>{
  const url=address.replace("/news/","/video/newsfeed/");
  const old=new Date(Date.now()-4*3600000).toISOString();
  const data=await poller().poll(async()=>xml(row(address)+row(url,old)+row(url,"")+row(url.replace(".com",".com.example.org"))));
  expect(data.signals?.map(s=>s.url)).toEqual([address]);
});

it("reads dated English rolling news pages from the existing Al Jazeera index as reporting",async()=>{
  const url=address.replace("/news/","/news/liveblog/");
  const data=await poller().poll(async()=>xml(row(url)));
  expect(data.signals).toEqual([{source:"Al Jazeera",url,publishedAt:at,kind:"report",category:"politics",headline:"Economic outlook"}]);
  expect(data.latestPublication).toEqual(at);
});
it.each(["/sports/liveblog/","/news/live/","/news/liveblog/latest/","/news/liveblog/extra/"])("excludes non-news or malformed paths %s", async path=>{
  await expect(poller().poll(async()=>xml(row(address.replace("/news/",path))))).rejects.toThrow();
});
it("does not import old reports, foreign hosts or undated pages",async()=>{
  const url=address.replace("/news/","/news/liveblog/");
  const old=new Date(Date.now()-4*3600000).toISOString();
  const data=await poller().poll(async()=>xml(row(address)+row(url,old)+row(url,"")+row(url.replace(".com",".com.example.org"))));
  expect(data.signals?.map(s=>s.url)).toEqual([address]);
});

it("reads the publisher's dated newsfeed video prefix without admitting other underscores",async()=>{
  const url=address.replace("/news/","/video/newsfeed/").replace("test-story","aje-onl-nf_energy-markets");
  const clips=[url,url.replace("/newsfeed/","/live/"),url.replace("aje-onl-nf_","other_"),url.replace("energy-","energy_"),url.replace("_","%5F"),url+"/extra",url.replace(".com",".com.example.org")];
  const data=await poller().poll(async()=>xml(clips.map(link=>row(link)).join("")));
  expect(data.signals?.map(s=>s.url)).toEqual([url]);
});

it("accepts a DW article's trailing slash without widening the path rules",async()=>{
  const url="https://www.dw.com/en/sample/a-12345678/";
  const result=await poller("DW World").poll(async()=>xml(row(url,at,"Deutsche Welle")+row(url+"fake",at,"Deutsche Welle")));
  expect(result.signals?.map(s=>s.url)).toEqual([url]);
});
