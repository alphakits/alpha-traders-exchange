import { act, fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NewsHub } from "./market-news";
import { BREAKING_WINDOW, localDay } from "@/lib/intelligence/news-policy";

const reply=(stories:unknown[]=[])=>new Response(JSON.stringify({stories,delayed:false,next:null}));
const advance=(ms=0)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms);});
beforeEach(()=>{
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026,11,16,12));
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();});

it("does not duplicate a slow read on focus and counts its duration in the visible 20s interval",async()=>{
  const read=vi.fn(()=>new Promise<Response>(resolve=>setTimeout(()=>resolve(reply()),7000)));
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance(3000);
  fireEvent.focus(window);
  fireEvent(window,new Event("online"));
  expect(read).toHaveBeenCalledTimes(1);
  await advance(16999);
  expect(read).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(read).toHaveBeenCalledTimes(2);
});

it("expires an Arabic breaking item at its source deadline without a network read",async()=>{
  const story={id:"one",source:"Federal Reserve",url:"https://www.federalreserve.gov/",topic:"rates",title:"Rate decision",score:91,severity:"high",confidence:"high",status:"confirmed",publishedAt:new Date(Date.now()-BREAKING_WINDOW+2500).toISOString()};
  const read=vi.fn(async(url:string)=>reply(url.includes("view=breaking")?[story]:[]));
  vi.stubGlobal("fetch",read);
  const {container}=render(<NewsHub locale="ar">Calendar</NewsHub>);
  await advance();
  fireEvent.click(screen.getByRole("button",{name:"عاجل"}));
  await advance(2499);
  expect(container.querySelector("article")).toBeTruthy();
  await advance(1);
  expect(container.querySelector("article")).toBeNull();
  expect(screen.getByText("لا توجد أخبار عاجلة الآن.")).toBeTruthy();
  expect(read).toHaveBeenCalledTimes(2);
});

it("refreshes at local midnight and stops after denial",async()=>{
  vi.setSystemTime(new Date(2026,11,16,23,59,58));
  const read=vi.fn().mockResolvedValueOnce(reply()).mockResolvedValueOnce(new Response(null,{status:403}));
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance(2000);
  expect(read.mock.calls[1][0]).toContain("start="+localDay(Date.now())[0]);
  expect(screen.getByRole("alert").textContent).toContain("sign-in");
  fireEvent.focus(window);
  fireEvent(window,new Event("online"));
  await advance(60000);
  expect(read).toHaveBeenCalledTimes(2);
});

it("pauses while hidden and keeps Retry-After across recovery events",async()=>{
  let hidden=false;
  vi.spyOn(document,"hidden","get").mockImplementation(()=>hidden);
  const read=vi.fn().mockResolvedValueOnce(new Response(null,{status:503,headers:{"Retry-After":"45"}})).mockResolvedValueOnce(reply());
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance();
  hidden=true;
  fireEvent(document,new Event("visibilitychange"));
  await advance(35000);
  hidden=false;
  fireEvent(document,new Event("visibilitychange"));
  fireEvent(window,new Event("online"));
  fireEvent.focus(window);
  await advance(9999);
  expect(read).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(read).toHaveBeenCalledTimes(2);
});

it("keeps the original Retry-After deadline across repeated manual refreshes",async()=>{
  const read=vi.fn().mockResolvedValueOnce(new Response(null,{status:503,headers:{"Retry-After":"45"}})).mockImplementation(async()=>reply());
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance();
  const button=screen.getByRole("button",{name:"Refresh market updates"});
  await advance(5000);
  fireEvent.click(button);
  await advance(39999);
  fireEvent.click(button);
  expect(read).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(read).toHaveBeenCalledTimes(2);
  fireEvent.click(button);
  await advance();
  expect(read).toHaveBeenCalledTimes(3);
});

