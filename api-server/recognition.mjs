// 云端视觉模型调用。fetch 可注入，便于测试用假模型验证提示词与解析，
// 生产路径不因此放宽 baseUrl 校验（校验在 security.mjs）。
import { buildRecognitionPrompt } from '../src/lib/recognitionPrompt.ts';

export function extractJson(content) {
  const trimmed = String(content || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('识别结果格式不正确');
  return JSON.parse(candidate.slice(start, end + 1));
}

function upstreamError(message) {
  const error = new Error(message);
  error.statusCode = 502;
  return error;
}

export async function callVisionProvider({ baseUrl, apiKey, model, payload, seriesNames = [], fetchImpl = fetch }) {
  const isPing = Boolean(payload.ping);
  const focus = Array.isArray(payload.focus) ? payload.focus.filter((item) => typeof item === 'string') : [];
  const body = isPing
    ? { model, temperature: 0, max_tokens: 8, messages: [{ role: 'user', content: 'ping' }] }
    : {
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: buildRecognitionPrompt({ seriesNames, focus }) },
          { type: 'image_url', image_url: { url: payload.image } },
        ],
      }],
    };
  let response;
  try {
    response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
  } catch {
    throw upstreamError('无法连接识别服务，请稍后重试');
  }
  const text = await response.text();
  if (!response.ok) {
    console.warn(`[recognize] 上游返回 HTTP ${response.status}`);
    throw upstreamError('识别服务调用失败，请检查后台识别配置');
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw upstreamError('识别服务返回格式不正确');
  }
  if (isPing) {
    if (typeof json.choices?.[0]?.message?.content !== 'string') {
      throw upstreamError('已连通且鉴权通过，但返回格式不是 OpenAI 兼容格式');
    }
    return { pong: true, model };
  }
  return extractJson(json.choices?.[0]?.message?.content || '');
}
