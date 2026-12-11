// The backend owns these records. Browser routes consume the HTTP representations.
import type { Product } from "../domain/data.ts"

const sizes = {
  optionName: "Size" as const,
  variants: [
    { id: "s", label: "Small", stock: 6 },
    { id: "m", label: "Medium", stock: 12 },
    { id: "l", label: "Large", stock: 8 },
    { id: "xl", label: "Extra large", stock: 0 },
  ],
}

function item(
  slug: string,
  name: string,
  price: number,
  category: string,
  collection: string,
  description: string,
  details: string[],
  options: Pick<Product, "variants" | "optionName">,
  secondView = true,
): Product {
  const image = `/art/${slug}.webp`
  const images = secondView ? [image, `/art/${slug}-detail.webp`] : [image]
  return { slug, name, price, category, collection, description, details, ...options, image, images }
}

function finish(id: string, label: string, stock: number, optionName: Product["optionName"] = "Color") {
  return { optionName, variants: [{ id, label, stock }] }
}

export const products: readonly Product[] = [
  item(
    "relay-radio",
    "Relay Radio",
    68,
    "objects",
    "field-kit",
    "Turn the dial, pull up the antenna and leave your phone in your pocket. A small, bright companion for the workbench or the next campsite.",
    ["AM / FM analog tuner", "Folding telescopic aerial", "Takes two AA batteries"],
    finish("signal-orange", "Signal orange", 9),
  ),
  item(
    "dispatch-cap",
    "Dispatch Cap",
    29,
    "apparel",
    "night-shift",
    "A low-profile five-panel cap in washed indigo. Soft enough to roll into a jacket pocket between stops.",
    ["Cotton twill with embroidered summit patch", "Adjustable webbing strap", "One size"],
    finish("indigo", "Indigo", 16),
  ),
  item(
    "field-notes",
    "Grid Ledger",
    14,
    "objects",
    "studio",
    "A pocket-size wirebound ledger for dimensions, directions and sketches. The square grid reaches all the way to the edges.",
    ["80 sheets of warm white paper", "Water-resistant cover", "105 × 148 mm"],
    finish("ochre", "Signal yellow", 18),
  ),
  item(
    "station-mug",
    "Station Mug",
    22,
    "objects",
    "night-shift",
    "Cream enamel and a deep blue rolled rim. It handles the first coffee at the station and the last tea by the stove.",
    ["Enamel-coated steel", "350 mL capacity", "Hand wash"],
    finish("cream", "Chalk / cobalt", 14),
  ),
  item(
    "transit-tote",
    "Transit Tote",
    44,
    "objects",
    "field-kit",
    "A wide-mouth canvas carrier with a reinforced bottom. Built to stand upright while you load up for the day.",
    ["12 oz cotton canvas", "Cotton webbing handles", "One internal slip pocket"],
    finish("canvas", "Ochre / navy", 7),
  ),
  item(
    "mile-marker-tee",
    "Mile Marker Tee",
    32,
    "apparel",
    "field-kit",
    "A winding trail across soft blue cotton. Printed with a single pass of warm white ink.",
    ["Relaxed unisex fit", "100% cotton jersey", "Wash cold, air dry"],
    sizes,
  ),
  item(
    "survey-compass",
    "Survey Compass",
    56,
    "objects",
    "field-kit",
    "A pocket compass in a brushed brass case. The dark dial stays easy to read in the changing light.",
    ["Liquid-damped needle", "Lanyard eye", "52 mm case"],
    finish("brass", "Brushed brass", 0, "Finish"),
  ),
  item(
    "signal-lamp",
    "Signal Lamp",
    72,
    "objects",
    "night-shift",
    "A compact task lantern in safety yellow. The steel bail lets you hang a soft pool of light above your work.",
    ["Warm LED with three settings", "Rechargeable battery", "Folding steel handle"],
    finish("yellow", "Safety yellow", 4),
  ),
  item(
    "relay-socks",
    "Relay Socks",
    16,
    "apparel",
    "studio",
    "Ribbed crew socks with a pair of signal stripes and a cushioned sole for long days on your feet.",
    ["Cotton blend", "Reinforced heel and toe", "One pair"],
    {
      optionName: "Size",
      variants: [
        { id: "sm", label: "S / M", stock: 12 },
        { id: "lx", label: "L / XL", stock: 9 },
      ],
    },
  ),
  item(
    "summit-decal",
    "Summit Decal",
    4,
    "objects",
    "stickers",
    "Daybreak over a switchback trail, drawn in three spot colors for bottles, cases and notebook covers.",
    ["Die-cut weatherproof vinyl", "72 × 65 mm", "Matte finish"],
    finish("single", "Single decal", 40, "Finish"),
    false,
  ),
  item(
    "timetable-decal",
    "Timetable Decal",
    4,
    "objects",
    "stickers",
    "Three timetable arrows in midnight, chalk and red. A small signal for anything that needs a little direction.",
    ["Die-cut weatherproof vinyl", "76 × 49 mm", "Matte finish"],
    finish("single", "Single decal", 40, "Finish"),
    false,
  ),
  item(
    "switch-cord",
    "Switch Cord",
    12,
    "objects",
    "studio",
    "A short length of orange climbing cord and a steel gate clip keep keys in easy reach.",
    ["Braided nylon cord", "Spring gate clip", "For keys and small tools"],
    finish("orange", "Signal orange", 15),
    false,
  ),
  item(
    "digital-gift-card",
    "Digital Gift Card",
    15,
    "objects",
    "studio",
    "A ticket to the supply floor. Choose a value, write a note and pick a date for your simulated delivery.",
    ["Six denominations, in US dollars", "Personal message up to 200 characters", "Delivery date up to 90 days ahead"],
    {
      optionName: "Value",
      variants: [15, 25, 50, 100, 150, 200].map((price) => ({
        id: String(price),
        label: "$" + price,
        stock: 99,
        price,
      })),
    },
    false,
  ),
  item(
    "siding-jacket",
    "Siding Jacket",
    96,
    "apparel",
    "night-shift",
    "A washed canvas overshirt with two work pockets and plenty of room for a second layer.",
    ["Heavyweight cotton canvas", "Metal snap fasteners", "Relaxed fit"],
    sizes,
    false,
  ),
]

export const collectionNames: Record<string, string> = {
  "field-kit": "Field Kit",
  studio: "Studio",
  "night-shift": "Night Shift",
  stickers: "Stickers",
}
export const categoryNames: Record<string, string> = { apparel: "Apparel", objects: "Objects" }
