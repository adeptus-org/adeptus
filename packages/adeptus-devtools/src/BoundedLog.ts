import { Array as Arr } from "effect"

/**
 * The latest `capacity` items of an append-only sequence, as a value that never
 * changes once made. A log of `Infinity` keeps every item until it is told to drop
 * the oldest.
 *
 * Logs made from one another share a buffer and each reads its own window of it.
 * Appending writes only the new items past the end of the buffer, so it costs the
 * batch rather than the items kept, and an older log keeps reading what it held.
 * The buffer is compacted once the items it no longer keeps outnumber those it keeps
 * (and a few more), which keeps it under about twice what it keeps at an amortized
 * cost of one copy per item. Appending to a log after a later one was made from it
 * copies its window first.
 */
export class BoundedLog<A> implements Iterable<A> {
  #items: ReadonlyArray<A> | undefined

  private constructor(
    private readonly buffer: Array<A>,
    private readonly start: number,
    private readonly end: number,
    /** How many items it keeps at most. */
    readonly capacity: number,
  ) {}

  static empty<A>(capacity: number): BoundedLog<A> {
    return new BoundedLog<A>([], 0, 0, Math.max(0, Math.trunc(capacity)))
  }

  static from<A>(capacity: number, items: ReadonlyArray<A>): BoundedLog<A> {
    return BoundedLog.empty<A>(capacity).append(items)
  }

  /** How many items it keeps. */
  get size(): number {
    return this.end - this.start
  }

  /** The kept items, oldest first. Copied on the first read of this log only. */
  get items(): ReadonlyArray<A> {
    this.#items ??= this.buffer.slice(this.start, this.end)
    return this.#items
  }

  /** The item at `index`, counted from the oldest kept, or from the newest when negative. */
  at(index: number): A | undefined {
    const at = index < 0 ? this.end + index : this.start + index
    return at >= this.start && at < this.end ? Arr.getUnsafe(this.buffer, at) : undefined
  }

  /** The newest `count` items, oldest first. */
  latest(count: number): ReadonlyArray<A> {
    return this.buffer.slice(Math.max(this.start, this.end - Math.max(0, count)), this.end)
  }

  /** The oldest `count` items, oldest first. */
  oldest(count: number): ReadonlyArray<A> {
    return this.buffer.slice(this.start, Math.min(this.end, this.start + Math.max(0, count)))
  }

  *[Symbol.iterator](): Iterator<A> {
    for (let i = this.start; i < this.end; i++) yield Arr.getUnsafe(this.buffer, i)
  }

  /** The kept items, newest first, read without a copy. */
  *newestFirst(): Generator<A> {
    for (let i = this.end - 1; i >= this.start; i--) yield Arr.getUnsafe(this.buffer, i)
  }

  /** This log without its oldest `count` items. */
  drop(count: number): BoundedLog<A> {
    return count <= 0
      ? this
      : new BoundedLog(this.buffer, Math.min(this.end, this.start + count), this.end, this.capacity)
  }

  /** This log followed by `batch`, without the oldest items past its capacity. */
  append(batch: ReadonlyArray<A>): BoundedLog<A> {
    if (batch.length === 0) return this
    const shared = this.buffer.length === this.end
    const buffer = shared ? this.buffer : this.buffer.slice(this.start, this.end)
    const from = shared ? this.start : 0
    for (const item of batch.slice(Math.max(0, batch.length - this.capacity))) buffer.push(item)
    const start = Math.max(from, buffer.length - this.capacity)
    const kept = buffer.length - start
    return start < Math.max(32, kept)
      ? new BoundedLog(buffer, start, buffer.length, this.capacity)
      : new BoundedLog(buffer.slice(start), 0, kept, this.capacity)
  }
}
