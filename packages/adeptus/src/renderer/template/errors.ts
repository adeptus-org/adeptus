import { Schema } from "effect"

/** A template that breaks a rule of the HTML it is written as: said in the error
 * channel, with what broke it, never thrown.
 *
 * @since 0.1.0
 * @category Errors
 */
export class InvalidTemplate
  extends /*#__PURE__*/ Schema.TaggedError<InvalidTemplate>()("InvalidTemplate", {
    reason: /*#__PURE__*/ Schema.Literals([
      /** An element a template may not write (a name HTML does not have, or one whose
       * content HTML parses by rules of its own). */
      "UnsupportedTag",
      /** An attribute's name HTML does not have, or an event handler as an attribute. */
      "InvalidAttribute",
      "DuplicateKey",
      /** An element that never has children, given some. */
      "VoidChildren",
      /** A resource's region inside another's: the late HTML of the outer one would drop it. */
      "NestedRegion",
      /** A resource's region inside a component that follows refs: the component is
       * drawn again by itself, where the region's late HTML would no longer find it. */
      "RegionInComponent",
      /** A patch named a resource outside this view or violated its query schema. */
      "UnknownResource",
      "InvalidResource",
      /** HTML given for a slot of the router's that the view does not have. */
      "MissingSlot",
    ]),
    /** What it was said of: the name, or the slots. */
    detail: Schema.String,
  })
{
  override get message() {
    return `Invalid template (${this.reason}): ${this.detail}`
  }
}
