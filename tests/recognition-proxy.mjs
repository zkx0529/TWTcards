// 云端识别调用测试：注入假 fetch，验证提示词、结构化解析与二次识别收窄。
// 本地代理已删除，生产 baseUrl 只允许云端厂商地址，因此不再起本地假模型服务。
// 运行：node --experimental-strip-types tests/recognition-proxy.mjs
import assert from 'node:assert/strict';
import { callVisionProvider } from '../api-server/recognition.mjs';
import { normalizeRecognitionResult } from '../src/lib/recognitionMap.ts';

const receivedPrompts = [];
const modelResults = [
  { seriesColor: 'green', seriesText: '', attributeRowText: '143 △5 ○8 (+5)', lastRowText: '29', confidence: 0.9 },
  { personCode: 29, lastRowText: '29' },
];

async function fakeFetch(url, init) {
  assert.equal(url, 'https://provider.example.com/v1/chat/completions');
  assert.match(init.headers.Authorization, /^Bearer test-key$/);
  const payload = JSON.parse(init.body);
  receivedPrompts.push(payload.messages?.[0]?.content?.[0]?.text ?? '');
  const content = JSON.stringify(modelResults[receivedPrompts.length - 1] ?? {});
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  };
}

const config = {
  baseUrl: 'https://provider.example.com/v1',
  apiKey: 'test-key',
  model: 'fake-vl',
  fetchImpl: fakeFetch,
};

const firstRaw = await callVisionProvider({
  ...config,
  payload: { image: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' },
  seriesNames: ['经典（绿）', '2025周年庆'],
});
const first = normalizeRecognitionResult(firstRaw);
assert.match(receivedPrompts[0], /4 条横线/, '提示词应说明卡面版式');
assert.match(receivedPrompts[0], /经典（绿）、2025周年庆/, '提示词应带上库内系列候选');
assert.match(receivedPrompts[0], /personCode/, '提示词应要求人员代号');
assert.match(receivedPrompts[0], /红色空心三角/, '提示词应说明符号含义');
assert.equal(first.seriesColor, 'green');
assert.equal(first.personCode, 29);
assert.equal(first.ability, 143);
assert.equal(first.advance, 5);
assert.equal(first.breakLevel, 8);
assert.equal(first.enhance, 5);

const secondRaw = await callVisionProvider({
  ...config,
  payload: { image: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', focus: ['personCode'] },
  seriesNames: ['经典（绿）', '2025周年庆'],
});
assert.equal(normalizeRecognitionResult(secondRaw).personCode, 29);
assert.match(receivedPrompts[1], /本次只问/, '二次识别应收窄提问范围');
assert.match(receivedPrompts[1], /人员代号/);

console.log('✓ 云端识别调用测试通过（提示词下发 / 结构化解析 / 二次识别收窄）');
