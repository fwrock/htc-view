import type { LiveEnvelope } from "../types/live"
import type { LinksTable, NodesTable } from "../types/replay"

/** Activity categories of the "Pulso" view. Index = position in `PULSE_CATEGORIES`. */
export const PULSE_CATEGORIES = ["home", "work", "school", "other", "travel"] as const
export type PulseCategory = (typeof PULSE_CATEGORIES)[number]
const CAT = { home: 0, work: 1, school: 2, other: 3, travel: 4 } as const

export function categorize(activityType: unknown): number {
  const t = typeof activityType === "string" ? activityType.toLowerCase() : ""
  if (/^h$|home|casa|resid/.test(t)) return CAT.home
  if (/^w$|work|trabalho|job|office/.test(t)) return CAT.work
  if (/educ|school|escola|study|univers|college/.test(t)) return CAT.school
  return CAT.other
}

/** How long (simulated ticks) a finished trip stays in memory, a bit more than its fading tail. */
export const TRIP_KEEP_TICKS = 3600

/** One row of `persons.json` (written by the htc-replay ETL): a person's first plan activity. */
export interface PersonStart { personId: string; activityType: string; nodeId: string }

export interface PulsePoint { lon: number; lat: number; counts: Uint32Array }
export interface PulseSample { tick: number; counts: number[] }
/** One trip between two nodes. `t0`/`t1` are simulation ticks; the head of the trace is
 * interpolated between them while the trail fades behind it. */
export interface PulseTrip { from: [number, number]; to: [number, number]; fromNode: number; toNode: number; t0: number; t1: number }
/** A trip that has started but not finished: origin and (when the engine reported it) the
 * destination. Drawn as a faint origin–destination line until the arrival is known. */
export interface PulseOpenTrip { from: [number, number]; to: [number, number]; t0: number }
/** One link a person's vehicle entered: the street shape and when the vehicle was on it. */
export interface PulseCarRun { path: [number, number][]; t0: number; t1: number }
/** Cumulative origin–destination flow between two nodes (finished trips, whole day so far). */
export interface PulseOd { from: [number, number]; to: [number, number]; n: number }
export interface PulseSnapshot {
  tick: number
  trips: PulseTrip[]
  openTrips: PulseOpenTrip[]
  /** Recent links of vehicles that carry a located person, following real streets. */
  carRuns: PulseCarRun[]
  /** Top origin–destination pairs by number of finished trips. */
  od: PulseOd[]
  totals: number[]
  population: number
  /** People the scenario declares; 0 when unknown. `population` of them are located so far. */
  expected: number
  points: PulsePoint[]
  timeline: PulseSample[]
}

const d0 = (env: LiveEnvelope) => env.data
const asId = (v: unknown): string | undefined =>
  typeof v === "string" && v ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : undefined

/** Where every person currently is, by activity, built from `person_activity_start` (stay at a
 * node for a purpose) and `person_trip_started` / `person_walking_start` (in transit). Unlike
 * the segment/transit stores this is *not* windowed: it keeps the latest state per person, so
 * it stays O(population) and answers "where is everyone right now". A traveling person is
 * drawn at the node of their last activity (their origin) — in-transit positions are the
 * vehicles' job. */
export class PersonActivityStore {
  private readonly nodeIndex = new Map<string, number>()
  private readonly state = new Map<string, { cat: number; node: number; tick: number }>()
  private readonly totals = [0, 0, 0, 0, 0]
  private readonly timeline: PulseSample[] = []
  /** Trip in progress per person: where the person last was and since when. Walking legs
   * advance it (a walk's destination is known at its start); the next `person_activity_start`
   * closes whatever is left. */
  private readonly pending = new Map<string, { node: number; t0: number; dest?: number; o: number }>()
  private trips: PulseTrip[] = []
  private expected = 0
  private latestTick = 0
  private lastBucket = -1

  constructor(
    private readonly nodes: NodesTable,
    private readonly simulationId?: string,
    private readonly bucketTicks = 900,
    /** A person "in transit" with no new event for this many ticks is dropped back to
     * "not located": their arrival event was probably lost (live is best effort), and counting
     * them as traveling forever would be wrong. 0 disables the expiry. */
    private readonly travelExpiryTicks = 0,
    /** Link shapes for `carRuns`; without them only O-D lines are drawn. */
    private readonly links?: LinksTable,
    private readonly ticksPerSecond = 1
  ) {
    for (let i = 0; i < nodes.length; i++) this.nodeIndex.set(nodes.nodeId[i]!, i)
    if (links) for (let i = 0; i < links.length; i++) this.linkIndex.set(links.linkId[i]!, i)
  }

  private readonly linkIndex = new Map<string, number>()
  /** vehicle id -> person it carries on the current trip (from `person_trip_started.vehicle_id`). */
  private readonly vehiclePerson = new Map<string, string>()
  /** vehicle id -> its most recent links (bounded); only kept for vehicles carrying a located person. */
  private readonly vehicleRuns = new Map<string, PulseCarRun[]>()
  private finishedRuns: PulseCarRun[] = []

