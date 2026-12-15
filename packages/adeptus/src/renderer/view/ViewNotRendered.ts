import { Schema } from "effect"

/** A view of a family no renderer of this app draws, asked to be mounted. */
export class ViewNotRendered extends /*#__PURE__*/ Schema.TaggedError<ViewNotRendered>()("ViewNotRendered", {
  family: Schema.String,
}) {
  override get message() {
    return `Mount views of ${this.family} with the ViewRenderer layer that draws them`
  }
}
