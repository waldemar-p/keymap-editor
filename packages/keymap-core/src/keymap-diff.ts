import { encodeConditionalLayerFingerprint } from './dts-conditional-layers.js'
import { encodeKeyBinding } from './keymap.js'
import type { KeyBindingNode, ParsedKeymap, ZmkCombo, ZmkHoldTap } from './types.js'

export type KeymapChange =
  | {
      type: 'binding'
      layer: number
      index: number
      before: string
      after: string
    }
  | {
      type: 'layer_rename'
      layer: number
      before: string
      after: string
    }
  | {
      type: 'layer_add'
      layer: number
      name: string
    }
  | {
      type: 'layer_remove'
      layer: number
      name: string
    }
  | {
      type: 'layer_move'
      /** The draft's index. */
      layer: number
      /** The baseline's index. */
      from: number
      name: string
    }
  | {
      type: 'combo'
      id: string
      /** Empty when the combo was added. */
      before: string
      /** Empty when the combo was removed. */
      after: string
    }
  | {
      type: 'conditional_layer'
      id: string
      /** Empty when the rule was added. */
      before: string
      /** Empty when the rule was removed. */
      after: string
    }
  | {
      type: 'hold_tap'
      id: string
      /** Empty when the behaviour was added. */
      before: string
      /** Empty when the behaviour was removed. */
      after: string
    }
  | {
      type: 'sensor'
      layer: number
      index: number
      /** Empty when this encoder turn was added. */
      before: string
      /** Empty when this encoder turn was removed. */
      after: string
    }

function layerName(keymap: ParsedKeymap, index: number): string {
  return keymap.layer_names?.[index] ?? `Layer ${index}`
}

function encodeOrEmpty(binding: KeyBindingNode | undefined): string {
  if (!binding) return ''
  return encodeKeyBinding(binding)
}

/** Stable fingerprint for dirty detection (id is keyed separately). */
export function encodeComboFingerprint(combo: ZmkCombo): string {
  const bits = [
    `[${combo.keyPositions.join(' ')}]`,
    encodeOrEmpty(combo.binding)
  ]
  if (combo.timeoutMs !== undefined) bits.push(`${combo.timeoutMs}ms`)
  if (combo.layers && combo.layers.length > 0) {
    bits.push(`L${combo.layers.join(',')}`)
  } else {
    bits.push('all')
  }
  if (combo.slowRelease) bits.push('slow')
  if (combo.requirePriorIdleMs !== undefined) {
    bits.push(`idle${combo.requirePriorIdleMs}`)
  }
  return bits.join(' ')
}

function comboMap(keymap: ParsedKeymap): Map<string, string> {
  const map = new Map<string, string>()
  for (const combo of keymap.combos ?? []) {
    map.set(combo.id, encodeComboFingerprint(combo))
  }
  return map
}

function conditionalLayerMap(keymap: ParsedKeymap): Map<string, string> {
  const map = new Map<string, string>()
  for (const rule of keymap.conditionalLayers ?? []) {
    map.set(rule.id, encodeConditionalLayerFingerprint(rule))
  }
  return map
}

/** Stable fingerprint for dirty detection (code is keyed separately). */
export function encodeHoldTapFingerprint(node: ZmkHoldTap): string {
  return [
    node.override ? 'override' : 'node',
    node.nodeName ?? '',
    node.tappingTermMs ?? '',
    node.quickTapMs ?? '',
    node.requirePriorIdleMs ?? '',
    node.flavor ?? '',
    (node.bindings ?? []).join(','),
    (node.params ?? []).join(',')
  ].join('|')
}

/** Field names in `encodeHoldTapFingerprint` order. */
const HOLD_TAP_FIELDS = [
  'kind',
  'node-name',
  'tapping-term-ms',
  'quick-tap-ms',
  'require-prior-idle-ms',
  'flavor',
  'bindings',
  'params'
]

