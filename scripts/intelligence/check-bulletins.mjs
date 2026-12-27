// Run with Node 24: node --test scripts/intelligence/check-bulletins.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {toBulletin, validSlug, bulletinHeadlines} from "../../src/lib/intelligence/bulletin.ts";

const then = "2026-03-04T10:00:00.000Z";
const now = Date.parse(then);
const copy = title => ({title, summary:"Sample", impact:"Pending", result:"Unknown"});
const row = {slug:"test-news", severity:"high", publishedAt:then, updatedAt:then,
  en:copy("Test headline"), ar:copy("عنوان تجريبي"), he:copy("כותרת לדוגמה"),
  sources:["https://www.example.org/item"]};

test("a member headline contains no draft, payload, source URL or internal fields",()=>{
  const b = toBulletin({...row,private:true,en:{...row.en,internal:"private"}},now);
  assert.deepEqual(b,row);
  const hits=bulletinHeadlines([b],now,now+1,"عنوان");
  assert.deepEqual(hits,[{slug:b.slug,severity:b.severity,updatedAt:then,en:b.en.title,ar:b.ar.title,he:b.he.title}]);
  assert.equal(bulletinHeadlines([b],now,now+1,"absent").length,0);
  assert.equal(bulletinHeadlines([b],now-1,now,"").length,0);
  assert.equal(bulletinHeadlines([b,b,b,b],now,now+1,"TEST").length,3);
});

test("rejects incomplete translations, unsupported alerts and invalid times",()=>{
  for(const delta of [{ar:null},{he:row.en},{ar:{...row.ar,summary:" "}},
      {en:{...row.en,title:"<script>"}},{severity:"moderate"},{updatedAt:"invalid"},
      {updatedAt:"2026-03-03T10:00:00.000Z"},{updatedAt:"2026-03-04T11:00:00.000Z"}])
    assert.equal(toBulletin({...row,...delta},now),null);
});

test("unsafe paths and source URLs never render",()=>{
  for(const slug of ["","-hi-","../../news","a/?b","ABC","b".repeat(97),"a--sample"])
    assert.equal(validSlug(slug),false);
  for(const href of ["javascript:alert(1)","https://secret@demo.org/a","http://demo.org/a",
    "https://127.0.0.1/a","https://host.local/a","https://demo.org/a?token=sample","https://demo.org/a#frag"])
    assert.equal(toBulletin({...row,sources:[href]},now),null);
});
