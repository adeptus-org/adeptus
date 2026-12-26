import { Context, Effect, type Fiber } from "effect"
import type { DataKey } from "../Ids"
import type { LoadSession } from "./Loads"
import type { Producer } from "./Producers"

/** Which inputs a producer must revalidate. A screen refresh follows every
 * dependency. A targeted expiry leaves unrelated fresh inputs alone. */
type Inputs = "all" | ReadonlySet<string>
interface Revalidation {
  readonly validation: symbol
  readonly before: ReturnType<LoadSession["pending"]>
  readonly forKey: (key: string) => Revalidation
  readonly inputs: Inputs
  /** Whether a load started since the expiry behind this policy already answers it. */
  readonly renewed?: Renewed | undefined
  /** The load that was running as only a change to what it read made the key old: its
   * answer, even landed already, answers the expiry. */
  readonly answering?: ((key: string) => Producer | undefined) | undefined
}
type Renewed = (key: string, load: Fiber.Fiber<unknown, unknown>) => boolean

export const CurrentRevalidation = /*#__PURE__*/ Context.Reference<Revalidation | undefined>(
  "adeptus/Loads/Revalidation",
  { defaultValue: () => undefined },
)

/** Capture the write boundary once, even when several observers act on it. */
export const revalidation = (session: LoadSession, roots: ReadonlySet<string> = new Set()) => {
  const before = session.pending()
  const whole: Revalidation = { validation: Symbol(), before, inputs: "all", forKey: () => whole }
  return (
    all: boolean,
    targets: ReadonlySet<string> = new Set(),
    renewed?: Renewed,
    answering?: Revalidation["answering"],
  ) => {
    if (all) return Effect.provideService(CurrentRevalidation, whole)
    // A selective observer can serve a root of the writing screen. Only
    // those roots and their descendants carry the full validation.
    const selected: Revalidation = {
      validation: Symbol(),
      before,
      inputs: targets,
      renewed,
      answering,
      forKey: (key) => (roots.has(key) ? whole : selected),
    }
    return Effect.provideService(CurrentRevalidation, selected)
  }
}

export const policyFor = (key: string) => Effect.map(CurrentRevalidation, (policy) => policy?.forKey(key))

export const forceInput = (key: DataKey) =>
  Effect.map(CurrentRevalidation, (policy) => policy?.inputs === "all" || policy?.inputs.has(key) === true)

export interface Intent {
  readonly force: boolean
  readonly policy?: Revalidation | undefined
}

/** A replacement inherits all obligations of the readers it takes over.
 * Its own write boundary applies to all nested reads, even a newly forced one. */
export const replacement = (policy: Revalidation | undefined, prior: Intent) => {
  if (!policy) return prior.policy
  const previous = prior.policy?.inputs
  if (!previous || policy.inputs === "all" || coversInputs(policy.inputs, previous)) return policy
  const inputs = previous === "all" ? "all" : new Set([...policy.inputs, ...previous])
  const combined: Revalidation = {
    ...policy,
    inputs,
    // It also answers for the inputs of the load it replaces, which no expiry of its own names.
    renewed: undefined,
    answering: undefined,
    forKey: (key) => (policy.forKey(key) === policy ? combined : policy.forKey(key)),
  }
  return combined
}

export const covers = (active: Intent, needed: Intent) =>
  (!needed.force || active.force) && coversInputs(active.policy?.inputs, needed.policy?.inputs)

const coversInputs = (active: Inputs | undefined, needed: Inputs | undefined) =>
  needed === undefined || active === "all" || (needed !== "all" && Array.from(needed).every((key) => active?.has(key)))
