/**
 * Read ZMK hold-tap nodes from a .keymap.
 * Named nodes (`hm: hm { compatible = "zmk,behavior-hold-tap"; … }`) become
 * extra behaviour codes. `&mt { tapping-term-ms = <…>; }` blocks are timing
 * overrides of a behaviour that already exists.
 * Save rewrites timing in those nodes and inserts nodes the model added.
 */

import {
  findNamedBlock,
  hasPreprocessorConditional,
  maskDts,
  matchBrace,
  scanDts,
  readUintAngleScalar,
  type DtsScan
} from './dts-scan.js'
import {
  dominantEol,
  eatFollowingEol,
  eatPrecedingEol,
  type LineEnding
} from './eol.js'
import type { ZmkHoldTap } from './types.js'

const HOLD_TAP_COMPATIBLE = 'zmk,behavior-hold-tap'

/** Param slot for each behaviour referenced by `bindings = <&kp>, <&kp>`. */
const PARAM_FOR_BINDING: Record<string, string> = {
  '&kp': 'code',
  '&mo': 'layer',
  '&to': 'layer',
  '&tog': 'layer',
  '&sl': 'layer',
  '&sk': 'code'
}

/** Flavor ids the hold-tap form can write. */
export const HOLD_TAP_FLAVORS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'tap-preferred', label: 'tap preferred' },
  { id: 'hold-preferred', label: 'hold preferred' },
  { id: 'balanced', label: 'balanced' },
  { id: 'tap-unless-interrupted', label: 'tap unless interrupted' }
]

const FLAVOR_LABELS: Record<string, string> = Object.fromEntries(
  HOLD_TAP_FLAVORS.map(flavor => [flavor.id, flavor.label])
)

/** `&mt` and `&lt` are the stock hold-taps a keymap can reconfigure. */
export function isStockHoldTap(code: string): boolean {
  return code === '&mt' || code === '&lt'
}

/** Timing knobs the key editor shows for one behaviour. */
export type HoldTapField = 'tappingTermMs' | 'flavor' | 'quickTapMs' | 'requirePriorIdleMs'

/**
 * Ready-made hold-taps. The editor offers these two and does not invent others.
 * Homerow is modifier + key. Autoshift is one key: hold sends it shifted.
 */
export interface HoldTapPreset {
  code: '&hm' | '&as'
  name: string
  description: string
  params: string[]
  bindings: string[]
  defaults: {
    tappingTermMs: number
    flavor: string
    quickTapMs?: number
    requirePriorIdleMs?: number
  }
  fields: readonly HoldTapField[]
}

export const HOLD_TAP_PRESETS: readonly HoldTapPreset[] = [
  {
    code: '&hm',
    name: 'Homerow',
    description: 'Hold a modifier, tap a key. Timing applies to every &hm.',
    params: ['mod', 'code'],
    bindings: ['&kp', '&kp'],
    defaults: {
      tappingTermMs: 280,
      flavor: 'balanced',
      quickTapMs: 175,
      requirePriorIdleMs: 150
    },
    fields: ['tappingTermMs', 'flavor', 'quickTapMs', 'requirePriorIdleMs']
  },
  {
    code: '&as',
    name: 'Autoshift',
    description: 'Hold sends the shifted key. Tap sends the key. The term applies to every &as.',
    params: ['code', 'code'],
    bindings: ['&kp', '&kp'],
    defaults: {
      tappingTermMs: 135,
      flavor: 'tap-preferred',
      quickTapMs: 0
    },
    fields: ['tappingTermMs']
  }
]

export function holdTapPresetFor(code: string): HoldTapPreset | undefined {
  return HOLD_TAP_PRESETS.find(preset => preset.code === code)
}

/** `&as LS(Q) Q` — hold is the shifted key, tap is the key. */
export function autoshiftBindingParams(keycode: string): Array<{
  value: string
  params: Array<{ value: string; params: [] }>
}> {
  return [
    { value: 'LS', params: [{ value: keycode, params: [] }] },
    { value: keycode, params: [] }
  ]
}

