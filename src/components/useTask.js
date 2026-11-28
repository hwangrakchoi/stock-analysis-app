import { useEffect, useRef, useState } from 'react'
import { runTask } from '../workers/client.js'

// A manually started, cancellable worker job. Results are dropped when `resetKey` changes.
export function useTask(resetKey) {
  const [state, setState] = useState({ key: null })
  const controller = useRef(null)
  useEffect(() => () => controller.current?.abort(), [resetKey])
  const run = (task, payload, onDone) => {
    controller.current?.abort()
    const own = new AbortController()
    controller.current = own
    setState({ key: resetKey, running: true, progress: 0 })
    runTask(task, payload, {
      signal: own.signal,
      onProgress: (progress) => setState((s) => (own.signal.aborted ? s : { ...s, progress })),
    }).then(
      (result) => {
        setState({ key: resetKey, result })
        onDone?.(result)
      },
      (error) => {
        if (controller.current !== own) return
        setState(error.name === 'AbortError' ? { key: resetKey } : { key: resetKey, error: error.message })
      },
    )
  }
  return { ...(state.key === resetKey ? state : {}), run, cancel: () => controller.current?.abort() }
}
