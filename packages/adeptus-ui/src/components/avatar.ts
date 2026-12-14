import { avatar, type AvatarOptions } from "@ui-sdk/core/avatar"
import { createParts, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type AvatarHandle = PrimitiveHandle<typeof avatar>

const avatarParts = createParts(avatar, {
  root: "div",
  image: "img",
  fallback: "div",
})

export const Avatar = {
  primitive: avatar,
  make: (options: PrimitiveInit<AvatarOptions>) => makePrimitive(avatar, options),
  ...avatarParts,
} as const

export type { AvatarOptions }