  private onEnterLink(d: Record<string, unknown>, tick: number) {
    const v = asId(d.car_id)
    if (!v || !this.vehiclePerson.has(v) || !this.links) return
    const li = this.linkIndex.get(asId(d.link_id) ?? "")
    if (li === undefined) return
    const l = this.links
    const street = l.roadNetwork?.links[l.linkId[li]!]?.coordinates as [number, number][] | undefined
    const path: [number, number][] = street && street.length > 1 ? street : [[l.lon0[li]!, l.lat0[li]!], [l.lon1[li]!, l.lat1[li]!]]
    const tt = typeof d.travel_time === "number" && d.travel_time > 0 ? d.travel_time : 1
    const runs = this.vehicleRuns.get(v) ?? []
    runs.push({ path, t0: tick, t1: tick + Math.max(1, Math.round(tt * this.ticksPerSecond)) })
    if (runs.length > 24) runs.shift()
    this.vehicleRuns.set(v, runs)
  }

  private hasRuns(person: string): boolean {
    for (const [v, p] of this.vehiclePerson) if (p === person && (this.vehicleRuns.get(v)?.length ?? 0) > 0) return true
    return false
  }

  private releaseVehicle(person: string) {
    for (const [v, p] of this.vehiclePerson) if (p === person) {
      // Keep the links of a finished trip so its trail fades out instead of vanishing on arrival.
      this.finishedRuns.push(...(this.vehicleRuns.get(v) ?? []))
      this.vehiclePerson.delete(v)
      this.vehicleRuns.delete(v)
    }
  }

  /** Total population the scenario declares (rows of `persons.json`). Nobody is *placed* from
   * it: a person is drawn only after a real event reports where they are, so the view never
   * shows a guess as if it were data. The gap (expected − located) is shown to the user. */
  setExpected(total: number): void { this.expected = total }

  ingest(env: LiveEnvelope): void {
    if (this.simulationId && env.simulationId !== this.simulationId) return
    const label = env.label
    if (label === "enter_link" || d0(env).event_type === "enter_link") {
      if (Number.isFinite(env.tick)) this.onEnterLink(env.data, env.tick)
      return
    }
    const start = label === "person_activity_start"
    const walk = label === "person_walking_start"
    const trip = label === "person_trip_started" || walk
    if (!start && !trip) return
    if (!Number.isFinite(env.tick)) return
    const d = env.data
    const person = asId(d.person_id) ?? env.entityId
    if (!person) return
    const prev = this.state.get(person)
    if (prev && env.tick < prev.tick) return // stale / out-of-order
    let node = prev?.node ?? -1
    let cat = CAT.travel as number
    if (start) {
      const idx = this.nodeIndex.get(asId(d.node_id) ?? "")
      if (idx === undefined) return
      node = idx
      cat = categorize(d.activity_type)
    }
    if (label === "person_trip_started") {
      // origin_node/destination_node come from the engine; a person first seen mid-trip can
      // be located at the origin instead of staying unknown until the trip ends.
      const o = this.nodeIndex.get(asId(d.origin_node) ?? "")
      if (o !== undefined) node = o
    }
    if (node < 0) return // traveling but never located: nothing to draw yet
    this.recordTrip(person, label, node, env.tick, d)
    if (prev) this.totals[prev.cat]!--
    this.totals[cat]!++
    this.state.set(person, { cat, node, tick: env.tick })
    this.advance(env.tick)
  }

  private recordTrip(person: string, label: string, node: number, tick: number, d: Record<string, unknown>) {
    if (label === "person_trip_started") {
      // Destination of what is on screen now: the trip's final Activity when the engine could
      // see it, else where this leg ends (walk destination / transit alighting stop).
      const dest = this.nodeIndex.get(asId(d.destination_node) ?? "") ?? this.nodeIndex.get(asId(d.leg_destination_node) ?? "")
      // A new leg starting means the previous one ended here: keep it as a finished trace.
      const prevLeg = this.pending.get(person)
      if (prevLeg && prevLeg.node !== node && tick > prevLeg.t0 && !this.hasRuns(person)) this.addTrip(prevLeg.node, node, prevLeg.t0, tick)
      // `o` is where the whole trip began; later legs keep it so the OD count uses the trip's origin.
      this.pending.set(person, { node, t0: tick, dest, o: prevLeg?.o ?? node }) // `node` = this leg's origin
      const vehicle = asId(d.vehicle_id)
      this.releaseVehicle(person)
      if (vehicle) this.vehiclePerson.set(vehicle, person)
    } else if (label === "person_walking_start") {
      const from = this.nodeIndex.get(asId(d.origin) ?? ""), to = this.nodeIndex.get(asId(d.destination) ?? "")
      const arrival = typeof d.arrival_tick === "number" ? d.arrival_tick : NaN
      if (from === undefined || to === undefined || !(arrival > tick)) return
      this.addTrip(from, to, tick, arrival)
      const before = this.pending.get(person)
      this.pending.set(person, { node: to, t0: arrival, dest: before?.dest, o: before?.o ?? from }) // a later leg (bus, metro) starts here
    } else {
      const p = this.pending.get(person)
      // A trip that followed its vehicle's real links is already drawn from `carRuns`; a chord
      // on top would draw it twice.
      if (p && p.node !== node && tick > p.t0 && !this.hasRuns(person)) this.addTrip(p.node, node, p.t0, tick)
      if (p && p.o !== node) this.countOd(p.o, node)
      this.pending.delete(person)
      this.releaseVehicle(person)
    }
  }

