import { finishes } from "./cabinetFinishes.ts";

const profiles: Record<string, string> = {
  slab: "Slab", "three-piece": "3 Piece", "modern-shaker": "Modern Shaker",
  "thin-shaker": "Thin Shaker", "alpha-shaker": "Alpha Shaker", "beta-shaker": "Beta Shaker",
};
export const cabinetProject = (project: string) =>
  ["kitchen-cabinets","bathroom-vanity","built-ins","cabinet-refresh","kitchen-remodel","bathroom-remodel"].includes(project);

export function readCabinets(value: unknown) {
  if (typeof value !== "string" || value.length > 650) return [];
  const items = value.split("|");
  if (items.length > 3) return [];
  return Array.from(new Set(items)).flatMap(code => {
    const parts = code.split("~");
    if (parts.length !== 4 && parts.length !== 7) return [];
    const [slug, style, hardware, counter, island, handle, interior, extra] = parts;
    if (extra !== undefined || !Object.hasOwn(finishes,slug) || !Object.hasOwn(profiles,style)) return [];
    const [name, threePiece] = finishes[slug];
    if (style === "three-piece" && !threePiece) return [];
    if (!["Brass","Nickel","Black",""].includes(hardware) ||
        !["Quartz","Granite","Butcher block","Laminate",""].includes(counter)) return [];
    const family = slug.split("-")[0];
    const finish = name.toLowerCase().includes(family) ? name : name+" ("+family+")";
    const storage: Record<string,string> = {standard:"Standard shelving",coffee:"Coffee station",drawer:"Drawer organizer",pantry:"Pull-out pantry"};
    const hardwareStyle: Record<string,string> = {bar:"pulls",knob:"knobs",cup:"cup pulls"};
    if (parts.length === 7) {
      if (!hardware || !counter || !Object.hasOwn(hardwareStyle,handle) || !Object.hasOwn(storage,interior)) return [];
      if (island !== "match" && (!Object.hasOwn(finishes,island) || (style === "three-piece" && !finishes[island][1]))) return [];
      const islandName = island === "match" ? "Matching island" : finishes[island][0]+" island ("+island.split("-")[0]+")";
      const label = [finish,profiles[style],islandName,hardware+" "+hardwareStyle[handle],counter+" counter",storage[interior]].join(" · ");
      return [{code,label,href:"https://boisecabinet.co/#studio="+encodeURIComponent(code)}];
    }
    const label = [finish, profiles[style], hardware && hardware+" pulls", counter && counter+" counter"].filter(Boolean).join(" · ");
    const href = "https://boisecabinet.co/catalog/door-visualizer?finish="+slug+"&style="+style+
      (hardware ? "&pulls="+hardware : "")+(counter ? "&counter="+encodeURIComponent(counter) : "")+"#door-board";
    return [{ code, label, href }];
  });
}
export function cabinetFragment(value: string, append = false) {
  const safe = readCabinets(value).map(x=>x.code).join("|");
  return safe ? (append ? "&" : "#") + "cabinet=" + encodeURIComponent(safe) : "";
}
