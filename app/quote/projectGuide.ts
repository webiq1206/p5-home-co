import { brandForProject } from "./options.ts";

type Work = {
  project: string;
  label: string;
  estimate: string;
  hint: string;
  example: string;
  pin?: { number: string; x: number; y: number };
};

// Pin coordinates in the original 1536 x 1024 P5 cutaway. The list also
// covers work not depicted in the illustration. Intake owns team routing.
export const GUIDE_WORK: readonly Work[] = [
  { project: "New custom home", label: "New construction", estimate: "custom-home",
    pin: { number: "01", x: 304, y: 229 },
    hint: "Tell us about your lot, home size and must-haves.",
    example: "We have a lot in Eagle and want a three-bedroom home." },
  { project: "Bathroom remodel", label: "Bathroom remodel", estimate: "bathroom-remodel",
    pin: { number: "02", x: 387, y: 750 },
    hint: "Which bath is it? Tell us what stays and what goes.",
    example: "Replace the tub in our hall bath with a walk-in shower." },
  { project: "Custom cabinets or built-ins", label: "Cabinets or built-ins", estimate: "kitchen-cabinets",
    pin: { number: "03", x: 812, y: 417 },
    hint: "Name the room and the wall space you have in mind.",
    example: "We want floor-to-ceiling cabinets on a 10-foot kitchen wall." },
  { project: "Home repairs or handyman work", label: "Home repairs", estimate: "handyman",
    pin: { number: "04", x: 1003, y: 779 },
    hint: "List each repair and where it is in your home.",
    example: "Our front door sticks and the gate needs a new latch." },
  { project: "Accessory dwelling unit (ADU)", label: "Backyard cottage (ADU)", estimate: "adu",
    pin: { number: "05", x: 1284, y: 230 },
    hint: "Where would it go, and who would use the space?",
    example: "We’d like a one-bedroom cottage behind our house for family." },
  { project: "Kitchen remodel", label: "Kitchen remodel", estimate: "kitchen-remodel",
    hint: "What would you change about your kitchen layout?",
    example: "We need more prep space and want to move the sink to an island." },
  { project: "Whole-home remodel", label: "Whole-home remodel", estimate: "whole-home",
    hint: "Which rooms need work? What matters most to you?",
    example: "Open up the main floor and update both upstairs baths." },
  { project: "Home addition", label: "Home addition", estimate: "addition",
    hint: "What would you add, and where would it connect to the house?",
    example: "Add a bedroom and bath off the back of our home." },
  { project: "Basement finishing", label: "Basement finishing", estimate: "basement-finish",
    hint: "What’s finished now? How would you use the space?",
    example: "Turn our unfinished basement into a playroom and a guest room." },
  { project: "Garage conversion", label: "Garage conversion", estimate: "adu",
    hint: "What would you turn your garage into?",
    example: "Turn a detached two-car garage into a studio with a bathroom." },
  { project: "Bathroom vanity", label: "Bathroom vanity", estimate: "bathroom-vanity",
    hint: "Include the width, number of sinks and storage you need.",
    example: "Replace our 60-inch vanity with a double sink and drawers." },
  { project: "Build on land I own", label: "Build on my land", estimate: "custom-home",
    hint: "Where’s the lot? Mention any plans or utilities.",
    example: "Our lot has utilities. We’d like a single-story home." },
];

export function guideWork(value: unknown) {
  return GUIDE_WORK.find(item => item.project === value);
}

// Follow the homepage planner's lead order for combined scopes. When
// two choices are in the same trade the homeowner's first choice leads.
const leadOrder = ["Boise Construction Co", "Boise ADU Co", "Boise Remodeling Co", "Boise Cabinet Co", "Boise Handyman Co"];

export function quoteScope(primary?: string, additional?: string) {
  const first = guideWork(primary);
  const second = first && additional !== primary ? guideWork(additional) : undefined;
  const rank = (item: Work) => leadOrder.indexOf(brandForProject(item.project));
  const lead = first && second && rank(second) < rank(first) ? second : first;
  const extra = lead === first ? second : first;
  return {
    first, second, lead, team: brandForProject(lead?.project),
    summary: [first?.label, second?.label].filter(Boolean).join(" + "),
    prefix: extra ? `Also include: ${extra.project}.\n\n` : "",
  };
}

export type QuoteScope = ReturnType<typeof quoteScope>;
