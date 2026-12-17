import { describe, expect, it } from 'vitest'
import {
  diffKeymaps,
  formatKeymapChange,
  keymapChangesView,
  keymapsAreEqual,
  summarizeKeymapDiff
} from './keymap-diff.js'
import { parseKeymap } from './keymap.js'

const base = () =>
  parseKeymap({
    layer_names: ['Base', 'Nav'],
    layers: [
      ['&kp A', '&kp B'],
      ['&trans', '&kp C']
    ]
  })

describe('diffKeymaps', () => {
  it('reports no changes for equal keymaps', () => {
    const a = base()
    const b = base()
    expect(diffKeymaps(a, b)).toEqual([])
    expect(keymapsAreEqual(a, b)).toBe(true)
  })

  it('treats equivalent bind trees as equal via encode', () => {
    const a = {
      layer_names: ['Base'],
      layers: [[{ value: '&kp A', params: [] }]]
    }
    const b = {
      layer_names: ['Base'],
      layers: [[{ value: '&kp', params: [{ value: 'A', params: [] }] }]]
    }
    expect(diffKeymaps(a, b)).toEqual([])
    expect(keymapsAreEqual(a, b)).toBe(true)
  })

  it('detects binding changes', () => {
    const a = base()
    const b = base()
    b.layers[0][1] = { value: '&kp', params: [{ value: 'Z', params: [] }] }
    expect(diffKeymaps(a, b)).toEqual([
      {
        type: 'binding',
        layer: 0,
        index: 1,
        before: '&kp B',
        after: '&kp Z'
      }
    ])
  })

  it('detects layer rename', () => {
    const a = base()
    const b = base()
    b.layer_names = ['Base', 'Navigation']
    expect(diffKeymaps(a, b)).toEqual([
      {
        type: 'layer_rename',
        layer: 1,
        before: 'Nav',
        after: 'Navigation'
      }
    ])
  })

  it('detects layer add and remove', () => {
    const a = base()
    const added = base()
    added.layer_names = ['Base', 'Nav', 'Sym']
    added.layers.push([{ value: '&trans', params: [] }])
    expect(diffKeymaps(a, added)).toEqual([
      { type: 'layer_add', layer: 2, name: 'Sym' }
    ])

    const removed = base()
    removed.layer_names = ['Base']
    removed.layers = [removed.layers[0]]
    expect(diffKeymaps(a, removed)).toEqual([
      { type: 'layer_remove', layer: 1, name: 'Nav' }
    ])
  })

  describe('layer matching', () => {
    const three = (names: string[], keys: string[]) =>
      parseKeymap({
        layer_names: names,
        layers: keys.map(k => [k, '&trans'])
      })
    const baseline = () => three(['Base', 'Nav', 'Sym'], ['&kp A', '&kp B', '&kp C'])

    it('matches layers by name when a middle layer is deleted', () => {
      const changes = diffKeymaps(baseline(), three(['Base', 'Sym'], ['&kp A', '&kp C']))
      expect(changes).toEqual([{ type: 'layer_remove', layer: 1, name: 'Nav' }])
      expect(keymapChangesView(changes).bindings.size).toBe(0)
      expect(formatKeymapChange(changes[0])).toBe('Layer 1 removed: Nav')
    })

    it('lists only the added layer when one is inserted in the middle', () => {
      const draft = three(
        ['Base', 'New', 'Nav', 'Sym'],
        ['&kp A', '&kp Z', '&kp B', '&kp C']
      )
      expect(diffKeymaps(baseline(), draft)).toEqual([
        { type: 'layer_add', layer: 1, name: 'New' }
      ])
    })

    it('still reports one rename in the middle', () => {
      const draft = three(['Base', 'Navi', 'Sym'], ['&kp A', '&kp B', '&kp C'])
      expect(diffKeymaps(baseline(), draft)).toEqual([
        { type: 'layer_rename', layer: 1, before: 'Nav', after: 'Navi' }
      ])
    })

    it('reports swapped layer names as a move and binding changes, not renames', () => {
      const draft = three(['Base', 'Sym', 'Nav'], ['&kp A', '&kp B', '&kp C'])
      expect(diffKeymaps(baseline(), draft)).toEqual([
        { type: 'binding', layer: 1, index: 0, before: '&kp C', after: '&kp B' },
        { type: 'layer_move', layer: 2, from: 1, name: 'Nav' },
        { type: 'binding', layer: 2, index: 0, before: '&kp B', after: '&kp C' }
      ])
    })

    it('reports a reordered layer as one move, so the keymaps differ', () => {
      const draft = three(['Base', 'Sym', 'Nav'], ['&kp A', '&kp C', '&kp B'])
      const changes = diffKeymaps(baseline(), draft)
      expect(changes).toEqual([{ type: 'layer_move', layer: 2, from: 1, name: 'Nav' }])
      expect(formatKeymapChange(changes[0])).toBe('Layer 2 moved: Nav (was layer 1)')
      expect(keymapsAreEqual(baseline(), draft)).toBe(false)
    })

    it('reports only the layer moved to the front', () => {
      const draft = three(['Sym', 'Base', 'Nav'], ['&kp C', '&kp A', '&kp B'])
      expect(diffKeymaps(baseline(), draft)).toEqual([
        { type: 'layer_move', layer: 0, from: 2, name: 'Sym' }
      ])
    })

    it('reports a move when a renamed layer swaps places with another', () => {
      const draft = three(['Base', 'Sym', 'Navi'], ['&kp A', '&kp C', '&kp B'])
      expect(diffKeymaps(baseline(), draft)).toEqual([
        { type: 'layer_rename', layer: 2, before: 'Nav', after: 'Navi' },
        { type: 'layer_move', layer: 2, from: 1, name: 'Navi' }
      ])
    })

    it('pairs a renamed layer beside a deleted one by position', () => {
      const draft = three(['Base', 'Navi'], ['&kp A', '&kp B'])
      expect(diffKeymaps(baseline(), draft)).toEqual([
        { type: 'layer_rename', layer: 1, before: 'Nav', after: 'Navi' },
        { type: 'layer_remove', layer: 2, name: 'Sym' }
      ])
    })

    it('uses the draft index for binding changes after a deletion', () => {
      const draft = three(['Base', 'Sym'], ['&kp A', '&kp Q'])
      expect(diffKeymaps(baseline(), draft)).toEqual([
        { type: 'binding', layer: 1, index: 0, before: '&kp C', after: '&kp Q' },
        { type: 'layer_remove', layer: 1, name: 'Nav' }
      ])
    })

    it('pairs duplicate names in order', () => {
      const a = three(['A', 'A'], ['&kp X', '&kp Y'])
      const b = three(['A', 'A'], ['&kp X', '&kp Z'])
      expect(diffKeymaps(a, b)).toEqual([
        { type: 'binding', layer: 1, index: 0, before: '&kp Y', after: '&kp Z' }
      ])
    })
  })

  it('detects combo add, change, and remove', () => {
    const a = base()
    const withCombo = base()
    withCombo.combos = [
      {
        id: 'combo_esc',
        keyPositions: [0, 1],
        binding: { value: '&kp', params: [{ value: 'ESC', params: [] }] }
      }
    ]
    expect(diffKeymaps(a, withCombo)).toEqual([
      {
        type: 'combo',
        id: 'combo_esc',
        before: '',
        after: '[0 1] &kp ESC all'
      }
    ])
    expect(keymapsAreEqual(a, withCombo)).toBe(false)

    const edited = base()
    edited.combos = [
      {
        id: 'combo_esc',
        keyPositions: [0, 1],
        binding: { value: '&kp', params: [{ value: 'ESC', params: [] }] },
        timeoutMs: 30,
        layers: [0],
        slowRelease: true
      }
    ]
    expect(diffKeymaps(withCombo, edited)).toEqual([
      {
        type: 'combo',
        id: 'combo_esc',
        before: '[0 1] &kp ESC all',
        after: '[0 1] &kp ESC 30ms L0 slow'
      }
    ])

    expect(diffKeymaps(withCombo, a)).toEqual([
      {
        type: 'combo',
        id: 'combo_esc',
        before: '[0 1] &kp ESC all',
        after: ''
      }
    ])
  })

  it('treats missing and empty combos as equal', () => {
    const a = base()
    const b = base()
    b.combos = []
    expect(diffKeymaps(a, b)).toEqual([])
  })
})

