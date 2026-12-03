// Real model names; prices, sizes and stock are development examples.
const shoes = [
  {
    "brand": "Nike",
    "name": "Nike Air Force 1 '07",
    "code": "FJ4146-137",
    "color": "White/Gum Light Brown/Black",
    "price": 115000,
    "slug": "nike-air-force-1-07-fj4146-137"
  },
  {
    "brand": "Nike",
    "name": "Nike P-6000",
    "code": "CD6404-107",
    "color": "White/Metallic Silver/Black/Black",
    "price": 115000,
    "slug": "nike-p-6000-cd6404-107"
  },
  {
    "brand": "Nike",
    "name": "Nike Air VaporMax Plus",
    "code": "924453-004",
    "color": "Black/Black/Dark Grey",
    "price": 220000,
    "slug": "nike-air-vapormax-plus-924453-004"
  },
  {
    "brand": "Nike",
    "name": "Nike Air Max Plus",
    "code": "604133-050",
    "color": "Black/Black/Black",
    "price": 190000,
    "slug": "nike-air-max-plus-604133-050"
  },
  {
    "brand": "Nike",
    "name": "Nike Air Max 95 Big Bubble GORE-TEX",
    "code": "IO1877-001",
    "color": "Light Bone/Black/Metallic Pewter/Campfire Orange",
    "price": 220000,
    "slug": "nike-air-max-95-big-bubble-gore-tex-io1877-001"
  },
  {
    "brand": "Nike",
    "name": "Nike Air Max 90",
    "code": "JF2382-100",
    "color": "White/Bright Crimson/Light Smoke Grey/Black",
    "price": 135000,
    "slug": "nike-air-max-90-jf2382-100"
  },
  {
    "brand": "Nike",
    "name": "Kobe 3 Low Protro",
    "code": "IV7127-002",
    "color": "Black/Metallic Cool Grey",
    "price": 190000,
    "slug": "kobe-3-low-protro-iv7127-002"
  },
  {
    "brand": "Nike",
    "name": "Kobe 3 Protro",
    "code": "IQ5340-001",
    "color": "Black/Anthracite/Varsity Maize/White",
    "price": 210000,
    "slug": "kobe-3-protro-iq5340-001"
  },
  {
    "brand": "Nike",
    "name": "Nike V5 RNR",
    "code": "HJ5228-001",
    "color": "Black/Anthracite/Black",
    "price": 95000,
    "slug": "nike-v5-rnr-hj5228-001"
  },
  {
    "brand": "Nike",
    "name": "Kobe 8 Protro \"Mambacurial\"",
    "code": "IO6253-500",
    "color": "Red Plum/Pink Flash/Electric Green",
    "price": 200000,
    "slug": "kobe-8-protro-mambacurial-io6253-500"
  },
  {
    "brand": "Nike",
    "name": "Kobe 10 Protro \"Blue Lagoon\"",
    "code": "IQ5339-400",
    "color": "Blue Lagoon/Black",
    "price": 200000,
    "slug": "kobe-10-protro-blue-lagoon-iq5339-400"
  },
  {
    "brand": "Jordan",
    "name": "Air Jordan 1 High OG \"Royal\"",
    "code": "IQ5495-005",
    "color": "Black/White/Game Royal",
    "price": 185000,
    "slug": "air-jordan-1-high-og-royal-iq5495-005"
  },
  {
    "brand": "Jordan",
    "name": "Jordan Winterized 6 Rings",
    "code": "IX8456-479",
    "color": "Cobalt Blue/Anthracite/Vast Grey/Varsity Maize",
    "price": 200000,
    "slug": "jordan-winterized-6-rings-ix8456-479"
  },
  {
    "brand": "Nike",
    "name": "Caitlin 1 \"Ice Cold\"",
    "code": "IH7423-100",
    "color": "White/Racer Blue",
    "price": 140000,
    "slug": "caitlin-1-ice-cold-ih7423-100"
  },
  {
    "brand": "Nike",
    "name": "KD19 SE",
    "code": "IZ9936-100",
    "color": "White/Lagoon Pulse/Stadium Green/Metallic Silver",
    "price": 155000,
    "slug": "kd19-se-iz9936-100"
  },
  {
    "brand": "Nike",
    "name": "Nike Zoom Vomero 5",
    "code": "BV1358-003",
    "color": "Black/Black",
    "price": 170000,
    "slug": "nike-zoom-vomero-5-bv1358-003"
  },
  {
    "brand": "Nike",
    "name": "Nike Air Max 270",
    "code": "AH8050-005",
    "color": "Black/Black/Black",
    "price": 170000,
    "slug": "nike-air-max-270-ah8050-005"
  },
  {
    "brand": "Nike",
    "name": "Nike Air Max 2017",
    "code": "849559-004",
    "color": "Black/Black/Black",
    "price": 190000,
    "slug": "nike-air-max-2017-849559-004"
  },
  {
    "brand": "Nike",
    "name": "Nike Vomero 18",
    "code": "IQ0458-001",
    "color": "Football Grey/Metallic Cool Grey/Bright Spruce/Black",
    "price": 165000,
    "slug": "nike-vomero-18-iq0458-001"
  },
  {
    "brand": "Nike",
    "name": "Nike Pegasus 42",
    "code": "IQ0454-001",
    "color": "Football Grey/Bright Spruce/Metallic Silver/Black",
    "price": 155000,
    "slug": "nike-pegasus-42-iq0454-001"
  },
  {
    "brand": "PUMA",
    "name": "PUMA Speedcat OG Unisex Sneakers",
    "code": "398846-01",
    "price": 100000,
    "slug": "puma-speedcat-og-unisex-sneakers-398846-01"
  },
  {
    "brand": "PUMA",
    "name": "PUMA x HYROX Deviate NITRO Elite 4 Men's Training Shoes",
    "code": "314156-03",
    "price": 260000,
    "slug": "puma-x-hyrox-deviate-nitro-elite-4-men-s-training-shoes-314156-03"
  },
  {
    "brand": "PUMA",
    "name": "PUMA x STRANGER THINGS MB.06 Men's Basketball Shoes",
    "code": "313625-01",
    "price": 135000,
    "slug": "puma-x-stranger-things-mb-06-men-s-basketball-shoes-313625-01"
  },
  {
    "brand": "PUMA",
    "name": "PUMA x HYROX Deviate NITRO Elite 4 Men's Training Shoes",
    "code": "312959-01",
    "price": 260000,
    "slug": "puma-x-hyrox-deviate-nitro-elite-4-men-s-training-shoes-312959-01"
  },
  {
    "brand": "PUMA",
    "name": "PUMA FAST-RB NITRO Elite 2 Running Shoes Men",
    "code": "314984-04",
    "price": 350000,
    "slug": "puma-fast-rb-nitro-elite-2-running-shoes-men-314984-04"
  },
  {
    "brand": "PUMA",
    "name": "PUMA Palermo Men's Sneakers",
    "code": "396463-98",
    "price": 85000,
    "slug": "puma-palermo-men-s-sneakers-396463-98"
  },
  {
    "brand": "PUMA",
    "name": "PUMA x ANTISOCIALSOCIALCLUB Speedcat Leather Unisex Sneakers",
    "code": "409657-01",
    "price": 120000,
    "slug": "puma-x-antisocialsocialclub-speedcat-leather-unisex-sneakers-409657-01"
  },
  {
    "brand": "PUMA",
    "name": "PUMA Arizona Suede Unisex Sneakers",
    "code": "402362-11",
    "price": 85000,
    "slug": "puma-arizona-suede-unisex-sneakers-402362-11"
  },
  {
    "brand": "PUMA",
    "name": "PUMA Scuderia Ferrari Future Cat Las Vegas Men's Sneakers",
    "code": "309403-01",
    "price": 120000,
    "slug": "puma-scuderia-ferrari-future-cat-las-vegas-men-s-sneakers-309403-01"
  },
  {
    "brand": "PUMA",
    "name": "PUMA Suede JABBAWOCKEEZ Unisex Sneakers",
    "code": "410051-01",
    "price": 120000,
    "slug": "puma-suede-jabbawockeez-unisex-sneakers-410051-01"
  },
  {
    "brand": "PUMA",
    "name": "PUMA x HYROX Deviate NITRO 4 Men's Training Shoes",
    "code": "314155-01",
    "price": 180000,
    "slug": "puma-x-hyrox-deviate-nitro-4-men-s-training-shoes-314155-01"
  },
  {
    "brand": "PUMA",
    "name": "PUMA A$AP ROCKY x PUMA Suede '94 Men's Sneakers",
    "code": "408735-04",
    "price": 120000,
    "slug": "puma-a-ap-rocky-x-puma-suede-94-men-s-sneakers-408735-04"
  },
  {
    "brand": "PUMA",
    "name": "PUMA Speedcat Tweeder Men's Sneakers",
    "code": "408049-02",
    "price": 110000,
    "slug": "puma-speedcat-tweeder-men-s-sneakers-408049-02"
  },
  {
    "brand": "PUMA",
    "name": "PUMA LaFrancé Men's Sneakers",
    "code": "314471-01",
    "price": 115000,
    "slug": "puma-lafrance-men-s-sneakers-314471-01"
  },
  {
    "brand": "PUMA",
    "name": "PUMA Suede Dressed Men's Sneakers",
    "code": "408831-01",
    "price": 120000,
    "slug": "puma-suede-dressed-men-s-sneakers-408831-01"
  },
  {
    "brand": "PUMA",
    "name": "PUMA Speedcat OG Women's Sneakers",
    "code": "400986-01",
    "price": 100000,
    "slug": "puma-speedcat-og-women-s-sneakers-400986-01"
  },
  {
    "brand": "PUMA",
    "name": "PUMA Speedcat Ballet Suede Women's Sneakers",
    "code": "401287-06",
    "price": 90000,
    "slug": "puma-speedcat-ballet-suede-women-s-sneakers-401287-06"
  },
  {
    "brand": "PUMA",
    "name": "PUMA Speedcat Wedge Women's Sneakers",
    "code": "407878-01",
    "price": 120000,
    "slug": "puma-speedcat-wedge-women-s-sneakers-407878-01"
  },
  {
    "brand": "PUMA",
    "name": "PUMA H-Street OG Women's Sneakers",
    "code": "405423-05",
    "price": 85000,
    "slug": "puma-h-street-og-women-s-sneakers-405423-05"
  },
  {
    "brand": "PUMA",
    "name": "PUMA Palermo Women's Sneakers",
    "code": "397643-97",
    "price": 85000,
    "slug": "puma-palermo-women-s-sneakers-397643-97"
  }
];

export const shoeProducts = shoes.map((shoe) => ({
  slug: shoe.slug,
  name: shoe.name,
  category: "shoes",
  price: shoe.price,
  quantity: 12,
  description: `${shoe.name}. Model ${shoe.code}.${shoe.color ? ` Pictured color: ${shoe.color}.` : ""} Demo listing: prices, size options and availability are sample data, not a supplier offer.`,
  options: [
    ...(shoe.color ? [{ name: "Color", values: [shoe.color] }] : []),
    { name: "Size", values: ["EU 38", "EU 39", "EU 40", "EU 41", "EU 42", "EU 43", "EU 44", "EU 45"] },
  ],
  combinations: Array.from({ length: 8 }, (_, size) => shoe.color ? [0, size] : [size]),
}));