it("allows a different feed during cooldown and preserves the original deadline on return",async()=>{
  const read=vi.fn().mockResolvedValueOnce(new Response(null,{status:503,headers:{"Retry-After":"45"}})).mockImplementation(async()=>reply());
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance();
  fireEvent.click(screen.getByRole("button",{name:"Breaking"}));
  await advance();
  expect(read.mock.calls[1][0]).toContain("view=breaking");
  fireEvent.click(screen.getByRole("button",{name:"Today’s news"}));
  await advance(44999);
  expect(read).toHaveBeenCalledTimes(2);
  await advance(1);
  expect(read.mock.calls[2][0]).toContain("view=week");
});

it("keeps independent deadlines across throttled views and accepts HTTP dates",async()=>{
  const read=vi.fn().mockResolvedValueOnce(new Response(null,{status:429,headers:{"Retry-After":"45"}}))
    .mockResolvedValueOnce(new Response(null,{status:503,headers:{"Retry-After":new Date(Date.now()+10000).toUTCString()}}))
    .mockImplementation(async()=>reply());
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance();
  const select=(name:string)=>fireEvent.click(screen.getByRole("button",{name}));
  select("Breaking");await advance();
  select("Today’s news");await advance(9999);
  select("Breaking");expect(read).toHaveBeenCalledTimes(2);
  await advance(1);expect(read.mock.calls[2][0]).toContain("view=breaking");
  select("Today’s news");expect(screen.getByRole("status").textContent).toContain("delayed");
  await advance(34999);expect(read).toHaveBeenCalledTimes(3);
  await advance(1);expect(read.mock.calls[3][0]).toContain("view=week");
});

it("uses the API's 10s retry and falls back safely for zero",async()=>{
  const read=vi.fn().mockResolvedValueOnce(new Response(null,{status:503,headers:{"Retry-After":"10"}}))
    .mockResolvedValueOnce(new Response(null,{status:503,headers:{"Retry-After":"0"}})).mockResolvedValueOnce(reply());
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance(9999);expect(read).toHaveBeenCalledTimes(1);
  await advance(1);expect(read).toHaveBeenCalledTimes(2);
  await advance(29999);expect(read).toHaveBeenCalledTimes(2);
  await advance(1);expect(read).toHaveBeenCalledTimes(3);
});

it.each(["failed","delayed","resuming"])("removes fresh labels on a %s read and retains the story",async(kind)=>{
  let hidden=false;
  vi.spyOn(document,"hidden","get").mockImplementation(()=>hidden);
  const item={id:"one",source:"Federal Reserve",url:"https://www.federalreserve.gov/",topic:"rates",title:"Rate decision",score:91,severity:"high",confidence:"high",status:"confirmed",publishedAt:new Date().toISOString()};
  const read=vi.fn().mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply([item]));
  if(kind==="resuming")read.mockImplementationOnce(()=>new Promise<Response>(resolve=>setTimeout(()=>resolve(reply([item])),2000)));
  else read.mockResolvedValueOnce(kind==="failed"?new Response(null,{status:503}):new Response(JSON.stringify({stories:[item],delayed:true,next:null})));
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance(20000);
  const checked=()=>screen.getByText(/^Checked/).getAttribute("data-current");
  expect(screen.getByText("Just updated")).toBeTruthy();
  expect(checked()).toBe("true");
  if(kind==="resuming"){
    hidden=true;fireEvent(document,new Event("visibilitychange"));
    await advance(61000);
    hidden=false;fireEvent(document,new Event("visibilitychange"));
  }else await advance(20000);
  expect(read).toHaveBeenCalledTimes(3);
  expect(screen.getByText(item.title)).toBeTruthy();
  expect(screen.queryByText("Just updated")).toBeNull();
  expect(checked()).toBe("false");
  if(kind==="resuming"){
    await advance(2000);expect(screen.queryByText("Just updated")).toBeNull();expect(checked()).toBe("true");
  }else expect(screen.getByRole("status").textContent).toContain("delayed");
});

