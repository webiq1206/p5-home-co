import {useLayoutEffect,useRef,type ReactNode,type RefObject} from "react";
import "./map-lightbox.css";

type Props={
 id:string;title:string;date?:string;open?:boolean;backLabel:string;
 onBack:()=>void;onClose:()=>void;trigger:RefObject<HTMLElement|null>;
 children:ReactNode;secondary?:ReactNode;
};

/** Keep the sheet mounted. Native modal focus trapping also works over another detail. */
export function MapLightbox({id,title,date,open=true,backLabel,onBack,onClose,trigger,children,secondary}:Props){
 const dialog=useRef<HTMLDialogElement>(null);
 const heading=useRef<HTMLHeadingElement>(null);
 const main=useRef<HTMLDivElement>(null);
 const backdrop=useRef(false);
 const wasNested=useRef(false);
 const nested=!!secondary;
 useLayoutEffect(()=>{
   const el=dialog.current;
   if(!open||!el)return;
   const source=trigger.current;
   const parent=source?.closest<HTMLElement>("[data-map-scroll]");
   const start=source?.getBoundingClientRect().top??0;
   el.showModal();
   if(main.current)main.current.scrollTop=0;
   return ()=>{
     el.close();
     // Closing stacked dialogs can leave the map inert until both cleanups finish.
     queueMicrotask(()=>{
       if(!source?.isConnected||!source.getClientRects().length)return;
       source.focus({preventScroll:true});
       // If a draft notice shifted the sheet, keep the same row under the pointer.
       const offset=source.getBoundingClientRect().top-start;
       if(parent)parent.scrollTop+=offset;
       else window.scrollTo({top:window.scrollY+offset,behavior:"instant"});
     });
   };
 },[open,trigger]);
 useLayoutEffect(()=>{
   if(!open)return;
   const target=main.current?.querySelector<HTMLButtonElement>(".mp-low-link");
   if(!nested&&target&&wasNested.current)target.focus({preventScroll:true});
   else heading.current?.focus({preventScroll:true});
   wasNested.current=nested;
 },[open,title,nested]);
 return <dialog id={id} className="mp-lightbox" ref={dialog} aria-labelledby={id+"-heading"}
   onCancel={event=>{event.preventDefault();onBack()}}
   onPointerDown={event=>{backdrop.current=event.target===event.currentTarget}}
   onClick={event=>{if(backdrop.current&&event.target===event.currentTarget)onClose();backdrop.current=false}}>
   <div className="mp-tool-head">
     <button type="button" aria-label={backLabel} title={backLabel} onClick={onBack}>
       <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
     </button>
     <div>
       <h2 tabIndex={-1} id={id+"-heading"} ref={heading}>{title}</h2>
       {date&&<span>{date}</span>}
     </div>
     <button type="button" aria-label="Close" title="Close" onClick={onClose}>
       <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg>
     </button>
   </div>
   <div className="mp-content" ref={main} data-map-scroll="" hidden={nested}>{children}</div>
   {nested&&<div className="mp-content" data-map-scroll="">{secondary}</div>}
 </dialog>;
}
