import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { MarketOutlook } from "./market-outlook";
import type { BriefItem } from "@/lib/intelligence/brief";
import { newsClockOffset } from "@/lib/intelligence/news-clock";

const now=Date.parse("2026-12-20T14:00:00Z");
const base={id:"release",title:"Monetary policy statement",topic:"rates",confidence:"high",source:"Federal Reserve",
  status:"confirmed",url:"https://www.federalreserve.gov/",publishedAt:new Date(now-30000).toISOString(),severity:"high"} satisfies BriefItem;
const quote={symbol:"BTC-PERP",source:"Bybit",price:100,changePct:1,currency:"USDT",at:new Date(now).toISOString()};
afterEach(cleanup);

it("prefers relevant official instrument headlines, excludes stale or uncertain items and timestamps the evidence",()=>{
  const specific={...base,source:"SEC releases",topic:"regulation",title:"Bitcoin trading rules",url:"https://www.sec.gov/",
    publishedAt:new Date(now-120000).toISOString()} satisfies BriefItem;
  const releases:BriefItem[]=[base,{...specific,status:"developing",title:"Bitcoin discussions"},
    {...specific,confidence:"low",title:"Bitcoin claims"},{...specific,publishedAt:new Date(now-86400000).toISOString(),title:"BTC archive"},specific];
  render(<MarketOutlook q={quote} ar={false} he={false} now={now} context={{releases,agenda:[],delayed:false}} delayed={false}/>);
  expect(screen.getByRole("link").textContent).toBe(specific.title);
  expect(document.querySelector("time")?.dateTime).toBe(specific.publishedAt);
});

it("pauses interpretation for interrupted data even during the weekend grace period",()=>{
  const daily={...quote,source:"FRED daily",symbol:"Nasdaq",currency:"pts",at:"2026-12-18",sourceDelayed:true as const};
  render(<MarketOutlook q={daily} ar={false} he={false} now={now} context={{releases:[base],agenda:[],delayed:false}} delayed={false}/>);
  expect(screen.getByText(/Analysis paused/)).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
});

it("ignores unusable server stamps and keeps signed corrections",()=>{
  for(const stamp of [null,undefined,"","9999999999999","1680000000000ms","0"])expect(newsClockOffset(stamp,now)).toBe(0);
  expect(newsClockOffset(String(now),now+900000)).toBe(-900000);
});