  private readonly odCounts = new Map<number, { a: number; b: number; n: number }>()

  private countOd(a: number, b: number) {
    const k = a * this.nodes.length + b
    const c = this.odCounts.get(k)
    if (c) c.n++
    else this.odCounts.set(k, { a, b, n: 1 })
  }

  private addTrip(a: number, b: number, t0: number, t1: number) {
    this.trips.push({ from: [this.nodes.lon[a]!, this.nodes.lat[a]!], to: [this.nodes.lon[b]!, this.nodes.lat[b]!], fromNode: a, toNode: b, t0, t1 })
  }

  private advance(tick: number) {
    if (tick > this.latestTick) this.latestTick = tick
    const bucket = Math.floor(this.latestTick / this.bucketTicks)
    if (bucket !== this.lastBucket) {
      this.lastBucket = bucket
      this.timeline.push({ tick: bucket * this.bucketTicks, counts: [...this.totals] })
    } else if (this.timeline.length) {
      this.timeline[this.timeline.length - 1]!.counts = [...this.totals]
    }
  }

  /** Removes people stuck "in transit" past `travelExpiryTicks` (see the constructor). */
  private expireStaleTravel() {
    if (this.travelExpiryTicks <= 0) return
    const cutoff = this.latestTick - this.travelExpiryTicks
    for (const [person, st] of this.state) {
      if (st.cat !== CAT.travel || st.tick >= cutoff) continue
      this.totals[st.cat]!--
      this.state.delete(person)
      this.pending.delete(person)
      this.releaseVehicle(person)
    }
  }

  snapshot(): PulseSnapshot {
    this.expireStaleTravel()
    const byNode = new Map<number, Uint32Array>()
    for (const s of this.state.values()) {
      let c = byNode.get(s.node)
      if (!c) byNode.set(s.node, (c = new Uint32Array(PULSE_CATEGORIES.length)))
      c[s.cat]!++
    }
    const points: PulsePoint[] = []
    for (const [n, counts] of byNode)
      points.push({ lon: this.nodes.lon[n]!, lat: this.nodes.lat[n]!, counts })
    // Keep only trips that can still be visible (see TRIP_KEEP_TICKS); bounds memory.
    const horizon = this.latestTick - TRIP_KEEP_TICKS
    this.trips = this.trips.filter(t => t.t1 >= horizon)
    this.finishedRuns = this.finishedRuns.filter(r => r.t1 >= this.latestTick - TRIP_KEEP_TICKS)
    const carRuns: PulseCarRun[] = [...this.finishedRuns]
    const withRuns = new Set<string>()
    for (const [v, runs] of this.vehicleRuns) {
      carRuns.push(...runs)
      const person = this.vehiclePerson.get(v)
      if (person && runs.length) withRuns.add(person)
    }
    const openTrips: PulseOpenTrip[] = []
    for (const [person, p] of this.pending) {
      if (withRuns.has(person)) continue // the vehicle's own links are the better trace
      // t0 in the future = a walking leg whose arrival we already know; it is in `trips`.
      if (p.dest === undefined || p.dest === p.node || p.t0 > this.latestTick) continue
      openTrips.push({ from: [this.nodes.lon[p.node]!, this.nodes.lat[p.node]!], to: [this.nodes.lon[p.dest]!, this.nodes.lat[p.dest]!], t0: p.t0 })
    }
    const od = [...this.odCounts.values()].sort((x, y) => y.n - x.n).slice(0, 400).map(c => ({
      from: [this.nodes.lon[c.a]!, this.nodes.lat[c.a]!] as [number, number],
      to: [this.nodes.lon[c.b]!, this.nodes.lat[c.b]!] as [number, number],
      n: c.n,
    }))
    return {
      tick: this.latestTick,
      od,
      trips: this.trips.slice(),
      openTrips,
      carRuns,
      totals: [...this.totals],
      population: this.state.size,
      expected: this.expected,
      points,
      timeline: this.timeline.slice(),
    }
  }
}
