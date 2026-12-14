import { createServer } from "node:http";
import { readFile,writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import path from "node:path";
const htmlPath=process.argv[2],outDir=path.dirname(htmlPath);
if(!htmlPath)throw new Error("Pass the generated preview HTML.");
const html=await readFile(htmlPath);
const server=createServer((_request,response)=>{response.writeHead(200,{"content-type":"text/html"});response.end(html);});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.JOURNAL_BROWSER_EXECUTABLE||undefined,args:["--no-sandbox"]});
const url=`http://127.0.0.1:${server.address().port}/journal.html`,errors=[],checks=[];let debugPage;
async function ready(page){await page.locator('#preview-fallback').waitFor({state:'detached'});await page.getByText("Opening your journal…").waitFor({state:"hidden"});await page.locator('.j-stat').first().waitFor();}
async function overflow(page,label){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,label);assert.equal(await page.locator('.j-stat-pnl .j-money').evaluateAll(elements=>elements.every(el=>{const value=el.getBoundingClientRect(),card=el.closest('.j-stat').getBoundingClientRect();return value.left>=card.left&&value.right<=card.right;})),true,`${label}: P&L must fit inside its card`);checks.push(`${label}: no horizontal overflow or clipped P&L`);}
async function verifyDraftProtection(page,locale){
  const t=(en,ar)=>locale==="ar"?ar:en;
  const dialogs=[];let accept=false;
  page.removeAllListeners('dialog');
  page.on('dialog',dialog=>{dialogs.push(dialog.message());return accept?dialog.accept():dialog.dismiss();});
  try{
    for(const kind of ['daily','weekly','rules']){
      const review=t('Review','المراجعة'),overview=t('Overview','نظرة عامة'),rules=t('My rules','قواعدي');
      await page.getByRole('button',{name:kind==='rules'?rules:review,exact:true}).click();
      if(kind==='weekly'){
        await page.getByRole('button',{name:t('Weekly review','مراجعة أسبوعية'),exact:true}).click();
        await page.getByLabel(t('Review date','تاريخ المراجعة'),{exact:true}).fill('2026-10-12');
      }
      // A wrapped textarea's label text can include its initial saved value.
      // Use the control's accessible name, which excludes that value.
      const field=page.getByRole('textbox',{name:kind==='rules'?t('My trading plan','خطة التداول الخاصة بي'):t('What I learned','ما تعلمته'),exact:true});
      const draft=`${locale} ${kind} draft must remain protected`;
      await field.fill(draft);dialogs.length=0;
      await page.getByRole('button',{name:kind==='rules'?rules:review,exact:true}).click();
      if(kind!=='rules')await page.getByRole('button',{name:kind==='daily'?t('Daily review','مراجعة يومية'):t('Weekly review','مراجعة أسبوعية'),exact:true}).click();
      if(kind==='weekly')await page.getByLabel(t('Review date','تاريخ المراجعة'),{exact:true}).fill('2026-10-14');
      assert.deepEqual(dialogs,[],`${locale} ${kind}: same form selection must not discard or prompt`);
      assert.equal(await field.inputValue(),draft);
      const share=kind==='rules'?t('Share my plan','مشاركة خطتي'):kind==='weekly'?t('Share this week','مشاركة هذا الأسبوع'):t('Share this day','مشاركة هذا اليوم');
      assert.equal(await page.getByRole('button',{name:share,exact:true}).isDisabled(),true);
      await page.getByRole('button',{name:overview,exact:true}).click();
      assert.equal(dialogs.length,1,`${locale} ${kind}: leaving still warns about unsaved changes`);
      assert.equal(await field.inputValue(),draft);
      accept=true;await page.getByRole('button',{name:overview,exact:true}).click();accept=false;
      checks.push(`${locale} ${kind}: reselecting the form preserves draft and leaving protection`);
    }
  }finally{page.removeAllListeners('dialog');page.on('dialog',dialog=>dialog.accept());}
}
try{
  const restricted=await browser.newContext({viewport:{width:390,height:844},javaScriptEnabled:false}),restrictedPage=await restricted.newPage();
  await restrictedPage.goto(url);
  await restrictedPage.getByRole('heading',{name:'Trading journal',exact:true}).waitFor();
  assert.ok((await restrictedPage.locator('.j-stat').first().innerText()).includes('Net P&L'));
  assert.equal(await restrictedPage.getByRole('button',{name:'Add trade',exact:true}).isDisabled(),true);
  await overflow(restrictedPage,'Scripts-disabled mobile preview');
  await restrictedPage.setViewportSize({width:320,height:740});await overflow(restrictedPage,'Scripts-disabled small mobile preview');
  await restrictedPage.setViewportSize({width:390,height:844});
  await restrictedPage.screenshot({path:path.join(outDir,'Alpha-Journal-Read-Only-Mobile.png'),fullPage:true,animations:'disabled'});
  checks.push('Restricted file viewers show a labelled sample dashboard without scripts');
  await restricted.close();
  const blocked=await browser.newContext({viewport:{width:390,height:844}}),blockedPage=await blocked.newPage();
  await blockedPage.addInitScript(()=>Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('Storage blocked','SecurityError');}}));
  await blockedPage.goto(url);
  await blockedPage.getByText('Interactive mode could not open local storage here.',{exact:false}).waitFor();
  await blockedPage.getByRole('heading',{name:'Trading journal',exact:true}).waitFor();
  assert.equal(await blockedPage.locator('#root').isVisible(),false);
  checks.push('Storage-blocked browsers retain the dashboard and visible recovery instructions');
  await blocked.close();
  const context=await browser.newContext({viewport:{width:1440,height:1080}}),page=await context.newPage();
  debugPage=page;page.on("pageerror",e=>errors.push(e.message));page.on("dialog",d=>d.accept());
  await page.goto(url);await ready(page);
  await page.screenshot({path:path.join(outDir,"Alpha-Journal-Desktop.png"),fullPage:true,animations:"disabled"});
  await overflow(page,"Desktop overview");
  const explorer=page.getByRole('slider',{name:'Explore daily results',exact:true});
  await explorer.focus();await explorer.press('Home');
  assert.ok((await page.locator('.j-chart-readout').innerText()).includes('Session net'));
  await explorer.press('End');
  assert.equal(await page.locator('.j-chart-readout strong').innerText(),await page.locator('.j-stat').first().locator('strong').innerText());
  await explorer.press('Escape');checks.push('Chart keyboard exploration returns exact cumulative results');
  await page.getByRole('button',{name:'Insights',exact:true}).click();
  await page.getByRole('heading',{name:'Following your plan'}).waitFor();
  await page.screenshot({path:path.join(outDir,"Alpha-Journal-Insights.png"),fullPage:true,animations:"disabled"});
  await page.getByRole('button',{name:'Review',exact:true}).click();
  await page.getByRole('heading',{name:'Session notes',exact:true}).waitFor();
  await page.screenshot({path:path.join(outDir,"Alpha-Journal-Review.png"),fullPage:true,animations:"disabled"});
  await verifyDraftProtection(page,"en");
  const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1}),phone=await mobile.newPage();
  phone.on('pageerror',e=>errors.push(e.message));phone.on('dialog',d=>d.accept());
  await phone.goto(url);await ready(phone);await overflow(phone,"Mobile overview");
  await phone.screenshot({path:path.join(outDir,"Alpha-Journal-Mobile.png"),fullPage:true,animations:"disabled"});
  await phone.locator('.j-chart-plot svg').tap({position:{x:90,y:80}});
  assert.ok((await phone.locator('.j-chart-readout').innerText()).includes('Session net'));
  checks.push('Chart supports touch exploration');
  await phone.setViewportSize({width:320,height:740});await overflow(phone,'Small mobile overview');
  await phone.setViewportSize({width:390,height:844});
  for(const label of ['My trades','Review','Insights','My rules']){await phone.getByRole('button',{name:label,exact:true}).click();await overflow(phone,`Mobile ${label}`);}
  await phone.getByRole('button',{name:'Overview',exact:true}).click();await phone.getByRole('button',{name:'العربية',exact:true}).click();
  await phone.getByRole('heading',{name:'سجل التداول',exact:true}).waitFor();await overflow(phone,"Arabic mobile overview");
  await phone.screenshot({path:path.join(outDir,"Alpha-Journal-Arabic.png"),fullPage:true,animations:"disabled"});
  await verifyDraftProtection(phone,"ar");
  await phone.getByRole('button',{name:'إضافة صفقة',exact:true}).click();await overflow(phone,"Arabic trade entry");
  await phone.screenshot({path:path.join(outDir,"Alpha-Journal-Trade-Entry.png"),fullPage:false,animations:"disabled"});
  await phone.getByRole('tab',{name:'ملاحظات وسلوك',exact:true}).click();await overflow(phone,'Arabic emotion check-in');
  await phone.screenshot({path:path.join(outDir,'Alpha-Journal-Emotion-Check-In.png'),fullPage:false,animations:'disabled'});
  await mobile.close();
  const quiet=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'}),quietPage=await quiet.newPage();
  await quietPage.goto(url);await ready(quietPage);
  assert.equal(await quietPage.locator('.j-chart-line').evaluate(el=>getComputedStyle(el).animationName),'none');
  assert.equal(await quietPage.locator('.j-ring-value').evaluate(el=>getComputedStyle(el).animationName),'none');
  await quietPage.getByRole('button',{name:'Add trade',exact:true}).click();
  assert.equal(await quietPage.locator('dialog').evaluate(el=>getComputedStyle(el).animationName),'none');
  checks.push('Reduced-motion preference disables chart, ring, and dialog animations');await quiet.close();

  await page.getByRole('button',{name:'Try an empty journal',exact:true}).click();await page.getByText('No trades in this period',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Add trade',exact:true}).first().click();
  await page.getByLabel('Symbol',{exact:true}).fill('MNQ');
  await page.getByLabel('P&L before fees · USD',{exact:true}).fill('100.50');
  await page.getByLabel('Fees · USD',{exact:true}).fill('0.50');
  await page.getByRole('tab',{name:'Notes & behavior',exact:true}).click();
  const calm=page.getByRole('button',{name:'Calm',exact:true});await calm.click();assert.equal(await calm.getAttribute('aria-pressed'),'true');
  await calm.click();assert.equal(await calm.getAttribute('aria-pressed'),'false');await calm.click();
  await page.getByRole('button',{name:'Yes',exact:true}).click();
  await page.getByLabel('Trade notes',{exact:true}).fill('=HYPERLINK("https://example.test")\n<script>window.bad=true</script>\nملاحظة خاصة');
  await page.getByRole('button',{name:'Save trade',exact:true}).click();
  await page.locator('dialog').waitFor({state:'hidden'});
  assert.equal(await page.locator('.j-stat').first().innerText().then(s=>s.includes('+$100.00')),true);
  await page.reload();await ready(page);assert.equal(await page.locator('.j-stat').first().innerText().then(s=>s.includes('+$100.00')),true);checks.push('Trade create and reload persistence, exact fees, notes escaped');
  assert.equal(await page.evaluate(()=>Boolean(window.bad)),false);
  await page.getByRole('button',{name:/Open trade MNQ/}).first().click();
  await page.getByRole('tab',{name:'Notes & behavior',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Calm',exact:true}).getAttribute('aria-pressed'),'true');checks.push('Emotion check-in can be selected, cleared, and saved across reload');
  await page.getByRole('tab',{name:'Trade',exact:true}).click();
  await page.getByLabel('P&L before fees · USD',{exact:true}).fill('-49.50');await page.getByRole('button',{name:'Save changes',exact:true}).click();await page.locator('dialog').waitFor({state:'hidden'});
  assert.equal(await page.locator('.j-stat').first().innerText().then(s=>s.includes('-$50.00')),true);checks.push('Editing recalculates net loss without duplicating the trade');
  await page.getByRole('button',{name:/Open trade MNQ/}).first().click();await page.getByRole('tab',{name:'Charts',exact:true}).click();
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=','base64');
  await page.locator('input[type=file]').setInputFiles({name:'chart.png',mimeType:'image/png',buffer:png});
  await page.getByRole('button',{name:'View chart 1',exact:true}).waitFor();
  await page.getByRole('button',{name:'Close / إغلاق',exact:true}).click();await page.reload();await ready(page);
  await page.getByRole('button',{name:/Open trade MNQ/}).first().click();await page.getByRole('tab',{name:'Charts',exact:true}).click();await page.getByRole('button',{name:'View chart 1',exact:true}).waitFor();checks.push('Chart upload and persistence after reload');
  await page.getByRole('button',{name:'Close / إغلاق',exact:true}).click();
  await page.getByRole('button',{name:'Review',exact:true}).click();await page.getByLabel('What I learned',{exact:true}).fill('Daily review survives reload.');await page.getByRole('button',{name:'Save review',exact:true}).click();await page.getByText('Review saved',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Weekly review',exact:true}).click();await page.getByLabel('What I learned',{exact:true}).fill('Weekly review is independent.');await page.getByRole('button',{name:'Save review',exact:true}).click();await page.getByText('Review saved',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Daily review',exact:true}).click();assert.equal(await page.getByLabel('What I learned',{exact:true}).inputValue(),'Daily review survives reload.');checks.push('Daily and weekly reviews remain separate');
  await page.getByRole('button',{name:'My rules',exact:true}).click();await page.getByLabel('Daily loss limit · USD',{exact:true}).fill('50');await page.getByRole('button',{name:'Save rules',exact:true}).click();await page.getByText('Rules saved',{exact:true}).waitFor();
  await page.reload();await ready(page);await page.getByRole('heading',{name:'Your daily limit is reached',exact:true}).waitFor();checks.push('Saved risk limits drive the daily reminder');
  await page.getByRole('button',{name:'My trades',exact:true}).click();await page.getByRole('button',{name:'All time',exact:true}).click();
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export CSV',exact:true}).click();const downloaded=await download;const csv=await readFile(await downloaded.path(),'utf8');assert.ok(csv.includes('"-50.00"'));assert.ok(csv.includes("'=HYPERLINK"));checks.push('CSV exact net result and spreadsheet formula neutralization');
  await page.getByRole('button',{name:/Open trade MNQ/}).first().click();await page.getByRole('button',{name:'Delete',exact:true}).click();await page.getByRole('button',{name:'Delete trade',exact:true}).click();await page.locator('dialog').waitFor({state:'hidden'});await page.getByText('No matching trades',{exact:true}).waitFor();checks.push('Trade deletion updates the list and statistics');
  assert.deepEqual(errors,[]);checks.push('No browser runtime errors');
  await writeFile(path.join(outDir,'journal-browser-results.json'),JSON.stringify({passed:true,checks,errors},null,2));
  console.log(JSON.stringify({passed:true,checks,errors},null,2));
}catch(error){console.error(error);console.error(JSON.stringify({errors,checks,body:await debugPage?.locator("body").innerText()},null,2));await debugPage?.screenshot({path:path.join(outDir,"journal-debug.png"),fullPage:true,animations:"disabled"});throw error;}finally{await browser.close();server.close();}
