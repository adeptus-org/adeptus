import type { DescribedView, DomView, Draw, RendererFamily } from "./View"

/** A view drawn by its own DOM code. */
export const dom = <Props>(draw: Draw<Props>): DomView<Props> => ({ _tag: "DomView", draw })

/** A view described for a renderer's family. */
export const described = <Props, Description>(
  family: RendererFamily, describe: (page: Props) => Description,
): DescribedView<Props, Description> => ({ _tag: "DescribedView", family, describe })
