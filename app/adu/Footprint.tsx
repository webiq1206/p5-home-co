"use client";

import { useState } from "react";

export default function Footprint() {
  const [w, setW] = useState("20");
  const [d, setD] = useState("30");
  const valid = [w, d].every(v => /^\d{1,3}(\.\d{1,2})?$/.test(v) && +v > 0);
  return (
    <div className="p5-size">
      <div>
        <label>Width in feet<input type="text" inputMode="decimal" maxLength={6} value={w} onChange={e => setW(e.target.value)} /></label>
        <label>Depth in feet<input type="text" inputMode="decimal" maxLength={6} value={d} onChange={e => setD(e.target.value)} /></label>
      </div>
      <output aria-live="polite">{valid ? (Number(w)*Number(d)).toLocaleString("en-US",{maximumFractionDigits:4})+" sq ft" : "Enter two positive measurements in feet, with up to two decimal places."}</output>
      <p>Width times depth gives the outside footprint of a rectangle. Walls and mechanical space reduce usable floor area. The estimator asks about the type of unit separately.</p>
      <a href="/estimator?project=adu">Get an ADU estimate</a>
    </div>
  );
}