it("keeps search cooldown separate from unfiltered news",async()=>{
  const read=vi.fn().mockResolvedValueOnce(reply()).mockResolvedValueOnce(new Response(null,{status:503,headers:{"Retry-After":"10"}})).mockImplementation(async()=>reply());
  vi.stubGlobal("fetch",read);render(<NewsHub locale="en">Calendar</NewsHub>);await advance();
  fireEvent.click(screen.getByRole("button",{name:"Search"}));
  const input=screen.getByRole("searchbox");
  const search=(value:string)=>{fireEvent.change(input,{target:{value}});fireEvent.keyDown(input,{key:"Enter"});};
  search("rates");await advance();search("inflation");await advance(9999);
  expect(read).toHaveBeenCalledTimes(2);
  await advance(1);expect(read.mock.calls[2][0]).toContain("q=inflation");
  search("");await advance();expect(read.mock.calls[3][0]).not.toContain("q=");
});

const report=(minutes=0)=>({id:"report",source:"BBC Business",url:"https://www.bbc.co.uk/news/articles/c12345678901",
  topic:"economy",title:"Currency report",score:90,severity:"critical",confidence:"medium",status:"developing",
  publishedAt:new Date(Date.now()-minutes*60000).toISOString()});

it("keeps a late first observation visible behind a burst without presenting it as fresh",async()=>{
  const front=Array.from({length:11},(_,n)=>({...report(2),id:String(n),title:"Market move "+n}));
  const read=vi.fn().mockResolvedValueOnce(reply(front)).mockResolvedValueOnce(reply([...front,{...report(29),lateArrival:true}]));
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance(20000);
  expect(screen.getByText("Currency report")).toBeTruthy();
  expect(screen.getByText("Delayed report")).toBeTruthy();
  expect(screen.queryByText("Just updated")).toBeNull();
  expect(screen.getAllByRole("article")).toHaveLength(8);
  expect(screen.getByText("Market move 0")).toBeTruthy();
});

it("does not mark an old first appearance as just updated, including after a delayed board",async()=>{
  const item=report(45);
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply([item]))
    .mockResolvedValueOnce(new Response(JSON.stringify({stories:[],delayed:true,next:null})))
    .mockResolvedValueOnce(reply([item])));
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance(20000);expect(screen.queryByText("Just updated")).toBeNull();
  await advance(40000);expect(screen.queryByText("Just updated")).toBeNull();
});

it("expires first-appearance highlights against the actual publication time",async()=>{
  const item=report();
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(reply()).mockImplementation(async()=>reply([item])));
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance(20000);expect(screen.getByText("Just updated")).toBeTruthy();
  await advance(40000);expect(screen.queryByText("Just updated")).toBeNull();
});

it.each([true,false])("withholds a stale Breaking snapshot on tab restore, populated=%s",async populated=>{
  let hidden=false,first=true;
  vi.spyOn(document,"hidden","get").mockImplementation(()=>hidden);
  const item={...report(),source:"Federal Reserve",status:"confirmed",confidence:"high"};
  vi.stubGlobal("fetch",vi.fn(async(url:string)=>{
    if(!url.includes("view=breaking"))return reply();
    if(first){first=false;return reply(populated?[item]:[]);}
    return new Promise<Response>(resolve=>setTimeout(()=>resolve(reply()),1200));
  }));
  render(<NewsHub locale="en">Calendar</NewsHub>);await advance();
  fireEvent.click(screen.getByRole("button",{name:"Breaking"}));await advance();
  expect(Boolean(screen.queryByRole("article"))).toBe(populated);
  hidden=true;fireEvent(document,new Event("visibilitychange"));await advance(61000);
  hidden=false;fireEvent(document,new Event("visibilitychange"));await advance();
  expect(screen.queryByRole("article")).toBeNull();
  expect(screen.queryByText("No breaking news right now.")).toBeNull();
  expect(screen.getByRole("status").textContent).toContain("delayed");
  await advance(1200);expect(screen.getByText("No breaking news right now.")).toBeTruthy();
});

it("renders an imprecise UN source date without inventing a clock",async()=>{
  const item={...report(),source:"UN peace and security",publishedAt:"2026-12-16T12:00:00.000Z"};
  vi.stubGlobal("fetch",vi.fn(async()=>reply([item])));
  render(<NewsHub locale="en">Calendar</NewsHub>);await advance();
  const stamp=screen.getByRole("article").querySelector("time");
  expect(stamp?.dateTime).toBe("2026-12-16");
  expect(stamp?.textContent).toBe("Date only");
});

