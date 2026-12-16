import { finishes } from "./cabinetFinishes.ts";

const profiles: Record<string, string> = {
  slab: "Slab", "three-piece": "3 Piece", "modern-shaker": "Modern Shaker",
  "thin-shaker": "Thin Shaker", "alpha-shaker": "Alpha Shaker", "beta-shaker": "Beta Shaker",
};
// Optional visual preferences only. Older four and seven part links remain valid.
const colors: Record<string, string[]> = {
  "Quartz": [
    "Pearl",
    "Linen",
    "Mist",
    "Clay",
    "Graphite",
    "Midnight"
  ],
  "Granite": [
    "Silver",
    "Salt",
    "Sand",
    "Copper",
    "Forest",
    "Onyx"
  ],
  "Butcher block": [
    "Honey",
    "Maple",
    "Oak",
    "Cherry",
    "Walnut",
    "Espresso"
  ],
  "Laminate": [
    "Taupe",
    "White",
    "Ivory",
    "Flint",
    "Slate",
    "Black"
  ]
};
export const cabinetProject = (project: string) =>
  ["kitchen-cabinets","bathroom-vanity","built-ins","cabinet-refresh","kitchen-remodel","bathroom-remodel"].includes(project);

export function readCabinets(value: unknown) {
  if (typeof value !== "string" || value.length > 650) return [];
  const items = value.split("|");
  if (items.length > 3) return [];
  return Array.from(new Set(items)).flatMap(code => {
    const parts = code.split("~");
    if (parts.length !== 4 && (parts.length < 7 || parts.length > 9)) return [];
    const [slug, style, hardware, counter, island, handle, interior, tone, open = ""] = parts;
    if (!Object.hasOwn(finishes,slug) || !Object.hasOwn(profiles,style)) return [];
    const [name, threePiece] = finishes[slug];
    if (style === "three-piece" && !threePiece) return [];
    if (!["Brass","Nickel","Black",""].includes(hardware) ||
        !["Quartz","Granite","Butcher block","Laminate",""].includes(counter)) return [];
    const family = slug.split("-")[0];
    const finish = name.toLowerCase().includes(family) ? name : name+" ("+family+")";
    const storage: Record<string,string> = {standard:"Standard shelving",coffee:"Coffee station",drawer:"Drawer organizer",pantry:"Pull-out pantry"};
    const hardwareStyle: Record<string,string> = {
      bar:"pulls", knob:"knobs", cup:"cup pulls on drawers and knobs on doors",
      "knob.bar":"knobs on doors and bar pulls on drawers",
      "bar.knob":"bar pulls on doors and knobs on drawers",
      "bar.cup":"bar pulls on doors and cup pulls on drawers",
      "bar.none":"bar pulls on doors", "knob.none":"knobs on doors",
      "none.knob":"knobs on drawers", "none.bar":"bar pulls on drawers", "none.cup":"cup pulls on drawers",
    };
    if (parts.length >= 7) {
      if (parts.length === 9 && (!open || !/^d?f?i?h?m?c?s?$/.test(open))) return [];
      if (parts.length === 8 && !tone) return [];
      if (tone && (open.includes("c") || !colors[counter]?.includes(tone))) return [];
      if (!hardware || !counter || !Object.hasOwn(hardwareStyle,handle)) return [];
      // Canonical order rejects unknown, repeated and reordered identifiers.
      const requested = interior.split(".");
      const features = Object.keys(storage).filter(k=>requested.includes(k));
      if (!features.length || features.join(".") !== interior) return [];
      if (island !== "match" && (!Object.hasOwn(finishes,island) || (style === "three-piece" && !finishes[island][1]))) return [];
      const islandName = island === "match" ? "Matching island" : finishes[island][0]+" island ("+island.split("-")[0]+")";
      // A cleared option uses a neutral preview. Do not represent it as a customer choice.
      const metal = open.includes("m") ? "" : hardware+" ";
      const label = [
        !open.includes("f") && finish, !open.includes("d") && profiles[style],
        !open.includes("i") && islandName,
        !open.includes("h") ? metal+hardwareStyle[handle] : metal && metal+"finish",
        !open.includes("c") && (tone ? tone+" " : "")+counter+" counter",
        !open.includes("s") && features.map(k=>storage[k]).join(", "),
        open && "Remaining details undecided"
      ].filter(Boolean).join(" · ");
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
