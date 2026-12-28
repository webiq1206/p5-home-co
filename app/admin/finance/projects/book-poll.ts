/** One serial check per viewer. The server owns provider leases across viewers. */
export type CheckClock={catchUp?:number;budgets?:number;budgetError?:boolean};
type Check={
  ready:()=>boolean;
  clock:CheckClock;
  now:number;
  catchUp:()=>Promise<{ok:boolean}|null>;
  linked:()=>Promise<boolean>;
  revision?:string|null;
  latest:()=>Promise<string|null>;
  rollDay:()=>boolean;
  status:(message:string)=>void;
  refresh:()=>void;
};

export async function pollBooks(c:Check){
  if(!c.ready())return;
  const clock=c.clock;
  try{
    let update=null;
    if(clock.catchUp===undefined||c.now-clock.catchUp>=300000){
      update=await c.catchUp();
      if(!c.ready())return;
      clock.catchUp=c.now;
    }
    // A complete pull already checked every linked budget. Do not start a
    // second writer while it is staging a consistent transaction snapshot.
    if(update?.ok){
      clock.budgets=c.now;clock.budgetError=false;
    }else if(!update&&(clock.budgets===undefined||c.now-clock.budgets>=59000)){
      const success=await c.linked();
      if(!c.ready())return;
      clock.budgets=c.now;clock.budgetError=!success;
    }
    const latest=c.revision===undefined?null:await c.latest();
    if(!c.ready())return;
    const failed=!!update&&!update.ok||clock.budgetError||c.revision!==undefined&&!latest;
    c.status(failed?"Couldn’t verify the latest QuickBooks figures. Check the last successful update.":"");
    if(c.revision===undefined||update||latest&&(latest!==c.revision||c.rollDay()))c.refresh();
  }catch{
    if(c.ready())c.status("Update failed. Check QuickBooks before relying on these figures.");
  }
}
