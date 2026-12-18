// Shared client behavior for the six approved P5 planning layouts.
// Mount only on the owning page. No prices, leads or customer uploads are processed here.
(() => {
 // Shared conceptual room layouts, drawn in feet.
function floorplan(width,depth,separate,isCottage){
 const studio=width===20, two=width===40&&isCottage, k=width/30,h=depth/20;
 const div=studio?12:two?width-11:width*.62;
 const things=[],labels=[];
 const add=(x,y,w,d,z,H,color)=>things.push({x,y,w,d,z,H,color});
 const wall=(x,y,w,d)=>add(x,y,w,d,0,8.6,'#f6f1e9');
 const wood='#b9916c',white='#fffcf4',oak='#cfb897',sage='#869284',dark='#4f584f';
 const bed=(x,y,w,d)=>{
  add(x,y,w,d,0,1.1,wood);add(x,y,w,d,1.1,.75,white);add(x,y+d*.3,w,d*.7,1.85,.16,'#9aaba7');
  for(let j=0;j<2;j++)add(x+.1+j*w*.5,y+.18,w*.5-.22,d*.21,1.85,.25,'#e4dbcb');
  add(x,y-.2,w,.24,0,2.9,wood);
 };
 const seat=(x,y,w,d)=>{
  add(x,y,w,d,0,1.25,sage);add(x,y+d-.45,w,.45,1.25,1.6,sage);
  for(let j=0;j<3;j++)add(x+.06+j*w/3,y+.01,w/3-.1,d-.5,1.25,.36,'#abb2a1');
  for(let l of [0,w-.35])add(x+l,y,.35,d,1.3,1,sage)
 };
 const bathX=studio?12:div,bathWidth=width-bathX,bathY=studio?0:depth*.6,bathH=depth*.4;
 wall(0,0,width,.32);wall(0,0,.32,depth);wall(width-.32,0,.32,depth);
 wall(0,depth-.32,3,.32);wall(6.4,depth-.32,width-6.4,.32);
 wall(div,0,.32,studio?5:depth*.36);
 if(!studio){wall(div,depth*.6,.32,depth*.4-3.4);wall(div,depth*.6,width-div,.32)}
 else wall(div,bathH,width-div,.32);
 add(width-3.6,bathY+.42,3.1,3.2,0,.4,'#c6d2ce');add(width-3.6,bathY+.43,.12,3.2,.4,5.7,'#a7bcc0');
 add(bathX+.7,bathY+.4,3,1.65,0,2.8,wood);add(bathX+.63,bathY+.4,3.15,1.7,2.8,.19,white);
 add(bathX+1.4,bathY+.65,1.6,1,.0,3.01,'#d4cdc2');
 add(width-2.7,bathY+bathH-2.5,2.1,1.45,.0,1.42,white);
 labels.push([bathX+bathWidth*.47,bathY+bathH*.6,'Bath']);
 const run=Math.min(div-1,11);
 for(let j=0;j<5;j++){add(.5+j*run/5,.4,run/5-.05,2,0,2.85,wood);add(.5+j*run/5,.4,run/5-.05,1.25,4.5,2.8,oak)}
 add(.4,.4,run+.18,2.15,2.85,.18,white);add(1,.9,2.25,1.3,3.04,.05,dark);add(run-3,1,1.8,1.15,3.04,.04,'#95a6ac');
 if(!studio){add(4*k,5.65*h,6,2.6,0,2.95,sage);add(4*k-.17,5.65*h-.12,6.34,2.9,2.95,.14,white)}
 if(separate){wall(0,9*h,5*k,.32);wall(5*k+3.75,9*h,div-5*k-3.75,.32)}
 labels.push([studio?5.8:7*k,4.1*h,'Kitchen']);
 if(studio)bed(12.5,11,5.6,7.3);
 else bed(div+2.25,1.2,Math.min(width-div-3.5,6.6),7.25);
 labels.push(studio?[15.6,9.65,'Sleep']:[div+(width-div)*.5,depth*.49,'Bedroom']);
 if(two){wall(18,0,.32,9);wall(18,9,7,.32);bed(19,1,5.6,6.8);labels.push([26.8,4.65,'Bed 2'])}
 const base=studio?3:5*k;
 add(base-1,depth-8.55,8.45,7,.01,.06,'#dfd8ca');seat(base,depth-4.7,6.4,2.55);
 add(base+1,depth-7.35,4,1.9,0,1.35,wood);
 labels.push([base+3.1,depth-9.75,'Living']);
 if(!studio){
 const dx=div-5.6,dy=depth-7;
 add(dx,dy,3.5,3,.0,2.5,oak);
 for(let j of [0,1])for(let l of [-1.3,3.3])add(dx+.2+j*1.82,dy+l,1.36,1,0,1.6,dark);
 }
 const rect=(x,y,w,d,f,st,sw=1)=>`<rect x="${x}" y="${y}" width="${w}" height="${d}" fill="${f}" stroke="${st}" stroke-width="${sw}"/>`;
 const F=Math.min(640/width,374/depth), W=width*F,D=depth*F;
 let svg=`<svg viewBox="0 0 760 486" role="img" aria-label="${width} by ${depth} foot concept floor plan"><g transform="translate(${(760-W)/2} ${(486-D)/2})">${rect(0,0,W,D,'#fffdf9','#675e4f')}`;
 for(let n=0;n<width;n+=.8)svg+=rect(n*F,1,.4,D-2,'#ece5d8','none');
 for(let t of things.filter(m=>m.z<4.5))svg+=rect(t.x*F,t.y*F,t.w*F,t.d*F,t.H>8?'#433e34':t.color,'#4a43394d');
 for(let [x,y,w] of [[1.4,0,5.2],[width-7.5,0,4.8],[7.8,depth-.32,3]]){
  svg+=rect(x*F,y*F,w*F,.32*F,'white','#433e34');svg+=rect(x*F,(y+.15)*F,w*F,.03*F,'#433e34','none');
 }
 for(let [x,y,t] of labels)svg+=`<text x="${x*F}" y="${y*F+7}" style="font:650 ${width>35?18:21}px Manrope,sans-serif;paint-order:stroke;stroke:#fffdf8;stroke-width:5" text-anchor="middle">${t}</text>`;
 svg+=`<path d="M0 -10v-18m0 9H${W}m0 -9v18M-10 0h-18m9 0V${D}m-9 0h18M${3*F} ${D}v-${3.4*F}a${3.4*F} ${3.4*F} 0 0 1 ${3.4*F} ${3.4*F}" fill="none" stroke="#837864" stroke-width="1.6"/><text x="${W/2}" y="-30" text-anchor="middle">${width} ft</text><text transform="translate(-28 ${D/2}) rotate(-90)" text-anchor="middle">${depth} ft</text></g></svg>`;
 return {svg,things,width,depth,div,studio}
}

 const host=document.currentScript?.parentElement;
 if(!host||!host.isConnected||host.dataset.active)return;
 const one=(s,scope=host)=>scope.querySelector(s), all=(s,scope=host)=>Array.from(scope.querySelectorAll(s));
 const {slides,images,picks,teams,company,email,brand,estimator,quote,guides}=JSON.parse(one('[data-study-model]').textContent);
 const view=one('#viewer'),reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const disposals=[];
 const bind=(obj,name,fn)=>{obj.addEventListener(name,fn);disposals.push(()=>obj.removeEventListener(name,fn))};
 function watch(observer){disposals.push(()=>observer.disconnect());return observer}
 host.addEventListener('p5:detach',()=>{for(const fn of disposals)fn();delete host.dataset.active},{once:true});
 const storageKey='p5-project-comparison:'+brand;
function storeValue(value){try{sessionStorage.setItem(storageKey,JSON.stringify(value))}catch{}}
function recover(){try{return JSON.parse(sessionStorage.getItem(storageKey))}catch{return null}}
const initial=recover();
function openPanel(id){
 const box=one('#'+id);box.showModal();box.scrollTop=0;
}
for(const box of all('dialog')){
 box.addEventListener('click',e=>{
  if(e.target===box){const r=box.getBoundingClientRect();if(e.clientX<r.left||e.clientY<r.top||e.clientX>r.right||e.clientY>r.bottom)box.close()}
 });
 for(const a of all('a[href^="#"]',box))a.onclick=()=>box.close();
}

 for(const el of all('[data-close]'))el.onclick=()=>el.closest('dialog').close();
 function showPhoto(n){
  viewPage=(n+images.length)%images.length;
  const [name,title,alt,note]=images[viewPage];
  one('h3',view).textContent=title;one('p',view).textContent=note;
  const img=one('img',view);img.src='/p5-studio/assets/'+name+'.webp';img.alt=alt;
  const index=(viewPage+images.length-slides.length)%images.length;
  one('[data-no]',view).textContent=String(index+1).padStart(2,'0');
  one('.meter i',view).style.transform='translateX('+100*index+'%)';
  bookmark();if(!view.open)openPanel('viewer');
 }
 let viewPage=0;
 all('[data-photo]').forEach(el=>el.onclick=()=>showPhoto(+el.dataset.photo));
 all('[data-move]',view).forEach(btn=>btn.onclick=()=>showPhoto(viewPage+(+btn.dataset.move)));
 view.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();showPhoto(viewPage+(e.key==='ArrowLeft'?-1:1))}};
 const zone=one('.view-img'),move=d=>showPhoto(viewPage+d);
 let start;
 zone.addEventListener('touchstart',e=>{start=e.touches.length===1?e.touches[0]:null},{passive:true});
 zone.addEventListener('touchcancel',()=>{start=null},{passive:true});
 zone.addEventListener('touchend',e=>{if(!start)return;const t=e.changedTouches[0],dx=start.clientX-t.clientX,dy=start.clientY-t.clientY;if(Math.abs(dx)>50&&Math.abs(dx)>Math.abs(dy)*1.5)move(Math.sign(dx));start=null},{passive:true});if(picks.length&&one('.sample')){
 function choose(j){
  const option=picks[j];if(!option)return;
  for(const b of all('[data-pick]'))b.setAttribute('aria-pressed',String(+b.dataset.pick===j));
  const pic=one('.sample img');pic.src='/p5-studio/assets/'+option.at(-2)+'.webp';pic.alt=option.at(-1);
  one('.selection h3').textContent=brand?option[1]:teams[j][0];
  one('.selection p').textContent=option[brand?2:1];
  if(!brand){one('.choice').href=teams[j][1];one('.choice').textContent='Explore '+teams[j][2]}
  storeValue(j);
 }
 for(const b of all('[data-pick]'))b.onclick=()=>choose(+b.dataset.pick);
 if(Number.isInteger(initial))choose(initial);
}
if(brand===2){
 const slider=one('.compare input');
 if(Number.isFinite(initial))slider.value=initial;
 function update(){
  one('.compare').style.setProperty('--fraction',slider.value+'%');
  slider.setAttribute('aria-valuetext',slider.dataset.own==='1'?slider.value+'% before, '+(100-slider.value)+'% after':slider.value+'% oak cabinetry, '+(100-slider.value)+'% white shaker');
  one('.stamp:not(.end)').hidden=slider.value<(slider.clientWidth<450?43:23);
  one('.stamp.end').hidden=slider.value>(slider.clientWidth<450?57:77);
  storeValue(+slider.value);
 }
 slider.oninput=update;update();
}

