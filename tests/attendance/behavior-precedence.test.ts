import assert from 'node:assert/strict';
import test from 'node:test';
import { attendanceBehavior } from '../../src/attendance';
import type { AttendanceSettings } from '../../src/attendance/profiles/attendance-settings-contract';

test('Precedência de comportamento entre regra e preferência geral, e zero explícito nunca vira padrão', () => {
  const ruleBehavior = {
    tone: 'tecnico' as const,
    response_delay_seconds: 45,
    split_messages: true,
  };
  const generalSettings: AttendanceSettings = {
    updated_at: '2030-01-01T00:00:00.000Z',
    behavior: {
      tone: 'acolhedor',
      response_delay_seconds: 0,
      split_messages: false,
    },
    faq_items: [],
    objections: [],
    escalation: undefined,
  };

  // Preferência geral definida prevalece sobre regra; zero e false explícitos valem
  const resolved = attendanceBehavior(generalSettings, ruleBehavior);
  assert.equal(resolved.tone, 'acolhedor');
  assert.equal(resolved.response_delay_seconds, 0, 'zero explícito nunca vira 45 ou 90');
  assert.equal(resolved.split_messages, false, 'false explícito nunca vira true');

  // Quando preferência geral omite campo, herda o valor da regra
  const partialSettings: AttendanceSettings = {
    updated_at: '2030-01-01T00:00:00.000Z',
    behavior: {
      response_delay_seconds: 0,
    },
    faq_items: [],
    objections: [],
    escalation: undefined,
  };
  const inherited = attendanceBehavior(partialSettings, ruleBehavior);
  assert.equal(inherited.tone, 'tecnico', 'ausente nas preferências gerais herda da regra');
  assert.equal(inherited.response_delay_seconds, 0);

  // Override explícito (usado pelos perfis) prevalece sobre geral e regra
  const overridden = attendanceBehavior(generalSettings, ruleBehavior, {
    tone: 'sofisticado',
    response_delay_seconds: 15,
  });
  assert.equal(overridden.tone, 'sofisticado');
  assert.equal(overridden.response_delay_seconds, 15);
});