function readFlavor(source: string, masked: string, from: number, to: number): string | undefined {
  const slice = masked.slice(from, to)
  const match = /flavor\s*=\s*"/.exec(slice)
  if (!match) return undefined
  const contentStart = from + match.index + match[0].length
  const contentEnd = masked.indexOf('"', contentStart)
  if (contentEnd < 0 || contentEnd > to) return undefined
  const flavor = source.slice(contentStart, contentEnd).trim()
  return flavor ? flavor : undefined
}

function readBindingRefs(body: string): string[] {
  const match = /bindings\s*=\s*([^;]*);/.exec(body)
  if (!match) return []
  return [...match[1].matchAll(/&[A-Za-z_][\w]*/g)].map(hit => hit[0])
}

function readBindingCells(body: string): number | undefined {
  const match = /#binding-cells\s*=\s*<\s*(\d+)\s*>/.exec(body)
  if (!match) return undefined
  const n = Number(match[1])
  return n > 0 ? n : undefined
}

function paramsForHoldTapBindings(bindings: string[], cells?: number): string[] {
  if (bindings.length > 0) {
    return bindings.map(code => PARAM_FOR_BINDING[code] ?? 'code')
  }
  const count = cells != null && cells > 0 ? cells : 2
  return Array.from({ length: count }, () => 'code')
}

type HoldTapTimingFields = Pick<
  ZmkHoldTap,
  'tappingTermMs' | 'quickTapMs' | 'requirePriorIdleMs' | 'flavor'
>

function readTiming(
  source: string,
  masked: string,
  from: number,
  to: number
): { timing: HoldTapTimingFields; unparsed: boolean } {
  const range = { start: from, end: to }
  const timing: HoldTapTimingFields = {}
  let unparsed = false
  const tappingTermMs = readUintAngleScalar(masked, range, 'tapping-term-ms')
  const quickTapMs = readUintAngleScalar(masked, range, 'quick-tap-ms')
  const requirePriorIdleMs = readUintAngleScalar(masked, range, 'require-prior-idle-ms')
  if (tappingTermMs.kind === 'unparsed') unparsed = true
  else if (tappingTermMs.kind === 'ok') timing.tappingTermMs = tappingTermMs.value
  if (quickTapMs.kind === 'unparsed') unparsed = true
  else if (quickTapMs.kind === 'ok') timing.quickTapMs = quickTapMs.value
  if (requirePriorIdleMs.kind === 'unparsed') unparsed = true
  else if (requirePriorIdleMs.kind === 'ok') timing.requirePriorIdleMs = requirePriorIdleMs.value
  const flavor = readFlavor(source, masked, from, to)
  if (flavor) timing.flavor = flavor
  return { timing, unparsed }
}

function hasTiming(timing: HoldTapTimingFields): boolean {
  return (
    timing.tappingTermMs != null ||
    timing.quickTapMs != null ||
    timing.requirePriorIdleMs != null ||
    timing.flavor != null
  )
}

function nodeOpenBrace(scan: DtsScan, inside: number): number {
  if (inside < 0) return -1
  const { masked, braceIndex } = scan
  if (masked[inside] === '{') return inside
  return braceIndex[inside]!
}

function skipWsBack(masked: string, i: number): number {
  while (i >= 0 && /\s/.test(masked[i])) i--
  return i
}

function identSpanEndingAt(masked: string, last: number): { start: number; end: number } | null {
  if (last < 0 || !/\w/.test(masked[last])) return null
  let start = last
  while (start > 0 && /\w/.test(masked[start - 1])) start--
  if (!/[A-Za-z_]/.test(masked[start])) return null
  return { start, end: last + 1 }
}

/** Name (and optional `label:`) immediately before `{`, read on the mask. */
function readNodeHeader(
  source: string,
  masked: string,
  openBrace: number
): { label?: string; name: string; start: number } | null {
  const nameSpan = identSpanEndingAt(masked, skipWsBack(masked, openBrace - 1))
  if (!nameSpan) return null
  const name = source.slice(nameSpan.start, nameSpan.end)
  let start = nameSpan.start
  let i = skipWsBack(masked, nameSpan.start - 1)
  let label: string | undefined
  if (i >= 0 && masked[i] === ':') {
    const labelSpan = identSpanEndingAt(masked, skipWsBack(masked, i - 1))
    if (labelSpan) {
      label = source.slice(labelSpan.start, labelSpan.end)
      start = labelSpan.start
      i = skipWsBack(masked, labelSpan.start - 1)
    }
  }
  if (i >= 0 && masked[i] === '&') start = i
  return { label, name, start }
}