const key='p5-local-plan-v1:'+brand;
let plan={Size:1,Compare:1,fav:[]},summary=[],model;
try{Object.assign(plan,JSON.parse(sessionStorage.getItem(key))||{})}catch{}
if(!Array.isArray(plan.fav))plan.fav=[];
if(brand===2&&new URLSearchParams(location.search).get('room')==='bathroom')plan.space=1;
plan.fav=plan.fav.filter(i=>Number.isInteger(i)&&images[i]);
const save=()=>{try{sessionStorage.setItem(key,JSON.stringify(plan))}catch{}};
const money=n=>n.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
const field=id=>one('#'+id), value=id=>field(id)?.value, choice=id=>field(id).selectedOptions[0].textContent;
function bookmark(){
 const b=one('#bookmark');if(!b)return;
 b.textContent=plan.fav.includes(viewPage)?'Saved to plan ✓':'Save to plan';
 b.setAttribute('aria-pressed',String(plan.fav.includes(viewPage)));
}
one('#bookmark').onclick=()=>{
 plan.fav=plan.fav.includes(viewPage)?plan.fav.filter(j=>j!==viewPage):[...plan.fav,viewPage];bookmark();renderPlan();
};
function set(name,j){plan[name]=j;for(let b of all('[data-set="'+name+'"]'))b.setAttribute('aria-pressed',String(+b.dataset.n===j))}
function still(id,pic,alt){
 const node=field(id).querySelector('img'),src='/p5-studio/assets/'+pic+'.webp';
 if(node.getAttribute('src')!==src){node.src=src;node.alt=alt;if(!reduced.matches)node.animate([{opacity:.45,transform:'scale(1.025)'},{opacity:1,transform:'scale(1)'}],{duration:360})}
}
function custom(){
 const dims={1600:[40,40],2000:[50,40],2400:[60,40],3000:[60,50],3600:[60,60]};
 const [w,d]=dims[value('sqft')];
 const style=plan.Style||0;
 const [pic,alt]=[['stone','Stone exterior with a timber entry'],['ranch','Low gables and an inviting front porch'],['rise','Hillside house tucked against the slope']][style];
 still('style-picture',pic,alt);
 field('style-picture').hidden=!!plan.View;field('new-plan').hidden=!plan.View;
 field('new-plan').innerHTML=floorplan(w,d,value('layout')==='closed',false).svg;
 field('plan-note').textContent=plan.View?'Concept zoning study · '+w+' × '+d+' ft. Room proportions are illustrative. Add garage space in the estimator.':'Exterior inspiration. Switch to the floor plan to compare room arrangements.';
 summary.push('Architectural direction · '+['Stone','Ranch','Hillside'][style],'Concept · '+choice('layout'));
 summary.push(choice('sqft'))
}
function renovation(){
 const kind=plan.space||0;
 const idx=[1,3,5,6][kind];
 const titles=['kitchen','bathroom','whole home','addition'];
 const action=field('room-estimate');action.dataset.start=['kitchen-remodel','bathroom-remodel','whole-home','addition'][kind];
 action.textContent='Estimate '+['this kitchen','this bathroom','a whole-home remodel','this addition'][kind];
 const tip=['Measure the paths around the island, then compare keeping the layout with moving appliances.','Note the tub and door swing, then compare a refresh with a full remodel.','Start with the living area and choose a finish level for the entire home.','Select the type of addition, its size and the plans you already have.'][kind];
 const details=[
  ['vanity','Wall-mounted mirrors over a paired vanity','List what belongs in each drawer before choosing a vanity. Mark where the door swings in relation to the bath.'],
  ['soaking','Soaking tub beside a window','Consider where to hang a towel within reach of the tub and how two people would share the vanity.'],
  ['great-room','An open living room with tall windows and a fireplace','Walk the route from the entry to the living spaces. Mark the walls that block daylight or interrupt the path.'],
  ['addition','Room addition with glazed garden doors','Compare how an addition changes the light, views and outdoor access for rooms that share the new wall.']
 ];
 const own=one('.compare input').dataset.own==='1';
 one('.comparison-options').hidden=!!kind&&!own;
 one('.room-concept').hidden=!kind||own;
 if(kind){const [pic,alt,hint]=details[idx-3];still('renovation-image',pic,alt);field('room-note').textContent=hint}
 for(const btn of all('[data-space]'))btn.setAttribute('aria-pressed',String(+btn.dataset.space===kind));
 field('reno-tip').textContent=tip;summary.push('Design study · '+titles[kind]);
}
function material(){
 const f=plan.Finish||0;
 const [title,col,blend,opacity]=[['Natural oak','#d4bfa7','multiply',0],['Garden sage','#889685','multiply',.95],['Dark walnut','#986747','multiply',.96],['Midnight ink','#35414f','multiply',.97],['Warm linen','#fff9ed','screen',.69]][f];
 const metal=['#201e1d','#b5924f','#bbbdbd'][+value('metal')],thick=[0,3,6][+value('door')];
 const root=one('.workbench .viz');root.style.setProperty('--tone',f===0?col:['','#74816d','#795039','#30383b','#eee7db'][f]);root.style.setProperty('--metal',metal);root.style.setProperty('--bevel',thick*1.6+'px');
 const stain=one('.stain');Object.assign(stain.style,{fill:col,mixBlendMode:blend,opacity});
 let markup='';
 [187,341.5,495.5].forEach((x,c)=>[299,329.5,366.8].forEach((y,r)=>{
  const w=c===2?160:154,h=[30,37,48.5][r],cx=[261,417,577][c],cy=[315,350,390][r];
  if(thick)markup+=`<rect x="${x+thick}" y="${y+thick}" width="${w-2*thick}" height="${h-2*thick}" fill="#4736260c" stroke="#2b1b1380" stroke-width=".8"/><path fill="none" stroke="#ffffff66" d="M${x+thick} ${y+h-thick+1}h${w-2*thick+1}v-${h-2*thick}"/>`;
  for(let paint of [metal,'url(#metal-gradient)'])markup+=`<rect x="${cx-21}" y="${cy-1.45}" width="42" height="2.9" rx=".65" fill="${paint}"/>`;
 }));
 field('panels').innerHTML=markup;field('palette').textContent=title;
 const desc=choice('door')+' · '+choice('metal')+' pulls';
 field('profile').textContent=desc;summary.push('Design study · '+title+' · '+desc);
}
function cottage(){
 const n=plan.Size;
 model=floorplan([20,30,40][n],20,false,true);
 field('cottage-plan').innerHTML=model.svg;
 const note=['Studio · 20 × 20 ft','One bedroom · 30 × 20 ft','Two bedrooms · 40 × 20 ft'][n];
 field('plan-note').textContent=note;summary.push([400,600,800][n]+' sq ft ADU · '+note);
 field('size-explain').textContent=n===1?'The detached cottage estimate covers about 600 sq ft. Compare an attached suite or a garage conversion, too.':'This footprint needs a custom estimate. The standard detached cottage budget covers 600 sq ft.';
 field('size-estimate').textContent=n===1?'Estimate this cottage':'Request a custom '+[400,600,800][n]+' sq ft quote';

}
function calculate(){
 const ids=['capital','rent','expenses','occupied'],[cost,rent,exp,months]=ids.map(k=>+value(k));
 let result='Enter your cost, rent, expenses and occupancy to compare scenarios.';
 if(ids.every(k=>value(k)!==''&&field(k).validity.valid)&&cost>0){
  const net=rent*months-exp*12;
  result=money(net)+' per year before financing and taxes. '+(net>0?(cost/net).toFixed(1)+' years to recover the project cost at this rate.':'No positive payback at these inputs.');
  summary.push('Rental scenario · '+money(cost)+' cost · '+money(rent)+' rent · '+money(exp)+' expenses per month · '+months+' months occupied',result);
 }
 field('yield').textContent=result;
}
const houseServices=JSON.parse(host.dataset.house||'[]');
function recommend(n){
 const service=houseServices[n];
 const link=field('team-link');
 link.hidden=!service;
 if(service)link.href=teams[n][1];
 one('#recommendation .line-label').hidden=!service;
 field('match').textContent=service?teams[n][0]:'Not sure which to pick?';
 field('why').textContent=service?.hint||'Tell us what you need. We’ll find the right team.';
 field('room-select').value=service?n:-1;
 for(const b of all('[data-room],[data-pin]'))b.setAttribute('aria-pressed',String(+(b.dataset.room??b.dataset.pin)===n));
 if(service)summary.push(service.label,teams[n][0]);
}
const repairs = ['Sticking door','Shelf installation','Faucet replacement','Small drywall patch'];
function trades(){
 const main=plan.room, other=Number(value('second-trade')||-1);
 const ids=Number.isInteger(main)&&houseServices[main]?[main]:[];
 if(ids.length&&houseServices[other]&&other!==main)ids.push(other);
 const lead=[0,4,1,2,3].find(id=>ids.includes(id));
 return {ids,lead};
}
function optionIndex(id){return Number(value(id))||0}
function transferOptions(project){
 if(brand===1&&project==='custom-home')return [Number(value('sqft')),plan.Style||0,Number(value('layout')==='closed'),optionIndex('lot-status')];
 if(brand===2&&project==='kitchen-remodel'&&optionIndex('kitchen-scope'))return [optionIndex('kitchen-scope')];
 if(brand===3&&project==='kitchen-cabinets')return [plan.Finish||0,optionIndex('door'),optionIndex('metal'),optionIndex('run-size')];
 if(brand===4&&project==='handyman'){
  const values=repairs.map((_,i)=>optionIndex('job-'+i));
  if(values.some(Boolean))return values;
 }
 return null;
}
function addDetails(){
 if(brand===0){
  const {ids,lead}=trades();
  const other=field('second-trade');
  if(ids.length<2){other.value='-1';plan['second-trade']='-1'}
  for(const opt of other.options)opt.disabled=opt.value===String(ids[0]);
  const multi=ids.length===2;
  optionsPanel.hidden=!ids.length;
  if(!ids.length)optionsPanel.open=false;
  other.options[0].textContent=multi?'Remove additional project':'Choose another project';
  // Only public service identifiers travel in the URL. A note stays in this tab.
  const url=new URL('/quote',location.origin);
  url.searchParams.set('service',houseServices[ids[0]]?.id||'unsure');
  if(multi)url.searchParams.set('also',houseServices[ids[1]].id);
  url.hash='request-form';
  field('go').href=url.href;
  field('go').textContent=multi?'Continue with both':ids.length?'Continue to quote':'Start my quote';
  field('combined-scope').textContent='';
  if(multi){
   const work=ids.map(id=>houseServices[id].label).join(' + ');
   field('match').textContent=teams[lead][0];
   field('team-link').href=teams[lead][1];
   field('why').textContent='One request covers both projects.';
   field('combined-scope').textContent=work;
   summary.length=0;
   summary.push(work,teams[lead][0]);
  }
 }else if(brand===1&&optionIndex('lot-status'))summary.push(choice('lot-status'));
 else if(brand===2&&!(plan.space||0)&&optionIndex('kitchen-scope'))summary.push(choice('kitchen-scope'));
 else if(brand===3&&optionIndex('run-size'))summary.push('Base cabinets · '+choice('run-size'));
 else if(brand===4){
  repairs.forEach((title,i)=>{const n=optionIndex('job-'+i);if(n)summary.push(title+' × '+n)});
  if(!transferOptions('handyman'))summary.push('Choose jobs in the repair list or describe your repairs in the quote form.');
 }
 if(brand===2)field('scope-options').hidden=!!plan.space;
}
function refreshPhotos(){
 if(brand!==4)return;
 const preview=field('plan-photos')||document.createElement('div'),files=all('#previews button');
 preview.id='plan-photos';one('.plan-data').append(preview);
 preview.replaceChildren();
 if(!files.length)return;
 const tip=document.createElement('p');
 tip.textContent='Preview only. Tap to remove. Attach photos separately in the request form.';
 preview.append(tip);
 const list=document.createElement('div');list.className='tray';preview.append(list);
 for(const item of files){
  const btn=document.createElement('button');btn.type='button';btn.setAttribute('aria-label',item.getAttribute('aria-label'));
  btn.append(one('img',item).cloneNode());
  btn.onclick=()=>{item.click();refreshPhotos();(one('button',list.parentNode||preview)||one('#brief [data-download]')).focus()};
  list.append(btn);
 }
}
function openQuoteRequest(){
 if(brand===0){
  const url=new URL(field('go').href);
  if(plan.idea)try{
   const project=houseServices[trades().ids[0]]?.project||'Something else, or I am not sure';
   sessionStorage.setItem('p5:quote-plan',JSON.stringify({at:Date.now(),path:url.pathname,project,summary:plan.idea}));
   url.hash='review-plan';
  }catch{}
  location.assign(url.href);return;
 }
 const parts=summary;
 const details=parts.join('\n');
 if(brand===5){
  const url=new URL('/quote/adu',location.origin);
  if(details)try{
   sessionStorage.setItem('p5:quote-plan',JSON.stringify({at:Date.now(),path:url.pathname,project:'Accessory dwelling unit (ADU)',summary:details}));
   url.hash='review-plan';
  }catch{}
  location.assign(url.href);return;
 }
 const textarea=document.querySelector('form textarea[name="message"],form textarea#home-quote-project');
 if(!textarea){location.assign(quote);return}
 const previous=textarea.value.trim();
 const last=textarea.dataset.plannerNote;
 const manual=last&&previous.endsWith(last)?previous.slice(0,-last.length).trim():previous;
 const next=[manual,details].filter(Boolean).join('\n\n');
 const limit=textarea.maxLength>0?textarea.maxLength:1000;
 const existing=document.getElementById('planner-length-note');
 if(existing)existing.remove();
 if(details&&!manual.includes(details)){
  let insert=details;
  if(next.length>limit){
   // Keep the original in the planner and any text typed directly in the form.
   // Put the selected work before the free text if only part of the plan fits.
   const room=limit-manual.length-(manual?2:0);
   const ordered=plan.idea?[...parts.slice(1),parts[0]].join('\n'):details;
   insert=room>=Math.min(ordered.length,180)?ordered.slice(0,room-1).replace(/[\uD800-\uDBFF]$/,'').trimEnd()+'…':'';
   const warning=document.createElement('p');
   warning.id='planner-length-note';
   warning.setAttribute('role','alert');
   warning.textContent=(insert?'Only part of the plan fits. Review the shortened text before sending.':'Your draft is full. Make space to add your plan.')+' The full plan is still in the planner.';
   textarea.insertAdjacentElement('afterend',warning);
  }
  if(insert){
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(textarea,[manual,insert].filter(Boolean).join('\n\n'));
   textarea.dispatchEvent(new Event('input',{bubbles:true}));
   textarea.dataset.plannerNote=insert;
  }
  const alertNote=document.getElementById('planner-length-note');
  if(alertNote)textarea.addEventListener('input',()=>alertNote.remove(),{once:true});
 }
 field('brief').close();
 const disclosure=textarea.closest('details');if(disclosure)disclosure.open=true;
 textarea.focus({preventScroll:true});textarea.scrollIntoView({block:'center',behavior:'instant'});
}