/** Names the fields that differ between two hold-tap fingerprints. */
function describeHoldTapChange(before: string, after: string): string {
  const a = before.split('|')
  const b = after.split('|')
  return HOLD_TAP_FIELDS.flatMap((name, i) =>
    a[i] === b[i] ? [] : [`${name} ${a[i] || '(unset)'} → ${b[i] || '(unset)'}`]
  ).join(', ')
}

function holdTapMap(keymap: ParsedKeymap): Map<string, string> {
  const map = new Map<string, string>()
  for (const node of keymap.holdTaps ?? []) {
    map.set(node.code, encodeHoldTapFingerprint(node))
  }
  return map
}

type SensorRow = Array<KeyBindingNode | undefined>

/**
 * Pairs layers by name first (duplicates in order), then the unmatched
 * ones by position, so a rename still pairs. Pairs are sorted by draft index.
 */
function pairLayers(baseline: ParsedKeymap, draft: ParsedKeymap) {
  const baseNames = baseline.layers.map((_, i) => layerName(baseline, i))
  const draftNames = draft.layers.map((_, i) => layerName(draft, i))
  const pairedBase = new Set<number>()
  const pairByDraft = new Map<number, number>()

  draftNames.forEach((name, d) => {
    const b = baseNames.findIndex((n, i) => n === name && !pairedBase.has(i))
    if (b >= 0) {
      pairedBase.add(b)
      pairByDraft.set(d, b)
    }
  })

  const freeBase = baseNames.map((_, i) => i).filter(i => !pairedBase.has(i))
  const freeDraft = draftNames.map((_, i) => i).filter(i => !pairByDraft.has(i))
  const rest = Math.min(freeBase.length, freeDraft.length)
  for (let i = 0; i < rest; i++) pairByDraft.set(freeDraft[i], freeBase[i])

  const pairs = [...pairByDraft].sort((a, b) => a[0] - b[0]).map(
    ([d, b]): [number, number] => [b, d]
  )
  return {
    pairs,
    added: freeDraft.slice(rest),
    removed: freeBase.slice(rest)
  }
}

/**
 * Draft indexes of the paired layers whose order changed: those outside
 * the longest run of pairs that kept their baseline order, so one layer
 * moved past others counts once and a shift from an add or delete not at all.
 */
function movedLayers(pairs: Array<[number, number]>): Set<number> {
  const runLength = pairs.map(() => 1)
  const previous = pairs.map(() => -1)
  for (let i = 0; i < pairs.length; i++) {
    for (let j = 0; j < i; j++) {
      if (pairs[j][0] < pairs[i][0] && runLength[j] + 1 > runLength[i]) {
        runLength[i] = runLength[j] + 1
        previous[i] = j
      }
    }
  }
  const kept = new Set<number>()
  for (let i = runLength.indexOf(Math.max(...runLength)); i >= 0; i = previous[i]) {
    kept.add(i)
  }
  return new Set(pairs.filter((_, i) => !kept.has(i)).map(([, d]) => d))
}

/**
 * Structural diff of draft vs baseline using encoded bind strings,
 * so equivalent trees do not report false dirty.
 * Layers pair by name, the rest by position; rename, binding and encoder
 * changes carry the draft's layer index, `layer_remove` and the encoder
 * changes of a removed layer the baseline's.
 */
