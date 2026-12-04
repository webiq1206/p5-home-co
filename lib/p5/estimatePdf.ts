import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {PDFDocument,PDFName,PDFString,rgb,setCharacterSpacing,type PDFFont,type PDFPage,type RGB} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type {EstimateDocument} from './estimateDocument.ts';
import {BRAND_CHARCOAL} from './brand.ts';
/**
 * The customer estimate as a US Letter PDF, in the template the owner approved on 4 December 2026
 * (the Scopes client PDF, app/lib/scopes/estimatePdf.ts), on the company letterhead: who it is for
 * and where, the whole scope of work by category and line by line with quantities, ONE price for the
 * project, then what is not included, what the estimate assumes and the next steps.
 *
 * No line, unit or category price is ever drawn here, and no cost or margin: the document model
 * carries none (customerProjection.ts) and this file prints no amount but the total.
 *
 * The letterhead (owner, 4 December 2026: "they must include our actual logo ... the same design as
 * our letterhead") is drawn on every page by openSheet(), measured from the owner's letterhead files:
 * the site's own logo top left, the contact block top right, a thin rule in the site's accent, and a
 * footer rule with the company name on the left and its family line on the right. A child site prints
 * its own logo, accent and contacts and says it is a P5 Home Co company. adminEstimate.ts and the
 * Scopes PDFs draw on the same sheet.
 */
