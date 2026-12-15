/**
 * The view constructors on their own, importing types alone: what an app that only says
 * `dom(...)` ships to the client is these two functions, not Effect.
 */
import type { DescribedView, DomView, Draw, RendererFamily } from "./View"

/** A view drawn by its own DOM code.
 *
 * @since 0.1.0
 * @category Views
 */
export const dom = <Props>(draw: Draw<Props>): DomView<Props> => ({ _tag: "DomView", draw })

/** A view described for a renderer's family: `describe` turns the view's props into a
 * description that the renderers of that family draw.
 *
 * @since 0.1.0
 * @category Views
 */
export const described = <Props, Description>(
  family: RendererFamily,
  describe: (page: Props) => Description,
): DescribedView<Props, Description> => ({ _tag: "DescribedView", family, describe })