const optionsPanel=field('scope-options');
// Planning is opt-in. Only predefined selections and public inspiration images travel.
const bar=one('.study-plan');
const hub=document.createElement('a');
hub.className='text-link';
hub.textContent=brand===4?'Save repair quantities ↗':brand===5?'Compare ADU budgets ↗':'Compare budgets ↗';
if(bar)bar.append(hub);
const planSave=document.createElement('a');
planSave.className='text-link';planSave.textContent='My Project at P5 ↗';
function syncPlanLink(){
 const params=new URLSearchParams({team:String(brand)});
 const add=(project,answers={})=>params.append('option',JSON.stringify({project,answers,tier:'mid'}));
 if(!brand){
   const selected=trades();params.set("together","yes");
   if(selected.ids.includes(3))params.set("repairs","yes");
   if(houseServices[selected.lead]?.estimate)params.set('team',String(selected.lead+1));
   const entries=[selected.lead,...selected.ids.filter(id=>id!==selected.lead)].map(i=>i===3?null:houseServices[i]?.estimate).filter(Boolean);
   if(entries.length)params.set('compare',JSON.stringify(entries.map(project=>({project,tier:'mid',answers:{}}))));
 }
 if(brand===1)add('custom-home',{sqft:Number(value('sqft'))});
 if(brand===2)add(['kitchen-remodel','bathroom-remodel','whole-home','addition'][plan.space||0],plan.space?{}:{scope:[null,'refresh','replace','redesign'][optionIndex('kitchen-scope')]});
 if(brand===3)add('kitchen-cabinets',{size:[null,'small','medium','large'][optionIndex('run-size')]});
 if(brand===4){
   const counts=transferOptions('handyman');
   if(counts)add('handyman',{tasks:Object.fromEntries(['door-adjust','shelf','faucet','patch-small'].map((id,i)=>[id,counts[i]]))});
 }
 if(brand===5&&plan.Size===1)add('adu',{type:'detached'});
 for(const i of plan.fav.slice(0,10))params.append('image',location.origin+'/p5-studio/assets/'+images[i][0]+'.webp');
 planSave.href=hub.href='https://p5homeco.com/my-project#'+params;
};
one('[data-download]').parentElement.append(planSave);
const caption=document.createElement('small');
caption.textContent='Only options and inspiration transfer.';
one('[data-download]').parentElement.after(caption);
if(brand===0){
// Only add owner-approved pairs of the same room, same angle, with all
// identifying data removed. Keep the release record private. No user input.
const verifiedPairs=[];
const designIdeas=[
 {title:'Island kitchen',project:'kitchen-remodel',image:'kitchen',beforeAlt:'Oak cabinets and a tiled floor beside a kitchen peninsula.',afterAlt:'A waterfall stone island with fluted wood panels, brass pendants and a sculpted range hood.',description:'A freestanding island replaces the peninsula. Walnut cabinetry wraps around the refrigerator, and the veined stone continues up the backsplash.'},
 {title:'Spa wet room',project:'bathroom-remodel',image:'bath',beforeAlt:'A beige tub surround beside an oak vanity.',afterAlt:'A marble wet room with a ceiling rain shower, stone bench and floating wood vanity.',description:'The tub gives way to a full-width rain shower with a built-in bench. Concealed lighting highlights the marble and the floating vanity.'},
 {title:'Vaulted living room',project:'living',image:'living',beforeAlt:'Red brick fireplace, dark wall paneling and beige carpet.',afterAlt:'A vaulted ceiling with exposed oak beams above a linear fireplace and illuminated built-ins.',description:'Vaulting the ceiling opens up the room above the original picture window. A linear fireplace and walnut built-ins replace the brick wall.'},
 {title:'Basement lounge',project:'basement-finish',image:'lower',beforeAlt:'Pine paneling and carpet below two high basement windows.',afterAlt:'Navy media cabinets opposite an open oak stair rail, with a walnut beverage bar under the windows.',description:'Opening up the stair rail lets daylight reach the steps. The bar fits beneath the existing windows, leaving the long wall for a TV and built-in storage.'},
 {title:'Laundry & mudroom',project:'laundry',image:'laundry',beforeAlt:'A wire shelf above mismatched laundry machines and shoes beside the back door.',afterAlt:'Green cabinets frame a folding counter beside oak cubbies and a bench on a herringbone brick floor.',description:'Front-loading machines make room for a folding counter. An oak bench gives everyone a place to sit and take off muddy boots by the back door.'},
 {title:'Bedroom built-ins',project:'bedroom',image:'suite',beforeAlt:'A bulky oak headboard, pink carpet and vertical blinds overlooking the foothills.',afterAlt:'Walnut wardrobes flank a softly lit plaster arch and two floating nightstands.',description:'Full-height wardrobes add storage on both sides of the bed. Reading lights tuck into the arch, keeping the nightstands clear.'},
 {"title": "Open ranch layout", "project": "whole-home", "image": "ranch", "beforeAlt": "Dark partitions and mixed flooring divide the kitchen and living room.", "afterAlt": "A long island connects the kitchen to the dining area, with oak flooring running through all three spaces.", "description": "A long island connects the kitchen to the dining area, with oak flooring running through all three spaces."},
 {"title": "Walk-in closet", "project": "closet", "image": "closet", "beforeAlt": "Wire shelves carry clothes on both sides of a narrow closet.", "afterAlt": "Drawers fit beneath the window, with lit hanging space and adjustable shoe shelves along the sides.", "description": "Drawers fit beneath the window, with lit hanging space and adjustable shoe shelves along the sides."},
 {"title": "Stone fireplace", "project": "fireplace", "image": "hearth", "beforeAlt": "A brass fire screen sits against a red brick wall.", "afterAlt": "Pale limestone frames the firebox between the two windows. A thick wood mantel adds a display shelf.", "description": "Pale limestone frames the firebox between the two windows. A thick wood mantel adds a display shelf."},
 {"title": "North End bungalow", "project": "whole-home", "image": "bungalow", "beforeAlt": "Pink walls and carpet surround the original dining room opening.", "afterAlt": "Restored wood trim and matching floors carry the eye from the front room through to the kitchen.", "description": "Restored wood trim and matching floors carry the eye from the front room through to the kitchen."},
 {"title": "Galley kitchen", "project": "kitchen-remodel", "image": "galley", "beforeAlt": "White laminate cabinets line a narrow kitchen.", "afterAlt": "Deep teal cabinets and a brick floor frame a clear path to the garden door.", "description": "Deep teal cabinets and a brick floor frame a clear path to the garden door."},
 {"title": "Terrazzo bath", "project": "bathroom-remodel", "image": "shower", "beforeAlt": "Peach tile and a wide vanity fill the guest bath.", "afterAlt": "Green tile wraps the tub, and a floating vanity leaves more floor visible.", "description": "Green tile wraps the tub, and a floating vanity leaves more floor visible."},
 {"title": "Coffee pantry", "project": "pantry", "image": "pantry", "beforeAlt": "Open shelves line a pantry off the kitchen.", "afterAlt": "A coffee counter and deep drawers make space for appliances and dry goods.", "description": "A coffee counter and deep drawers make space for appliances and dry goods."},
 {"title": "Library office", "project": "office", "image": "office", "beforeAlt": "A freestanding desk and filing cabinet sit beside a large window.", "afterAlt": "Walnut shelves rise above a built-in desk, with drawers and a second work surface under the window.", "description": "Walnut shelves rise above a built-in desk, with drawers and a second work surface under the window."},
 {"title": "Dormer retreat", "project": "attic", "image": "attic", "beforeAlt": "Unfinished roof slopes cut into the attic storage space.", "afterAlt": "Low cabinets fit under the eaves and a window seat anchors the reading area.", "description": "Low cabinets fit under the eaves and a window seat anchors the reading area."},
 {"title": "Brick ranch exterior", "project": "whole-home", "image": "exterior", "beforeAlt": "A low porch shades a brick ranch beside a single garage.", "afterAlt": "A timber entry, metal roof and wood garage door give the original brick a new setting.", "description": "A timber entry, metal roof and wood garage door give the original brick a new setting."},
 {"title": "Breakfast nook", "project": "dining room", "image": "dining", "beforeAlt": "A glass table sits between three bay windows.", "afterAlt": "Bench storage follows the bay and leaves room to pull up extra chairs.", "description": "Bench storage follows the bay and leaves room to pull up extra chairs."},
 {"title": "Garage workshop", "project": "garage", "image": "garage", "beforeAlt": "Clutter crowds a bare garage with a stained floor.", "afterAlt": "A workbench and tall cabinets keep the floor clear for parking.", "description": "A workbench and tall cabinets keep the floor clear for parking."},
 {"title": "Oak staircase", "project": "entryway", "image": "entry", "beforeAlt": "A half wall encloses a carpeted split-level staircase.", "afterAlt": "Oak treads and open black railings let light from the landing reach the lower stairs.", "description": "Oak treads and open black railings let light from the landing reach the lower stairs."},
 {"title": "Soaking tub bath", "project": "bathroom-remodel", "image": "primary", "beforeAlt": "A tiled tub deck fills the space under an arched window.", "afterAlt": "A freestanding tub opens up the floor between the window and the double vanity.", "description": "A freestanding tub opens up the floor between the window and the double vanity."}
];
function mountRoomComparison(records,preview=false){
 const kinds=['kitchen-remodel','bathroom-remodel','whole-home','addition'];
 const safe=src=>typeof src==='string'&&/^\/images\/completed\/[a-z0-9-]+\.webp$/.test(src);
 const projects=preview?records:records.filter(p=>p?.approvedForPublicUse===true&&p.sameRoomVerified===true&&
   p.alignmentReviewed===true&&kinds.includes(p.project)&&safe(p.before)&&safe(p.after)&&p.before!==p.after&&
   [p.title,p.description,p.beforeAlt,p.afterAlt].every(t=>typeof t==='string'&&t.trim().length));
 const gallery=one('#gallery');
 if(!gallery||!projects.length)return;
 const panel=document.createElement('details');
 panel.className='scope-options wrap room-compare '+(preview?'idea-panel':'completed-rooms');
 panel.innerHTML='<summary>Completed remodels · Before and after</summary><div class="room-proof"><label>Choose a project<select></select></label><div class="room-stage" hidden><img alt=""><img alt=""></div><p role="status"></p><label>Compare photos<input type="range" min="0" max="100" value="50"></label><div class="room-actions"><button type="button">Before</button><button type="button">Split view</button><button type="button">After</button></div><p></p><a class="btn dark">Estimate a similar project</a></div>';
 if(preview){
   panel.id='design-comparisons';
   one('summary',panel).textContent=brand===3?'Compare cabinetry designs':'Compare before and after designs';
   one('label',panel).firstChild.textContent='Boise design ideas · AI previews';
   one('.room-stage',panel).classList.add('idea-stage');
   one('.room-actions',panel).insertAdjacentHTML('afterend','<details class="build-steps"><summary>During construction</summary><div class="build-grid"></div></details>');
 }
 const [name,slider,stage,notice,actions,caption,estimate]=['select','input','.room-stage','[role=status]','.room-actions','p:last-of-type','a'].map(s=>one(s,panel));
 const [before,after]=all('img',stage);
 for(const [i,p] of projects.entries())name.add(new Option(p.title,String(i)));
 const reveal=n=>{
   slider.value=String(n);
   stage.style.setProperty('--reveal',n+'%');
   before.style.clipPath='inset(0 '+(100-n)+'% 0 0)';
   slider.setAttribute('aria-valuetext',n===0?'After':n===100?'Before':n+'% before');
   all('button',actions).forEach((b,i)=>b.setAttribute('aria-pressed',String(n===100-i*50)));
 };
 slider.oninput=()=>reveal(+slider.value);
 all('button',actions).forEach((b,i)=>b.onclick=()=>reveal(100-i*50));
 const steps=one('.build-steps',panel);
 const asset=(p,n)=>'/p5-studio/concepts/'+p.image+'-'+n+'.webp';
 if(steps)steps.ontoggle=()=>{
    const grid=one('.build-grid',steps);
    if(!steps.open||grid.children.length)return;
    const p=projects[name.selectedIndex];
    for(const n of [1,2]){
      const figure=document.createElement('figure'),label=document.createElement('figcaption'),img=new Image();
      label.textContent=n===1?'1. Removal and prep':'2. Installation';
      img.alt=p.title+', '+label.textContent.slice(3).toLowerCase()+' (AI preview)';
      img.onerror=()=>img.replaceWith('Preview unavailable');
      img.src=asset(p,n);
      figure.append(img,label);grid.append(figure);
    }
 };
 let seq=0;
 async function loadProject(){
   const p=projects[name.selectedIndex],ticket=++seq;
   panel.setAttribute('aria-busy','true');
   stage.hidden=actions.hidden=slider.parentElement.hidden=!preview;
   caption.textContent=p.description;
   if(steps){steps.open=false;one('.build-grid',steps).replaceChildren()}
   const label={'kitchen-remodel':'kitchen','bathroom-remodel':'bathroom','basement-finish':'basement','whole-home':'home remodel',addition:'addition'}[p.project];
   if(brand===3){
     const type=p.project==='kitchen-remodel'?'kitchen-cabinets':p.project==='bathroom-remodel'?'bathroom-vanity':'built-ins';
     estimate.href='/instant-estimate?project='+type;
     estimate.textContent=type==='built-ins'?'Estimate my built-ins':type==='bathroom-vanity'?'Estimate my vanity':'Estimate my cabinets';
   }else if(label&&p.image!=='exterior'){
     estimate.href=estimator+'?project='+p.project;
     estimate.textContent='Estimate my '+label;
   }else{
     estimate.href=brand===0?'/quote':'/#request';
     estimate.textContent='Request a quote';
   }
   notice.textContent='Loading both views…';
   before.alt=p.beforeAlt;after.alt=p.afterAlt;if(preview){before.src=asset(p,0);after.src=asset(p,3)}
   else{before.src=p.before;after.src=p.after}
   try{
     await Promise.all([before.decode(),after.decode()]);
     if(seq!==ticket)return;
     if(Math.abs(before.naturalWidth/before.naturalHeight-after.naturalWidth/after.naturalHeight)>.01)throw Error();
     panel.removeAttribute('aria-busy');
     stage.hidden=false;actions.hidden=false;slider.parentElement.hidden=false;
     notice.textContent='';reveal(50);
   }catch{
     if(seq!==ticket)return;
     panel.removeAttribute('aria-busy');
     stage.hidden=actions.hidden=slider.parentElement.hidden=true;
     notice.textContent='These views are unavailable. You can still ask about your project.';
   }
 }
 if(preview){
   const anchor=p=>'#design-comparisons/'+p.image;
   const chosen=projects.findIndex(p=>anchor(p)===location.hash);
   if(chosen>=0)name.selectedIndex=chosen;
   const share=document.createElement('button');
   share.type='button';share.className='share-design';share.textContent='Copy design link';
   const feedback=document.createElement('span');
   feedback.setAttribute('role','status');
   const manual=document.createElement('input');
   manual.type='text';manual.readOnly=true;manual.hidden=true;
   manual.setAttribute('aria-label','Design link');
   estimate.after(share,feedback,manual);
   share.onclick=async()=>{
     const project=projects[name.selectedIndex];
     const url=location.origin+'/'+anchor(project);
     manual.hidden=true;
     try{
       await navigator.clipboard.writeText(url);
       if(project===projects[name.selectedIndex])feedback.textContent='Link copied';
     }catch{
       if(project!==projects[name.selectedIndex])return;
       manual.value=url;manual.hidden=false;manual.focus();manual.select();
       feedback.textContent='Select and copy this link';
     }
   };
   name.onchange=()=>{
     manual.hidden=true;feedback.textContent='';
     try{history.replaceState(history.state,'',location.pathname+location.search+anchor(projects[name.selectedIndex]))}catch{}
     loadProject();
   };
 }else name.onchange=loadProject;
 panel.ontoggle=()=>{
   if(!panel.open)return;
   if(!before.hasAttribute('src'))loadProject();
   const controls=one('.room-proof',panel);
   if(panel.getBoundingClientRect().top<78||controls.getBoundingClientRect().top>145)
     (innerHeight<680?controls:panel).scrollIntoView({block:'start',behavior:'instant'});
 };
 gallery.append(panel);
 if(preview){
   const fromLink=()=>{
     const index=projects.findIndex(p=>location.hash==='#design-comparisons/'+p.image);
     if(index<0&&location.hash!=='#design-comparisons')return;
     if(index>=0&&name.selectedIndex!==index){
       name.selectedIndex=index;
       name.dispatchEvent(new Event('change'));
     }
     panel.open=true;
     (innerHeight<680?one('.room-proof',panel):panel).scrollIntoView({block:'start',behavior:'instant'});
   };
   bind(window,'hashchange',fromLink);
   fromLink();
 }
 disposals.push(()=>{seq++;panel.remove()});
}
const roomOrder='kitchen galley bath shower primary ranch bungalow exterior closet hearth living lower laundry suite pantry office attic dining garage entry'.split(' ');
const featured=roomOrder.map(key=>designIdeas.find(p=>p.image===key));
mountRoomComparison(brand===3?featured.filter(p=>'kitchen galley bath shower laundry suite closet pantry office dining garage'.split(' ').includes(p.image)):featured,true);
mountRoomComparison(verifiedPairs);

}
function alignHouse(){
 const top=(document.querySelector('[data-family-header]')?.getBoundingClientRect().bottom||0)+8;
 const bottom=innerHeight-10;
 const end=Math.max(field('go').getBoundingClientRect().bottom,optionsPanel.getBoundingClientRect().bottom);
 const first=field('room-select').offsetWidth?field('room-select'):one('[data-room][aria-pressed=true]');
 const start=[field('studio'),one('.house'),one('.decision'),first,field('go')].filter(Boolean)
  .map(node=>node.getBoundingClientRect().top).sort((a,b)=>a-b).find(y=>end-y<=bottom-top);
 const delta=end>bottom?end-bottom:start!=null&&start<top?start-top:0;
 if(delta)window.scrollBy({top:delta,behavior:'instant'});
}
function alignOptions(){
 if(!optionsPanel.open)return;
 if(!brand){alignHouse();return}
 const box=optionsPanel.getBoundingClientRect();
 if(box.top<88||box.bottom>innerHeight-84)optionsPanel.scrollIntoView({block:'start',behavior:'instant'});
}
optionsPanel.addEventListener('toggle',alignOptions);
optionsPanel.addEventListener('change',()=>requestAnimationFrame(alignOptions));

