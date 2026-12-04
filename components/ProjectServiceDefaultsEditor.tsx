"use client";

import {useState,type FormEvent} from "react";
import {PROJECT_SERVICE_ROLES,validateProjectServiceDefaults,type ProjectServiceDefaults} from "../lib/p5/projectServices.ts";

type Props={
  value:ProjectServiceDefaults;
  onChange:(value:ProjectServiceDefaults)=>void;
  onSave:()=>Promise<void>;
  busy:boolean;
};

export default function ProjectServiceDefaultsEditor({value,onChange,onSave,busy}:Props){
  const [error,setError]=useState("");
  const [status,setStatus]=useState("");
  const [saving,setSaving]=useState(false);
  const locked=busy||saving;

  function update(code:typeof PROJECT_SERVICE_ROLES[number]["code"],key:"hoursPer1000"|"minimumHours",raw:string){
    const next={...value,[code]:{...value[code],[key]:raw===""?NaN:Number(raw)}};
    onChange(next);
    setError("");
    setStatus("Not saved yet.");
  }

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    setError("");
    setStatus("");
    try{
      validateProjectServiceDefaults(value);
    }catch(reason){
      setError(reason instanceof Error?reason.message:"Enter valid positive values for all six fields.");
      return;
    }
    setSaving(true);
    try{
      await onSave();
      setStatus("Saved.");
    }catch(reason){
      setError(reason instanceof Error?reason.message:"Defaults could not be saved. Review the values and try again.");
    }finally{
      setSaving(false);
    }
  }

  return <form className="sc-card app-card" noValidate onSubmit={submit} aria-labelledby="project-service-defaults-title">
    <h2 className="sc-h2" id="project-service-defaults-title">Our hours on a new project</h2>
    <p className="app-muted">Sold at <strong>$125 an hour</strong>. Counted once for the whole project, and only on projects created after you save.</p>

    <div className="app-stack app-gap-top">
      {PROJECT_SERVICE_ROLES.map(role=>{
        const row=value[role.code];
        return <fieldset key={role.code} disabled={locked} className="app-group">
          <legend>{role.name} <small>{role.code}</small></legend>
          <div className="app-two">
            <label className="app-label" htmlFor={`service-default-${role.code}-factor`}>
              Hours per $1,000 of outside cost
              <input id={`service-default-${role.code}-factor`} className="app-input" type="number" inputMode="decimal" min="0" max="100000" step="any" required
                value={Number.isFinite(row.hoursPer1000)?row.hoursPer1000:""}
                onChange={event=>update(role.code,"hoursPer1000",event.target.value)}/>
            </label>
            <label className="app-label" htmlFor={`service-default-${role.code}-minimum`}>
              Fewest hours on a project
              <input id={`service-default-${role.code}-minimum`} className="app-input" type="number" inputMode="decimal" min="0" max="100000" step="any" required
                value={Number.isFinite(row.minimumHours)?row.minimumHours:""}
                onChange={event=>update(role.code,"minimumHours",event.target.value)}/>
            </label>
          </div>
        </fieldset>;
      })}
    </div>

    <details className="app-details">
      <summary>How these are used</summary>
      <div className="app-details-body">
        <p>Each figure must be above zero; fractions are fine. Hours are worked out for the whole project, never for each milestone, and the fewest-hours figure applies once.</p>
        <p>Existing estimates keep the hours they were saved with. The $125 rate and the accounting items are set by the system and cannot be changed here. Only these six figures are saved; forecasts and cost books stay as they are.</p>
      </div>
    </details>

    {error&&<p role="alert" className="app-banner app-banner-bad">{error}</p>}
    {status&&<p role="status" aria-live="polite" className="app-banner app-banner-info">{status}</p>}
    <div className="app-savebar"><button type="submit" className="sc-btn sc-btn-primary app-btn app-btn-primary" disabled={locked}>
      {locked?"Saving":"Save project hours"}
    </button></div>
  </form>;
}
