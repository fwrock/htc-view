/** Coalesce both snapshots and camera frames. One operation is in flight; each
 * completed initialization gets a frame before another snapshot replaces it,
 * so a producer faster than indexing cannot starve the display. */
export class SceneQueue<D, F> {
  private dataset: D | undefined
  private frame: F | undefined
  private busy = false
  private ready = false
  private frameAfterInit = false
  private sendDataset: (dataset: D) => void
  private sendFrame: (frame: F) => void

  constructor(
    sendDataset: (dataset: D) => void,
    sendFrame: (frame: F) => void
  ) {
    this.sendDataset = sendDataset
    this.sendFrame = sendFrame
  }
  updateDataset(dataset: D) {
    this.dataset = dataset
    this.flush()
  }
  updateFrame(frame: F) {
    this.frame = frame
    this.flush()
  }
  completeInit() {
    this.busy = false
    this.ready = true
    this.frameAfterInit = true
    this.flush()
  }
  completeFrame() {
    this.busy = false
    this.flush()
  }
  private flush() {
    if (this.busy) return
    if (
      this.ready &&
      this.frame !== undefined &&
      (this.frameAfterInit || this.dataset === undefined)
    ) {
      const frame = this.frame
      this.frame = undefined
      this.frameAfterInit = false
      this.busy = true
      this.sendFrame(frame)
    } else if (this.dataset !== undefined) {
      const dataset = this.dataset
      this.dataset = undefined
      this.ready = false
      this.busy = true
      this.sendDataset(dataset)
    }
  }
}
