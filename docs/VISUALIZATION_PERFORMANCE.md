# Live and replay visualization performance

HTC View uses MapLibre for the basemap and deck.gl for simulation layers. The
performance work applies to `apps/web/components/live`, including the general live
viewer, managed native live viewer, and replay viewer. The older standalone
`htc-replay/web` frontend has not been changed.

## Rendering path

- All vehicle representations share worker-side interpolation, spatial culling,
  temporal filtering, lane offsets and headings. Circles and congestion heatmaps
  consume binary attributes. Sprites, shapes and emission heatmaps materialize
  objects only for active vehicles in the viewport.
- The spatial grid indexes full path bounds, including curves and long links.
  Large boxes use a bounded overflow list; queries deduplicate cell hits. A time
  index lets replay choose the smaller spatial or temporal candidate set.
- One vehicle is emitted at shared event boundaries. Frames retain their source
  segment table so a live snapshot replacement cannot change their metadata.
- One worker remains mounted across live snapshots. Packing and indexing run in
  the worker. Static road/speed/lane configuration is sent separately when it
  changes. Camera/time requests have at most one in flight and one pending; the
  newest pending request runs on completion, including when playback is paused.
  Snapshot replacements also coalesce. Each completed initialization gets a frame
  before a pending replacement, preventing display starvation under a fast feed.
- New datasets retain the displayed frame until their replacement is available.
  Revision checks reject responses from an older dataset.
- Lane markings and sidewalks query a cached static link index. Rail beds and
  steel rails retain their buffers across camera changes. Sleepers are a separate
  layer, generated only for visible tracks clipped to the detail window.
- Vehicle layers and city color buffers are memoized to avoid regenerating GPU
  attributes on unrelated camera/hover renders.

## Live clock and remaining costs

The live clock interpolates between observed ticks over the recent snapshot
interval (normally 500 ms). This deliberately adds a small visual delay. It never
predicts past the newest received tick and stops when observations stop; a rewind
resets the clock. Both live entry points use this clock.

Snapshots are skipped when no envelopes have arrived. They are still full bounded
segment-table replacements when events arrive: this change does **not** implement
an incremental event/delta protocol. Snapshot materialization, structured cloning,
walking-scene preparation and first-time static geometry indexing can still be
expensive on large inputs. Incremental worker ingestion and moving walking/detail
preparation off the main thread remain possible next steps after profiling.

The 300,000-entity frame cap remains. Detailed icons still require GPU uploads for
changed frames. Indexing uses more memory and startup work to make repeated camera
and animation queries cheaper. A rich 3D scene would add its own GPU cost.

## Validation

Run from `htc-ui`:

```sh
npm run typecheck -w web
npm run test:replay -w web
npm run build -w web
```

`tests/map-performance.test.mjs` covers conservative culling, long-link overflow,
curves, reverse headings, frame metadata, event boundaries, paused camera request
coalescing, time seeks, live interpolation, and clipped rail details. Existing
road, pedestrian, lane, transit and replay tests also exercise the shared path.

Local Chromium acceptance used the bundled `htc_qa_full` replay: seek to tick 1870,
confirm visible entities, switch circle/shape/sprite, zoom, drag, and focus vehicles.
The live acceptance used a mocked WebSocket carrying ten events spaced 600 ms
apart; several snapshot replacements used the same mounted worker, entities stayed
visible, and requested ticks included interpolated values. Neither check reported
JavaScript exceptions. This is not a real-engine live throughput benchmark.

An isolated Node calculation benchmark compared the worker at commit `4d25c9a`
with the spatial/temporal-index implementation on 40,000 curved roads, one segment per road,
a small viewport showing one entity, five warmup frames and 60 measured frames:

| Cost | Previous worker | Spatial-index worker |
| --- | ---: | ---: |
| Median frame calculation | 10.03 ms | 0.011 ms |
| P95 frame calculation | 12.24 ms | 0.056 ms |
| Initial indexing | 66 ms | 154 ms |

This measures worker CPU calculation only, excluding transport, React and drawing.
It does not establish an end-to-end FPS improvement. Headless Chromium used software
WebGL, so its frame timings should not be treated as target-device performance.

## Future 3D and environmental simulation

Buildings, trees, solar illumination/shadows and air/wind/pollutant fields are
future uses of the scene, not implemented by this performance change. Preserve a
shared coordinate system and simulation clock across these layers. Keep static
city geometry separate from dynamic mobility and environmental outputs, with
spatial tiles and zoom-dependent detail for each.

A future scene contract should carry building heights and geometry, vegetation
geometry and relevant attributes, units, altitude/elevation reference, and time
alignment. Wind or dispersion fields need an explicit spatial grid/mesh and
physical units; solar/shadow calculations need location, date/time and model
parameters. MapLibre/deck.gl would display these outputs; the scientific models
would produce them. Visual lighting alone is not a validated solar or air model.

## Geometry transfer and live entry

The simulator header keeps **Ver live (OSM)** available after refresh and before a
scenario is loaded. The live picker includes mounted scenarios; a loaded engine
scenario takes precedence over an unrelated draft selection.

Replay artifact responses negotiate gzip, carry versioned ETags and share a
64 MiB compressed-result cache. Live loading reports preparation and decoded-byte
transfer progress. Missing optional road-network/placement metadata returns 204;
server failures still surface as errors. Compression reduces transfer bytes; it
does not remove geometry parsing or initial indexing costs.

On 2026-12-03, 44 replay/rendering tests, 12 live/navigation/transfer tests, six
i18n tests and the production Next.js/TypeScript build passed. Reproduce the
additional checks with `npm run test:live -w web` and `npm run test:i18n -w web`.
