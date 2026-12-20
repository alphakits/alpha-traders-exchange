import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NewsHub } from "./market-news";

afterEach(()=>{ cleanup(); vi.unstubAllGlobals(); });

it("shows the Kraken recovery separately from the prior deviation and gold's own move in all languages", async()=>{
  const item={
    id:"a",source:"Kraken",url:"https://api.kraken.com/0/public/Trades?pair=USDTUSD&count=1",topic:"peg",
    symbol:"USDT",status:"confirmed",severity:"moderate",publishedAt:new Date(Date.now()-1000).toISOString(),
  };
  const stories=[
    {...item,title:"USDT/USD returned within 0.1% of peg",pegRecovered:true},
    {...item,id:"b",title:"USDT/USD peg deviation -0.250%",value:-0.25},
    {...item,id:"c",topic:"price",source:"Gold API",symbol:"XAU",url:"https://api.gold-api.com/price/XAU",
      title:"XAU/USD price up 0.45% in 90s",value:0.45,seconds:90,reaction:{percent:-1,seconds:320}},
  ];
  vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({stories,delayed:false,next:null}))));
  render(<NewsHub locale="en">USD</NewsHub>);
  expect(await screen.findByText("USDT returned to within 0.1% of one dollar on Kraken")).toBeTruthy();
  expect(screen.getByText("USDT traded 0.25% below one dollar on Kraken")).toBeTruthy();
  expect(screen.getByText("XAU +0.45%")).toBeTruthy();
  expect(screen.queryByText("BTC -1%")).toBeNull();
  const picker=screen.getByRole("combobox");
  fireEvent.change(picker,{target:{value:"ar"}});
  expect(screen.getByText(/عاد سعر USDT على كراكن/)).toBeTruthy();
  expect(screen.getByText(/أقل من دولار واحد بنسبة 0.25%/)).toBeTruthy();
  expect(screen.getByText(/ارتفع XAU/)).toBeTruthy();
  fireEvent.change(picker,{target:{value:"he"}});
  expect(screen.getByText(/חזר לטווח של 0.1%/)).toBeTruthy();
  expect(screen.getByText(/נמוך ב־0.25%/)).toBeTruthy();
  expect(screen.getByText(/XAU עלה/)).toBeTruthy();
});