function pack(partial: ZmkHoldTap): ZmkHoldTap {
  const out: ZmkHoldTap = { code: partial.code }
  if (partial.override) out.override = true
  if (partial.nodeName) out.nodeName = partial.nodeName
  if (partial.tappingTermMs != null) out.tappingTermMs = partial.tappingTermMs
  if (partial.quickTapMs != null) out.quickTapMs = partial.quickTapMs
  if (partial.requirePriorIdleMs != null) out.requirePriorIdleMs = partial.requirePriorIdleMs
  if (partial.flavor) out.flavor = partial.flavor
  if (partial.bindings?.length) out.bindings = [...partial.bindings]
  if (partial.params?.length) out.params = [...partial.params]
  return out
}

function applyTiming(target: ZmkHoldTap, timing: ZmkHoldTap): ZmkHoldTap {
  return pack({
    ...target,
    tappingTermMs: timing.tappingTermMs ?? target.tappingTermMs,
    quickTapMs: timing.quickTapMs ?? target.quickTapMs,
    requirePriorIdleMs: timing.requirePriorIdleMs ?? target.requirePriorIdleMs,
    flavor: timing.flavor ?? target.flavor
  })
}

export interface DtsHoldTapsParse {
  holdTaps: ZmkHoldTap[]
  /**
   * True when a timing property was not a decimal integer (e.g. `#define` token)
   * or a hold-tap node could not be fully read. Save must omit `holdTaps`.
   */
  unparsed: boolean
  /**
   * True when `#if` / `#ifdef` / `#else` wrap or sit inside hold-tap nodes.
   * Save must omit `holdTaps` (`preprocessor_conditional`).
   */
  preprocessorConditional: boolean
}

/**
 * Hold-tap nodes in source order. Named nodes first; a later `&code { … }`
 * block fills in timing on that code. Overrides of built-ins stay `override`.
 * No hold-tap nodes → [].
 */
export function parseDtsHoldTaps(source: string): ZmkHoldTap[] {
  return parseDtsHoldTapsDetailed(source).holdTaps
}

export function parseDtsHoldTapsDetailed(
  source: string,
  scan: DtsScan = scanDts(source)
): DtsHoldTapsParse {
  const { masked } = scan
  const { spans, unparsed: scanUnparsed } = collectHoldTapSpans(source, scan)
  let unparsed = scanUnparsed
  const byCode = new Map<string, ZmkHoldTap>()
  const order: string[] = []
  const defined = new Set<string>()

  for (const span of spans) {
    if (span.kind !== 'named') continue
    defined.add(span.code)
    const body = masked.slice(span.open + 1, span.close)
    const bindings = readBindingRefs(body)
    const cells = readBindingCells(body)
    const { timing, unparsed: timingUnparsed } = readTiming(
      source,
      masked,
      span.open + 1,
      span.close
    )
    if (timingUnparsed) unparsed = true
    if (!byCode.has(span.code)) order.push(span.code)
    byCode.set(
      span.code,
      pack({
        code: span.code,
        nodeName: span.nodeName,
        ...timing,
        bindings,
        params: paramsForHoldTapBindings(bindings, cells)
      })
    )
  }

  for (const span of spans) {
    if (span.kind !== 'override') continue
    const { timing, unparsed: timingUnparsed } = readTiming(
      source,
      masked,
      span.open + 1,
      span.close
    )
    if (timingUnparsed) unparsed = true
    if (!hasTiming(timing)) continue
    const node = pack({
      code: span.code,
      override: !defined.has(span.code),
      ...timing
    })
    const prev = byCode.get(span.code)
    if (prev) {
      byCode.set(span.code, applyTiming(prev, node))
      continue
    }
    order.push(span.code)
    byCode.set(span.code, node)
  }

  return {
    holdTaps: order.map(code => byCode.get(code)!),
    unparsed,
    preprocessorConditional: holdTapRegionsHavePreprocessor(source, scan, spans)
  }
}

function readOptionalInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return undefined
  return value
}

/**
 * JSON / model round-trip. Invalid rows are dropped.
 * A missing value stays missing. An array, including `[]`, is kept so a
 * keymap.json that already recorded "no hold-tap nodes" is not read again.
 */
export function normalizeHoldTaps(raw: unknown): ZmkHoldTap[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: ZmkHoldTap[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (typeof row.code !== 'string' || !/^&[A-Za-z_][\w]*$/.test(row.code)) continue
    const bindings = Array.isArray(row.bindings)
      ? row.bindings.filter((code): code is string => typeof code === 'string' && code.startsWith('&'))
      : []
    const params = Array.isArray(row.params)
      ? row.params.filter((param): param is string => typeof param === 'string' && param.length > 0)
      : []
    out.push(
      pack({
        code: row.code,
        override: row.override === true,
        nodeName: typeof row.nodeName === 'string' ? row.nodeName : undefined,
        tappingTermMs: readOptionalInt(row.tappingTermMs),
        quickTapMs: readOptionalInt(row.quickTapMs),
        requirePriorIdleMs: readOptionalInt(row.requirePriorIdleMs),
        flavor: typeof row.flavor === 'string' && row.flavor.trim() ? row.flavor.trim() : undefined,
        bindings,
        params
      })
    )
  }
  return out
}

/** English timing line for the key editor and the decode card. */
export function holdTapTimingNote(source: object | null | undefined): string | null {
  if (!source) return null
  const row = source as {
    tappingTermMs?: unknown
    quickTapMs?: unknown
    requirePriorIdleMs?: unknown
    flavor?: unknown
  }
  const bits: string[] = []
  if (typeof row.tappingTermMs === 'number') bits.push(`${row.tappingTermMs} ms`)
  if (typeof row.flavor === 'string' && row.flavor.trim()) {
    bits.push(FLAVOR_LABELS[row.flavor] ?? row.flavor)
  }
  if (typeof row.quickTapMs === 'number') bits.push(`quick-tap ${row.quickTapMs} ms`)
  if (typeof row.requirePriorIdleMs === 'number') {
    bits.push(`prior-idle ${row.requirePriorIdleMs} ms`)
  }
  return bits.length > 0 ? bits.join(', ') : null
}

/** New hold-tap node. The label and the node name are the same. */
function namedHoldTapNode(input: {
  code: string
  tappingTermMs: number
  flavor: string
  bindings: string[]
  quickTapMs?: number
  requirePriorIdleMs?: number
  params?: string[]
}): ZmkHoldTap {
  const nodeName = input.code.replace(/^&/, '')
  return pack({
    code: input.code,
    nodeName,
    tappingTermMs: input.tappingTermMs,
    flavor: input.flavor,
    quickTapMs: input.quickTapMs,
    requirePriorIdleMs: input.requirePriorIdleMs,
    bindings: [...input.bindings],
    params: input.params?.length ? [...input.params] : paramsForHoldTapBindings(input.bindings)
  })
}

/** Insert a preset node when the keymap does not already have that code. */
export function ensureHoldTapPreset(
  list: readonly ZmkHoldTap[] | undefined,
  code: string
): ZmkHoldTap[] {
  const preset = holdTapPresetFor(code)
  const current = [...(list ?? [])]
  if (!preset || current.some(node => node.code === preset.code)) {
    return current
  }
  current.push(
    namedHoldTapNode({
      code: preset.code,
      bindings: preset.bindings,
      params: preset.params,
      ...preset.defaults
    })
  )
  return current
}

type HoldTapTimingPatch = Partial<
  Pick<ZmkHoldTap, 'tappingTermMs' | 'flavor' | 'quickTapMs' | 'requirePriorIdleMs'>
>

/**
 * Write timing onto `code`.
 * Only keys present on `timing` change; a missing number clears that property.
 * A stock override with no timing left is dropped. A named node stays.
 */
