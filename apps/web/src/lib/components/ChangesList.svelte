<script lang="ts">
  import { formatKeymapChange } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte.js'
  import { pushEscapeHandler } from '../escape-stack'
  import Button from './Common/Button.svelte'

  const others = $derived(editor.changesSummary.other)

  function back() {
    editor.changesView = false
  }

  $effect(() => pushEscapeHandler(back))
</script>

<section class="changes-list" aria-label="Changes">
  <header>
    <h2>Changes</h2>
    <Button variant="outline" onclick={back}>Back to editing</Button>
  </header>
  {#if others.length === 0}
    <p>Only key bindings changed.</p>
  {:else}
    <ul>
      {#each others as change}
        <li>{formatKeymapChange(change)}</li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .changes-list {
    grid-column: 1;
    grid-row: 2;
    max-height: 30vh;
    overflow: auto;
    padding: 8px 20px 12px;
    font-size: var(--font-md);
  }

  header {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  h2 {
    margin: 0;
    font-size: var(--font-md);
  }

  ul {
    margin: 6px 0 0;
    padding-left: 18px;
  }

  p {
    margin: 6px 0 0;
    color: var(--text-muted);
  }
</style>
