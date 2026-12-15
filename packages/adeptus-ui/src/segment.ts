import type { Attributes } from "@adeptus/core/renderer/template"
import type { DateInputSegmentProps, DateInputSegmentState } from "@ui-sdk/core/date-input"

/**
 * The options of `DateInput.Segment` and `TimeInput.Segment`: the segment to draw, from the
 * root's `segments`, and the element's attributes.
 *
 * @since 0.2.0
 * @category Parts
 */
export interface SegmentOptions<CN = never> {
  /** The segment, and an `id` that tells segments apart, which defaults to its `key`. */
  readonly slotProps: DateInputSegmentProps & { readonly id?: string }
  readonly attrs?: Attributes<HTMLInputElement | HTMLSpanElement, CN> | undefined
}

/** Segments share one slot: each is a part of its own only with its own id. */
export const segmentProps = ({ id, ...props }: SegmentOptions["slotProps"]) => ({
  ...props,
  id: id ?? props.segment.key,
})

/** A segment people type in is an input, which the SDK focuses natively and binds to. The
 * text between segments is a span that holds it, hidden from assistive technology. */
export const segmentElement = ({ editable, text }: DateInputSegmentState) =>
  editable ? { tag: "input" as const, children: [] } : { tag: "span" as const, children: [text] }