export function replaceHoldTapTiming(
  list: readonly ZmkHoldTap[] | undefined,
  code: string,
  timing: HoldTapTimingPatch
): ZmkHoldTap[] {
  const current = [...(list ?? [])]
  const index = current.findIndex(item => item.code === code)
  const prev = index >= 0 ? current[index] : undefined
  const merged: ZmkHoldTap = {
    ...(prev ?? {}),
    code,
    override: prev ? Boolean(prev.override) : isStockHoldTap(code)
  }
  if ('tappingTermMs' in timing) merged.tappingTermMs = timing.tappingTermMs
  if ('flavor' in timing) merged.flavor = timing.flavor
  if ('quickTapMs' in timing) merged.quickTapMs = timing.quickTapMs
  if ('requirePriorIdleMs' in timing) merged.requirePriorIdleMs = timing.requirePriorIdleMs
  const next = pack(merged)
  if (next.override && !hasTiming(next)) {
    return current.filter(item => item.code !== code)
  }
  if (index >= 0) {
    current[index] = next
    return current
  }
  if (!hasTiming(next)) return current
  current.push(next)
  return current
}

type HoldTapSpan = {
  code: string
  kind: 'named' | 'override'
  open: number
  close: number
  blockStart: number
  blockEnd: number
  nodeName?: string
}

type TextEdit = { start: number; end: number; text: string }

function blockEndAt(source: string, close: number): number {
  let end = close + 1
  if (source[end] === ';') end++
  return end
}

