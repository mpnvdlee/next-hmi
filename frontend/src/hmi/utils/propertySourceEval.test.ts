import {
  alarmListRows,
  evaluatePropertyValue,
  type EvaluationContext,
  type ResolvedValue,
} from './propertySourceEval';
import type { ValueMap } from '@shared/types/config';
import type { AlarmInstance } from '@shared/types/alarm';

describe('propertySourceEval', () => {
  it('reads one bit of a variable as a Boolean', () => {
    const ctx: EvaluationContext = { resolveVariable: () => 0b0100 };
    expect(evaluatePropertyValue({ $var: { path: 'PLC:Status', bit: 2 } }, ctx)).toBe(true);
    expect(evaluatePropertyValue({ $var: { path: 'PLC:Status', bit: 0 } }, ctx)).toBe(false);
  });

  // Mock context with example implementations
  const mockContext: EvaluationContext = {
    resolveVariable: (datasource, path) => {
      if (datasource === 'PLC1' && path === 'Temperature') {
        return 42;
      }
      if (datasource === 'PLC1' && path === 'Status') {
        return true;
      }
      return null;
    },
    resolveTranslation: (key) => {
      if (key === 'label.temperature') {
        return 'Temperature (°C)';
      }
      return `[${key}]`; // Fallback
    },
    getUrlParam: (name) => {
      if (name === 'debug') {
        return 'true';
      }
      return undefined;
    },
    isPageActive: (pageId) => {
      return pageId === 'home';
    },
  };

  describe('plain values (no wrapper)', () => {
    it('passes through string', () => {
      expect(evaluatePropertyValue('hello')).toBe('hello');
    });

    it('passes through number', () => {
      expect(evaluatePropertyValue(42)).toBe(42);
    });

    it('passes through boolean', () => {
      expect(evaluatePropertyValue(true)).toBe(true);
    });

    it('passes through null', () => {
      expect(evaluatePropertyValue(null)).toBe(null);
    });

    it('passes through undefined', () => {
      expect(evaluatePropertyValue(undefined)).toBe(undefined);
    });

    it('returns undefined for plain object', () => {
      const obj = { key: 'value' };
      expect(evaluatePropertyValue(obj)).toBe(undefined);
    });
  });

  describe('unknown / malformed wrappers', () => {
    it('returns null for an unknown $-prefixed wrapper key', () => {
      expect(evaluatePropertyValue({ $unknown: 'anything' })).toBe(null);
    });

    it('returns null for a future wrapper key not in the dispatcher', () => {
      expect(evaluatePropertyValue({ $futureType: { value: 42 } })).toBe(null);
    });

    it('returns undefined for a plain object with no $-prefixed key', () => {
      expect(evaluatePropertyValue({ key: 'value' })).toBe(undefined);
    });
  });

  describe('$static wrapper', () => {
    it('returns static value', () => {
      expect(evaluatePropertyValue({ $static: 'hello' })).toBe('hello');
    });

    it('returns static number', () => {
      expect(evaluatePropertyValue({ $static: 123 })).toBe(123);
    });
  });

  describe('$var wrapper', () => {
    it('resolves existing variable', () => {
      const result = evaluatePropertyValue(
        {
          $var: {
            path: 'PLC1:Temperature',
          },
        },
        mockContext,
      );
      expect(result).toBe(42);
    });

    it('returns null for missing variable', () => {
      const result = evaluatePropertyValue(
        {
          $var: {
            path: 'Unknown:Unknown',
          },
        },
        mockContext,
      );
      expect(result).toBe(null);
    });

    it('returns null without resolver', () => {
      const result = evaluatePropertyValue({
        $var: {
          path: 'PLC1:Temperature',
        },
      });
      expect(result).toBe(null);
    });
  });

  describe('$loc wrapper', () => {
    it('resolves translation key', () => {
      const result = evaluatePropertyValue({ $loc: 'label.temperature' }, mockContext);
      expect(result).toBe('Temperature (°C)');
    });

    it('returns key as fallback without resolver', () => {
      const result = evaluatePropertyValue({ $loc: 'unknown.key' });
      expect(result).toBe('unknown.key');
    });
  });

  describe('$urlParam wrapper', () => {
    it('reads URL parameter', () => {
      const result = evaluatePropertyValue(
        {
          $urlParam: {
            name: 'debug',
            default: 'false',
          },
        },
        mockContext,
      );
      expect(result).toBe('true');
    });

    it('returns default when param missing', () => {
      const result = evaluatePropertyValue(
        {
          $urlParam: {
            name: 'missing',
            default: 'fallback',
          },
        },
        mockContext,
      );
      expect(result).toBe('fallback');
    });

    it('returns null without default', () => {
      const result = evaluatePropertyValue(
        {
          $urlParam: {
            name: 'missing',
          },
        },
        mockContext,
      );
      expect(result).toBe(null);
    });
  });

  describe('$pageIsActive wrapper', () => {
    it('returns true for active page', () => {
      const result = evaluatePropertyValue(
        {
          $pageIsActive: {
            page: 'home',
          },
        },
        mockContext,
      );
      expect(result).toBe(true);
    });

    it('returns false for inactive page', () => {
      const result = evaluatePropertyValue(
        {
          $pageIsActive: {
            page: 'about',
          },
        },
        mockContext,
      );
      expect(result).toBe(false);
    });

    it('returns false without checker', () => {
      const result = evaluatePropertyValue({
        $pageIsActive: {
          page: 'home',
        },
      });
      expect(result).toBe(false);
    });

    it('falls back to hostPageId when page is omitted', () => {
      const result = evaluatePropertyValue(
        { $pageIsActive: {} },
        { ...mockContext, hostPageId: 'home' },
      );
      expect(result).toBe(true);
    });

    it('falls back to hostPageId when page is empty string', () => {
      const result = evaluatePropertyValue(
        { $pageIsActive: { page: '' } },
        { ...mockContext, hostPageId: 'home' },
      );
      expect(result).toBe(true);
    });

    it('returns false when page omitted and no hostPageId', () => {
      const result = evaluatePropertyValue({ $pageIsActive: {} }, mockContext);
      expect(result).toBe(false);
    });

    it('reads a page an input names', () => {
      const ctx = { ...mockContext, inputScopeProps: { station: 'home' } };
      expect(
        evaluatePropertyValue({ $pageIsActive: { page: { $componentProp: 'station' } } }, ctx),
      ).toBe(true);
    });

    it('explicit page overrides hostPageId', () => {
      const result = evaluatePropertyValue(
        { $pageIsActive: { page: 'about' } },
        { ...mockContext, hostPageId: 'home' },
      );
      expect(result).toBe(false);
    });
  });

  describe('$if wrapper', () => {
    it('evaluates true branch when condition is true', () => {
      const result = evaluatePropertyValue(
        {
          $if: {
            condition: true,
            true: 'yes',
            false: 'no',
          },
        },
        mockContext,
      );
      expect(result).toBe('yes');
    });

    it('evaluates false branch when condition is false', () => {
      const result = evaluatePropertyValue(
        {
          $if: {
            condition: false,
            true: 'yes',
            false: 'no',
          },
        },
        mockContext,
      );
      expect(result).toBe('no');
    });

    it('supports nested $var in condition', () => {
      const result = evaluatePropertyValue(
        {
          $if: {
            condition: {
              $var: {
                path: 'PLC1:Status',
              },
            },
            true: 'active',
            false: 'inactive',
          },
        },
        mockContext,
      );
      expect(result).toBe('active');
    });

    it('supports $pageIsActive as condition (true branch on active page)', () => {
      const result = evaluatePropertyValue(
        {
          $if: {
            condition: { $pageIsActive: { page: 'home' } },
            true: 'on home',
            false: 'elsewhere',
          },
        },
        mockContext,
      );
      expect(result).toBe('on home');
    });

    it('supports $pageIsActive as condition (false branch on inactive page)', () => {
      const result = evaluatePropertyValue(
        {
          $if: {
            condition: { $pageIsActive: { page: 'about' } },
            true: 'on about',
            false: 'elsewhere',
          },
        },
        mockContext,
      );
      expect(result).toBe('elsewhere');
    });

    it('treats null condition as false', () => {
      const result = evaluatePropertyValue(
        { $if: { condition: null, true: 'yes', false: 'no' } },
        mockContext,
      );
      expect(result).toBe('no');
    });
  });

  describe('$compare wrapper', () => {
    it('evaluates greater-than', () => {
      const result = evaluatePropertyValue(
        {
          $compare: {
            left: 10,
            operator: '>',
            right: 5,
          },
        },
        mockContext,
      );
      expect(result).toBe(true);
    });

    it('evaluates less-than', () => {
      const result = evaluatePropertyValue(
        {
          $compare: {
            left: 3,
            operator: '<',
            right: 5,
          },
        },
        mockContext,
      );
      expect(result).toBe(true);
    });

    it('evaluates greater-or-equal', () => {
      const result = evaluatePropertyValue(
        {
          $compare: {
            left: 5,
            operator: '>=',
            right: 5,
          },
        },
        mockContext,
      );
      expect(result).toBe(true);
    });

    it('evaluates less-or-equal', () => {
      const result = evaluatePropertyValue(
        {
          $compare: {
            left: 3,
            operator: '<=',
            right: 5,
          },
        },
        mockContext,
      );
      expect(result).toBe(true);
    });

    it('=== coerces number against numeric string', () => {
      expect(
        evaluatePropertyValue({ $compare: { left: 5, operator: '===', right: '5' } }, mockContext),
      ).toBe(true);
      expect(
        evaluatePropertyValue({ $compare: { left: '5', operator: '===', right: 5 } }, mockContext),
      ).toBe(true);
    });

    it('=== keeps strict semantics for same-typed values', () => {
      // boolean vs number: not coerced — stays false
      expect(
        evaluatePropertyValue(
          { $compare: { left: 0, operator: '===', right: false } },
          mockContext,
        ),
      ).toBe(false);
      // string-vs-string: leading zeros distinguish
      expect(
        evaluatePropertyValue(
          { $compare: { left: '5', operator: '===', right: '05' } },
          mockContext,
        ),
      ).toBe(false);
    });

    it('!== inverts loose equality', () => {
      expect(
        evaluatePropertyValue({ $compare: { left: 5, operator: '!==', right: '5' } }, mockContext),
      ).toBe(false);
      expect(
        evaluatePropertyValue({ $compare: { left: 5, operator: '!==', right: '6' } }, mockContext),
      ).toBe(true);
    });

    it('contains matches text case-insensitively, empty matching all', () => {
      const has = (left: unknown, right: unknown) =>
        evaluatePropertyValue({ $compare: { left, operator: 'contains', right } }, mockContext);
      expect(has('Bag 400g', 'bag')).toBe(true);
      expect(has('Bag 400g', 'tray')).toBe(false);
      expect(has('Bag 400g', '')).toBe(true);
      expect(has(null, 'x')).toBe(false);
    });
  });

  describe('$not wrapper', () => {
    it('inverts a boolean', () => {
      expect(evaluatePropertyValue({ $not: { value: true } }, mockContext)).toBe(false);
      expect(
        evaluatePropertyValue({ $not: { value: { $var: { path: 'PLC1:Status' } } } }, mockContext),
      ).toBe(false);
    });

    it('treats a number as a 0/1 flag', () => {
      expect(evaluatePropertyValue({ $not: { value: 0 } }, mockContext)).toBe(true);
      expect(evaluatePropertyValue({ $not: { value: 3 } }, mockContext)).toBe(false);
    });

    it('inverts a nested comparison', () => {
      expect(
        evaluatePropertyValue(
          { $not: { value: { $compare: { left: 5, operator: '>', right: 3 } } } },
          mockContext,
        ),
      ).toBe(false);
    });

    it('returns null for a missing or non-boolean value', () => {
      expect(
        evaluatePropertyValue({ $not: { value: { $var: { path: 'PLC1:Nope' } } } }, mockContext),
      ).toBeNull();
      expect(evaluatePropertyValue({ $not: { value: 'yes' } }, mockContext)).toBeNull();
    });
  });

  describe('$and / $or', () => {
    const status = { $var: { path: 'PLC1:Status' } };
    const below = { $compare: { left: 5, operator: '<', right: 3 } };

    it('is true for $and only when every item is', () => {
      expect(evaluatePropertyValue({ $and: [true, status] }, mockContext)).toBe(true);
      expect(evaluatePropertyValue({ $and: [status, below] }, mockContext)).toBe(false);
    });

    it('is true for $or when any item is', () => {
      expect(evaluatePropertyValue({ $or: [below, status] }, mockContext)).toBe(true);
      expect(evaluatePropertyValue({ $or: [below, false] }, mockContext)).toBe(false);
    });

    it('nests, and reads a missing value as false', () => {
      const nested = { $or: [{ $and: [status, { $var: { path: 'PLC1:Nope' } }] }, below] };
      expect(evaluatePropertyValue(nested, mockContext)).toBe(false);
    });

    it('is false for an empty or malformed list', () => {
      expect(evaluatePropertyValue({ $and: [] }, mockContext)).toBe(false);
      expect(evaluatePropertyValue({ $or: [] }, mockContext)).toBe(false);
      expect(evaluatePropertyValue({ $and: { value: true } }, mockContext)).toBe(false);
    });
  });

  describe('$formula wrapper', () => {
    const formula = (expression: string, wildcards: Record<string, unknown> = {}) =>
      evaluatePropertyValue({ $formula: { expression, wildcards } }, mockContext);

    it('applies operator precedence and parentheses', () => {
      expect(formula('1 + 2 * 3')).toBe(7);
      expect(formula('(1 + 2) * 3')).toBe(9);
      expect(formula('10 - 4 - 3')).toBe(3);
      expect(formula('-2 * -(3 + 1)')).toBe(8);
      expect(formula('.5 * 4')).toBe(2);
    });

    it('fills placeholders from wildcards, including nested sources', () => {
      expect(formula('{1} * 1.8 + 32', { 1: { $var: { path: 'PLC1:Temperature' } } })).toBeCloseTo(
        107.6,
      );
      expect(formula('{1} + {2}', { 1: '2.5', 2: true })).toBe(3.5);
      expect(
        formula('{1} / 2', { 1: { $formula: { expression: '{1} * 2', wildcards: { 1: 5 } } } }),
      ).toBe(5);
    });

    it('returns null for division by zero', () => {
      expect(formula('{1} / {2}', { 1: 10, 2: 0 })).toBeNull();
    });

    it('rounds the result to a whole number only when asked', () => {
      const rounded = (expression: string, wildcards: Record<string, unknown> = {}) =>
        evaluatePropertyValue({ $formula: { expression, wildcards, round: true } }, mockContext);
      expect(formula('7 / 2')).toBe(3.5);
      expect(rounded('7 / 2')).toBe(4);
      expect(rounded('{1} * 0.4', { 1: 3 })).toBe(1);
      expect(rounded('{1} / {2}', { 1: 1, 2: 0 })).toBeNull();
    });

    it('returns null when a placeholder has no numeric value', () => {
      expect(formula('{1} + 1', {})).toBeNull();
      expect(formula('{1} + 1', { 1: 'abc' })).toBeNull();
      expect(formula('{1} + 1', { 1: { $var: { path: 'PLC1:Nope' } } })).toBeNull();
    });

    it('returns null for an empty or malformed expression', () => {
      for (const bad of ['', '   ', '1 +', '(1 + 2', '1 2', '1 ^ 2', '{a} + 1', '2 * * 3']) {
        expect(formula(bad)).toBeNull();
      }
    });
  });

  describe('$random wrapper', () => {
    it('generates random number within range', () => {
      const result = evaluatePropertyValue(
        {
          $random: {
            min: 0,
            max: 100,
            integer: true,
          },
        },
        mockContext,
      );
      expect(typeof result).toBe('number');
      expect(result).toBeGreaterThanOrEqual(0);
      expect(result).toBeLessThanOrEqual(100);
      expect(Number.isInteger(result)).toBe(true);
    });

    it('generates float when integer=false', () => {
      vi.spyOn(Math, 'random').mockReturnValueOnce(0.25);
      const result = evaluatePropertyValue(
        {
          $random: {
            min: 0,
            max: 1,
            integer: false,
          },
        },
        mockContext,
      );
      expect(result).toBe(0.25);
    });
  });

  describe('$switch wrapper', () => {
    it('matches case and returns then value', () => {
      const result = evaluatePropertyValue(
        {
          $switch: {
            value: 'red',
            cases: [
              { when: 'red', then: '#FF0000' },
              { when: 'green', then: '#00FF00' },
              { when: 'blue', then: '#0000FF' },
            ],
            default: '#000000',
          },
        },
        mockContext,
      );
      expect(result).toBe('#FF0000');
    });

    it('returns default when no match', () => {
      const result = evaluatePropertyValue(
        {
          $switch: {
            value: 'yellow',
            cases: [
              { when: 'red', then: '#FF0000' },
              { when: 'green', then: '#00FF00' },
            ],
            default: '#000000',
          },
        },
        mockContext,
      );
      expect(result).toBe('#000000');
    });

    it('supports nested $var as switch value', () => {
      const result = evaluatePropertyValue(
        {
          $switch: {
            value: {
              $var: {
                path: 'PLC1:Status',
              },
            },
            cases: [
              { when: true, then: 'ON' },
              { when: false, then: 'OFF' },
            ],
            default: 'UNKNOWN',
          },
        },
        mockContext,
      );
      expect(result).toBe('ON');
    });

    it('supports $pageIsActive as switch value', () => {
      const result = evaluatePropertyValue(
        {
          $switch: {
            value: { $pageIsActive: { page: 'home' } },
            cases: [
              { when: true, then: 'on home' },
              { when: false, then: 'somewhere else' },
            ],
            default: 'unknown',
          },
        },
        mockContext,
      );
      expect(result).toBe('on home');
    });

    it('matches across number/string with numeric coercion', () => {
      // 5 (number) vs "5" (string) — should match under loose equality
      const result = evaluatePropertyValue(
        {
          $switch: {
            value: 5,
            cases: [{ when: '5', then: 'matched' }],
            default: 'fallback',
          },
        },
        mockContext,
      );
      expect(result).toBe('matched');
    });

    it('does not coerce non-numeric strings', () => {
      const result = evaluatePropertyValue(
        {
          $switch: {
            value: 5,
            cases: [{ when: 'phone', then: 'matched' }],
            default: 'fallback',
          },
        },
        mockContext,
      );
      expect(result).toBe('fallback');
    });
  });

  describe('$map', () => {
    const maps: Record<string, ValueMap> = {
      severity: {
        id: 'severity',
        type: 'String',
        cases: [
          { when: '1', then: { $loc: 'sev.low' } },
          { when: 2, then: 'high' },
        ],
        default: 'unknown',
      },
      bare: { id: 'bare', type: 'Color', cases: [] },
    };
    const ctx: EvaluationContext = {
      resolveVariable: () => 1,
      resolveTranslation: (key) => `t:${key}`,
      resolveValueMap: (id) => maps[id],
    };

    it('looks its value up in the named map, a translation key included', () => {
      expect(
        evaluatePropertyValue({ $map: { id: 'severity', value: { $var: { path: 'P:S' } } } }, ctx),
      ).toBe('t:sev.low');
      expect(evaluatePropertyValue({ $map: { id: 'severity', value: 2 } }, ctx)).toBe('high');
    });

    it('gives the default without a match, nothing without a default or a map', () => {
      expect(evaluatePropertyValue({ $map: { id: 'severity', value: 9 } }, ctx)).toBe('unknown');
      expect(evaluatePropertyValue({ $map: { id: 'bare', value: 9 } }, ctx)).toBeUndefined();
      expect(evaluatePropertyValue({ $map: { id: 'gone', value: 1 } }, ctx)).toBeNull();
    });
  });

  describe('complex nested expressions', () => {
    it('evaluates $if with nested $var and $compare condition', () => {
      const result = evaluatePropertyValue(
        {
          $if: {
            condition: {
              $compare: {
                left: {
                  $var: {
                    path: 'PLC1:Temperature',
                  },
                },
                operator: '>',
                right: 30,
              },
            },
            true: 'ALERT: Temperature too high',
            false: 'Normal',
          },
        },
        mockContext,
      );
      expect(result).toBe('ALERT: Temperature too high');
    });

    it('returns null when nested depth exceeds recursion limit', () => {
      let deep: unknown = { $var: { path: 'PLC1:Temperature' } };
      for (let i = 0; i < 100; i += 1) {
        deep = { $if: { condition: true, true: deep, false: null } };
      }

      expect(evaluatePropertyValue(deep, mockContext)).toBeNull();
    });
  });

  describe('$user wrapper', () => {
    const userContext: EvaluationContext = {
      ...mockContext,
      resolveUser: (field) => {
        if (field === 'username') return 'operator1';
        if (field === 'groups') return 'operator, guest';
        return null;
      },
    };

    it('resolves username field', () => {
      expect(evaluatePropertyValue({ $user: { field: 'username' } }, userContext)).toBe(
        'operator1',
      );
    });

    it('resolves groups field', () => {
      expect(evaluatePropertyValue({ $user: { field: 'groups' } }, userContext)).toBe(
        'operator, guest',
      );
    });

    it('returns null when resolveUser is not provided', () => {
      expect(evaluatePropertyValue({ $user: { field: 'username' } }, mockContext)).toBeNull();
    });

    it('returns null for unknown field', () => {
      expect(evaluatePropertyValue({ $user: { field: 'unknown' } }, userContext)).toBeNull();
    });

    // `userList` is an array source, so its home is the record-list path; on a
    // scalar field it joins rather than resolving to nothing, which is what it
    // used to do — the editor offered the option and it silently never resolved.
    it('resolves userList on a scalar field by joining the names', () => {
      const ctx: EvaluationContext = {
        ...userContext,
        resolveUserList: () => ['admin', 'operator1'],
      };
      expect(evaluatePropertyValue({ $user: { field: 'userList' } }, ctx)).toBe('admin, operator1');
    });

    it('resolves userList without a resolveUser resolver', () => {
      const ctx: EvaluationContext = { resolveUserList: () => ['admin'] };
      expect(evaluatePropertyValue({ $user: { field: 'userList' } }, ctx)).toBe('admin');
    });

    it('returns null for userList when there are no users', () => {
      const ctx: EvaluationContext = { ...userContext, resolveUserList: () => [] };
      expect(evaluatePropertyValue({ $user: { field: 'userList' } }, ctx)).toBeNull();
    });
  });

  describe('$device wrapper', () => {
    const deviceContext: EvaluationContext = {
      ...mockContext,
      resolveDevice: (field) => {
        if (field === 'hostname') return 'panel-line-3';
        if (field === 'ipAddress') return '10.0.4.12';
        if (field === 'macAddress') return 'aa:bb:cc:dd:ee:ff';
        return null;
      },
    };

    it('resolves hostname field', () => {
      expect(evaluatePropertyValue({ $device: { field: 'hostname' } }, deviceContext)).toBe(
        'panel-line-3',
      );
    });

    it('resolves ipAddress field', () => {
      expect(evaluatePropertyValue({ $device: { field: 'ipAddress' } }, deviceContext)).toBe(
        '10.0.4.12',
      );
    });

    it('resolves macAddress field', () => {
      expect(evaluatePropertyValue({ $device: { field: 'macAddress' } }, deviceContext)).toBe(
        'aa:bb:cc:dd:ee:ff',
      );
    });

    it('resolves the language the HMI is shown in', () => {
      expect(
        evaluatePropertyValue({ $device: { field: 'language' } }, { activeLanguage: 'nl' }),
      ).toBe('nl');
    });

    it('returns null when resolveDevice is not provided', () => {
      expect(evaluatePropertyValue({ $device: { field: 'hostname' } }, mockContext)).toBeNull();
    });

    it('returns null for unknown field', () => {
      expect(
        evaluatePropertyValue({ $device: { field: 'serialNumber' } }, deviceContext),
      ).toBeNull();
    });
  });

  describe('$widgetProp wrapper', () => {
    const store: Record<string, Record<string, unknown>> = {
      'source-table': {
        selectedRow: { id: 'r1', name: 'Recipe One', tags: ['a', 'b'] },
        selectedRowId: 'r1',
      },
    };
    const widgetContext: EvaluationContext = {
      ...mockContext,
      resolveComponentProp: (componentId, property) =>
        (store[componentId]?.[property] ?? null) as ResolvedValue,
    };

    it('resolves a scalar exported property', () => {
      expect(
        evaluatePropertyValue(
          { $widgetProp: { componentId: 'source-table', property: 'selectedRowId' } },
          widgetContext,
        ),
      ).toBe('r1');
    });

    it('drills into a struct field via path', () => {
      expect(
        evaluatePropertyValue(
          { $widgetProp: { componentId: 'source-table', property: 'selectedRow', path: 'name' } },
          widgetContext,
        ),
      ).toBe('Recipe One');
    });

    it('indexes into an array segment', () => {
      expect(
        evaluatePropertyValue(
          { $widgetProp: { componentId: 'source-table', property: 'selectedRow', path: 'tags/1' } },
          widgetContext,
        ),
      ).toBe('b');
    });

    it('returns null for a missing field', () => {
      expect(
        evaluatePropertyValue(
          { $widgetProp: { componentId: 'source-table', property: 'selectedRow', path: 'nope' } },
          widgetContext,
        ),
      ).toBeNull();
    });

    it('reads the whole value when path is empty', () => {
      expect(
        evaluatePropertyValue(
          { $widgetProp: { componentId: 'source-table', property: 'selectedRowId', path: '' } },
          widgetContext,
        ),
      ).toBe('r1');
    });

    it('returns null when the source component has no value', () => {
      expect(
        evaluatePropertyValue(
          { $widgetProp: { componentId: 'missing', property: 'selectedRow', path: 'name' } },
          widgetContext,
        ),
      ).toBeNull();
    });
  });

  describe('$time wrapper', () => {
    const timeContext: EvaluationContext = {
      ...mockContext,
      resolveTime: (format, timezone) => `${format ?? 'default'}|${timezone ?? 'local'}`,
    };

    it('resolves time via context callback', () => {
      expect(
        evaluatePropertyValue({ $time: { format: 'HH:mm:ss', timezone: 'UTC' } }, timeContext),
      ).toBe('HH:mm:ss|UTC');
    });

    it('falls back to local formatter without context callback', () => {
      const result = evaluatePropertyValue({ $time: { format: 'HH:mm:ss' } }, mockContext);
      expect(typeof result).toBe('string');
      expect(String(result)).toMatch(/\d{2}:\d{2}:\d{2}/);
    });

    it('names days and months in the HMI language, with [literal] text', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-03-02T12:00:00Z')); // a Monday
        const time = (format: string, activeLanguage?: string) =>
          evaluatePropertyValue({ $time: { format, timezone: 'UTC' } }, { activeLanguage });
        expect(time('dddd DD MMMM [at] HH:mm')).toBe('Monday 02 March at 12:00');
        expect(time('ddd DD MMM YYYY', 'nl')).toBe('ma 02 mrt 2026');
        expect(time('[MM] MM', 'not a language')).toBe('MM 03');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('$page wrapper', () => {
    const pageContext: EvaluationContext = {
      ...mockContext,
      resolvePage: (field, pageId, separator) => {
        if (field === 'title') return pageId === 'settings' ? 'Settings' : 'Home';
        if (field === 'id') return pageId ?? 'home';
        if (field === 'depth') return 1;
        if (field === 'pathString') return ['Home', 'Settings'].join(separator ?? ' / ');
        if (field === 'breadcrumbLabel') return 'Settings';
        if (field === 'parentId') return 'home';
        return null;
      },
    };

    it('resolves the current active title', () => {
      expect(evaluatePropertyValue({ $page: { field: 'title' } }, pageContext)).toBe('Home');
    });

    it('resolves a named page title', () => {
      expect(
        evaluatePropertyValue({ $page: { field: 'title', pageId: 'settings' } }, pageContext),
      ).toBe('Settings');
    });

    it('honours the separator for pathString', () => {
      expect(
        evaluatePropertyValue({ $page: { field: 'pathString', separator: ' › ' } }, pageContext),
      ).toBe('Home › Settings');
    });

    it('returns null when resolvePage is missing', () => {
      expect(evaluatePropertyValue({ $page: { field: 'title' } }, mockContext)).toBeNull();
    });

    it('returns null for an unknown field', () => {
      expect(evaluatePropertyValue({ $page: { field: 'somethingElse' } }, pageContext)).toBeNull();
    });

    it('plays nicely inside $switch on viewport-style chains', () => {
      const ctx: EvaluationContext = {
        ...pageContext,
        resolveViewport: (f) => (f === 'size' ? 'phone' : null),
      };
      const expr = {
        $switch: {
          value: { $viewport: { field: 'size' } },
          cases: [
            { when: 'phone', then: { $page: { field: 'title' } } },
            { when: 'tablet', then: 'tablet' },
          ],
          default: 'desktop',
        },
      };
      expect(evaluatePropertyValue(expr, ctx)).toBe('Home');
    });
  });

  describe('$viewport wrapper', () => {
    const viewportCtx: EvaluationContext = {
      ...mockContext,
      resolveViewport: (field) => {
        if (field === 'size') return 'tablet';
        if (field === 'width') return 1024;
        if (field === 'height') return 768;
        if (field === 'orientation') return 'landscape';
        return null;
      },
    };

    it('returns the size class', () => {
      expect(evaluatePropertyValue({ $viewport: { field: 'size' } }, viewportCtx)).toBe('tablet');
    });

    it('returns numeric width / height', () => {
      expect(evaluatePropertyValue({ $viewport: { field: 'width' } }, viewportCtx)).toBe(1024);
      expect(evaluatePropertyValue({ $viewport: { field: 'height' } }, viewportCtx)).toBe(768);
    });

    it('returns orientation', () => {
      expect(evaluatePropertyValue({ $viewport: { field: 'orientation' } }, viewportCtx)).toBe(
        'landscape',
      );
    });

    it('returns null for unknown fields', () => {
      expect(evaluatePropertyValue({ $viewport: { field: 'bogus' } }, viewportCtx)).toBeNull();
    });

    it('returns null when resolveViewport is missing', () => {
      expect(evaluatePropertyValue({ $viewport: { field: 'size' } }, mockContext)).toBeNull();
    });
  });

  describe('$result wrapper', () => {
    it('resolves a scalar field from resultValue', () => {
      const ctx: EvaluationContext = { resultValue: { reason: 'invalid_credentials' } };
      expect(evaluatePropertyValue({ $result: 'reason' }, ctx)).toBe('invalid_credentials');
    });

    it('returns null when resultValue is not in context', () => {
      expect(evaluatePropertyValue({ $result: 'reason' })).toBeNull();
    });

    it('returns null for an unknown field on resultValue', () => {
      const ctx: EvaluationContext = { resultValue: { reason: 'x' } };
      expect(evaluatePropertyValue({ $result: 'username' }, ctx)).toBeNull();
    });

    it('returns null when resultValue holds null at that field', () => {
      const ctx: EvaluationContext = { resultValue: { reason: null } };
      expect(evaluatePropertyValue({ $result: 'reason' }, ctx)).toBeNull();
    });

    it('serialises non-scalar fields (arrays / objects) to JSON', () => {
      const ctx: EvaluationContext = { resultValue: { groups: ['operator', 'guest'] } };
      expect(evaluatePropertyValue({ $result: 'groups' }, ctx)).toBe('["operator","guest"]');
    });

    it('returns null for non-string payloads', () => {
      const ctx: EvaluationContext = { resultValue: { reason: 'x' } };
      expect(evaluatePropertyValue({ $result: 42 }, ctx)).toBeNull();
    });

    it('composes with $switch — branch by result reason', () => {
      const ctx: EvaluationContext = {
        ...mockContext,
        resultValue: { reason: 'timeout' },
      };
      const expr = {
        $switch: {
          value: { $result: 'reason' },
          cases: [
            { when: 'invalid_credentials', then: 'wrong password' },
            { when: 'timeout', then: 'try again later' },
          ],
          default: 'unknown',
        },
      };
      expect(evaluatePropertyValue(expr, ctx)).toBe('try again later');
    });

    it('composes with $switch — falls back to default for an unhandled reason', () => {
      const ctx: EvaluationContext = {
        ...mockContext,
        resultValue: { reason: 'disconnected' },
      };
      const expr = {
        $switch: {
          value: { $result: 'reason' },
          cases: [{ when: 'invalid_credentials', then: 'wrong password' }],
          default: 'Connection issue',
        },
      };
      expect(evaluatePropertyValue(expr, ctx)).toBe('Connection issue');
    });
  });

  describe('$componentProp wrapper', () => {
    const scopeCtx: EvaluationContext = {
      ...mockContext,
      inputScopeProps: {
        label: 'Tank A',
        sensor: { $var: { path: 'PLC1:Sensor' } },
      },
    };

    it('resolves a scalar input property from the surrounding scope', () => {
      expect(evaluatePropertyValue({ $componentProp: 'label' }, scopeCtx)).toBe('Tank A');
    });

    it('resolves a slash-path member by extending the parent $var binding', () => {
      const ctx: EvaluationContext = {
        ...scopeCtx,
        resolveVariable: (ds, path) => (ds === 'PLC1' && path === 'Sensor/fValue' ? 42 : null),
      };
      expect(evaluatePropertyValue({ $componentProp: 'sensor/fValue' }, ctx)).toBe(42);
    });

    it('returns null when there is no input scope', () => {
      expect(evaluatePropertyValue({ $componentProp: 'label' }, mockContext)).toBeNull();
    });
  });

  describe('$recipe wrapper', () => {
    const ctx: EvaluationContext = {
      resolveRecipe: (typeId, field) => {
        if (typeId !== 'coffee') return field === 'activeName' ? '' : false;
        if (field === 'activeName') return 'Espresso';
        if (field === 'loaded') return true;
        return true; // parametersChanged
      },
    };

    it('resolves activeName via resolveRecipe', () => {
      expect(evaluatePropertyValue({ $recipe: { type: 'coffee', field: 'activeName' } }, ctx)).toBe(
        'Espresso',
      );
    });

    it('resolves parametersChanged via resolveRecipe', () => {
      expect(
        evaluatePropertyValue({ $recipe: { type: 'coffee', field: 'parametersChanged' } }, ctx),
      ).toBe(true);
    });

    it('falls back without a resolver (boolean field → false)', () => {
      expect(evaluatePropertyValue({ $recipe: { type: 'coffee', field: 'loaded' } }, {})).toBe(
        false,
      );
    });

    it('falls back without a resolver (activeName → empty string)', () => {
      expect(evaluatePropertyValue({ $recipe: { type: 'coffee', field: 'activeName' } }, {})).toBe(
        '',
      );
    });

    it('returns false for a malformed payload', () => {
      expect(evaluatePropertyValue({ $recipe: 'nope' }, ctx)).toBe(false);
    });
  });

  describe('$http wrapper', () => {
    interface Seen {
      url: string;
      method: string;
      headers: Record<string, string>;
      body?: string;
      refreshMs: number;
    }

    /** Context whose HTTP resolver records the spec and serves a canned body. */
    function httpCtx(data: unknown, seen?: Seen[]): EvaluationContext {
      return {
        ...mockContext,
        resolveHttpRequest: (spec) => {
          seen?.push(spec as unknown as Seen);
          return { status: 'ok', data, fetchedAt: 1 };
        },
      };
    }

    it('picks a scalar out of the JSON response by slash-path', () => {
      const ctx = httpCtx({ data: [{ value: 42 }] });
      expect(
        evaluatePropertyValue({ $http: { url: 'https://x/y', path: 'data/0/value' } }, ctx),
      ).toBe(42);
    });

    it('returns the whole body when no path is given', () => {
      const ctx = httpCtx('plain text');
      expect(evaluatePropertyValue({ $http: { url: 'https://x/y' } }, ctx)).toBe('plain text');
    });

    it('serialises a non-scalar pick to JSON', () => {
      const ctx = httpCtx({ items: [1, 2] });
      expect(evaluatePropertyValue({ $http: { url: 'https://x/y', path: 'items' } }, ctx)).toBe(
        '[1,2]',
      );
    });

    it('returns null for a path that misses', () => {
      const ctx = httpCtx({ data: {} });
      expect(
        evaluatePropertyValue({ $http: { url: 'https://x/y', path: 'data/nope' } }, ctx),
      ).toBeNull();
    });

    it('fills {n} placeholders in the URL from wildcards', () => {
      const seen: Seen[] = [];
      const ctx = httpCtx({ ok: true }, seen);
      evaluatePropertyValue(
        {
          $http: {
            url: 'https://api/devices/{1}/status?mode={ToLower(2)}',
            wildcards: { '1': { $var: { path: 'PLC1:Temperature' } }, '2': 'FAST' },
          },
        },
        ctx,
      );
      expect(seen[0].url).toBe('https://api/devices/42/status?mode=fast');
    });

    it('keeps the decimal point a server reads', () => {
      const seen: Seen[] = [];
      const ctx = httpCtx({ ok: true }, seen);
      evaluatePropertyValue(
        { $http: { url: 'https://api/set?v={1}', wildcards: { '1': { $static: 2.5 } } } },
        ctx,
      );
      expect(seen[0].url).toBe('https://api/set?v=2.5');
    });

    it('templates header values and sends the body only for POST', () => {
      const seen: Seen[] = [];
      const ctx = httpCtx({ ok: true }, seen);
      evaluatePropertyValue(
        {
          $http: {
            url: 'https://api/x',
            method: 'POST',
            headers: [
              { name: 'X-Token', value: 'tok-{1}' },
              { name: '   ', value: 'dropped' },
            ],
            body: '{"id": "{1}"}',
            wildcards: { '1': 'abc' },
            refreshSeconds: 5,
          },
        },
        ctx,
      );
      expect(seen[0]).toMatchObject({
        method: 'POST',
        headers: { 'X-Token': 'tok-abc' },
        body: '{"id": "abc"}',
        refreshMs: 5000,
      });
    });

    it('drops the body on GET', () => {
      const seen: Seen[] = [];
      const ctx = httpCtx({ ok: true }, seen);
      evaluatePropertyValue({ $http: { url: 'https://api/x', body: 'ignored' } }, ctx);
      expect(seen[0].body).toBeUndefined();
    });

    it('returns null while the first response is still in flight', () => {
      const ctx: EvaluationContext = { resolveHttpRequest: () => undefined };
      expect(evaluatePropertyValue({ $http: { url: 'https://x/y' } }, ctx)).toBeNull();
    });

    it('returns null for an empty url without calling the resolver', () => {
      const seen: Seen[] = [];
      const ctx = httpCtx({ ok: true }, seen);
      expect(evaluatePropertyValue({ $http: { url: '   ' } }, ctx)).toBeNull();
      expect(seen).toHaveLength(0);
    });

    it('returns null with no resolver in context', () => {
      expect(evaluatePropertyValue({ $http: { url: 'https://x/y' } }, {})).toBeNull();
    });
  });
  describe('$loc with placeholders', () => {
    const ctx: EvaluationContext = {
      resolveTranslation: (key) =>
        key === 'Must lie outside the {1} g band' ? 'Moet buiten de band van {1} g liggen' : key,
    };

    it('translates the key, then fills each placeholder from its own binding', () => {
      const value = {
        $loc: { key: 'Must lie outside the {1} g band', wildcards: { 1: { $static: 10 } } },
      };
      expect(evaluatePropertyValue(value, ctx)).toBe('Moet buiten de band van 10 g liggen');
    });

    it('keeps a plain key a plain translation', () => {
      expect(evaluatePropertyValue({ $loc: 'Must lie outside the {1} g band' }, ctx)).toBe(
        'Moet buiten de band van {1} g liggen',
      );
    });
  });

  describe('$recipe savedAt', () => {
    const ctx: EvaluationContext = {
      resolveRecipe: (_type, field) => (field === 'savedAt' ? '2026-10-27T08:45:00' : false),
    };

    it('formats the saved moment like $time, or gives the ISO stamp without a format', () => {
      expect(
        evaluatePropertyValue({ $recipe: { type: 'm', field: 'savedAt', format: 'HH:mm' } }, ctx),
      ).toBe('08:45');
      expect(evaluatePropertyValue({ $recipe: { type: 'm', field: 'savedAt' } }, ctx)).toBe(
        '2026-10-27T08:45:00',
      );
    });

    it('is empty for a dataset never saved', () => {
      const never: EvaluationContext = { resolveRecipe: () => '' };
      expect(
        evaluatePropertyValue({ $recipe: { type: 'm', field: 'savedAt', format: 'HH:mm' } }, never),
      ).toBe('');
    });
  });

  it('reads whether a datasource is reached as a Boolean or its state', () => {
    const ctx: EvaluationContext = {
      resolveDatasourceState: (name) => (name === 'PLC' ? 'disconnected' : 'connected'),
    };
    expect(evaluatePropertyValue({ $datasource: { name: 'PLC', field: 'connected' } }, ctx)).toBe(
      false,
    );
    expect(evaluatePropertyValue({ $datasource: { name: 'PLC', field: 'state' } }, ctx)).toBe(
      'disconnected',
    );
    expect(evaluatePropertyValue({ $datasource: { name: 'Sim', field: 'connected' } }, ctx)).toBe(
      true,
    );
  });

  describe('$alarm and $alarmList', () => {
    const alarm = (id: string, level: AlarmInstance['level'], acked = false) =>
      ({
        id,
        code: id.toUpperCase(),
        level,
        title: id === 'w1' ? 'temp.high' : `Alarm ${id}`,
        description: '',
        values: [81.5],
        triggered_at: '2026-10-27T08:45:00',
        acked,
        acked_by: acked ? 'ann' : '',
      }) as AlarmInstance;
    // In the order they fired.
    const ctx: EvaluationContext = {
      resolveActiveAlarms: () => [
        alarm('e1', 'error'),
        alarm('c1', 'critical', true),
        alarm('w1', 'warning'),
      ],
      resolveTranslation: (key) => (key === 'temp.high' ? 'Temperatuur {1} °C' : key),
    };

    it('reads the newest or the most severe alarm the filter keeps', () => {
      expect(evaluatePropertyValue({ $alarm: { field: 'code' } }, ctx)).toBe('W1');
      expect(evaluatePropertyValue({ $alarm: { pick: 'highest', field: 'code' } }, ctx)).toBe('C1');
      expect(
        evaluatePropertyValue(
          { $alarm: { pick: 'highest', filter: 'unacked', field: 'code' } },
          ctx,
        ),
      ).toBe('E1');
      expect(evaluatePropertyValue({ $alarm: { filter: 'unacked', field: 'count' } }, ctx)).toBe(2);
      expect(evaluatePropertyValue({ $alarm: { field: 'text' } }, ctx)).toBe('Temperatuur 81,5 °C');
      expect(evaluatePropertyValue({ $alarm: { field: 'time', format: 'HH:mm' } }, ctx)).toBe(
        '08:45',
      );
    });

    it('is empty with no matching alarm', () => {
      expect(evaluatePropertyValue({ $alarm: { filter: 'info', field: 'text' } }, ctx)).toBe('');
      expect(evaluatePropertyValue({ $alarm: { filter: 'info', field: 'acked' } }, ctx)).toBe(
        false,
      );
    });

    it('lists the alarms as rows, most severe first and capped by the limit', () => {
      const rows = alarmListRows({ sort: 'priority', limit: 2 }, ctx);
      expect(rows.map((r) => r.code)).toEqual(['C1', 'E1']);
      expect(rows[0]).toMatchObject({ level: 'critical', acked: true, ackedBy: 'ann' });
      expect(alarmListRows({}, ctx).map((r) => r.title)).toEqual([
        'Temperatuur 81,5 °C',
        'Alarm c1',
        'Alarm e1',
      ]);
    });
  });

  describe('$stringExpr Signed()', () => {
    const signed = (value: unknown, template = '{Signed(1)}') =>
      evaluatePropertyValue(
        { $stringExpr: { template, wildcards: { '1': { $static: value } } } },
        mockContext,
      );

    it('prefixes positives with + and negatives with a true minus sign', () => {
      expect(signed(6)).toBe('+6');
      expect(signed(-4)).toBe('\u22124');
    });

    it('leaves zero unsigned, including negative zero', () => {
      expect(signed(0)).toBe('0');
      expect(signed('-0.0')).toBe('0.0');
    });

    it('keeps the decimals an inner rounding produced', () => {
      expect(signed(6, '{Signed(Round1(1))} g')).toBe('+6,0 g');
      expect(signed(-3.456, '{Signed(Round2(1))}')).toBe('\u22123,46');
    });

    it('passes non-numeric text through', () => {
      expect(signed('n/a')).toBe('n/a');
    });
  });
  describe('$stringExpr Round3, Round4 and Thousands()', () => {
    const fill = (value: unknown, template: string) =>
      evaluatePropertyValue(
        { $stringExpr: { template, wildcards: { '1': { $static: value } } } },
        mockContext,
      );

    it('rounds to three and four decimals', () => {
      expect(fill(1.23456, '{Round3(1)}')).toBe('1,235');
      expect(fill(2, '{Round4(1)}')).toBe('2,0000');
    });

    it('writes a number with a decimal comma, and text as it is', () => {
      expect(fill(1234.5, 'Tank {1} l')).toBe('Tank 1234,5 l');
      expect(fill('v1.2', '{1}')).toBe('v1.2');
    });

    it('groups digits with a point beside the decimal comma, and keeps the decimals its input has', () => {
      expect(fill(41280, '{Thousands(1)}')).toBe('41.280');
      expect(fill(41280, '{Thousands(Round1(1))}')).toBe('41.280,0');
      expect(fill(-1234567.891, '{Thousands(Round2(1))}')).toBe('-1.234.567,89');
      expect(fill('n/a', '{Thousands(1)}')).toBe('n/a');
    });
  });
});

describe('evaluateVar with resolveElement', () => {
  it('reads an indexed element through resolveElement and slices the whole value without it', () => {
    const whole: EvaluationContext = {
      resolveVariable: () => [10, 20, 30] as unknown as ResolvedValue,
    };
    expect(evaluatePropertyValue({ $var: { path: 'PLC:Arr', index: 1 } }, whole)).toBe(20);

    const perElement: EvaluationContext = {
      resolveVariable: () => [{ Speed: 1 }, { Speed: 2 }] as unknown as ResolvedValue,
      resolveElement: (_ds, _path, index) => ({ Speed: 100 + index }) as unknown as ResolvedValue,
    };
    expect(evaluatePropertyValue({ $var: { path: 'PLC:Motors', index: 1 } }, perElement)).toEqual({
      Speed: 101,
    });
    // No index: the whole value, element resolver untouched.
    expect(evaluatePropertyValue({ $var: { path: 'PLC:Motors' } }, perElement)).toEqual([
      { Speed: 1 },
      { Speed: 2 },
    ]);
  });
});
