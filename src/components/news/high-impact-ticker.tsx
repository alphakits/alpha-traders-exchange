"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Pause, Play, Radio, X } from "lucide-react";
import { hasPlaceholderTime } from "@/lib/intelligence/news-policy";
import type { BriefItem } from "@/lib/intelligence/brief";
import s from "./high-impact-ticker.module.css";

type Props={
  ar:boolean; he?:boolean; items:BriefItem[]; delayed:boolean;
  headline:(item:BriefItem,ar:boolean)=>string;
  render:(item:BriefItem)=>ReactNode;
};

export function HighImpactTicker({ar,he=false,items,delayed,headline,render}:Props){
  const [cursor,setCursor]=useState({id:"",step:0});
  const [latest,setLatest]=useState(items[0]?.id);
  const [paused,setPaused]=useState(false);
  const [open,setOpen]=useState<string>();
  const [reduced,setReduced]=useState(false);
  const panel=useRef<HTMLDialogElement>(null);
  const selected=items.find(entry=>entry.id===open);
  if(open&&!selected)setOpen(undefined);
  if(items[0]?.id!==latest){
    setLatest(items[0]?.id);
    if(!paused&&!selected)setCursor({id:"",step:0});
  }
  const index=Math.max(0,items.findIndex(i=>i.id===cursor.id));
  const item=items[index];
  useEffect(()=>{
    const motion=window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if(!motion)return;
    const update=()=>setReduced(motion.matches);
    update();
    motion.addEventListener?.("change",update);
    return ()=>motion.removeEventListener?.("change",update);
  },[]);
  useEffect(()=>{
    if(!selected){panel.current?.close();return;}
    if(!panel.current?.open)panel.current?.showModal();
  },[selected]);
  if(!item&&!delayed)return null;
  const title=item&&headline(item,ar);
  const label=he?"השפעה גבוהה":ar?"أهم الأخبار":"High impact";
  const setNext=()=>setCursor(prev=>({id:items[(index+1)%items.length].id,step:prev.step+1}));
  const hold=paused||reduced||!!selected;
  return <section className={s.ticker} aria-label={he?"כותרות בעלות השפעה גבוהה":ar?"شريط الأخبار المهمة":"High-impact news ticker"} data-delayed={delayed}>
    {item?<button type="button" className={s.open} onClick={()=>{setCursor(prev=>({...prev,id:item.id}));setOpen(item.id)}} aria-haspopup="dialog">
      <span className={s.top}>
        <strong><Radio aria-hidden size={14}/>{label}</strong>
        <span className={s.source} dir="auto">{item.source}</span>
        {hasPlaceholderTime(item.source,item.publishedAt)?<time dateTime={item.publishedAt.slice(0,10)}>{item.publishedAt.slice(0,10)}</time>:
        <time dateTime={item.publishedAt}>{new Date(item.publishedAt).toLocaleString(he?"he":ar?"ar":"en-GB",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"})}</time>}
      </span>
      <span className={s.window} dir={/^[\u0590-\u06ff]/u.test(title)?"rtl":"ltr"}>
        <span className={s.headline} key={item.id+":"+cursor.step} data-severity={item.severity}
          style={{animationDuration:Math.min(90,Math.max(7,title.length*.18+1.8))+"s",animationPlayState:hold?"paused":"running"}}
          onAnimationEnd={setNext}>{title}</span>
      </span>
    </button>:null}
    {item&&!reduced&&<button type="button" className={s.control} onClick={()=>{setCursor(prev=>({...prev,id:item.id}));setPaused(v=>!v)}}
      aria-label={paused?(he?"המשך כותרות":ar?"تشغيل شريط الأخبار":"Resume headlines"):(he?"השהיית כותרות":ar?"إيقاف شريط الأخبار مؤقتاً":"Pause headlines")}>
      {paused?<Play size={16}/>:<Pause size={16}/>}
    </button>}
    {items.length>1&&<button type="button" className={s.control} onClick={setNext}
      aria-label={he?"הכותרת הבאה":ar?"الخبر التالي":"Next headline"}><ChevronRight size={19}/></button>}
    {delayed&&<span className={s.delay}>{he?"עדכוני הכותרות מתעכבים":ar?"تحديث الأخبار المهمة متأخر":"High-impact updates delayed"}</span>}
    {selected&&<dialog className={s.dialog} ref={panel} onClose={()=>setOpen(undefined)}
      aria-label={he?"פרטי הכותרות":ar?"تفاصيل أهم الأخبار":"High-impact stories"} dir={ar||he?"rtl":"ltr"}>
      <div className={s.heading}><span>{he?"השפעה גבוהה · שבעת הימים האחרונים":ar?"أهم أخبار آخر ٧ أيام":"High impact · Past 7 days"}</span>
        <button type="button" className={s.control} onClick={()=>panel.current?.close()} aria-label={he?"סגירת הכותרות":ar?"إغلاق الأخبار":"Close headlines"}><X size={20}/></button>
      </div>
      {delayed&&<p className={s.delay}>{he?"עדכוני הכותרות מתעכבים":ar?"تحديث الأخبار المهمة متأخر":"High-impact updates delayed"}</p>}
      <div className={s.content}>{[selected,...items.filter(e=>e.id!==open)].map(entry=><div key={entry.id}>
        <time dateTime={entry.publishedAt}>{new Date(entry.publishedAt).toLocaleDateString(he?"he":ar?"ar":"en-GB",{weekday:"long",month:"long",day:"numeric"})}</time>
        {render(entry)}
      </div>)}</div>
    </dialog>}
  </section>;
}
