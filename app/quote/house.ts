// The homepage and quote page share one set of service choices. An illustration
// locates a team. It doesn't identify the room the homeowner wants to change.
export const HOUSE_SERVICES = [
  { id: "construction", project: "New custom home", label: "New construction", estimate: "custom-home",
    pin: { number: "01", x: 304, y: 229 },
    hint: "Custom homes and builds on your land.",
    example: "We have a lot in Eagle and want a three-bedroom home." },
  { id: "remodeling", project: "Remodeling", label: "Remodeling", estimate: null,
    pin: { number: "02", x: 387, y: 750 },
    hint: "Kitchens, baths, additions and whole homes.",
    example: "Open up the kitchen and finish our basement." },
  { id: "cabinetry", project: "Custom cabinets or built-ins", label: "Cabinets & built-ins", estimate: null,
    pin: { number: "03", x: 812, y: 417 },
    hint: "Kitchens, mudrooms, vanities and custom storage.",
    example: "We’d like a mudroom bench with drawers and cubbies." },
  { id: "repairs", project: "Home repairs or handyman work", label: "Repairs & installs", estimate: "handyman",
    pin: { number: "04", x: 1003, y: 779 },
    hint: "Repairs, installations and punch lists.",
    example: "Our front door sticks and the gate needs a new latch." },
  { id: "adu", project: "ADUs and conversions", label: "ADUs & conversions", estimate: "adu",
    pin: { number: "05", x: 1284, y: 230 },
    hint: "Backyard homes, attached suites and garage conversions.",
    example: "Turn our garage into a one-bedroom apartment." },
] as const;

