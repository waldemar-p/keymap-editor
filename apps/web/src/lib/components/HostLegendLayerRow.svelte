<script lang="ts">
  import {
    conditionalLayerHover,
    hostLegendTableRow,
    toggleShownLayer,
    type HostLegendColumn,
    type KeyBindingNode
  } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte.js'
  import { layerToneStyle } from '../layer-tone'
  import EyeToggle from './EyeToggle.svelte'
  import Icon from './Common/Icon.svelte'

  export type HostLegendLayerRowModel = {
    index: number
    name: string
    marked: boolean
    /** Unpublished key changes on this layer. */
    changed: number
    binding: KeyBindingNode | undefined
    /** Full rule sentence for the layer this rule turns on. */
    whenTitle?: string | null
    /** Partner row while the other side of a conditional layer is hovered. */
    peer?: boolean
  }

  interface Props {
    row: HostLegendLayerRowModel
    columns: HostLegendColumn[]
    interactive: boolean
    canDelete: boolean
    showAddColumn: boolean
    renamingIndex?: number | null
    editing?: string
    pendingDelete?: { index: number; name: string } | null
  }

  let {
    row,
    columns,
    interactive,
    canDelete,
    showAddColumn,
    renamingIndex = $bindable(null),
    editing = $bindable(''),
    pendingDelete = $bindable(null)
  }: Props = $props()

  const cells = $derived.by(() => {
    void editor.hostLayoutRevision
    const stacked = editor.multilangViewOn
    return hostLegendTableRow(row.binding, editor.hostLegend, { allWide: stacked })
  })
  const layer0Raw = $derived(editor.layerView.layer0Raw)

  function toggleLayer() {
    editor.layerView = toggleShownLayer(editor.layerView, row.index)
  }

  function setLayer0Raw(raw: boolean) {
    editor.layerView = { ...editor.layerView, layer0Raw: raw }
  }

  function hoverLayer() {
    editor.setLegendHover(
      conditionalLayerHover(row.index, editor.draftKeymap?.conditionalLayers ?? [])
    )
  }

  function clearHover() {
    editor.setLegendHover(null)
  }

  function cancelRename() {
    renamingIndex = null
    editing = ''
  }

  function finishRename() {
    if (renamingIndex !== row.index) return
    const name = editing
    cancelRename()
    editor.renameLayer(row.index, name)
  }

  function startRename(event: MouseEvent) {
    event.stopPropagation()
    pendingDelete = null
    renamingIndex = row.index
    editing = row.name
  }

  function requestDelete(event: MouseEvent) {
    event.stopPropagation()
    cancelRename()
    pendingDelete = { index: row.index, name: row.name }
  }

  function focusInput(node: HTMLInputElement) {
    node.focus()
    node.select()
  }

  function onRenameKey(event: KeyboardEvent) {
    if (event.key === 'Enter') finishRename()
    if (event.key === 'Escape') {
      event.stopPropagation()
      cancelRename()
    }
  }
</script>

<tr
  data-layer={row.index}
  class:off={!row.marked}
  class:raw={row.index === 0 && layer0Raw}
  class:when-then={!!row.whenTitle}
  class:when-peer={row.peer === true}
  style={editor.layerTonesOn || editor.changesViewOn ? layerToneStyle(row.index) : undefined}
  onmouseenter={interactive ? hoverLayer : undefined}
  onmouseleave={interactive ? clearHover : undefined}
