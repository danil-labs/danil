import assert from 'node:assert/strict';
import test from 'node:test';
import { scanContentForClientData } from '../../../../scripts/check-no-client-data.mjs';

test('check-no-client-data allows platform hosts and synthetic MX phones', () => {
  const ok = [
    'https://app.danil.ai/billing',
    'https://tun-abc.preview.danil.ai/',
    'https://api.ejemplo.com/pedidos',
    '+52 55 0000 0001',
    '+52 55 1234 5678',
    '5215512345678',
  ].join('\n');
  assert.deepEqual(scanContentForClientData(ok, 'ok.ts'), []);
});

test('check-no-client-data rejects disallowed *.danil.ai subdomains and realistic MX phones', () => {
  const badHost = ['tenant-demo', 'danil.ai'].join('.');
  const bad = [
    `https://${badHost}/api`,
    ['+52', '55', '4890', '1122'].join(' '),
    ['+52', '55', '48', '90', '11', '22'].join(' '),
    ['521', '55', '4890', '1122'].join(''),
  ].join('\n');
  const violations = scanContentForClientData(bad, 'bad.ts');
  assert.equal(violations.length, 4);
});