function renderPlan(){
 summary=[];
 for(const b of all('[data-field]'))plan[b.id]=b.value;
 if(!brand)recommend(plan.room??-1);
 if(brand===1)custom();
 if(brand===2)renovation();
 if(brand===3)material();
 if(brand===4&&value('visit')&&field('visit').validity.valid)summary.push('Preferred visit · '+value('visit')+' · '+choice('window')+' (unconfirmed)');
 if(brand===5){
   cottage();calculate();

 }
 addDetails();
 syncPlanLink();
 if(plan.idea)summary.unshift('My project · '+plan.idea);
 if(plan.fav.length)summary.push('Saved inspiration · '+plan.fav.map(i=>images[i][1]).join(', '));
 const data=one('.plan-data');data.replaceChildren();
 summary.forEach(t=>{const p=document.createElement('p');p.textContent=t;data.append(p)});
 if(plan.fav.length){const tray=document.createElement('div');tray.className='tray';for(let n of plan.fav){const pic=document.createElement('img');pic.src='/p5-studio/assets/'+images[n][0]+'.webp';pic.alt=images[n][1];tray.append(pic)}data.append(tray)}
 save();
}
function download(file,content,mime){
 const href=URL.createObjectURL(new Blob([content],{type:mime}));const a=document.createElement('a');a.href=href;a.download=file;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),30000)
}
for(let b of all('[data-brief]'))b.onclick=()=>{if(b.closest('dialog'))b.closest('dialog').close();renderPlan();refreshPhotos();openPanel('brief')};
one('[data-download]').onclick=()=>download(company.replaceAll(' ','-')+'-plan.txt',[company,'Project plan','',...summary,'','Preliminary estimate only. Confirm scope and availability with P5 Home Co. No appointment has been booked.','(208) 477-1169'].join('\n'),'text/plain');
function chooseProject(index){
 plan.room=index;
 renderPlan();
 alignHouse();
}
if(!brand){
 field('room-select').onchange=()=>chooseProject(+value('room-select'));
 field('go').onclick=event=>{
  if(plan.idea&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){
   event.preventDefault();openQuoteRequest();
  }
 };
}
for(let b of all('[data-room],[data-pin]'))b.onclick=()=>chooseProject(b.getAttribute('aria-pressed')==='true'?-1:+(b.dataset.room??b.dataset.pin));
for(let el of all('[data-field]')){
 if(plan[el.id]!=null)el.value=plan[el.id];
 el.oninput=()=>{if(el.id==='layout'||el.id==='sqft')set('View',1);renderPlan()};
}
for(let b of all('[data-set]')){
 let name=b.dataset.set,j=+b.dataset.n;
 set(name,plan[name]??0);
 b.onclick=()=>{set(name,j);if(name==='Style')set('View',0);if(name==='Compare'){const slider=one('.compare input');slider.value=[100,50,0][j];slider.oninput()}renderPlan()};
}
if(brand===2){
 const slider=one('.compare input');
 const syncCompare=()=>set('Compare',+slider.value===0?2:+slider.value===100?0:1);
 slider.addEventListener('input',()=>{syncCompare();save()});syncCompare();watch(new ResizeObserver(()=>slider.oninput())).observe(slider);
}
if(brand===4){
 const date=field('visit'),today=new Date();
 date.min=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Boise'}).format(today);
 if(!date.validity.valid)date.value='';

 const msg=field('date-msg');
 field('calendar').onclick=()=>{
  if(!date.value||!date.validity.valid){msg.textContent='Choose today or a future date for your reminder.';date.focus();return}
  const when=date.value.replaceAll('-','')+'T'+value('window'),stamp=new Date().toISOString().replace(/[-:]/g,'').split('.')[0]+'Z';
  download('P5-repairs.ics',['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//P5 Home Co//Project planner//EN','BEGIN:VEVENT','UID:'+Date.now()+'@p5homeco.com','DTSTAMP:'+stamp,'DTSTART:'+when+'0000','DTEND:'+when+'3000','STATUS:TENTATIVE','SUMMARY:Follow up with Boise Handyman Co (unconfirmed)','DESCRIPTION:Personal reminder only. Call (208) 477-1169 to confirm.','END:VEVENT','END:VCALENDAR',''].join('\r\n'),'text/calendar');
  msg.textContent='Personal reminder prepared. No appointment was booked.'
 };
 const input=field('uploads'),tray=field('previews');
 input.onchange=()=>{
  let skipped=0;
  for(const file of input.files){
   if(tray.children.length>=6||!file.type.startsWith('image/')||file.size>20000000){skipped++;continue}
   const url=URL.createObjectURL(file),img=new Image(),button=document.createElement('button');
   disposals.push(()=>URL.revokeObjectURL(url));
   button.setAttribute('aria-label','Remove '+file.name);button.onclick=()=>{URL.revokeObjectURL(url);button.remove()};
   img.alt=file.name;img.onerror=()=>{button.click();field('upload-msg').textContent='Couldn’t preview that photo. Try a JPEG or PNG.'};img.src=url;button.append(img);tray.append(button);
  }
  field('upload-msg').textContent=skipped?'Up to six photos, each under 20 MB. Some files were skipped.':'Tap a photo to remove it. Photos clear when you leave.';
  input.value=''
 }
}

