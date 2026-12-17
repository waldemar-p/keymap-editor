<script lang="ts">
  import {
    fetchFirmwareStatus,
    startFirmwareBuild,
    type LocalFirmwareStatus
  } from '../api.js'
  import Button from './Common/Button.svelte'
  import Spinner from './Common/Spinner.svelte'

  const POLL_MS = 2000
  const LOG_LINES = 60

  interface Props {
    /** The draft has changes not yet written; the build reads the files on disk, so they are written first. */
    dirty: boolean
    saving: boolean
    /** Writes the files; resolves true when they were written and reloaded. */
    write: () => Promise<boolean>
  }

  let { dirty, saving, write }: Props = $props()

  /** undefined while loading, null when the API has no build server. */
  let status = $state<LocalFirmwareStatus | null | undefined>(undefined)
  /** A failed status load; the retry below clears it. */
  let error = $state('')
  /** A failed build start; only the next start clears it. */
  let startError = $state('')
  /** Bumped after every status answer, so the next poll waits for the previous one. */
  let answers = $state(0)

  const running = $derived(status?.state === 'running')
  const logTail = $derived(status ? status.log.slice(-LOG_LINES).join('\n') : '')

  async function refresh() {
    try {
      status = await fetchFirmwareStatus()
      error = ''
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    } finally {
      answers++
    }
  }

  async function build() {
    if (dirty && !(await write())) return
    try {
      status = await startFirmwareBuild()
      startError = ''
    } catch (err) {
      startError = err instanceof Error ? err.message : String(err)
    }
  }

  $effect(() => {
    void refresh()
  })

  // Poll while a build runs, and retry while the build server cannot be reached.
  $effect(() => {
    void answers
    if (!running && !error) return
    const timer = window.setTimeout(() => void refresh(), POLL_MS)
    return () => window.clearTimeout(timer)
  })
</script>

{#if status !== null}
  <Button
    title={dirty
      ? 'Write the files, then build the firmware from the zmk-config on disk'
      : 'Build the firmware from the zmk-config on disk into the firmware folder'}
    disabled={!status || saving || running}
    onclick={() => void build()}
  >
    {running ? 'Building' : dirty ? 'Write & build' : 'Build firmware'}
    {#if running}<Spinner />{/if}
  </Button>
  {#if startError || error}
    <span class="hint failure" role="alert">{startError || error}</span>
  {:else if status && status.state !== 'idle'}
    <details class="result {status.state}">
      <summary>
        {#if status.state === 'running'}
          Log
        {:else if status.state === 'success'}
          Built {status.files.length} {status.files.length === 1 ? 'file' : 'files'}
        {:else}
          Build failed
        {/if}
      </summary>
      <div class="panel">
        {#if status.state === 'success'}
          <ul class="built">
            {#each status.files as file}<li>{status.dir}/<strong>{file}</strong></li>{/each}
          </ul>
        {/if}
        <pre>{logTail}</pre>
      </div>
    </details>
  {/if}
{/if}

<style>
  .hint,
  summary {
    font-size: var(--font-sm);
    color: var(--text-muted);
    white-space: nowrap;
  }

  .failure,
  .result.failure summary {
    color: var(--danger-ink);
  }

  .result {
    position: relative;
  }

  summary {
    cursor: pointer;
  }

  .result.success summary {
    color: var(--accent-strong);
  }

  .panel {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 20;
    width: min(70ch, 90vw);
    padding: 8px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--surface);
    box-shadow: 0 4px 16px rgb(0 0 0 / 0.15);
  }

  .built {
    margin: 0 0 8px;
    padding: 6px 8px 6px 24px;
    border: 1px solid var(--accent);
    border-radius: 5px;
    background: color-mix(in srgb, var(--accent) 12%, var(--surface));
    color: var(--accent-strong);
    font-size: var(--font-sm);
  }

  pre {
    max-height: 40vh;
    margin: 0;
    overflow: auto;
    font-size: var(--font-xs);
    white-space: pre-wrap;
    word-break: break-all;
  }
</style>