export function diffKeymaps(
  baseline: ParsedKeymap,
  draft: ParsedKeymap
): KeymapChange[] {
  const changes: KeymapChange[] = []
  const { pairs, added, removed } = pairLayers(baseline, draft)
  const moved = movedLayers(pairs)

  for (const [b, layer] of pairs) {
    const beforeName = layerName(baseline, b)
    const afterName = layerName(draft, layer)
    if (beforeName !== afterName) {
      changes.push({
        type: 'layer_rename',
        layer,
        before: beforeName,
        after: afterName
      })
    }
    if (moved.has(layer)) {
      changes.push({ type: 'layer_move', layer, from: b, name: afterName })
    }

    const beforeLayer = baseline.layers[b]
    const afterLayer = draft.layers[layer]
    const keyCount = Math.max(beforeLayer.length, afterLayer.length)
    for (let index = 0; index < keyCount; index++) {
      const before = encodeOrEmpty(beforeLayer[index])
      const after = encodeOrEmpty(afterLayer[index])
      if (before !== after) {
        changes.push({ type: 'binding', layer, index, before, after })
      }
    }
  }

  for (const layer of added) {
    changes.push({
      type: 'layer_add',
      layer,
      name: layerName(draft, layer)
    })
  }

  for (const layer of removed) {
    changes.push({
      type: 'layer_remove',
      layer,
      name: layerName(baseline, layer)
    })
  }

  const beforeCombos = comboMap(baseline)
  const afterCombos = comboMap(draft)
  const ids = new Set([...beforeCombos.keys(), ...afterCombos.keys()])
  for (const id of [...ids].sort()) {
    const before = beforeCombos.get(id) ?? ''
    const after = afterCombos.get(id) ?? ''
    if (before !== after) {
      changes.push({ type: 'combo', id, before, after })
    }
  }

  const beforeRules = conditionalLayerMap(baseline)
  const afterRules = conditionalLayerMap(draft)
  const ruleIds = new Set([...beforeRules.keys(), ...afterRules.keys()])
  for (const id of [...ruleIds].sort()) {
    const before = beforeRules.get(id) ?? ''
    const after = afterRules.get(id) ?? ''
    if (before !== after) {
      changes.push({ type: 'conditional_layer', id, before, after })
    }
  }

  const beforeTaps = holdTapMap(baseline)
  const afterTaps = holdTapMap(draft)
  const tapIds = new Set([...beforeTaps.keys(), ...afterTaps.keys()])
  for (const id of [...tapIds].sort()) {
    const before = beforeTaps.get(id) ?? ''
    const after = afterTaps.get(id) ?? ''
    if (before !== after) {
      changes.push({ type: 'hold_tap', id, before, after })
    }
  }

  // Include added/removed layers so the dirty summary counts encoder
  // turns that arrive with layer_add or clear with layer_remove.
  const sensorRows: Array<[number, SensorRow, SensorRow]> = [
    ...pairs.map(([b, d]): [number, SensorRow, SensorRow] => [
      d,
      baseline.sensorBindings?.[b] ?? [],
      draft.sensorBindings?.[d] ?? []
    ]),
    ...added.map((d): [number, SensorRow, SensorRow] => [
      d,
      [],
      draft.sensorBindings?.[d] ?? []
    ]),
    ...removed.map((b): [number, SensorRow, SensorRow] => [
      b,
      baseline.sensorBindings?.[b] ?? [],
      []
    ])
  ]
  for (const [layer, beforeRow, afterRow] of sensorRows) {
    const turns = Math.max(beforeRow.length, afterRow.length)
    for (let index = 0; index < turns; index++) {
      const before = encodeOrEmpty(beforeRow[index])
      const after = encodeOrEmpty(afterRow[index])
      if (before !== after) {
        changes.push({ type: 'sensor', layer, index, before, after })
      }
    }
  }

  return changes
}