if(brand===5){
 const tour=field('tour'),viewport=field('viewport');
 let stop,token=0;disposals.push(()=>{token++;stop?.()});
 tour.onclose=()=>{token++;stop?.();stop=null;viewport.textContent='Preparing the model…'};
 field('walk').onclick=async()=>{
  openPanel('tour');let t=++token;
  try{let {start}=await import('/p5-studio/walk.js');if(t===token&&tour.open)stop=start(viewport,model)}
  catch(e){viewport.textContent='The 3D view couldn’t open. You can explore the floor plan below.';console.error(e)}
 }
}
renderPlan();

if(brand===2){
 for(const btn of all('[data-space]'))btn.onclick=()=>{
  if(btn.getAttribute('aria-pressed')==='true')return;
  plan.space=+btn.dataset.space;renderPlan();
 };
 const viz=one('.workbench .viz'),chooser=document.createElement('details');
 chooser.className='my-photos';
 chooser.innerHTML='<summary>Compare my own photos</summary><p>Choose two views of the same room from the same angle. Photos stay in this tab and clear on reload.</p><div class="twin"><label class="upload">Before<input type="file" id="earlier" accept="image/*"></label><label class="upload">After<input type="file" id="later" accept="image/*"></label></div><small role="status"></small><button class="text-link" hidden>Restore design comparison</button>';
 viz.append(chooser);
 const fields=[field('earlier'),field('later')],restore=one('button',chooser),notice=one('small',chooser),slider=one('.compare input'),stamps=all('.compare .stamp'),original=all('.compare img').reverse().map(img=>[img.getAttribute('src'),img.alt]),applied=[null,null],images=all('.compare img').reverse(),buttons=all('[data-set="Compare"]');
 const explanation=one('.comparison-options small',viz),caption=explanation.textContent;
 function applyPhotos(real){
  const tags=real?['Before','After']:['Oak cabinetry','White shaker'];
  buttons[0].textContent=real?'Before':'Peninsula';buttons[2].textContent=real?'After':'Island';
  images.forEach((im,j)=>{im.src=real?applied[j]:original[j][0];im.alt=real?tags[j]+' photo of your room':original[j][1];stamps[j].textContent=tags[j]});
  slider.dataset.own=real?'1':'0';
  slider.setAttribute('aria-label',real?'Compare your before and after photos':'Compare oak cabinetry with white shaker cabinets');
  explanation.textContent=real?'Your photos · Slide the divider across the room.':caption;
  slider.value=50;slider.oninput();set('Compare',1);renderPlan();
 }
 fields.forEach((el,j)=>el.onchange=()=>{
  const file=el.files[0];if(!file)return;
  if(file.size>20000000||!file.type.startsWith('image/')){notice.textContent='Choose a photo under 20 MB.';el.value='';return}
  const url=URL.createObjectURL(file),pic=new Image();
  disposals.push(()=>URL.revokeObjectURL(url));
  pic.onload=()=>{if(el.files[0]!==file){URL.revokeObjectURL(url);return}if(applied[j])URL.revokeObjectURL(applied[j]);applied[j]=url;
   restore.hidden=false;notice.textContent=applied.every(Boolean)?'Both images are ready.':j?'Add a before photo.':'Add an after photo.';
   if(applied.every(Boolean))applyPhotos(true)
  };
  pic.onerror=()=>{URL.revokeObjectURL(url);notice.textContent='Couldn’t display that photo. Try a JPEG or PNG.'};pic.src=url;
 });
 restore.onclick=()=>{applyPhotos(false);fields.forEach((el,j)=>{el.value='';if(applied[j])URL.revokeObjectURL(applied[j]);applied[j]=null});restore.hidden=true;notice.textContent='Design comparison restored.'}
}