>
  <th scope="row">
    <div class="row-head" data-tour={interactive && row.index === 0 ? 'layer-eye' : undefined}>
      {#if interactive}
        {#if row.index === 0}
          <div class="legend-mode" role="group" aria-label={`Layer ${row.name} legend`}>
            <button type="button" aria-pressed={!layer0Raw} onclick={() => setLayer0Raw(false)}>
              Glyphs
            </button>
            <button type="button" aria-pressed={layer0Raw} onclick={() => setLayer0Raw(true)}>
              Codes
            </button>
          </div>
        {:else}
          <EyeToggle
            on={row.marked}
            label={`Show ${row.name}`}
            onclick={toggleLayer}
          />
        {/if}
        {#if renamingIndex === row.index}
          <input
            use:focusInput
            class="name layer-name"
            value={editing}
            oninput={event => (editing = event.currentTarget.value)}
            onkeydown={onRenameKey}
          />
        {:else}
          <button
            type="button"
            class="layer-name"
            title={row.whenTitle ?? undefined}
            onclick={startRename}
          >
            {row.name}
          </button>
        {/if}
        {#if canDelete}
          <Icon
            name="times-circle"
            class="delete"
            title={`Delete layer ${row.name}`}
            onclick={requestDelete}
          />
        {/if}
      {:else}
        <span class="eye-spacer"></span>
        {row.name}
      {/if}
      {#if row.changed > 0}
        <span
          class="changed-count"
          aria-label={`${row.changed} changed ${row.changed === 1 ? 'key' : 'keys'}`}
        >{row.changed}</span>
      {/if}
    </div>
  </th>
  {#each columns as column, index (column.language)}
    {@const cell = cells.find(item => item.language === column.language)}
    <td
      class:second={column.language !== 'en'}
      class:off={!column.shown}
      class:narrow={!column.wide}
      class:lang-start={index > 0}
      class:dead={cell?.pairDead}
    >
      {cell?.pair ?? ''}
    </td>
    {#if column.wide}
      <td class="alt" class:off={!column.altGr} class:dead={cell?.altGrDead}>{cell?.altGr ?? ''}</td>
      <td class="alt" class:off={!column.altGrShift} class:dead={cell?.altGrShiftDead}>
        {cell?.altGrShift ?? ''}
      </td>
    {/if}
  {/each}
  {#if showAddColumn}
    <td class="lang-start"></td>
  {/if}
</tr>

<style>
  th,
  td {
    padding: 2px 5px;
    text-align: left;
    font-weight: 500;
    white-space: nowrap;
    border: 1px solid color-mix(in srgb, var(--shade) 8%, transparent);
  }

  td {
    font-family: var(--glyph-font, Inter, "Noto Sans", sans-serif);
  }

  tr {
    background-color: color-mix(in srgb, var(--layer-tone, transparent) 14%, transparent);
  }

  th {
    color: var(--text-muted);
    font-size: var(--font-xs);
    font-weight: 400;
  }

  .second {
    color: var(--accent);
  }

  td.lang-start {
    border-left: 2px solid color-mix(in srgb, var(--shade) 28%, transparent);
  }

  .alt {
    opacity: 0.75;
  }

  td.dead {
    color: var(--warn-ink);
    background: var(--warn-wash);
    box-shadow: inset 0 0 0 1px var(--warn-border);
  }

  .off {
    opacity: 0.4;
  }

  tr.raw td {
    opacity: 0.4;
  }

  tr.when-then,
  tr.when-peer {
    box-shadow: inset 3px 0 0 var(--accent);
  }

  .row-head {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  td.narrow {
    min-width: 0;
    width: 1%;
  }

  .legend-mode {
    display: inline-flex;
    flex: none;
    gap: 2px;
  }

  .legend-mode button {
    margin: 0;
    padding: 0 4px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-muted);
    font: inherit;
    font-size: var(--font-xs);
    cursor: pointer;
  }

  .legend-mode button:hover {
    background: var(--shade-wash-soft);
    color: var(--text);
  }

  .legend-mode button[aria-pressed='true'] {
    background: var(--shade-wash-soft);
    color: var(--text);
    font-weight: 600;
  }

  .eye-spacer {
    display: inline-block;
    width: 16px;
    height: 16px;
    padding: 1px;
  }

  .layer-name {
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: text;
  }

  input.layer-name {
    width: 8em;
    padding: 0 2px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--surface);
    color: var(--text);
    cursor: text;
  }

  .changed-count {
    min-width: 1.4em;
    padding: 0 4px;
    border-radius: 999px;
    color: var(--text);
    background: color-mix(in srgb, var(--layer-tone, var(--warn)) 55%, transparent);
    font-size: var(--font-xs);
    font-weight: 600;
    text-align: center;
  }

  .row-head :global(.delete) {
    flex: none;
    width: 14px;
    height: 14px;
    color: var(--text-disabled);
    cursor: pointer;
  }

  .row-head :global(.delete:hover) {
    color: var(--danger);
  }
</style>
