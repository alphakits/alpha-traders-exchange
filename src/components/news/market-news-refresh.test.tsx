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