// Project descriptions remain independent of the estimates and require no room selection.
(()=>{
 const dialog=field('idea'),edit=field('idea-edit'),saved=field('idea-saved');
 const note=field('idea-note'),submit=field('save-idea'),clear=field('clear-idea');
 const launch=one('.idea-links [data-idea]');
 function fitNote(){
  if(!window.visualViewport)return;
  const vv=window.visualViewport;
  dialog.style.setProperty('--note-view',vv.height+'px');
  dialog.style.setProperty('--note-shift',vv.offsetTop+'px');
  dialog.classList.toggle('compact-note',!edit.hidden&&vv.height<474);
 }
 if(window.visualViewport){
  bind(visualViewport,'resize',fitNote);
  bind(visualViewport,'scroll',fitNote);
 }
 const label=()=>{launch.textContent=plan.idea?'View my idea':'Describe my project'};
 function screen(review){
  edit.hidden=review;saved.hidden=!review;fitNote();
  dialog.setAttribute('aria-labelledby',review?'saved-heading':'idea-heading');
  dialog.scrollTop=0;
  if(!review){
   note.value=plan.idea||'';submit.disabled=!note.value.trim();clear.hidden=!plan.idea;
   if(dialog.open)note.focus();
   return;
  }
  field('idea-summary').textContent=plan.idea;
  const tray=field('idea-picks');tray.replaceChildren();tray.hidden=!plan.fav.length;
  for(const n of plan.fav){
   const pic=new Image();pic.src='/p5-studio/assets/'+images[n][0]+'.webp';pic.alt=images[n][1];tray.append(pic);
  }
  const picks=plan.fav.length?'\n\nPhoto references: '+plan.fav.map(n=>images[n][1]).join(', '):'';

  field('idea-mail').href=email+'?subject='+encodeURIComponent('My project idea for '+company)+'&body='+encodeURIComponent(plan.idea+picks);
  if(dialog.open)field('saved-heading').focus();
 }
 all('[data-idea]').forEach(b=>b.onclick=()=>{
  b.closest('dialog')?.close();
  screen(!!plan.idea);openPanel('idea');
 });
 note.oninput=()=>{submit.disabled=!note.value.trim()};
 submit.onclick=()=>{
  if(!note.value.trim())return;
  plan.idea=note.value.trim();renderPlan();label();screen(true);
 };
 field('edit-idea').onclick=()=>screen(false);
 clear.onclick=()=>{delete plan.idea;renderPlan();label();screen(false)};
 dialog.addEventListener('close',()=>{field('idea-mail').removeAttribute('href')});
 label();
})();

 for(const b of all('[data-start],[data-estimate],[data-contact]')){
  b.onclick=()=>{
   const custom=brand===5&&b.id==='size-estimate'&&plan.Size!==1;
   const project=b.dataset.start;
   if(custom||b.hasAttribute('data-contact')){openQuoteRequest();return}
   const destination=new URL(estimator,location.origin);
   const values=transferOptions(project);
   if(values)try{
    sessionStorage.setItem('p5:estimate-plan',JSON.stringify({at:Date.now(),project,values}));
    destination.hash='from-studio';
   }catch{}
   if(project&&!custom)destination.searchParams.set('project',project);
   location.assign(destination.href);
  };
 }
 const carry=field('carry-estimate');
 if(carry)carry.onclick=()=>one('[data-start]').click();
 if(field('carry-quote'))field('carry-quote').onclick=openQuoteRequest;
 const followHash=()=>{
  const id=location.hash.slice(1);if(!id)return;
  const target=document.getElementById(id);
  const parent=target?.closest('details.p5-extra');
  if(parent&&!parent.open){parent.open=true;requestAnimationFrame(()=>target.scrollIntoView({block:'start'}))}
 };
 bind(window,'hashchange',followHash);followHash();
 {
 const $=one,list=all;
 // Keep a separate clock per visible carousel. Never advance behind a dialog.
 function loop(region,ms,advance){
  const btn=$('[data-rotate]',region);
  let paused=reduced.matches,visible=false,hover=false,focused=false,timer;
  const update=()=>{
   clearTimeout(timer);
   btn.classList.toggle('paused',paused);
   const label=(paused?'Play ':'Pause ')+btn.dataset.what;
   btn.setAttribute('aria-label',label);btn.title=label;
   if(!visible||paused||hover||focused||document.hidden||$('dialog[open]'))return;
   timer=setTimeout(()=>{advance();update()},ms);
  };
  btn.onclick=()=>{paused=!paused;hover=focused=false;update()};
  region.addEventListener('advance',update);
  region.addEventListener('focusin',e=>{focused=e.target.matches(':focus-visible');update()});
  region.addEventListener('focusout',()=>{focused=false;update()});
  const hoverArea=$('.quotes',region);
  hoverArea?.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'){hover=true;update()}});
  hoverArea?.addEventListener('pointerleave',()=>{hover=false;update()});
  for(const ev of ['touchstart','touchend','touchcancel'])region.addEventListener(ev,()=>{hover=ev==='touchstart';update()},{passive:true});
  bind(document,'visibilitychange',update);
  const lock=watch(new MutationObserver(update));disposals.push(()=>clearTimeout(timer));
  list('dialog').forEach(el=>lock.observe(el,{attributes:true,attributeFilter:['open']}));
  bind(reduced,'change',()=>{paused=reduced.matches;update()});
  if('IntersectionObserver'in window)watch(new IntersectionObserver(([e])=>{visible=e.isIntersecting&&e.intersectionRatio>=.18;update()},{threshold:[0,.18]})).observe(region);
  else visible=true;
  update();
 }
 const reviews=$('#reviews'),figures=list('figure',reviews);
 let current=0,touch;
 function showQuote(d,manual=false){
  current=(current+d+figures.length)%figures.length;
  reviews.classList.toggle('backwards',d<0);
  figures.forEach((figure,k)=>{
   figure.classList.toggle('active',k===current);
   figure.setAttribute('aria-hidden',String(k!==current));
  });
  $('.quote-count span',reviews).textContent=String(current+1).padStart(2,'0');
  if(manual){reviews.dispatchEvent(new Event('advance'));announce(reviews,figures[current].innerText)}
 }
 function announce(target,text){
  const info=$('.spoken',target)||document.createElement('span');
  if(!info.isConnected){info.className='spoken';info.setAttribute('role','status');target.append(info)}
  requestAnimationFrame(()=>info.textContent=text);
 }
 list('[data-quote]').forEach(b=>b.onclick=()=>showQuote(+b.dataset.quote,true));
 reviews.addEventListener('keydown',e=>{
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();showQuote(e.key==='ArrowLeft'?-1:1,true)}
 });
 reviews.addEventListener('touchstart',e=>touch=e.touches.length===1?e.touches[0]:null,{passive:true});
 reviews.addEventListener('touchend',e=>{
  if(!touch)return;
  const end=e.changedTouches[0],dx=touch.clientX-end.clientX,dy=touch.clientY-end.clientY;
  if(Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.4)showQuote(Math.sign(dx),true);
  touch=null;
 },{passive:true});
 loop(reviews,16000,()=>showQuote(1));

 const search=$('.search-guides input'),stories=list('.story'),filters=list('[data-topic]'),more=$('#more-guides');
 const key='p5-guide-state:'+location.pathname;
 const selectedTopics=new Set();
 let expanded=false;
 const norm=str=>str.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 const aliases={
  'bathroom-layout':'bath bathroom shower tub vanity vanities',
  'adu-floor-plans':'floor plan size small cottage studio bedrooms',
  'cabinet-finishes':'paint wood door hardware pull stain',
  'mudroom-storage':'bench shelving built in coat locker',
  'repair-visit-checklist':'door hinge drywall patch hardware',
  'compare-contractor-estimates':'price cost quote bids budget',
  'custom-home-budget':'price per square foot land costs',
  'kitchen-remodel-planning':'countertops timeline appliances kitchen cabinets',
  'living-through-a-remodel':'schedule pets access',
  'compare-building-lots':'lot slope hillside site utilities land',
  'inspection-repairs':'re10 inspection report',
  'remodel-or-add':'addition office bedroom',
  'cabinet-measurements':'island built ins measuring cabinets'
 };
 const words=stories.map(el=>norm(el.innerText+' '+(aliases[el.dataset.guide]||'')+' '+el.dataset.terms+' '+['planning contractor estimates','new homes construction builder','remodels remodeling renovation','cabinetry cabinets built ins','repairs handyman','adu accessory dwelling units'][el.dataset.category]));
 // Use the same toggle buttons at every size. On phones the group
 // stays behind a closed disclosure until the reader asks for filters.
 const topicGroup=filters[0].parentElement;
 const picker=document.createElement('details'),topics=document.createElement('summary');
 picker.className='guide-picker';
 picker.append(topics);
 $('.topic-picker').replaceWith(picker);
 const narrow=matchMedia('(max-width:970px)');
 function arrangeTopics(){
  if(narrow.matches)picker.append(topicGroup);
  else{picker.open=false;picker.after(topicGroup)}
 }
 arrangeTopics();
 bind(narrow,'change',arrangeTopics);
 const activeTopic=b=>+b.dataset.topic===-1?!selectedTopics.size:selectedTopics.has(+b.dataset.topic);
 const previewCount=window.matchMedia("(max-width: 700px)").matches?3:6;
 function refresh(){
  const names=filters.filter(b=>+b.dataset.topic>=0&&activeTopic(b)).map(b=>b.textContent);
  topics.textContent=names.length===1?names[0]:names.length?names.length+' topics':'All topics';
  const query=norm(search.value), matches=[];
  for(const button of filters)button.setAttribute('aria-pressed',String(activeTopic(button)));
  stories.forEach((el,j)=>{
   const hit=(!selectedTopics.size||selectedTopics.has(+el.dataset.category))&&query.split(' ').every(term=>words[j].includes(term));
   if(hit)matches.push(el);
   el.hidden=!hit||(!query&&!expanded&&matches.length>previewCount);
  });
  const count=matches.length;
  $('#results').textContent=(!query&&!expanded&&count>previewCount?previewCount+' of ':'')+count+(count===1?' guide':' guides');
  $('.nothing').hidden=count!==0;
  more.hidden=!!query||count<=previewCount;
  more.textContent=expanded?'Show fewer guides':'View all '+count+' guides';
  try{sessionStorage.setItem(key,JSON.stringify({categories:[...selectedTopics],expanded,q:search.value}))}catch{}
 }
 for(const btn of filters)btn.onclick=()=>{
  const n=+btn.dataset.topic;
  if(n===-1)selectedTopics.clear();
  else if(!selectedTopics.delete(n))selectedTopics.add(n);
  expanded=false;refresh();
 };
 search.oninput=()=>{expanded=false;refresh()};
 $('[data-reset]').onclick=()=>{
  selectedTopics.clear();expanded=false;search.value='';refresh();search.focus();
 };
 more.onclick=()=>{
  expanded=!expanded;refresh();
  if(expanded){const entry=list('.story:not([hidden])')[previewCount];entry.focus({preventScroll:true});entry.scrollIntoView({block:'center'})}
  else{$('#guide-title').scrollIntoView({block:'start'});(topics.offsetWidth?topics:filters[0]).focus({preventScroll:true})}
 };
 try{
  const state=JSON.parse(sessionStorage.getItem(key));
  if(state&&performance.getEntriesByType('navigation')[0]?.type==='back_forward'){
   const historyTopics=Array.isArray(state.categories)?state.categories:[state.category];
   for(const btn of filters){
    const n=+btn.dataset.topic;
    if(n>=0&&historyTopics.includes(n))selectedTopics.add(n);
   }
   expanded=!!state.expanded;search.value=typeof state.q==='string'?state.q:'';
  }
 }catch{}
 $('.search-guides').hidden=$('.guide-tools').hidden=false;refresh();

 const reader=$('#study-reader'),reading=$('.reading',reader);
 for(const link of stories){
  link.onclick=event=>{
   if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
   event.preventDefault();readGuide(link.dataset.guide);
  }
 }
 function readGuide(id){
  const guide=guides[id];if(!guide)return;
  const make=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el};
  const title=make('h2',guide.title);title.id='reading-title';
  const picture=new Image();picture.src=guide.image;picture.alt=guide.alt;
  reading.replaceChildren(title,picture,make('p',guide.intro));
  for(const [tag,text] of guide.content)reading.append(make(tag,text));
  reading.append(make('h3','Your checklist'));
  const status=make('p','');status.setAttribute('role','status');
  const checkKey='p5-guide:'+id;
  let saved=[];try{saved=JSON.parse(localStorage.getItem(checkKey))||[]}catch{}
  const boxes=guide.checks.map((text,i)=>{
   const label=make('label',''),box=make('input','');box.type='checkbox';box.checked=!!saved[i];
   label.append(box,make('span',text));reading.append(label);return box;
  });
  const count=()=>{status.textContent=boxes.filter(b=>b.checked).length+' of '+boxes.length+' complete'};
  for(const box of boxes)box.onchange=()=>{count();try{localStorage.setItem(checkKey,JSON.stringify(boxes.map(b=>b.checked)))}catch{}};
  count();reading.append(status);
  const go=make('a','Get an instant estimate');go.className='btn dark';go.href=estimator;reading.append(go);
  openPanel('study-reader');
 }
 function guideFromHash(){
  const id=location.hash.slice(7);
  if(location.hash.startsWith('#guide-')&&Object.hasOwn(guides,id))readGuide(id);
 }
 bind(window,'hashchange',guideFromHash);guideFromHash();
 }
 host.dataset.active='true';
})();