function countLabel(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function addedRemovedOrChanged(
  label: string,
  change: { before: string; after: string }
): string {
  if (!change.before) return `${label} added: ${change.after}`
  if (!change.after) return `${label} removed: ${change.before}`
  return `${label}: ${change.before} → ${change.after}`
}

/** An encoded binding as the changes list shows it. */
export function bindingText(encoded: string): string {
  return encoded || '(empty)'
}

/** `before → after` of one binding change. */
export function bindingChangeText(before: string, after: string): string {
  return `${bindingText(before)} → ${bindingText(after)}`
}

/** One-line description of a single change for the changes list. */
export function formatKeymapChange(change: KeymapChange): string {
  switch (change.type) {
    case 'binding':
      return `L${change.layer} key ${change.index}: ${bindingChangeText(change.before, change.after)}`
    case 'layer_rename':
      return `Layer ${change.layer} renamed: ${change.before} → ${change.after}`
    case 'layer_add':
      return `Layer ${change.layer} added: ${change.name}`
    case 'layer_remove':
      return `Layer ${change.layer} removed: ${change.name}`
    case 'layer_move':
      return `Layer ${change.layer} moved: ${change.name} (was layer ${change.from})`
    case 'combo':
      return addedRemovedOrChanged(`Combo ${change.id}`, change)
    case 'conditional_layer':
      return addedRemovedOrChanged(`Conditional layer ${change.id}`, change)
    case 'hold_tap':
      if (!change.before || !change.after) {
        return addedRemovedOrChanged(`Hold-tap ${change.id}`, change)
      }
      return `Hold-tap ${change.id}: ${describeHoldTapChange(change.before, change.after)}`
    case 'sensor':
      return `Layer ${change.layer} encoder ${change.index}: ${bindingChangeText(change.before, change.after)}`
  }
}

export interface KeymapChangesView {
  /** Binding changes keyed `${keyIndex}:${layer}`. */
  bindings: Map<string, { before: string; after: string }>
  /** Binding changes per layer. */
  perLayer: Map<number, number>
  /** Layers with at least one binding change, ascending. */
  layers: number[]
  /** Every non-binding change, in diff order. */
  other: KeymapChange[]
}

/** Splits a diff into what the board paints and what the list shows. */
export function keymapChangesView(changes: KeymapChange[]): KeymapChangesView {
  const bindings = new Map<string, { before: string; after: string }>()
  const perLayer = new Map<number, number>()
  const other: KeymapChange[] = []
  for (const change of changes) {
    if (change.type !== 'binding') {
      other.push(change)
      continue
    }
    bindings.set(`${change.index}:${change.layer}`, {
      before: change.before,
      after: change.after
    })
    perLayer.set(change.layer, (perLayer.get(change.layer) ?? 0) + 1)
  }
  const layers = [...perLayer.keys()].sort((a, b) => a - b)
  return { bindings, perLayer, layers, other }
}

/** Human status fragment, e.g. "3 bindings, 1 layer renamed". */
export function summarizeKeymapDiff(changes: KeymapChange[]): string {
  let bindings = 0
  let renames = 0
  let adds = 0
  let removes = 0
  let moves = 0
  let combos = 0
  let conditionalLayers = 0
  let holdTaps = 0
  let sensors = 0
  for (const change of changes) {
    switch (change.type) {
      case 'binding':
        bindings++
        break
      case 'layer_rename':
        renames++
        break
      case 'layer_add':
        adds++
        break
      case 'layer_remove':
        removes++
        break
      case 'layer_move':
        moves++
        break
      case 'combo':
        combos++
        break
      case 'conditional_layer':
        conditionalLayers++
        break
      case 'hold_tap':
        holdTaps++
        break
      case 'sensor':
        sensors++
        break
    }
  }

  const parts: string[] = []
  if (bindings > 0) parts.push(countLabel(bindings, 'binding', 'bindings'))
  if (renames > 0) {
    parts.push(countLabel(renames, 'layer renamed', 'layers renamed'))
  }
  if (adds > 0) parts.push(countLabel(adds, 'layer added', 'layers added'))
  if (removes > 0) {
    parts.push(countLabel(removes, 'layer removed', 'layers removed'))
  }
  if (moves > 0) parts.push(countLabel(moves, 'layer moved', 'layers moved'))
  if (combos > 0) parts.push(countLabel(combos, 'combo', 'combos'))
  if (conditionalLayers > 0) {
    parts.push(countLabel(conditionalLayers, 'conditional layer', 'conditional layers'))
  }
  if (holdTaps > 0) parts.push(countLabel(holdTaps, 'behavior', 'behaviors'))
  if (sensors > 0) parts.push(countLabel(sensors, 'encoder', 'encoders'))
  return parts.join(', ')
}

export function keymapsAreEqual(
  baseline: ParsedKeymap,
  draft: ParsedKeymap
): boolean {
  return diffKeymaps(baseline, draft).length === 0
}