function collectHoldTapSpans(
  source: string,
  scan: DtsScan
): { spans: HoldTapSpan[]; unparsed: boolean } {
  const { masked } = scan
  const spans: HoldTapSpan[] = []
  let unparsed = false
  const namedRe = /compatible\s*=\s*"/g
  let match: RegExpExecArray | null
  while ((match = namedRe.exec(masked)) !== null) {
    const contentStart = match.index + match[0].length
    const contentEnd = masked.indexOf('"', contentStart)
    if (contentEnd < 0) {
      namedRe.lastIndex = contentStart + 1
      continue
    }
    namedRe.lastIndex = contentEnd + 1
    if (source.slice(contentStart, contentEnd) !== HOLD_TAP_COMPATIBLE) continue
    const open = nodeOpenBrace(scan, match.index - 1)
    if (open < 0) continue
    const close = matchBrace(scan, open)
    if (close < 0) {
      namedRe.lastIndex = Math.max(namedRe.lastIndex, open + 1)
      continue
    }
    const header = readNodeHeader(source, masked, open)
    if (!header) {
      unparsed = true
      namedRe.lastIndex = close + 1
      continue
    }
    const { unparsed: timingUnparsed } = readTiming(source, masked, open + 1, close)
    if (timingUnparsed) unparsed = true
    spans.push({
      code: `&${header.label ?? header.name}`,
      kind: 'named',
      nodeName: header.name,
      open,
      close,
      blockStart: header.start,
      blockEnd: blockEndAt(source, close)
    })
    namedRe.lastIndex = close + 1
  }
  const overrideRe = /(?<![A-Za-z0-9_])&([A-Za-z_][\w]*)\s*\{/g
  while ((match = overrideRe.exec(masked)) !== null) {
    const open = match.index + match[0].length - 1
    const close = matchBrace(scan, open)
    if (close < 0) {
      overrideRe.lastIndex = open + 1
      continue
    }
    overrideRe.lastIndex = close + 1
    if (spans.some(span => open >= span.open && close <= span.close)) {
      continue
    }
    const body = masked.slice(open + 1, close)
    const { timing, unparsed: timingUnparsed } = readTiming(source, masked, open + 1, close)
    if (timingUnparsed) unparsed = true
    if (/compatible\s*=/.test(body) || !hasTiming(timing)) {
      continue
    }
    spans.push({
      code: `&${match[1]}`,
      kind: 'override',
      open,
      close,
      blockStart: match.index,
      blockEnd: blockEndAt(source, close)
    })
  }
  return { spans, unparsed }
}

function holdTapRegionsHavePreprocessor(
  source: string,
  scan: DtsScan,
  spans: HoldTapSpan[]
): boolean {
  const { masked } = scan
  const behaviors = findNamedBlock(source, scan, 'behaviors')
  if (
    behaviors &&
    hasPreprocessorConditional(masked, { start: behaviors.bodyStart, end: behaviors.bodyEnd })
  ) {
    return true
  }
  const byCode = new Map<string, HoldTapSpan[]>()
  for (const span of spans) {
    if (hasPreprocessorConditional(masked, { start: span.open + 1, end: span.close })) {
      return true
    }
    const prev = masked.lastIndexOf('}', span.blockStart - 1)
    const from = prev >= 0 ? prev + 1 : 0
    if (hasPreprocessorConditional(masked, { start: from, end: span.blockStart })) {
      return true
    }
    const list = byCode.get(span.code) ?? []
    list.push(span)
    byCode.set(span.code, list)
  }
  for (const list of byCode.values()) {
    if (list.length < 2) continue
    const start = Math.min(...list.map(span => span.blockStart))
    const end = Math.max(...list.map(span => span.blockEnd))
    if (hasPreprocessorConditional(masked, { start, end })) return true
  }
  return false
}

const ASSIGN_STATEMENT_RE = new Map<string, RegExp>()

function assignStatementRe(key: string): RegExp {
  const hit = ASSIGN_STATEMENT_RE.get(key)
  if (hit) return hit
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?<![A-Za-z0-9_-])${escaped}\\s*=\\s*[^;]*;`)
  ASSIGN_STATEMENT_RE.set(key, re)
  return re
}

function innerIndentOf(body: string, fallback: string): string {
  const line = body.split(/\r?\n/).find(row => row.trim().length > 0)
  return line ? (/^[ \t]*/.exec(line)?.[0] ?? fallback) : fallback
}

function contentIndent(source: string, openBrace: number): string {
  const match = /\r?\n([ \t]*)\S/.exec(source.slice(openBrace + 1))
  return match?.[1] ?? '    '
}

function setAssign(
  body: string,
  key: string,
  statement: string | null,
  indent: string,
  eol: LineEnding
): string {
  const masked = maskDts(body)
  const found = assignStatementRe(key).exec(masked)
  if (found) {
    if (statement == null) {
      let start = found.index
      while (start > 0 && (body[start - 1] === ' ' || body[start - 1] === '\t')) start--
      const stmtEnd = found.index + found[0].length
      let end = eatFollowingEol(body, stmtEnd)
      if (end === stmtEnd) {
        start = eatPrecedingEol(body, start)
      }
      return body.slice(0, start) + body.slice(end)
    }
    return body.slice(0, found.index) + statement + body.slice(found.index + found[0].length)
  }
  if (statement == null) return body
  const trimmed = body.replace(/[ \t]*$/, '')
  const needsNl = trimmed.length > 0 && !trimmed.endsWith('\n')
  return `${trimmed}${needsNl ? eol : ''}${indent}${statement}${eol}`
}

function patchUintAssign(
  body: string,
  dtsName: string,
  modelValue: number | undefined,
  indent: string,
  eol: LineEnding
): string {
  const masked = maskDts(body)
  const current = readUintAngleScalar(masked, { start: 0, end: masked.length }, dtsName)
  if (current.kind === 'unparsed') {
    if (modelValue == null) return body
    return setAssign(body, dtsName, `${dtsName} = <${modelValue}>;`, indent, eol)
  }
  if (current.kind === 'absent') {
    if (modelValue == null) return body
    return setAssign(body, dtsName, `${dtsName} = <${modelValue}>;`, indent, eol)
  }
  if (modelValue == null) return setAssign(body, dtsName, null, indent, eol)
  if (current.value === modelValue) return body
  return setAssign(body, dtsName, `${dtsName} = <${modelValue}>;`, indent, eol)
}

function patchFlavorAssign(
  body: string,
  modelValue: string | undefined,
  indent: string,
  eol: LineEnding
): string {
  const masked = maskDts(body)
  const current = readFlavor(body, masked, 0, body.length)
  if (modelValue) {
    if (current === modelValue) return body
    return setAssign(body, 'flavor', `flavor = "${modelValue}";`, indent, eol)
  }
  if (!current) return body
  return setAssign(body, 'flavor', null, indent, eol)
}

function patchTiming(
  body: string,
  node: ZmkHoldTap,
  indent: string,
  eol: LineEnding
): string {
  let next = body
  next = patchFlavorAssign(next, node.flavor, indent, eol)
  next = patchUintAssign(next, 'tapping-term-ms', node.tappingTermMs, indent, eol)
  next = patchUintAssign(next, 'quick-tap-ms', node.quickTapMs, indent, eol)
  next = patchUintAssign(next, 'require-prior-idle-ms', node.requirePriorIdleMs, indent, eol)
  return next
}

function formatNamedHoldTap(node: ZmkHoldTap, indent: string, eol: LineEnding): string {
  const label = node.code.replace(/^&/, '')
  const name = node.nodeName || label
  const bindings = node.bindings?.length ? node.bindings : ['&kp', '&kp']
  const inner = `${indent}    `
  const lines = [
    `${indent}${label}: ${name} {`,
    `${inner}compatible = "zmk,behavior-hold-tap";`,
    `${inner}#binding-cells = <${bindings.length}>;`
  ]
  if (node.tappingTermMs != null) lines.push(`${inner}tapping-term-ms = <${node.tappingTermMs}>;`)
  if (node.quickTapMs != null) lines.push(`${inner}quick-tap-ms = <${node.quickTapMs}>;`)
  if (node.requirePriorIdleMs != null) {
    lines.push(`${inner}require-prior-idle-ms = <${node.requirePriorIdleMs}>;`)
  }
  if (node.flavor) lines.push(`${inner}flavor = "${node.flavor}";`)
  lines.push(`${inner}bindings = <${bindings.join('>, <')}>;`)
  lines.push(`${indent}};`)
  return lines.join(eol)
}