it("distinguishes critical impact from the Arabic breaking tab",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>reply([report(20)])));
  render(<NewsHub locale="ar">Calendar</NewsHub>);await advance();
  expect(screen.getByRole("button",{name:"عاجل"})).toBeTruthy();
  expect(screen.getByRole("article").textContent).toContain("حرج");
  expect(screen.getByRole("article").textContent).not.toContain("عاجل");
});

it("separates reports from before local midnight and never shows them on an empty stale view",async()=>{
  vi.setSystemTime(new Date(2026,11,17,0,7));
  const arrival={...report(45),lateArrival:true};
  const read=vi.fn().mockImplementationOnce(async()=>new Response(JSON.stringify({stories:[],arrivals:[arrival],next:null,delayed:false})))
    .mockImplementation(async()=>new Response(JSON.stringify({stories:[],arrivals:[arrival],next:null,delayed:true})));
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">Calendar</NewsHub>);await advance();
  expect(read.mock.calls[0][0]).toContain("today=1");
  expect(screen.getByText("Currency report")).toBeTruthy();
  expect(screen.getByText("Delayed report")).toBeTruthy();
  expect(screen.queryByText("Just updated")).toBeNull();
  expect(screen.getByRole("article").querySelector("time")?.dateTime).toBe(arrival.publishedAt);
  await advance(20000);
  expect(screen.queryByText("Currency report")).toBeNull();
  expect(screen.queryByText("No matching updates for this period.")).toBeNull();
});
it("retries a first timed out story read at 20 seconds, then backs off on repeated failure",async()=>{
  const read=vi.fn((_url:string,options:RequestInit)=>new Promise<Response>((_,reject)=>{
    options.signal?.addEventListener("abort",()=>reject(new Error("timeout")),{once:true});
  }));
  vi.stubGlobal("fetch",read);render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance(19999);expect(read).toHaveBeenCalledOnce();
  await advance(1);expect(read).toHaveBeenCalledTimes(2);
  await advance(41999);expect(read).toHaveBeenCalledTimes(2);
  await advance(1);expect(read).toHaveBeenCalledTimes(3);
});
it("never marks a noon placeholder as just updated",async()=>{
  vi.setSystemTime(Date.parse("2026-12-16T11:59:50.000Z"));
  const item={...report(),source:"UN peace and security",publishedAt:"2026-12-16T12:00:00.000Z"};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply([item])));
  render(<NewsHub locale="en">Calendar</NewsHub>);await advance(20000);
  expect(screen.queryByText("Just updated")).toBeNull();
});

it("supports a Hebrew archive ticker and measured results without loading a ticker on Today",async()=>{
  const move={...report(),source:"Binance spot",topic:"price",value:1.5,symbol:"BTC",seconds:60,status:"confirmed"};
  const read=vi.fn(async(url:string)=>url.includes("view=ticker")?
    new Response(JSON.stringify({highlights:[move,{...move,id:"other",symbol:"ETH"}],delayed:true})):reply([move]));
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en" showTicker>Calendar</NewsHub>);await advance();
  fireEvent.change(screen.getByRole("combobox",{name:"Language"}),{target:{value:"he"}});await advance();
  expect(screen.getByText("תוצאה")).toBeTruthy();
  expect(read).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button",{name:"ארכיון"}));await advance();
  expect(screen.getByText("עדכוני הכותרות מתעכבים")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"השהיית כותרות"}));await advance();
  expect(screen.getByRole("button",{name:"המשך כותרות"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"הכותרת הבאה"}));await advance();
  expect(read.mock.calls.filter(([url])=>url.includes("view=ticker"))).toHaveLength(1);
});

