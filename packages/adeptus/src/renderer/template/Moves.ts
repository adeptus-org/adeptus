/**
 * Which children stay where they stand when a parent's children are put in a new
 * order: the longest run of them already in that order. Every other one moves, so a
 * reorder moves as few nodes as it can, and a row taken out of a list moves none.
 */

/** Positions, among `was`, of the longest strictly increasing run of old places. A
 * place below zero is a new child: it always moves. A `pinned` position stays, even
 * when a longer run leaves it out: the focused row is never moved. */
export const staying = (was: ReadonlyArray<number>, pinned: number): ReadonlySet<number> => {
  if (pinned < 0 || was[pinned] === undefined || was[pinned] < 0)
    return new Set(longestIncreasing(was, 0, was.length, -1, Infinity))
  const at = was[pinned]
  return new Set([
    ...longestIncreasing(was, 0, pinned, -1, at),
    pinned,
    ...longestIncreasing(was, pinned + 1, was.length, at, Infinity),
  ])
}

/** Patience sorting over `was[from..to)`, counting only places strictly between `above`
 * and `below`: O(n log n). */
const longestIncreasing = (
  was: ReadonlyArray<number>,
  from: number,
  to: number,
  above: number,
  below: number,
): ReadonlyArray<number> => {
  /** `tails[k]`: the position whose place ends the best run of length `k + 1`. */
  const tails: Array<number> = []
  const before: Array<number> = Array.from({ length: to - from }, () => -1)
  for (let i = from; i < to; i++) {
    const place = was[i]
    if (place === undefined || place <= above || place >= below) continue
    let low = 0
    let high = tails.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if ((was[tails[middle] ?? 0] ?? 0) < place) low = middle + 1
      else high = middle
    }
    before[i - from] = low > 0 ? (tails[low - 1] ?? -1) : -1
    tails[low] = i
  }
  const run: Array<number> = Array.from({ length: tails.length }, () => -1)
  let at = tails.length === 0 ? -1 : (tails[tails.length - 1] ?? -1)
  for (let k = tails.length - 1; k >= 0; k--) {
    run[k] = at
    at = before[at - from] ?? -1
  }
  return run
}