function formatOverrideBlock(node: ZmkHoldTap, indent: string, eol: LineEnding): string {
  const inner = `${indent}    `
  const lines = [`${indent}${node.code} {`]
  if (node.flavor) lines.push(`${inner}flavor = "${node.flavor}";`)
  if (node.tappingTermMs != null) lines.push(`${inner}tapping-term-ms = <${node.tappingTermMs}>;`)
  if (node.quickTapMs != null) lines.push(`${inner}quick-tap-ms = <${node.quickTapMs}>;`)
  if (node.requirePriorIdleMs != null) {
    lines.push(`${inner}require-prior-idle-ms = <${node.requirePriorIdleMs}>;`)
  }
  lines.push(`${indent}};`)
  return lines.join(eol)
}

function applyTextEdits(source: string, edits: TextEdit[]): string {
  const ordered = [...edits].sort((a, b) => b.start - a.start || b.end - a.end)
  let out = source
  for (const edit of ordered) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
  }
  return out
}

function insertAtLine(source: string, closeBrace: number, text: string, eol: LineEnding): TextEdit {
  const lineStart = source.lastIndexOf('\n', closeBrace - 1) + 1
  const onClosingLine = source.slice(lineStart, closeBrace).trim() === ''
  const start = onClosingLine ? lineStart : closeBrace
  return { start, end: start, text: `${text}${eol}` }
}

/** Model timing limited to the keys the `&code { … }` override already sets. */
function timingForOverrideOf(
  node: ZmkHoldTap,
  source: string,
  masked: string,
  span: HoldTapSpan
): ZmkHoldTap {
  const { timing } = readTiming(source, masked, span.open + 1, span.close)
  return {
    code: node.code,
    flavor: 'flavor' in timing ? node.flavor : undefined,
    tappingTermMs: 'tappingTermMs' in timing ? node.tappingTermMs : undefined,
    quickTapMs: 'quickTapMs' in timing ? node.quickTapMs : undefined,
    requirePriorIdleMs: 'requirePriorIdleMs' in timing ? node.requirePriorIdleMs : undefined
  }
}

/** Codes of the hold-tap nodes and overrides `source` defines. */
export function holdTapCodesInDts(source: string): Set<string> {
  return new Set(collectHoldTapSpans(source, scanDts(source)).spans.map(span => span.code))
}

