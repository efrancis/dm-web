/**
 * JSON for object graphs: the game's state shares objects (an item is in a
 * slot or on the floor and also in a projectile; timeline events point at
 * groups, projectiles and explosions, and champions at their events), so
 * plain JSON would duplicate them. Every object and array goes into a
 * table once; values refer to it as { "$": index }. Maps are written as
 * { "$map": [[key, value], ...] }. Only plain data is supported: no class
 * instances, functions, undefined array items or non-finite numbers.
 */

export interface EncodedGraph {
  readonly root: unknown
  readonly table: unknown[]
}

type Ref = { $: number }

export function encodeGraph(root: unknown): EncodedGraph {
  const table: unknown[] = []
  const ids = new Map<object, number>()
  const encode = (value: unknown): unknown => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new Error(`Can't save the number ${value}`)
      return value
    }
    if (typeof value !== 'object') throw new Error(`Can't save a ${typeof value}`)
    const known = ids.get(value)
    if (known !== undefined) return { $: known } satisfies Ref
    const id = table.length
    ids.set(value, id)
    table.push(null)
    if (Array.isArray(value)) {
      table[id] = value.map(encode)
    } else if (value instanceof Map) {
      table[id] = { $map: [...value].map(([k, v]) => [encode(k), encode(v)]) }
    } else {
      const proto = Object.getPrototypeOf(value)
      if (proto !== Object.prototype && proto !== null) throw new Error(`Can't save an instance of ${proto?.constructor?.name}`)
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = encode(v)
      table[id] = out
    }
    return { $: id } satisfies Ref
  }
  return { root: encode(root), table }
}

export function decodeGraph(graph: EncodedGraph): unknown {
  const built: unknown[] = new Array(graph.table.length)
  const isRef = (v: unknown): v is Ref => typeof v === 'object' && v !== null && !Array.isArray(v) && typeof (v as Ref).$ === 'number' && Object.keys(v).length === 1
  // First create every object (so references can point forward), then fill them in.
  graph.table.forEach((entry, id) => {
    if (Array.isArray(entry)) built[id] = []
    else if (entry && typeof entry === 'object' && '$map' in entry) built[id] = new Map()
    else built[id] = {}
  })
  const decode = (v: unknown): unknown => (isRef(v) ? built[v.$] : v)
  graph.table.forEach((entry, id) => {
    const target = built[id]
    if (Array.isArray(entry)) (target as unknown[]).push(...entry.map(decode))
    else if (target instanceof Map) for (const [k, v] of (entry as { $map: [unknown, unknown][] }).$map) target.set(decode(k), decode(v))
    else for (const [k, v] of Object.entries(entry as object)) (target as Record<string, unknown>)[k] = decode(v)
  })
  return decode(graph.root)
}
