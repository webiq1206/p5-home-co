import { walkthrough } from "./records.ts";
import type { Origin } from "./guide.ts";
import Checklist from "./Checklist.tsx";

export default async function Walkthrough({origin}:{origin:Origin}) {
  try {
    const {history,state,restricted,manager,name,scope}=await walkthrough(origin);
    if(restricted) return <p role="status">Site review saved. A manager handles the next approval.</p>;
    const data=state ? {step:state.step,revision:state.revision,settings:state.settings,owner:state.owner_name,
      due:state.due,checks:state.checks,followUp:state.follow_up} : null;
    return <Checklist history={history} houzz={manager?state?.houzz_id??"":""} origin={origin} key={origin.kind+origin.id} version={data} manager={manager} name={name} scope={scope}/>;
  } catch(e) {
    if(e instanceof Error && e.message==="closed")return null;
    return <p className="admin-sub">{e instanceof Error && e.message==="ambiguous"
      ?"A manager must verify the scope links before starting a walkthrough."
      :"Walkthrough unavailable. Check staff permissions and database setup. Existing project tools remain available."}</p>;
  }
}