/**
 * Update hold-tap timing in place and insert nodes that are not in the file yet.
 * Other lines in a node stay. An absent field on the keymap skips this entirely.
 * Nodes and overrides the list does not name stay byte-identical,
 * except an override whose code `previous` (the list parsed from `source`) has and `holdTaps` lacks:
 * its timing is cleared, and the block goes once nothing else is left in it.
 */
export function spliceHoldTapsIntoDts(
  source: string,
  holdTaps: readonly ZmkHoldTap[],
  previous: readonly ZmkHoldTap[] = [],
  keepExisting = false
): string {
  const eol = dominantEol(source)
  const scan = scanDts(source)
  const { masked } = scan
  const { spans } = collectHoldTapSpans(source, scan)
  const byCode = new Map(holdTaps.map(node => [node.code, node]))
  const removed = new Set(previous.map(node => node.code).filter(code => !byCode.has(code)))
  const edits: TextEdit[] = []
  const patchedNamed = new Set<string>()
  const patched = new Set<string>()

  for (const span of spans) {
    const node = byCode.get(span.code)
    if (keepExisting) {
      if (node && span.kind === 'named') patchedNamed.add(span.code)
      if (node) patched.add(span.code)
      continue
    }
    const body = source.slice(span.open + 1, span.close)
    const indent = innerIndentOf(body, '    ')
    if (!node) {
      if (span.kind !== 'override' || !removed.has(span.code)) continue
      const cleared = patchTiming(body, { code: span.code }, indent, eol)
      if (cleared.trim() === '') {
        const start = eatPrecedingEol(source, span.blockStart)
        const end = eatFollowingEol(source, span.blockEnd)
        edits.push({ start, end, text: '' })
      } else {
        edits.push({ start: span.open + 1, end: span.close, text: cleared })
      }
      continue
    }
    // An override on a named node: its values win, so keep them in step with the model.
    const timing =
      span.kind === 'override' && !node.override
        ? timingForOverrideOf(node, source, masked, span)
        : node
    edits.push({
      start: span.open + 1,
      end: span.close,
      text: patchTiming(body, timing, indent, eol)
    })
    if (span.kind === 'named') patchedNamed.add(span.code)
    patched.add(span.code)
  }

  const missingNamed = holdTaps.filter(node => !node.override && !patchedNamed.has(node.code))
  const missingOverrides = holdTaps.filter(
    node => node.override && !patched.has(node.code) && hasTiming(node)
  )

  if (missingNamed.length > 0) {
    const found = findNamedBlock(source, scan, 'behaviors')
    if (found) {
      const indent = contentIndent(source, found.openBrace)
      const text = missingNamed.map(node => formatNamedHoldTap(node, indent, eol)).join(eol)
      edits.push(insertAtLine(source, found.closeBrace, text, eol))
    } else {
      const root = /\/\s*\{/.exec(masked)
      if (root) {
        const open = root.index + root[0].length - 1
        const indent = contentIndent(source, open)
        const text = missingNamed
          .map(node => formatNamedHoldTap(node, `${indent}    `, eol))
          .join(eol)
        edits.push({
          start: open + 1,
          end: open + 1,
          text: `${eol}${indent}behaviors {${eol}${text}${eol}${indent}};`
        })
      }
    }
  }

  if (missingOverrides.length > 0) {
    const root = /\/\s*\{/.exec(masked)
    const indent = root ? indentOfLine(source, root.index) : ''
    const text = missingOverrides.map(node => formatOverrideBlock(node, indent, eol)).join(eol + eol)
    const start = root ? root.index : source.length
    const prefix = start > 0 && source[start - 1] !== '\n' ? eol : ''
    edits.push({ start, end: start, text: `${prefix}${text}${eol}${eol}` })
  }

  return applyTextEdits(source, edits)
}

function indentOfLine(source: string, index: number): string {
  const lineStart = source.lastIndexOf('\n', index - 1) + 1
  return /^[ \t]*/.exec(source.slice(lineStart))?.[0] ?? ''
}
