// One worker per job, so cancelling a job is simply terminating its worker
export function runTask(task, payload, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./research.worker.js', import.meta.url), { type: 'module' })
    const finish = (settle, value) => {
      worker.terminate()
      settle(value)
    }
    const abort = () => finish(reject, new DOMException('Cancelled', 'AbortError'))
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }) => {
      if (data.error !== undefined) finish(reject, new Error(data.error))
      else if (data.result !== undefined) finish(resolve, data.result)
      else onProgress?.(data.progress)
    }
    worker.onerror = (event) => finish(reject, new Error(event.message || 'Worker failed'))
    worker.postMessage({ id: 1, task, payload })
  })
}
