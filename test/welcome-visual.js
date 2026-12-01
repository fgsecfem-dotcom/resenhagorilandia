const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../app/client.js'), 'utf8');
const part = src.slice(src.indexOf('function setupWelcome()'), src.indexOf('function finishWelcome()'));

function openWelcome(name, web) {
  const elements = new Map();
  const $ = selector => {
    if (!elements.has(selector)) elements.set(selector, { hidden: true, classList: { toggle() {}, remove() {} }, html: '', closest: () => null });
    return elements.get(selector);
  };
  const prepared = [];
  const context = { $, me: { name }, window: { FirstTips: { prepare() {} } }, prepareWelcomeVisual: el => prepared.push(el), WEB_VIEWER: web };
  vm.runInNewContext(part, context);
  context.setupWelcome();
  return { $, context, prepared };
}

test('o visual entra no passo de nome existente e sai junto com ele', () => {
  const { $, context, prepared } = openWelcome('', false);
  assert.equal($('#welcome-visual').hidden, false);
  assert.deepEqual(prepared, [$('#welcome-visual')]);
  context.closeWelcome();
  assert.equal($('#welcome-visual').hidden, true);
});

test('quem já tem nome não recebe a escolha de primeira abertura', () => {
  const { $, prepared } = openWelcome('Lia', true);
  assert.equal($('#welcome-visual').hidden, true);
  assert.equal(prepared.length, 0);
});
