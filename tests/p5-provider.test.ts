import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {analyzeScope,analyzeBatch,AnalysisBusyError,anthropicExtractionSchema} from '../lib/p5/extraction.ts';
import {validateExtraction} from '../lib/p5/scope.ts';
const variables=['P5_SCOPE_PROVIDER','OPENAI_API_KEY','OPENAI_BASE_URL','AI_INTEGRATIONS_OPENAI_API_KEY','AI_INTEGRATIONS_OPENAI_BASE_URL','ANTHROPIC_API_KEY'];
const extraction={summary:'Fixture scope',facts:[],conflicts:[],missingInformation:[],reviewNotes:[],clarifications:[]};
test('failed preparation and empty files never reach a paid provider',async()=>{
 let calls=0;const request=async()=>{calls++;throw new Error('Provider must not be called');};
 for(const file of [{name:'empty.pdf',type:'application/pdf',data:Buffer.alloc(0)},{name:'failed.pdf',type:'application/pdf',data:Buffer.from('partial'),preparationError:'PRIVATE renderer error'}]){
  await assert.rejects(analyzeBatch('',[file],{},request),error=>String(error).includes('analysis-file-preparation-failed')&&!String(error).includes('PRIVATE'));
 }
 assert.equal(calls,0);
});
test('the smaller fallback grammar retains strict local vocabulary validation',()=>{
 const schema=anthropicExtractionSchema();assert.equal(schema.properties.facts.items.properties.field.enum,undefined);assert.equal(schema.additionalProperties,false);
 // An unapproved field is never used and never echoed, and it does not discard the rest of the read.
 const read=validateExtraction({...extraction,facts:[{field:'unapproved_field',value:'PRIVATE',source:'PRIVATE',evidence:'PRIVATE',confidence:1}]});
 assert.equal(read.facts.some((f:{field:string})=>f.field==='unapproved_field'),false);assert.ok(!JSON.stringify(read).includes('PRIVATE'));
});
test('an unverified detail-view citation cannot become a measured quantity by relabeling its page',async()=>{
 const before=Object.fromEntries(variables.map(k=>[k,process.env[k]]));for(const k of variables)delete process.env[k];process.env.OPENAI_API_KEY='fixture-only';
 try{
  const result=await analyzeBatch('First-floor trim only',[{name:'plans.pdf (original page 5; detail views)',type:'application/pdf',data:Buffer.from('synthetic provider input'),pages:[{source:'plans.pdf',page:5}],detailViews:true}],{},async(_url,options)=>{
   assert.match(String(options?.body),/Internal PDF view numbers are NOT original page numbers/);
   return Response.json({status:'completed', model:'gpt-4.1-2025-04-14',output:[{content:[{type:'output_text',text:JSON.stringify({...extraction,pages:[{source:'plans.pdf',page:2,sheet:'A005',revision:'1',status:'partial',notes:['A dimension in this crop is unreadable.']}],takeoffs:[{id:'T5',description:'Trim mark T-5',building:'Alpha',floor:'First',component:'trim',quantity:124,unit:'LF',basis:'stated',evidence:'T-5: 124 LF',sources:[{source:'plans.pdf',page:2,sheet:'A005',revision:'1'}],supersedes:[],issues:[]}]})}]}]});
  });
  assert.equal(result.extraction.takeoffs?.[0].sources[0].page,2);assert.equal(result.extraction.takeoffs?.[0].quantity,null);assert.equal(result.extraction.takeoffs?.[0].basis,'uncertain');assert.equal(result.extraction.documentCoverage?.pages[0].page,5);assert.equal(result.extraction.documentCoverage?.complete,false);assert.equal(result.extraction.documentCoverage?.pages[0].status,'partial');
 }finally{for(const k of variables){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}}
});
test('provider cooldown is retained without dispatching a fallback',async()=>{
 const before=Object.fromEntries(variables.map(k=>[k,process.env[k]]));for(const k of variables)delete process.env[k];process.env.OPENAI_API_KEY='fixture-only';process.env.ANTHROPIC_API_KEY='fixture-only';
 process.env.P5_SCOPE_PROVIDER='anthropic';
 try{
  let calls=0;
  // Leave room above the 1000ms dispatch guard. This tests cooldown handling,
  // not whether fixture setup happens within the same clock millisecond.
  await assert.rejects(analyzeBatch('Synthetic trim',[],{},async()=>{calls++;return Response.json({error:{message:'PRIVATE SOURCE MUST NOT ESCAPE'}},{status:calls===1?429:400,headers:calls===1?{'retry-after':'47'}:{}});},5000),error=>error instanceof AnalysisBusyError&&error.retryAfterMs===47000&&!String(error).includes('PRIVATE'));
  assert.equal(calls,1);
 }finally{for(const k of variables){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}}
});
test('missing page reports are incomplete even when all returned pages say read',async()=>{
 const before=Object.fromEntries(variables.map(k=>[k,process.env[k]]));for(const k of variables)delete process.env[k];process.env.OPENAI_API_KEY='fixture-only';
 const logged:string[]=[];const error=console.error;console.error=(...args:unknown[])=>{logged.push(args.map(String).join(' '));};
 try{
  const pdf=await PDFDocument.create();pdf.addPage();pdf.addPage();
  let calls=0;
  const result=await analyzeBatch('',[{name:'plans.pdf',type:'application/pdf',data:Buffer.from(await pdf.save()),pages:[{source:'plans.pdf',page:1},{source:'plans.pdf',page:2}]}],{},async(_url,options)=>{
   calls++;
   const body=JSON.parse(String(options?.body));
   const manifest=JSON.parse(body.input[0].content.find((v:{type?:string;text?:string})=>v.type==='input_text'&&String(v.text).startsWith('Source filename:')).text.split('Original page manifest: ')[1]);
   const pages=manifest.length===1?[]:[{source:'plans.pdf',page:1,sheet:'',revision:'',status:'read',notes:[]}];
   return Response.json({status:'completed', model:'gpt-4.1-2025-04-14',output:[{content:[{type:'output_text',text:JSON.stringify({...extraction,pages})}]}]});
  });
  assert.equal(calls,2,'the missing page is retried once on its own');
  assert.equal(result.extraction.documentCoverage?.complete,false);assert.equal(result.extraction.documentCoverage?.expectedPages,2);assert.equal(result.extraction.documentCoverage?.pages[1].status,'unreadable');
  assert.match(result.extraction.documentCoverage?.pages[1].notes.join(' ')||'',/The reader did not return a review for this page/);
  assert.ok(logged.some(line=>line.includes('missing-page-record plans.pdf page 2')));
  assert.ok(!result.extraction.reviewNotes.join(' ').includes('No completed review record was returned'));
 }finally{console.error=error;for(const k of variables){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}}
});
test('a two-page text PDF is read from its own text when the reader returns no page records',async()=>{
 const before=Object.fromEntries(variables.map(k=>[k,process.env[k]]));for(const k of variables)delete process.env[k];process.env.OPENAI_API_KEY='fixture-only';
 try{
  const pdf=await PDFDocument.create();const font=await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage([612,792]).drawText('Page one: replace 20 feet of baseboard in the hall.',{x:72,y:700,size:12,font});
  pdf.addPage([612,792]).drawText('Page two: paint the bedroom ceiling.',{x:72,y:700,size:12,font});
  let calls=0;
  const result=await analyzeBatch('',[{name:'notes.pdf',type:'application/pdf',data:Buffer.from(await pdf.save()),pages:[{source:'notes.pdf',page:1},{source:'notes.pdf',page:2}]}],{},async(_url,options)=>{
   calls++;
   assert.doesNotMatch(String(options?.body),/Return empty pages\/takeoffs for text without page references/);
   assert.match(String(options?.body),/Do not return an empty pages list for that text/);
   return Response.json({status:'completed', model:'gpt-4.1-2025-04-14',output:[{content:[{type:'output_text',text:JSON.stringify({...extraction,pages:[]})}]}]});
  });
  assert.equal(calls,1,'text on the page is enough; the missing record is not sent to the reader again');
  assert.equal(result.extraction.documentCoverage?.complete,true);
  assert.deepEqual(result.extraction.documentCoverage?.pages.map(page=>page.status),['read','read']);
  assert.ok(result.extraction.documentCoverage?.pages.every(page=>page.notes.includes('Read from the text on this page.')));
  assert.deepEqual(result.extraction.reviewNotes,[]);
 }finally{for(const k of variables){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}}
});
test('configured OpenAI reads all four scope pages together within its token limit',async()=>{
 const before=Object.fromEntries(variables.map(k=>[k,process.env[k]]));for(const k of variables)delete process.env[k];process.env.OPENAI_API_KEY='fixture-only';
 try{
  const pdf=await PDFDocument.create();for(let i=0;i<4;i++)pdf.addPage();let calls=0;
  const result=await analyzeScope('',[{name:'scope.pdf',type:'application/pdf',data:Buffer.from(await pdf.save())}],{},async(url,options)=>{
   calls++;assert.equal(url,'https://api.openai.com/v1/responses');const body=JSON.parse(String(options?.body));assert.ok(body.max_output_tokens<=16384);
   const file=body.input[0].content.find((v:any)=>v.type==='input_file');assert.equal((await PDFDocument.load(Buffer.from(file.file_data.split(',')[1],'base64'))).getPageCount(),4);
   const manifest=JSON.parse(body.input[0].content.find((v:any)=>v.type==='input_text'&&v.text.startsWith('Source filename:')).text.split('Original page manifest: ')[1]);
   return Response.json({status:'completed', model:'gpt-4.1-2025-04-14',output:[{content:[{type:'output_text',text:JSON.stringify({...extraction,pages:manifest.map((p:any)=>({...p,sheet:'',revision:'',status:'read',notes:['Blank test sheet.']})),takeoffs:[]})}]}]});
  });assert.equal(calls,1);assert.deepEqual(result.extraction.reviewNotes,[]);assert.equal(result.extraction.documentCoverage?.complete,true);assert.equal(result.extraction.documentCoverage?.expectedPages,4);
 }finally{for(const k of variables){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}}
});
test('a provider failure keeps project input private and never substitutes Anthropic',async()=>{
 const before=Object.fromEntries(variables.map(k=>[k,process.env[k]]));for(const k of variables)delete process.env[k];process.env.OPENAI_API_KEY='fixture-only';process.env.ANTHROPIC_API_KEY='fixture-only';
 try{
  const urls:string[]=[];
  await assert.rejects(analyzeScope('Retain the selected cabinet doors',[],{cabinetBaseLf:'20'},async(url,options)=>{
   urls.push(String(url));assert.match(String(options?.body),/cabinetBaseLf/);
   return Response.json({error:{message:'PRIVATE DOCUMENT CONTENT'}},{status:503});
  }),error=>!String(error).includes('PRIVATE DOCUMENT'));
  assert.equal(urls.length,1);assert.ok(urls[0].includes('/responses'));
 }finally{for(const k of variables){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}}
});