describe('formatKeymapChange', () => {
  it('names bindings and layer edits', () => {
    expect(
      formatKeymapChange({
        type: 'binding',
        layer: 0,
        index: 2,
        before: '&kp A',
        after: ''
      })
    ).toBe('L0 key 2: &kp A → (empty)')
    expect(
      formatKeymapChange({
        type: 'layer_rename',
        layer: 1,
        before: 'Nav',
        after: 'Navigation'
      })
    ).toBe('Layer 1 renamed: Nav → Navigation')
    expect(formatKeymapChange({ type: 'layer_add', layer: 2, name: 'Sym' })).toBe(
      'Layer 2 added: Sym'
    )
    expect(
      formatKeymapChange({ type: 'layer_remove', layer: 1, name: 'Nav' })
    ).toBe('Layer 1 removed: Nav')
    expect(
      formatKeymapChange({
        type: 'combo',
        id: 'combo_esc',
        before: '',
        after: '[0 1] &kp ESC all'
      })
    ).toBe('Combo combo_esc added: [0 1] &kp ESC all')
    expect(
      formatKeymapChange({
        type: 'combo',
        id: 'combo_esc',
        before: '[0 1] &kp ESC all',
        after: ''
      })
    ).toBe('Combo combo_esc removed: [0 1] &kp ESC all')
  })

  it('names only the changed hold-tap fields', () => {
    expect(
      formatKeymapChange({
        type: 'hold_tap',
        id: 'hm',
        before: 'node|hm|200|||balanced|&kp,&kp|',
        after: 'node|hm|180|150||tap-preferred|&kp,&kp|'
      })
    ).toBe(
      'Hold-tap hm: tapping-term-ms 200 → 180, quick-tap-ms (unset) → 150, flavor balanced → tap-preferred'
    )
    expect(
      formatKeymapChange({
        type: 'hold_tap',
        id: 'hm',
        before: '',
        after: 'node|hm|200|||balanced|&kp,&kp|'
      })
    ).toBe('Hold-tap hm added: node|hm|200|||balanced|&kp,&kp|')
  })
})

