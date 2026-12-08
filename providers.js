// ================================================================
// Provider adapters — each exposes an async generator that yields
// text chunks (streaming).
// ================================================================

// ---------------- GOOGLE GEMINI ----------------
async function* streamGemini({ apiKey, model, messages, systemPrompt, temperature, maxTokens, signal }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`;

  const contents = messages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }]
  }));

  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: { temperature, maxOutputTokens: maxTokens },
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Gemini ${res.status}: ${err.slice(0, 300)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (!data) continue;
      try {
        const json = JSON.parse(data);
        const parts = json.candidates?.[0]?.content?.parts || [];
        for (const p of parts) if (p.text) yield p.text;
      } catch (e) {}
    }
  }
}


// ---------------- OPENROUTER ----------------
async function* streamOpenRouter({ apiKey, model, messages, systemPrompt, temperature, maxTokens, signal }) {
  const body = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      ...messages,
    ],
    temperature,
    max_tokens: maxTokens,
    stream: true,
  };

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'HTTP-Referer': location.origin,
      'X-Title': 'NEXUS AI',
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`OpenRouter ${res.status}: ${err.slice(0, 300)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (data === '[DONE]') return;
      try {
        const json = JSON.parse(data);
        const delta = json.choices?.[0]?.delta?.content;
        if (delta) yield delta;
      } catch (e) {}
    }
  }
}


// ---------------- CLOUDFLARE WORKERS AI ----------------
async function* streamCloudflare({ accountId, token, model, messages, systemPrompt, temperature, maxTokens, signal }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;

  // Cloudflare uses { messages: [...] } chat format for llama/qwen instruct models
  const body = {
    messages: [
      { role: 'system', content: systemPrompt },
      ...messages,
    ],
    temperature: Math.min(temperature, 1.0),
    max_tokens: Math.min(maxTokens, 4096),
    stream: true,
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Cloudflare ${res.status}: ${err.slice(0, 300)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith('data: ')) {
        const data = trimmed.slice(6).trim();
        if (data === '[DONE]') return;
        try {
          const json = JSON.parse(data);
          const txt = json.response || json.choices?.[0]?.delta?.content;
          if (txt) yield txt;
        } catch (e) {}
      } else {
        // fallback non-multi-line SSE
        try {
          const json = JSON.parse(trimmed);
          const txt = json.response || json.choices?.[0]?.delta?.content;
          if (txt) yield txt;
        } catch (e) {}
      }
    }
  }
}


// ================================================================
// Dispatcher
// ================================================================
async function* streamChat(provider, opts) {
  if (provider === 'gemini') yield* streamGemini(opts);
  else if (provider === 'openrouter') yield* streamOpenRouter(opts);
  else if (provider === 'cloudflare') yield* streamCloudflare(opts);
  else throw new Error('Unknown provider: ' + provider);
}

function detectProvider(modelId) {
  if (modelId.startsWith('gemini-')) return 'gemini';
  if (modelId.startsWith('@cf/')) return 'cloudflare';
  return 'openrouter';
}