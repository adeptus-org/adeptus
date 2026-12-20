import { Effect, HashMap, Layer, Option, Schema } from "effect"
import { CacheStorageError } from "../../core/cache/CacheStorage"
import { DataKey } from "../../core/Ids"
import { AtomicStorage, nextMarker } from "./Atomic"

const store = "entries"
const text = /*#__PURE__*/ Schema.decodeUnknownOption(Schema.String)

const open = (name: string) =>
  Effect.callback<IDBDatabase, CacheStorageError>((resume) => {
    const fail = (cause: unknown) =>
      resume(Effect.fail(new CacheStorageError({ operation: "get", key: DataKey.make(name), cause })))
    try {
      const request = globalThis.indexedDB.open(name, 1)
      let blocked = false
      request.onblocked = () => {
        blocked = true
        fail(new Error("IndexedDB upgrade blocked"))
      }
      request.onupgradeneeded = () => {
        if (blocked) request.transaction?.abort()
        else request.result.createObjectStore(store)
      }
      request.onerror = () => fail(request.error)
      request.onsuccess = () => {
        const db = request.result
        if (blocked || !db.objectStoreNames.contains(store)) {
          db.close()
          if (!blocked) fail(new Error("Expected a dedicated Adeptus cache database"))
          return
        }
        db.onversionchange = () => db.close()
        resume(Effect.succeed(db))
      }
    } catch (cause) {
      fail(cause)
    }
  })

const backend = (db: IDBDatabase): AtomicStorage["Service"] => {
  const transaction = <A>(
    mode: IDBTransactionMode,
    key: DataKey,
    start: (entries: IDBObjectStore, complete: (answer: A) => void, abort: (cause: unknown) => void) => void,
  ) =>
    Effect.callback<A, CacheStorageError>((resume) => {
      const fail = (cause: unknown) =>
        resume(Effect.fail(new CacheStorageError({ operation: mode === "readonly" ? "get" : "set", key, cause })))
      try {
        const tx = db.transaction(store, mode)
        let failure: unknown
        const abort = (cause: unknown) => {
          failure = cause
          tx.abort()
        }
        tx.onabort = () => fail(failure ?? tx.error)
        try {
          start(
            tx.objectStore(store),
            (answer) => {
              tx.oncomplete = () => resume(Effect.succeed(answer))
            },
            abort,
          )
        } catch (cause) {
          abort(cause)
        }
      } catch (cause) {
        fail(cause)
      }
    })

  const read = (
    entries: IDBObjectStore,
    key: DataKey,
    accept: (value: string | undefined) => void,
    abort: (cause: unknown) => void,
  ) => {
    const request = entries.get(key)
    request.onsuccess = () => {
      const raw: unknown = request.result
      if (raw === undefined) return accept(undefined)
      const value = text(raw)
      if (Option.isNone(value)) return abort(new Error("Invalid IndexedDB cache record"))
      accept(value.value)
    }
  }

  return AtomicStorage.of({
    read: (key) => transaction("readonly", key, (entries, complete, abort) => read(entries, key, complete, abort)),
    commit: ({ checks, writes, advance = [] }) => {
      const mode = advance.length || HashMap.size(writes) ? "readwrite" : "readonly"
      const key = advance[0] ?? HashMap.keys(writes).next().value ?? HashMap.keys(checks).next().value
      if (key === undefined) return Effect.succeed(true)
      return transaction(mode, key, (entries, complete, abort) => {
        // Queue writes in the last success callback while this transaction
        // is still active. Only oncomplete acknowledges the whole batch.
        const publish = () => {
          try {
            for (const key of advance) {
              read(
                entries,
                key,
                (marker) => {
                  try {
                    entries.put(nextMarker(marker), key)
                  } catch (cause) {
                    abort(cause)
                  }
                },
                abort,
              )
            }
            for (const [key, value] of writes) {
              if (value === undefined) entries.delete(key)
              else entries.put(value, key)
            }
            complete(true)
          } catch (cause) {
            abort(cause)
          }
        }
        let remaining = HashMap.size(checks)
        if (!remaining) return publish()
        let matches = true
        for (const [key, expected] of checks) {
          read(
            entries,
            key,
            (value) => {
              if (value !== expected) matches = false
              if (--remaining === 0) {
                if (matches) publish()
                else complete(false)
              }
            },
            abort,
          )
        }
      })
    },
  })
}

/**
 * Transactional storage for windows sharing a dedicated IndexedDB database.
 * Opening the database can fail. The Layer closes its connection on release.
 *
 * @since 0.4.0
 * @category Cache
 */
export const indexedDB = (name: string): Layer.Layer<AtomicStorage, CacheStorageError> =>
  Layer.effect(
    AtomicStorage,
    Effect.map(
      Effect.acquireRelease(open(name), (db) => Effect.sync(() => db.close())),
      backend,
    ),
  )
