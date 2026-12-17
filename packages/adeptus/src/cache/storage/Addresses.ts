import { DataKey } from "../../core/Ids"

/** Where a session's names live in the storage: its own partition, the version and the
 * expiry of each name apart from its value. */
export const keysOf = (identity: string, atomic: boolean) => {
  return addresses(`${atomic ? "atomic-v3:" : "adeptus-v3:"}${identity.length}:${identity}`)
}

export const addresses = (partition: string) => {
  const values = `${partition}:value:`
  const versions = `${partition}:version:`
  return {
    partition,
    value: (name: string) => DataKey.make(`${values}${name}`),
    version: (name: string) => DataKey.make(`${versions}${name}`),
    evidence: (name: string) => DataKey.make(`${partition}:evidence:${name}`),
    graph: (id: string) => DataKey.make(`${partition}:graph:${id}`),
    family: (name: string) => DataKey.make(`${partition}:family:${name}`),
    expiry: (name: string) => DataKey.make(`${partition}:expiry:${name}`),
    /** What changes with every expiry, of any name, by any writer. */
    expiries: DataKey.make(`${partition}:expiries`),
    /** Whether a storage key is the version of one of this session's names. */
    isVersion: (key: string) => key.startsWith(versions),
    /** The name a version key of this session is the version of. */
    nameOfVersion: (key: string) => key.slice(versions.length),
  }
}
