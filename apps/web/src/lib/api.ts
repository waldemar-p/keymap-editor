import * as config from './config'

export function loadKeymap() {
  return fetch(`${config.apiBaseUrl}/keymap`).then(response => {
    if (!response.ok) {
      throw new Error(`Failed to load keymap (${response.status})`)
    }
    return response.json()
  })
}

export function loadLayout() {
  return fetch(`${config.apiBaseUrl}/layout`).then(response => {
    if (!response.ok) {
      throw new Error(`Failed to load layout (${response.status})`)
    }
    return response.json()
  })
}

export type LocalFirmwareStatus = {
  state: 'idle' | 'running' | 'success' | 'failure'
  startedAt: string | null
  finishedAt: string | null
  /** Host folder the built files land in. */
  dir: string
  files: string[]
  log: string[]
}

/** Local firmware build server status; null when the API has no build server (404). */
export async function fetchFirmwareStatus(): Promise<LocalFirmwareStatus | null> {
  const response = await fetch(`${config.apiBaseUrl}/firmware/status`)
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Failed to load firmware status (${response.status})`)
  return response.json()
}

/** Start a build; a build already running (409) also returns its status. */
export async function startFirmwareBuild(): Promise<LocalFirmwareStatus> {
  const response = await fetch(`${config.apiBaseUrl}/firmware/build`, { method: 'POST' })
  if (response.status !== 202 && response.status !== 409) {
    throw new Error(`Failed to start the firmware build (${response.status})`)
  }
  return response.json()
}

/** Re-read local layout + keymap after a successful Write files. */
export async function reloadLocalKeyboard() {
  const [layout, keymap] = await Promise.all([loadLayout(), loadKeymap()])
  return { layout, keymap }
}
