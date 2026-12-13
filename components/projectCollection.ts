export const collection = {
  "home": {
    "title": "Custom Homes & Remodeling",
    "place": "in Boise, Idaho",
    "intro": "Five local teams for new homes, remodeling, cabinetry, repairs and ADUs.",
    "eyebrow": "Serving the Treasure Valley",
    "action": "Prepare for an estimate",
    "accent": "#a58c72",
    "ink": "#705a45",
    "tool": "Project checklist",
    "question": "What should I bring?",
    "images": [
      {
        "src": "/p5-collection/great-room.webp",
        "alt": "Stone fireplace, exposed beams and floor-to-ceiling windows overlooking the foothills.",
        "width": 1200,
        "height": 628
      },
      {
        "src": "/p5-collection/study.webp",
        "alt": "Oak kitchen with two dark pendants and a charcoal island.",
        "width": 1280,
        "height": 720
      },
      {
        "src": "/p5-collection/bath.webp",
        "alt": "Freestanding white bath below a tall black-framed window.",
        "width": 1200,
        "height": 1200
      },
      {
        "src": "/p5-collection/dusk.webp",
        "alt": "A low dark home with amber windows above the valley at dusk.",
        "width": 1672,
        "height": 941
      }
    ],
    "ideas": [
      {
        "name": "New home",
        "image": 0,
        "headline": "Your lot and floor plan",
        "answer": "Compare the house and site work separately. Note your lot, floor area and garage bays.",
        "link": "https://boiseconstruction.co/services/custom-home-builder",
        "action": "Explore custom homes",
        "estimate": "/estimator?project=custom-home",
        "cta": "Estimate a new home"
      },
      {
        "name": "Remodel",
        "image": 2,
        "headline": "A room-by-room list",
        "answer": "List the fixtures to keep and the plumbing to move.",
        "link": "https://boiseremodeling.co/services",
        "action": "Explore remodeling services",
        "estimate": "/estimator?project=bathroom-remodel",
        "cta": "Estimate a bathroom"
      },
      {
        "name": "Cabinets",
        "image": 1,
        "headline": "Wall and appliance sizes",
        "answer": "Measure walls, openings and appliances. Note the island separately.",
        "link": "https://boisecabinet.co/catalog/door-visualizer",
        "action": "Compare door finishes",
        "estimate": "/estimator?project=kitchen-cabinets",
        "cta": "Estimate kitchen cabinets"
      },
      {
        "name": "Repairs",
        "image": 3,
        "headline": "Photos of each repair",
        "answer": "Group small jobs by room. Photograph each repair and the surrounding space.",
        "link": "https://boisehandyman.co/services",
        "action": "Browse common repairs",
        "estimate": "/estimator?project=handyman",
        "cta": "Estimate my list"
      },
      {
        "name": "ADU",
        "image": 3,
        "headline": "A sketch of the property",
        "answer": "Sketch the lot, entrance and existing structures. Compare a detached unit with a conversion.",
        "link": "/adu",
        "action": "Compare ADU layouts",
        "estimate": "/estimator?project=adu",
        "cta": "Estimate an ADU"
      }
    ],
    "request": "/quote",
    "estimate": "/estimator"
  },
  "adu": {
    "title": "ADU Design & Build",
    "place": "in Boise, Idaho",
    "intro": "Plan a backyard cottage, attached suite or garage conversion with P5 Home Co.",
    "eyebrow": "Accessory dwelling units",
    "action": "Compare ADU options",
    "accent": "#c97c99",
    "ink": "#803b56",
    "tool": "ADU planner",
    "question": "Which space fits your lot?",
    "images": [
      {
        "src": "/p5-collection/cedar-garden-adu.webp",
        "alt": "Detached backyard ADU with cedar siding, a stone wall and a shaded patio beside the main house.",
        "width": 1672,
        "height": 941
      },
      {
        "src": "/p5-collection/compact.webp",
        "alt": "A compact kitchen with a small oak island and two stools.",
        "width": 1672,
        "height": 941
      },
      {
        "src": "/p5-collection/suite.webp",
        "alt": "A glass shower with wall-mounted hardware and a floating vanity.",
        "width": 1200,
        "height": 628
      },
      {
        "src": "/p5-collection/garage-suite.webp",
        "alt": "Garage conversion concept with a wood entrance and picture window between the original brick walls.",
        "width": 1672,
        "height": 941
      }
    ],
    "ideas": [
      {
        "name": "Detached",
        "image": 0,
        "headline": "A separate backyard cottage.",
        "answer": "Sketch the lot, driveway, entrance and possible routes for utilities.",
        "link": "https://boiseconstruction.co/services/adu",
        "action": "Explore detached units",
        "estimate": "/estimator?project=adu",
        "cta": "Estimate an ADU"
      },
      {
        "name": "Attached",
        "image": 1,
        "headline": "A suite connected to your home.",
        "answer": "Mark the shared wall, entrance and nearby utilities. Consider privacy for each household.",
        "link": "https://boiseremodeling.co/services/adu",
        "action": "Explore attached units",
        "estimate": "/estimator?project=adu",
        "cta": "Estimate an ADU"
      },
      {
        "name": "Garage",
        "image": 3,
        "headline": "Reuse the existing footprint.",
        "answer": "Measure the garage. Mark existing openings, plumbing and the location of displaced storage.",
        "link": "https://boiseremodeling.co/guides/boise-adu-guide",
        "action": "Read the ADU guide",
        "estimate": "/estimator?project=adu",
        "cta": "Estimate an ADU"
      }
    ],
    "request": "/quote/adu",
    "estimate": "/estimator?project=adu"
  }
} as const;