describe('keymapChangesView', () => {
  it('splits bindings from other changes', () => {
    const rename = {
      type: 'layer_rename' as const,
      layer: 1,
      before: 'Nav',
      after: 'Navigation'
    }
    const combo = {
      type: 'combo' as const,
      id: 'combo_esc',
      before: '',
      after: '[0 1] &kp ESC all'
    }
    const view = keymapChangesView([
      { type: 'binding', layer: 2, index: 3, before: '&kp A', after: '&kp B' },
      rename,
      { type: 'binding', layer: 2, index: 4, before: '', after: '&kp C' },
      { type: 'binding', layer: 0, index: 1, before: '&kp D', after: '' },
      combo
    ])
    expect(view.bindings.get('3:2')).toEqual({ before: '&kp A', after: '&kp B' })
    expect(view.bindings.get('4:2')).toEqual({ before: '', after: '&kp C' })
    expect(view.bindings.get('1:0')).toEqual({ before: '&kp D', after: '' })
    expect(view.bindings.size).toBe(3)
    expect([...view.perLayer]).toEqual([
      [2, 2],
      [0, 1]
    ])
    expect(view.layers).toEqual([0, 2])
    expect(view.other).toEqual([rename, combo])
  })

  it('is empty without changes', () => {
    const view = keymapChangesView([])
    expect(view.bindings.size).toBe(0)
    expect(view.layers).toEqual([])
    expect(view.other).toEqual([])
  })
})