it("backs off after repeated timeouts reading a story body even when headers arrived",async()=>{
  const read=vi.fn(async(_url:string,options:RequestInit)=>({ok:true,status:200,
    json:()=>new Promise<never>((_,reject)=>options.signal?.addEventListener("abort",()=>reject(Error("body stalled")),{once:true})),
  }));
  vi.stubGlobal("fetch",read);render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance(20000);expect(read).toHaveBeenCalledTimes(2);
  await advance(41999);expect(read).toHaveBeenCalledTimes(2);
  await advance(1);expect(read).toHaveBeenCalledTimes(3);
});

it("keeps recent journalism visible during a burst and preserves all stories and filter order",async()=>{
  vi.setSystemTime(Date.parse("2026-12-16T12:01:00Z"));
  const burst=Array.from({length:10},(_,i)=>({...report(1),id:String(i),title:"Transfer "+i,topic:"whale",status:"confirmed"}));
  const old={...report(45),id:"old",title:"Older article"};
  const unverified={...report(2),id:"unverified",title:"Rumour",status:"unconfirmed"};
  const delayed={...report(30),id:"late",title:"Older arrival",lateArrival:true};
  const placeholder={...report(1),source:"UN peace and security",title:"Date only article",id:"placeholder"};
  const rows=[...burst,placeholder,unverified,report(4),delayed,old];
  const read=vi.fn(async()=>reply(rows));
  vi.stubGlobal("fetch",read);render(<NewsHub locale="en">Calendar</NewsHub>);await advance();
  const articles=()=>screen.getAllByRole("article");
  expect(articles()).toHaveLength(8);
  for(let i=0;i<3;i++)expect(articles()[i].textContent).toContain(burst[i].title);
  expect(screen.getByText("Currency report")).toBeTruthy();
  expect(screen.getByText("Delayed report")).toBeTruthy();
  expect(screen.queryByText("Rumour")).toBeNull();
  expect(screen.queryByText("Date only article")).toBeNull();
  expect(screen.queryByText("Older article")).toBeNull();
  expect(screen.queryByText("Just updated")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Show more"}));
  expect(articles()).toHaveLength(rows.length);
  for(const row of rows)expect(screen.getByText(row.title)).toBeTruthy();
  expect(read).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button",{name:"High impact"}));await advance();
  expect(screen.queryByText("Currency report")).toBeNull();
});

it("keeps an on-time publisher discovery visible when polling crosses five minutes",async()=>{
  const story=report(4.75);
  const transfers=Array.from({length:10},(_,i)=>({...report(1),title:"Movement "+i,id:"m"+i,topic:"whale",status:"confirmed"}));
  const read=vi.fn().mockResolvedValueOnce(reply(transfers)).mockImplementation(async()=>reply([...transfers,story]));
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">Calendar</NewsHub>);await advance();
  expect(screen.queryByText(story.title)).toBeNull();
  await advance(20000);
  expect(screen.getAllByRole("article")).toHaveLength(8);
  expect(screen.getByText(story.title)).toBeTruthy();
  expect(screen.queryByText("Delayed report")).toBeNull();
  expect(screen.queryByText("Just updated")).toBeNull();
  await advance(60000);
  expect(screen.queryByText(story.title)).toBeNull();
});

it.each([-120000,960000])("uses delivery time to show and expire confirmed Breaking stories with a %d ms device error",async skew=>{
  const server=Date.now();
  vi.setSystemTime(server+skew);
  const item={...report(0),source:"Federal Reserve",status:"confirmed",confidence:"high",topic:"rates",title:"New rate decision",publishedAt:new Date(server-10000).toISOString()};
  const ending={...item,id:"ending",title:"Prior rate decision",publishedAt:new Date(server-BREAKING_WINDOW+2500).toISOString()};
  vi.stubGlobal("fetch",vi.fn(async(url:string)=>{
    const res=reply(url.includes("view=breaking")?[item,ending]:[]);
    res.headers.set("X-Alpha-News-Time",String(server));
    return res;
  }));
  render(<NewsHub locale="en">Calendar</NewsHub>);
  await advance();
  fireEvent.click(screen.getByRole("button",{name:"Breaking"}));await advance(2499);
  expect(screen.getByText(item.title)).toBeTruthy();
  expect(screen.getByText(ending.title)).toBeTruthy();
  await advance(1);
  expect(screen.queryByText(ending.title)).toBeNull();
  expect(screen.getByText(item.title)).toBeTruthy();
});

it.each([-16,16])("uses server time for prices and upcoming events with %d minutes of skew",async minutes=>{
  const server=Date.now();
  vi.setSystemTime(server+minutes*60_000);
  const event={id:"release",title:"Employment figures",at:new Date(server+60_000).toISOString(),
    country:"US",major:true,source:"BLS calendar",url:"https://www.bls.gov/schedule/"};
  const quote={symbol:"BTC",currency:"USDT",at:new Date(server-30_000).toISOString(),source:"Binance spot",price:84000,changePct:1};
  const stale={...quote,symbol:"ETH",at:new Date(server-240_000).toISOString()};
  vi.stubGlobal("fetch",vi.fn(async(url:string)=>{
    const payload=url.includes("view=markets")?{quotes:[quote,stale]}:url.includes("view=context")?
      {releases:[],agenda:[event]}:url.includes("view=calendar")?{calendar:[event]}:{stories:[],next:null};
    return new Response(JSON.stringify({...payload,delayed:false}),{headers:{"X-Alpha-News-Time":String(Date.now()-minutes*60_000)}});
  }));
  render(<NewsHub locale="en">USD</NewsHub>);await advance();
  fireEvent.click(screen.getByRole("button",{name:"Markets"}));await advance();await advance();
  expect(screen.getAllByText(/Analysis paused/)).toHaveLength(1);
  expect(screen.getByText(/Positive momentum/)).toBeTruthy();
  expect(screen.getByText(event.title)).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Calendar"}));await advance();
  expect(screen.getByText(/Up next/)).toBeTruthy();
  await advance(60_000);
  expect(screen.queryByText(/Up next/)).toBeNull();
});

it.each([-16,16])("selects Today using the corrected local midnight, %d minute device error",async minutes=>{
  const server=minutes>0?new Date(2026,11,16,23,59,58).getTime():new Date(2026,11,17,0,1).getTime();
  vi.setSystemTime(server+minutes*60_000);
  const read=vi.fn(async(url:string)=>{
    const data=reply(url.includes("start="+localDay(Date.now()-minutes*60_000)[0])?[report(2)]:[]);
    data.headers.set("X-Alpha-News-Time",String(Date.now()-minutes*60_000));
    return data;
  });
  vi.stubGlobal("fetch",read);
  render(<NewsHub locale="en">USD</NewsHub>);await advance();await advance();
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[1][0]).toContain("start="+localDay(server)[0]);
  expect(screen.getByText("Currency report")).toBeTruthy();
  await advance(2000);
  expect(read).toHaveBeenCalledTimes(minutes>0?3:2);
  expect(read.mock.calls.at(-1)?.[0]).toContain("start="+localDay(server+2000)[0]);
});

it("reserves timely off-page articles once, without displacing the tail of a full page",async()=>{
  const front=Array.from({length:80},(_,n)=>({...report(1),id:"x"+n,title:"Transfer "+n,topic:"whale"}));
  const other={...report(2),id:"second",title:"Second article"};
  const data={stories:front,delayed:false,next:"older",reports:[report(2),{...report(2)},other]};
  vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify(data))));
  render(<NewsHub locale="en">USD</NewsHub>);await advance();
  expect(screen.getAllByText("Currency report")).toHaveLength(1);
  expect(screen.getByText("Second article")).toBeTruthy();
  expect(screen.getAllByRole("article")).toHaveLength(8);
  expect(screen.queryByText("Delayed report")).toBeNull();
  const more=screen.getByRole("button",{name:"Show more"});
  for(let i=0;i<10;i++)fireEvent.click(more);
  expect(screen.getAllByRole("article")).toHaveLength(82);
  expect(screen.getByText("Transfer 79")).toBeTruthy();
  expect(screen.getByRole("button",{name:"Older updates"})).toBeTruthy();
});