export const ASSETS='p5-estimate';
export const hex=(h:string):RGB=>rgb(parseInt(h.slice(1,3),16)/255,parseInt(h.slice(3,5),16)/255,parseInt(h.slice(5,7),16)/255);
export const mix=(h:string,amount:number):RGB=>{const c=[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255);return rgb(...(c.map(v=>1-(1-v)*amount) as [number,number,number]));};
export const clean=(t:string)=>t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[‐-―]/g,'-');
export function wrap(text:string,font:PDFFont,size:number,width:number,firstIndent=0):string[]{
  const lines:string[]=[];let line='';let limit=width-firstIndent;
  const push=()=>{lines.push(line);line='';limit=width;};
  for(const word of clean(text).split(/\s+/).filter(Boolean)){
    const next=line?`${line} ${word}`:word;
    if(font.widthOfTextAtSize(next,size)<=limit){line=next;continue;}
    if(line)push();
    if(font.widthOfTextAtSize(word,size)<=limit){line=word;continue;}
    for(const ch of word){if(font.widthOfTextAtSize(line+ch,size)>limit)push();line+=ch;}
  }
  if(line||!lines.length)lines.push(line);return lines;
}
const W=612,H=792,M=36,RIGHT=W-M,WIDTH=W-2*M,FLOOR=66,BODY_TOP=H-118;
/** The name on the owner's letterhead, above the phone, email and site. */
export const LETTERHEAD_CONTACT='Nick Perkins, Owner';
const BAND=rgb(.95,.94,.91),RULE=rgb(.82,.8,.76),MUTED=rgb(.42,.41,.39);
type TextOpts={size?:number;bold?:boolean;color?:RGB;right?:number};
export type SheetBrand={logo:string;accent:string;ink?:string;endorsed?:boolean;name:string;domain:string;phone:string;email:string};
/** One sheet for the customer and the internal PDF, so the two cannot drift apart in look. */
export interface PdfSheet {
  pdf:PDFDocument;page:PDFPage;y:number;regular:PDFFont;bold:PDFFont;ink:RGB;muted:RGB;accent:RGB;band:RGB;
  left:number;right:number;width:number;
  /** Drawn again at the top of every new page (a table heading). */
  repeat:(()=>void)|null;
  need(height:number):boolean;
  text(value:string,x:number,opts?:TextOpts):void;
  para(value:string,x:number,width:number,opts?:TextOpts&{gap?:number}):void;
  rule(color?:RGB):void;
  shade(height:number,color?:RGB):void;
  heading(value:string):void;
  list(items:string[],opts?:{color?:RGB;size?:number}):void;
  link(x:number,y:number,w:number,h:number,uri:string):void;
  /** Under the letterhead on the first page: what the document is, then the two columns of facts. */
  header(label:string,left:[string,string[]][],right:[string,string[]][],labelColor?:RGB):void;
  /** `note` sits in the middle of the footer of every page, before the page number. */
  bytes(note:string):Promise<Buffer>;
}
export async function openSheet(brand:SheetBrand):Promise<PdfSheet>{
  const pdf=await PDFDocument.create();pdf.registerFontkit(fontkit);
  const asset=(p:string)=>readFile(path.join(process.cwd(),'public',p));
  // Missing brand artwork or fonts fail generation (the delivery stays queued for retry); never a
  // placeholder or another brand's logo.
  const regular=await pdf.embedFont(await asset(`${ASSETS}/estimate-sans-regular.ttf`),{subset:true});
  const bold=await pdf.embedFont(await asset(`${ASSETS}/estimate-sans-bold.ttf`),{subset:true});
  const logoBytes=await asset(brand.logo.replace(/^\//,''));
  const logo=/\.jpe?g$/i.test(brand.logo)?await pdf.embedJpg(logoBytes):await pdf.embedPng(logoBytes);
  const s:PdfSheet={pdf,page:undefined as unknown as PDFPage,y:0,regular,bold,ink:hex(brand.ink||BRAND_CHARCOAL),muted:MUTED,accent:hex(brand.accent),band:BAND,
    left:M,right:RIGHT,width:WIDTH,repeat:null,
    need(height){if(s.y-height>=FLOOR)return false;addPage();s.repeat?.();return true;},
    text(value,x,o={}){const size=o.size??9.5,font=o.bold?bold:regular,t=clean(value);
      s.page.drawText(t,{x:o.right!==undefined?o.right-font.widthOfTextAtSize(t,size):x,y:s.y,size,font,color:o.color??s.ink});},
    para(value,x,width,o={}){const size=o.size??9.5,lead=size*1.38;
      for(const line of wrap(value,o.bold?bold:regular,size,width)){s.need(lead);s.text(line,x,o);s.y-=lead;}s.y-=o.gap??0;},
    rule(color=RULE){s.page.drawLine({start:{x:M,y:s.y},end:{x:RIGHT,y:s.y},thickness:.6,color});},
    shade(height,color=BAND){s.page.drawRectangle({x:M,y:s.y-height+13,width:WIDTH,height,color});},
    heading(value){s.need(90);s.y-=8;s.text(value.toUpperCase(),M,{size:8.5,bold:true,color:MUTED});s.y-=6;s.rule();s.y-=14;},
    list(items,o={}){const size=o.size??9.5;for(const item of items.filter(i=>clean(i).trim())){
      wrap(item,regular,size,WIDTH-12).forEach((line,i)=>{s.need(13);if(i===0)s.text('-',M,{size,color:o.color});s.text(line,M+12,{size,color:o.color});s.y-=13;});}},
    link(x,yy,w,h,uri){
      const annot=pdf.context.obj({Type:'Annot',Subtype:'Link',Rect:[x,yy,x+w,yy+h],Border:[0,0,0],A:{Type:'Action',S:'URI',URI:PDFString.of(uri)}});
      const ref=pdf.context.register(annot);const annots=s.page.node.lookup(PDFName.of('Annots'));
      if(annots&&'push' in (annots as object))(annots as unknown as {push:(r:unknown)=>void}).push(ref);else s.page.node.set(PDFName.of('Annots'),pdf.context.obj([ref]));
    },
    header(label,left,right,labelColor=s.ink){
      s.text(label,M,{size:13,bold:true,color:labelColor});s.y-=24;
      const start=s.y;
      const column=(rows:[string,string[]][],cx:number,cw:number)=>{s.y=start;
        for(const [k,values] of rows){const shown=values.filter(v=>clean(v).trim());if(!shown.length)continue;
          s.text(k.toUpperCase(),cx,{size:7.5,bold:true,color:MUTED});s.y-=12;shown.forEach(v=>s.para(v,cx,cw,{size:10}));s.y-=5;}
        return s.y;};
      const a=column(left,M,250),b=column(right,M+290,WIDTH-290);
      s.y=Math.min(a,b)-4;s.rule();s.y-=18;
    },
    async bytes(note){
      const pages=pdf.getPages();
      // The letterhead footer: the accent rule, the company name spaced out on the left, its family line on the right.
      const name=clean(brand.name).replace(/[.,]/g,'').toUpperCase(),family=brand.endorsed?'A P5 HOME CO COMPANY':'THE HOME COMPANY';
      pages.forEach((p,i)=>{
        p.drawLine({start:{x:M,y:46},end:{x:RIGHT,y:46},thickness:.75,color:s.accent});
        p.pushOperators(setCharacterSpacing(1.6));p.drawText(name,{x:M,y:31,size:7.5,font:regular,color:MUTED});p.pushOperators(setCharacterSpacing(0));
        p.drawText(family,{x:RIGHT-regular.widthOfTextAtSize(family,7.5),y:31,size:7.5,font:regular,color:MUTED});
        const mid=clean(`${note}  |  Page ${i+1} of ${pages.length}`);
        p.drawText(mid,{x:(W-regular.widthOfTextAtSize(mid,7))/2,y:31,size:7,font:regular,color:MUTED});
      });
      return Buffer.from(await pdf.save());
    },
  };
  /** Every page is the letterhead: logo, contacts and the accent rule, exactly where the owner's file has them. */
  const addPage=()=>{
    const page=pdf.addPage([W,H]);s.page=page;
    const scale=Math.min(300/logo.width,36/logo.height),lh=logo.height*scale;
    page.drawImage(logo,{x:M+2,y:H-42-lh,width:logo.width*scale,height:lh});
    const contacts:[string,string][]=[[LETTERHEAD_CONTACT,''],[brand.phone,`tel:${brand.phone.replace(/[^0-9+]/g,'')}`],[brand.email,`mailto:${brand.email}`],[brand.domain,`https://${brand.domain}`]];
    const cx=RIGHT-Math.max(...contacts.map(([v])=>regular.widthOfTextAtSize(clean(v),8.5)));
    contacts.forEach(([value,uri],i)=>{s.y=H-39-i*12;s.text(value,cx,{size:8.5});if(uri)s.link(cx,s.y-2,regular.widthOfTextAtSize(clean(value),8.5),11,uri);});
    page.drawLine({start:{x:M,y:H-95},end:{x:RIGHT,y:H-95},thickness:.75,color:s.accent});
    s.y=BODY_TOP;
  };
  addPage();
  return s;
}
export async function renderEstimatePdf(doc:EstimateDocument):Promise<Buffer>{
  const s=await openSheet(doc.brand);
  const {left:L,right:R,width:WD}=s;
  s.header('Preliminary online estimate',
    [['Prepared for',[doc.customer.name,doc.customer.email,doc.customer.phone]],['Job site',doc.location.length?doc.location:['To be confirmed']]],
    [['Project',[doc.title,doc.projectName]],['Date',[doc.issuedLabel]],['Estimate',[doc.reference]]]);

  // Finish level or repair standard, before any price.
  s.heading(doc.finish.heading);
  s.para(doc.finish.name,L,WD,{size:10,bold:true});s.para(doc.finish.detail,L,WD,{size:9.5,color:s.muted});s.para(doc.finish.basis,L,WD,{size:8.5,color:s.muted,gap:6});

  // The whole scope, category by category and line by line. Quantities, never an amount.
  s.heading('Scope of work');
  const inner=WD-16,textW=inner-96;
  for(const c of doc.categories){
    const title=wrap(c.title,s.bold,10,inner);
    s.need(34+title.length*13);s.shade(20+(title.length-1)*13);
    title.forEach(line=>{s.text(line,L+8,{size:10,bold:true});s.y-=13;});s.y-=11;
    const items=c.items?.length?c.items:c.work.map(w=>({task:w,where:'',details:[] as {text:string;qty:string}[],added:false}));
    for(const it of items){
      const name=wrap(`${it.task}${it.added?' (included to complete the work)':''}`,s.bold,9.5,textW);
      // A task with one quantity and nothing else to say carries it on its own line, as the template does.
      const own=it.details.length===1&&!it.details[0].text?it.details[0].qty:'';
      s.need(13*name.length+(it.where?12:0)+4);
      name.forEach((line,i)=>{s.text(line,L+8,{bold:true});if(i===0&&own)s.text(own,0,{color:s.muted,right:R-8});s.y-=13;});
      if(it.where)s.para(it.where,L+8,textW,{size:8.5,color:s.muted});
      for(const d of own?[]:it.details){
        if(!d.text&&!d.qty)continue;
        const lines=wrap(d.text||' ',s.regular,9,textW);
        lines.forEach((line,i)=>{s.need(12.5);s.text(line,L+8,{size:9,color:s.muted});if(i===0&&d.qty)s.text(d.qty,0,{size:9,color:s.muted,right:R-8});s.y-=12.5;});
      }
      s.y-=6;
    }
    for(const a of c.allowances)s.para(`Allowance included: ${a}`,L+8,inner,{size:9,color:s.muted,gap:6});
    s.y-=4;
  }

  // One price for the whole project. Nothing above this line carries a figure.
  {const amount=doc.total?.amount||'Pricing pending review';
   s.need(74);s.y-=6;s.rule(s.ink);s.y-=26;
   s.text(doc.total?.label||'Estimate status',L,{size:12,bold:true});s.text(amount,0,{size:amount.length>18?13.5:16,bold:true,right:R});s.y-=16;
   if(doc.total){s.text(doc.priceKind==='range'?'One range for all of the work listed above.':'One price for all of the work listed above.',L,{size:8.5,color:s.muted});s.y-=14;}
   if(doc.subtotal){s.text('Included categories subtotal',L,{size:9,color:s.muted});s.text(doc.subtotal,0,{size:9,color:s.muted,right:R});s.y-=14;}
   if(doc.partialNote)s.para(doc.partialNote,L,WD,{size:9,bold:true,gap:2});
   for(const n of doc.totalNotes)s.para(n,L,WD,{size:8.5,color:s.muted,gap:1});
   s.y-=10;}

  s.heading('Not included');
  if(doc.exclusions.length){s.para(doc.exclusionsNote,L,WD,{size:8.5,color:s.muted,gap:3});s.list(doc.exclusions);}
  else s.para(doc.exclusionsNote,L,WD,{size:9.5,color:s.muted});
  s.y-=6;
  if(doc.assumptionRows.length){
    s.heading('What this estimate assumes');
    for(const [label,values] of doc.assumptionRows){s.need(30);s.text(label,L,{bold:true});s.y-=14;s.list(values);s.y-=6;}
  }
  s.heading('Next steps');
  doc.nextSteps.forEach(([title,body],i)=>{s.need(40);s.text(`${i+1}.`,L,{bold:true});s.text(title,L+16,{bold:true});s.y-=13;s.para(body,L+16,WD-16,{gap:6});});

  // How to reach a person, then what this document is and is not.
  {s.need(96);s.y-=6;s.shade(44);s.y-=6;
   const t=doc.review.label;s.text(t,L+10,{size:11,bold:true});s.link(L+10,s.y-3,s.bold.widthOfTextAtSize(clean(t),11),14,doc.review.mailto);s.y-=15;
   const e=doc.review.email,p=doc.review.phone,sep='   |   ';
   s.text(e+sep+p,L+10,{size:9.5,color:s.muted});
   s.link(L+10,s.y-3,s.regular.widthOfTextAtSize(e,9.5),13,doc.review.mailto);s.link(L+10+s.regular.widthOfTextAtSize(e+sep,9.5),s.y-3,s.regular.widthOfTextAtSize(p,9.5),13,doc.review.tel);
   s.y-=30;}
  s.para(doc.notice.lead,L,WD,{size:9,bold:true});s.para(doc.notice.text,L,WD,{size:9,color:s.muted});
  if(doc.legalLine||doc.brand.endorsed){s.y-=4;s.para([doc.brand.endorsed?`${doc.brand.name}: A P5 Home Co brand.`:'',doc.legalLine].filter(Boolean).join(' '),L,WD,{size:8,color:s.muted});}

  const pdf=s.pdf;
  pdf.setTitle(`${doc.brand.name} preliminary online estimate ${doc.reference}`);pdf.setAuthor(doc.brand.name);
  pdf.setSubject('Preliminary estimate, not a contract');pdf.setKeywords([doc.templateVersion,doc.service]);
  if(doc.issuedAt&&Number.isFinite(Date.parse(doc.issuedAt))){pdf.setCreationDate(new Date(doc.issuedAt));pdf.setModificationDate(new Date(doc.issuedAt));}
  return s.bytes(`Estimate ${doc.reference}`);
}
