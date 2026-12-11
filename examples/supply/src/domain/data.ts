import { Schema } from "effect"

const NonnegativeInteger = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

export const ProductSummary = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  price: NonnegativeInteger,
  prices: Schema.optional(Schema.Array(NonnegativeInteger)),
  image: Schema.String,
  category: Schema.String,
  collection: Schema.String,
})
export type ProductSummary = typeof ProductSummary.Type

export const Product = Schema.Struct({
  ...ProductSummary.fields,
  images: Schema.Array(Schema.String),
  optionName: Schema.Literals(["Size", "Color", "Finish", "Value"]),
  description: Schema.String,
  details: Schema.Array(Schema.String),
  variants: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      stock: NonnegativeInteger,
      price: Schema.optional(NonnegativeInteger),
    }),
  ),
})
export type Product = typeof Product.Type

export const Facet = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  count: NonnegativeInteger,
})
export type Facet = typeof Facet.Type

export const Catalog = Schema.Struct({
  products: Schema.Array(ProductSummary),
  collections: Schema.Array(Facet),
  categories: Schema.Array(Facet),
  maxPrice: NonnegativeInteger,
})
export type Catalog = typeof Catalog.Type

export const Email = Schema.Trim.check(Schema.isMaxLength(254), Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/))
export const Recipient = Schema.Struct({
  name: Schema.Trim.check(Schema.isBetweenLength(1, 60)),
  email: Email,
  message: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  sendOn: Schema.optional(Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/))),
})
export type Recipient = typeof Recipient.Type

export const Cart = Schema.Struct({
  lines: Schema.Array(
    Schema.Struct({
      product: Product,
      lineId: Schema.String,
      unitPrice: NonnegativeInteger,
      recipient: Schema.optional(Recipient),
      variantId: Schema.String,
      quantity: NonnegativeInteger,
    }),
  ),
  quantity: NonnegativeInteger,
  total: NonnegativeInteger,
})
export type Cart = typeof Cart.Type

export const CartChange = Schema.Struct({
  slug: Schema.NonEmptyString,
  lineId: Schema.optional(Schema.String),
  recipientName: Schema.optional(Schema.String),
  recipientEmail: Schema.optional(Schema.String),
  giftMessage: Schema.optional(Schema.String),
  sendOn: Schema.optional(Schema.String),
  variantId: Schema.NonEmptyString,
  quantity: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 })),
})
export type CartChange = typeof CartChange.Type

export const Profile = Schema.Literals(["real", "fast", "slow", "throttled", "offline"])
export type Profile = typeof Profile.Type
export const NetworkSettings = Schema.Struct({
  profile: Schema.optional(Profile),
  images: Schema.optional(Schema.Boolean),
})