describe('summarizeKeymapDiff', () => {
  it('formats mixed typed changes', () => {
    const summary = summarizeKeymapDiff([
      {
        type: 'binding',
        layer: 0,
        index: 0,
        before: '&kp A',
        after: '&kp B'
      },
      {
        type: 'binding',
        layer: 0,
        index: 1,
        before: '&kp B',
        after: '&kp C'
      },
      {
        type: 'binding',
        layer: 1,
        index: 0,
        before: '&trans',
        after: '&kp X'
      },
      {
        type: 'layer_rename',
        layer: 1,
        before: 'Nav',
        after: 'Navigation'
      }
    ])
    expect(summary).toBe('3 bindings, 1 layer renamed')
  })

  it('uses singular labels', () => {
    expect(
      summarizeKeymapDiff([{ type: 'layer_add', layer: 2, name: 'Sym' }])
    ).toBe('1 layer added')
    expect(
      summarizeKeymapDiff([{ type: 'layer_move', layer: 2, from: 1, name: 'Nav' }])
    ).toBe('1 layer moved')
    expect(
      summarizeKeymapDiff([
        {
          type: 'combo',
          id: 'combo_esc',
          before: '',
          after: '[0 1] &kp ESC all'
        }
      ])
    ).toBe('1 combo')
  })

  it('reports an encoder turn change', () => {
    const before = parseKeymap({
      layer_names: ['Base'],
      layers: [['&kp A']],
      sensorBindings: [['&inc_dec_kp C_VOL_UP C_VOL_DN']]
    })
    const after = parseKeymap({
      layer_names: ['Base'],
      layers: [['&kp A']],
      sensorBindings: [['&inc_dec_kp PG_UP PG_DN']]
    })
    const changes = diffKeymaps(before, after)
    expect(changes).toEqual([
      {
        type: 'sensor',
        layer: 0,
        index: 0,
        before: '&inc_dec_kp C_VOL_UP C_VOL_DN',
        after: '&inc_dec_kp PG_UP PG_DN'
      }
    ])
    expect(summarizeKeymapDiff(changes)).toBe('1 encoder')
  })

  it('reports encoder turns on an added layer', () => {
    const before = parseKeymap({
      layer_names: ['Base'],
      layers: [['&kp A']],
      sensorBindings: [['&inc_dec_kp C_VOL_UP C_VOL_DN']]
    })
    const after = parseKeymap({
      layer_names: ['Base', 'Nav'],
      layers: [['&kp A'], ['&trans']],
      sensorBindings: [
        ['&inc_dec_kp C_VOL_UP C_VOL_DN'],
        ['&inc_dec_kp PG_UP PG_DN']
      ]
    })
    const changes = diffKeymaps(before, after)
    expect(changes).toEqual([
      { type: 'layer_add', layer: 1, name: 'Nav' },
      {
        type: 'sensor',
        layer: 1,
        index: 0,
        before: '',
        after: '&inc_dec_kp PG_UP PG_DN'
      }
    ])
    expect(summarizeKeymapDiff(changes)).toBe('1 layer added, 1 encoder')
  })

  it('reports encoder clears on a removed layer', () => {
    const before = parseKeymap({
      layer_names: ['Base', 'Nav'],
      layers: [['&kp A'], ['&trans']],
      sensorBindings: [
        ['&inc_dec_kp C_VOL_UP C_VOL_DN'],
        ['&inc_dec_kp PG_UP PG_DN']
      ]
    })
    const after = parseKeymap({
      layer_names: ['Base'],
      layers: [['&kp A']],
      sensorBindings: [['&inc_dec_kp C_VOL_UP C_VOL_DN']]
    })
    const changes = diffKeymaps(before, after)
    expect(changes).toEqual([
      { type: 'layer_remove', layer: 1, name: 'Nav' },
      {
        type: 'sensor',
        layer: 1,
        index: 0,
        before: '&inc_dec_kp PG_UP PG_DN',
        after: ''
      }
    ])
    expect(summarizeKeymapDiff(changes)).toBe('1 layer removed, 1 encoder')
  })
})
