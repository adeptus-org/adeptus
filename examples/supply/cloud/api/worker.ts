import { DurableObject } from "cloudflare:workers"
import {
  createSupplyBackend,
  handleCart,
  type Bag,
  type CartLine,
  type CartOperation,
} from "../../src/server/backend.ts"

interface Env {
  CARTS: DurableObjectNamespace<SupplyCart>
}

/** One object per bag. Row order preserves the order in which items were added. */
export class SupplyCart extends DurableObject<Env> {
  private readonly bag: Bag

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const sql = ctx.storage.sql
    sql.exec("CREATE TABLE IF NOT EXISTS lines (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
    this.bag = {
      get(id) {
        const [row] = sql.exec<{ data: string }>("SELECT data FROM lines WHERE id = ?", id).toArray()
        return row ? (JSON.parse(row.data) as CartLine) : undefined
      },
      set(id, line) {
        sql.exec(
          "INSERT INTO lines (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
          id,
          JSON.stringify(line),
        )
      },
      delete(id) {
        sql.exec("DELETE FROM lines WHERE id = ?", id)
      },
      values() {
        return sql
          .exec<{ data: string }>("SELECT data FROM lines ORDER BY rowid")
          .toArray()
          .map((row) => JSON.parse(row.data) as CartLine)
      },
    }
  }

  cart(operation?: CartOperation) {
    return this.ctx.storage.transactionSync(() => handleCart(this.bag, operation))
  }
}

export default {
  fetch(request: Request, env: Env) {
    const backend = createSupplyBackend({
      defaultProfile: "real",
      carts: (id, operation) => env.CARTS.getByName(id).cart(operation),
    })
    return backend(request)
  },
}
