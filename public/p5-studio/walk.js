import * as T from './assets/three.js';
export function start(box,model){
 const {width:w,depth:d,div,things,studio}=model;
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(58,1,.05,200);
 scene.background=new T.Color(0xede9e0);
 const light=new T.HemisphereLight(0xfffdf6,0xfce0bf,2.02);
 const sun=new T.DirectionalLight(0xfff1d2,2.2);
 sun.position.set(16,32,-12);scene.add(sun,light);
 const items=[],cube=new T.BoxGeometry();
 function add(x,y,a,b,z,h,color){
  const mesh=new T.Mesh(cube,new T.MeshStandardMaterial({color,roughness:.79}));
  mesh.scale.set(a,h,b);mesh.position.set(x+a/2,z+h/2,y+b/2);scene.add(mesh);items.push(mesh);return mesh
 }
 add(0,0,w,d,-.45,.45,'#ceb599');
 const walls=[],details=[];
 things.forEach(r=>{
  const obj=add(r.x,r.y,r.w,r.d,r.z,r.H,r.color);
  if(r.H>8)walls.push(obj);
 });
 for(let j=0;j<w;j+=.75)add(j,0,.018,d,0,.014,'#ad967e');
 for(let x of [2,4,6,8,10])add(x,2.39,.55,.07,2.44,.07,'#282c28');
 for(let x of [w-7.75,1.1]){
  let y=x===1.1?d-.43:.34;
  details.push(add(x,y,5.5,.09,2.94,4,'#b8d5dc'));
  for(let j=0;j<4;j++)details.push(add(x+j*1.8,y-.02,.08,.13,2.9,4.08,'#526055'));
  details.push(add(x-.19,y-.15,5.9,.45,2.8,.15,'#f9f6eb'));
 }
 for(let i=0;i<3;i++)details.push(add(.325,d-6+i*1.7,.12,1.4,3.75,2.25,['#d19c6f','#85927b','#c1a688'][i]));
 const roof=add(0,0,w,d,8.62,.16,'#fcf8f1');
 const views=[['Overview',null,null],['Living area',[2,4.65,d-2],[studio?8:w*.42,2.4,d-6]],['Kitchen',[8,4.85,studio?11:10.4],[5,3.16,1]],['Sleeping area',[studio?11:div+1,4.8,studio?9:10.4],[studio?15:div+5,2,studio?16:3]],['Bathroom',[div+.65,4.93,studio?6.4:18],[w-2.7,2.9,studio?1:13.5]]];
 if(w===40)views.push(['Second bedroom',[27,4.8,8.5],[22,2.2,4]]);
 let renderer,ctx;
 const canvas=document.createElement('canvas');
 canvas.setAttribute('aria-label','Interactive 3D model, drag to look around');
 box.replaceChildren(canvas);
 if(canvas.getContext('webgl2',{antialias:true}))renderer=new T.WebGLRenderer({canvas,antialias:true});
 else ctx=canvas.getContext('2d');
 let index=0,angle=.46,tilt=.85;
 function renderSoftware(){
  // Depth-tested software rasterization for devices without a WebGL context.
  const W=canvas.width,H=canvas.height,frame=ctx.createImageData(W,H),buf=new Uint32Array(frame.data.buffer),depth=new Float32Array(W*H).fill(Infinity);
  buf.fill(0xffe0e9ed);
  const triangle=(a,b,c,col)=>{
   const low=Math.max(0,Math.floor(Math.min(a.y,b.y,c.y))),high=Math.min(H-1,Math.ceil(Math.max(a.y,b.y,c.y)));
   const left=Math.max(0,Math.floor(Math.min(a.x,b.x,c.x))),right=Math.min(W-1,Math.ceil(Math.max(a.x,b.x,c.x)));
   if(low>high||left>right)return;
   const X=b.x-a.x,Y=b.y-a.y,U=c.x-a.x,V=c.y-a.y,det=X*V-Y*U;
   if(Math.abs(det)<1e-8)return;
   const du=V/det,dv=-Y/det,dz=b.z-a.z,ez=c.z-a.z;
   for(let y=low;y<=high;y++){
    let u=((left+.5-a.x)*V-(y+.5-a.y)*U)/det,v=((y+.5-a.y)*X-(left+.5-a.x)*Y)/det;
    for(let x=left,index=y*W+left;x<=right;x++,index++,u+=du,v+=dv){
     if(u<-.000001||v<-.000001||u+v>1.000001)continue;
     const z=a.z+dz*u+ez*v;
     if(z<depth[index]){depth[index]=z;buf[index]=col}
    }
   }
  };
  for(const mesh of items){
   if(!mesh.visible)continue;
   mesh.updateMatrixWorld();
   const v=Array.from({length:8},(_,j)=>new T.Vector3((j&1)-.5,((j>>1)&1)-.5,((j>>2)&1)-.5).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse));
   [[0,1,3,2],[4,6,7,5],[0,2,6,4],[1,5,7,3],[0,4,5,1],[2,3,7,6]].forEach((ids,f)=>{
    const vs=ids.map(k=>v[k]),clip=[];
    for(let n=0;n<4;n++){const a=vs[n],b=vs[(n+1)%4];if(a.z<-.05)clip.push(a);if((a.z<-.05)!=(b.z<-.05))clip.push(a.clone().lerp(b,(-.05-a.z)/(b.z-a.z)))}
    if(clip.length<3)return;
    const rgb=mesh.material.color.clone().multiplyScalar([.72,.84,.66,.61,.64,1][f]).getHex(),col=0xff000000|((rgb&255)<<16)|(rgb&65280)|(rgb>>16);
    const pts=clip.map(pt=>{const a=pt.clone().applyMatrix4(camera.projectionMatrix);a.x=(a.x+1)*W/2;a.y=(1-a.y)*H/2;return a});
    for(let j=1;j<pts.length-1;j++)triangle(pts[0],pts[j],pts[j+1],col);
   });
  }
  ctx.putImageData(frame,0,0);
 }
 function draw(){
  const [title,from,to]=views[index];
  document.querySelector('#here').textContent=title+' · '+(index+1)+' / '+views.length;
  roof.visible=!!index;walls.forEach(m=>{m.scale.y=index?8.6:2.35;m.position.y=m.scale.y/2});details.forEach(m=>m.visible=!!index);
  camera.fov=index?77:42;
  if(!index){
   const center=new T.Vector3(w/2,1.1,d/2);
   const r=Math.hypot(w,d)*1.44/Math.min(1,camera.aspect);
   camera.position.set(center.x+r*Math.sin(angle)*Math.cos(tilt),center.y+r*Math.sin(tilt),center.z+r*Math.cos(angle)*Math.cos(tilt));camera.lookAt(center)
  }else{
   camera.position.set(...from);camera.lookAt(...to);camera.rotateOnWorldAxis(new T.Vector3(0,1,0),angle);camera.rotateX(tilt)
  }
  camera.updateProjectionMatrix();camera.updateMatrixWorld();
  if(renderer)renderer.render(scene,camera);else renderSoftware()
 }
 function resize(){let W=box.clientWidth,H=box.clientHeight;if(!W||!H)return;camera.aspect=W/H;if(renderer){renderer.setPixelRatio(Math.min(2,devicePixelRatio));renderer.setSize(W,H,false)}else{canvas.width=W;canvas.height=H}draw()}
 const ro=new ResizeObserver(resize);ro.observe(box);resize();
 let cursor=null;
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);cursor=[e.clientX,e.clientY]};
 canvas.onpointermove=e=>{if(!cursor)return;angle+=(e.clientX-cursor[0])*(index?.009:-.009);tilt=T.MathUtils.clamp(tilt+(e.clientY-cursor[1])*.007,index?-.9:.24,index?.9:1.54);cursor=[e.clientX,e.clientY];draw()};
 canvas.onlostpointercapture=()=>cursor=null;
 function step(k){index=(index+k+views.length)%views.length;angle=index?0:.46;tilt=index?0:.85;draw()}
 const key=e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight')step(e.key==='ArrowLeft'?-1:1)};
 window.addEventListener('keydown',key);
 document.querySelectorAll('[data-walk]').forEach(b=>b.onclick=()=>step(+b.dataset.walk));
 return ()=>{window.removeEventListener('keydown',key);ro.disconnect();cube.dispose();items.forEach(m=>m.material.dispose());renderer?.dispose();renderer?.forceContextLoss();canvas.remove();document.querySelectorAll('[data-walk]').forEach(b=>b.onclick=null)};
}
