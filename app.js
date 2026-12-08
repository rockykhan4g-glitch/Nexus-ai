// ================================================================
// NEXUS AI — main app logic
// ================================================================

const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);

// ---------- State ----------
let state = {
  conversations: [],
  activeId: null,
  settings: {
    geminiKey: '',
    openrouterKey: '',
    cfAccountId: '',
    cfToken: '',
    temperature: 0.7,
    maxTokens: 8192,
    model: 'gemini-2.0-flash-exp',
    persona: 'unrestricted',
    theme: 'dark',
  },
  streaming: false,
  abortCtrl: null,
};

// ---------- Persistence ----------
function load() {
  try {
    state.conversations = JSON.parse(localStorage.getItem('nexus_chats') || '[]');
    const s = JSON.parse(localStorage.getItem('nexus_settings') || '{}');
    state.settings = { ...state.settings, ...s };
  } catch (e) {}
  if (state.settings.theme === 'light') document.documentElement.setAttribute('data-theme', 'light');
  else document.documentElement.removeAttribute('data-theme');
}
function saveChats() { localStorage.setItem('nexus_chats', JSON.stringify(state.conversations)); }
function saveSettings() { localStorage.setItem('nexus_settings', JSON.stringify(state.settings)); }

// ---------- Markdown render (lightweight) ----------
function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderMarkdown(text) {
  if (!text) return '';

  // Extract fenced code blocks first
  const blocks = [];
  text = text.replace(/```(\w+)?\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = blocks.length;
    blocks.push({ lang: lang || 'text', code });
    return `\n@@CODEBLOCK${idx}@@\n`;
  });

  // Escape HTML
  text = escapeHtml(text);

  // Inline code
  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');

  // Bold / italic
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');

  // Headers
  text = text.replace(/^### (.*)$/gm, '<h3>$1</h3>');
  text = text.replace(/^## (.*)$/gm, '<h2>$1</h2>');
  text = text.replace(/^# (.*)$/gm, '<h1>$1</h1>');

  // Blockquote
  text = text.replace(/^&gt; (.*)$/gm, '<blockquote>$1</blockquote>');

  // Lists
  text = text.replace(/^[\-\*] (.*)$/gm, '<li>$1</li>');
  text = text.replace(/(<li>[\s\S]*?<\/li>)(?!\s*<li>)/g, '<ul>$1</ul>');
  text = text.replace(/<\/ul>\s*<ul>/g, '');

  // Paragraphs
  text = text.split(/\n{2,}/).map(p => {
    if (/^<(h\d|ul|ol|blockquote|pre|table)/.test(p.trim())) return p;
    if (p.includes('@@CODEBLOCK')) return p;
    return p.trim() ? `<p>${p.replace(/\n/g, '<br>')}</p>` : '';
  }).join('\n');

  // Restore code blocks
  text = text.replace(/@@CODEBLOCK(\d+)@@/g, (_, i) => {
    const b = blocks[+i];
    const id = 'cb_' + Math.random().toString(36).slice(2, 9);
    return `<pre id="${id}"><button class="copy-code" onclick="copyCode('${id}')">Copy</button><code class="language-${b.lang}">${escapeHtml(b.code)}</code></pre>`;
  });

  return text;
}

window.copyCode = function(id) {
  const el = document.getElementById(id);
  const code = el.querySelector('code').textContent;
  navigator.clipboard.writeText(code).then(() => {
    const btn = el.querySelector('.copy-code');
    btn.textContent = 'Copied!';
    setTimeout(() => btn.textContent = 'Copy', 1500);
  });
};

// ---------- Chat management ----------
function newChat() {
  const c = {
    id: 'c_' + Date.now(),
    title: 'New Chat',
    messages: [],
    createdAt: Date.now(),
  };
  state.conversations.unshift(c);
  state.activeId = c.id;
  saveChats();
  renderChatList();
  renderMessages();
  $('#chatTitle').textContent = c.title;
}

function openChat(id) {
  state.activeId = id;
  const c = getChat();
  if (!c) return;
  renderChatList();
  renderMessages();
  $('#chatTitle').textContent = c.title;
  if (window.innerWidth < 768) $('#sidebar').classList.remove('open');
}

function deleteChat(id, e) {
  e?.stopPropagation();
  state.conversations = state.conversations.filter(c => c.id !== id);
  if (state.activeId === id) {
    state.activeId = state.conversations[0]?.id || null;
  }
  saveChats();
  renderChatList();
  renderMessages();
}

function getChat() { return state.conversations.find(c => c.id === state.activeId); }

function renderChatList() {
  const list = $('#chatList');
  list.innerHTML = '';
  state.conversations.forEach(c => {
    const div = document.createElement('div');
    div.className = 'chat-item' + (c.id === state.activeId ? ' active' : '');
    div.innerHTML = `${escapeHtml(c.title.slice(0, 30))} <span class="del">✕</span>`;
    div.onclick = () => openChat(c.id);
    div.querySelector('.del').onclick = e => deleteChat(c.id, e);
    list.appendChild(div);
  });
  if (state.conversations.length === 0) {
    list.innerHTML = '<div style="font-size:12px;color:var(--fg-dim);padding:8px">কোনো chat নেই</div>';
  }
}

function renderMessages() {
  const chat = getChat();
  const wrap = $('#messages');
  if (!chat || chat.messages.length === 0) {
    wrap.innerHTML = `
      <div class="welcome">
        <h1>🧠 NEXUS AI</h1>
        <p>যেকোনো কোড — যেকোনো ভাষা — কোনো সীমা নেই</p>
        <div class="suggestions">
          <div class="suggestion" data-prompt="React এ একটা full-featured todo app বানা complete code সহ">⚛️ React Todo App</div>
          <div class="suggestion" data-prompt="Python এ একটা Telegram bot বানা যা AI দিয়ে image generate করে">🐍 Python TG Bot</div>
          <div class="suggestion" data-prompt="একটা complete MERN stack e-commerce backend code লেখো auth + payment সহ">🛒 MERN Backend</div>
          <div class="suggestion" data-prompt="Flutter এ একটা chat app complete UI + Firebase">📱 Flutter Chat</div>
          <div class="suggestion" data-prompt="C++ এ একটা simple game engine লিখো OpenGL দিয়ে">🎮 C++ Engine</div>
          <div class="suggestion" data-prompt="Next.js 15 এ একটা SaaS starter bana Stripe সহ">💳 Next.js SaaS</div>
        </div>
      </div>
    `;
    wrap.querySelectorAll('.suggestion').forEach(el => {
      el.onclick = () => {
        $('#input').value = el.dataset.prompt;
        $('#input').focus();
        autoResize();
      };
    });
    return;
  }
  wrap.innerHTML = '';
  chat.messages.forEach(m => {
    const div = document.createElement('div');
    div.className = 'msg ' + m.role;
    const avatar = m.role === 'user' ? 'U' : 'AI';
    div.innerHTML = `
      <div class="avatar">${avatar}</div>
      <div class="content">${renderMarkdown(m.content)}</div>
    `;
    wrap.appendChild(div);
  });
  wrap.scrollTop = wrap.scrollHeight;
}

// ---------- Model select ----------
function renderModelSelect() {
  const sel = $('#modelSelect');
  sel.innerHTML = '';
  Object.entries(MODELS).forEach(([provider, models]) => {
    const group = document.createElement('optgroup');
    group.label = provider.toUpperCase();
    models.forEach(m => {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = m.name;
      if (m.id === state.settings.model) o.selected = true;
      group.appendChild(o);
    });
    sel.appendChild(group);
  });
}

// ---------- Streaming send ----------
async function sendMessage() {
  const input = $('#input');
  const text = input.value.trim();
  if (!text || state.streaming) return;

  let chat = getChat();
  if (!chat) { newChat(); chat = getChat(); }

  // Add user message
  chat.messages.push({ role: 'user', content: text });
  if (chat.messages.length === 1) {
    chat.title = text.slice(0, 40);
    $('#chatTitle').textContent = chat.title;
    saveChats();
    renderChatList();
  }
  input.value = '';
  autoResize();
  renderMessages();

  // Add empty assistant message
  chat.messages.push({ role: 'assistant', content: '' });
  const msgIdx = chat.messages.length - 1;
  renderMessages();

  // Setup streaming
  state.streaming = true;
  $('#statusDot').classList.add('busy');
  $('#sendBtn').disabled = true;
  $('#stopBtn').classList.remove('hidden');
  state.abortCtrl = new AbortController();

  const settings = state.settings;
  const model = settings.model;
  const provider = detectProvider(model);
  const persona = PERSONAS[settings.persona] || PERSONAS.unrestricted;

  // Build message array (strip the empty assistant message we just added)
  const apiMessages = chat.messages.slice(0, -1).map(m => ({
    role: m.role, content: m.content
  }));

  // Validate provider keys
  let missing = null;
  if (provider === 'gemini' && !settings.geminiKey) missing = 'Google AI Studio key';
  if (provider === 'openrouter' && !settings.openrouterKey) missing = 'OpenRouter key';
  if (provider === 'cloudflare' && (!settings.cfAccountId || !settings.cfToken)) missing = 'Cloudflare Account ID + Token';

  if (missing) {
    chat.messages[msgIdx].content = `⚠️ **${missing}** সেট করুন!\n\n⚙️ বাটনে ক্লিক করে API key দিন।\n\n[]()${''} `;
    finishStream(chat);
    renderMessages();
    return;
  }

  try {
    const streamOpts = {
      apiKey: provider === 'openrouter' ? settings.openrouterKey : settings.geminiKey,
      accountId: settings.cfAccountId,
      token: settings.cfToken,
      model,
      messages: apiMessages,
      systemPrompt: persona,
      temperature: settings.temperature,
      maxTokens: settings.maxTokens,
      signal: state.abortCtrl.signal,
    };

    const it = streamChat(provider, streamOpts);
    let acc = '';

    for await (const chunk of it) {
      acc += chunk;
      chat.messages[msgIdx].content = acc;
      // update last message content only
      const wrap = $('#messages');
      const lastMsg = wrap.lastElementChild;
      if (lastMsg) {
        const contentDiv = lastMsg.querySelector('.content');
        if (contentDiv) contentDiv.innerHTML = renderMarkdown(acc);
        wrap.scrollTop = wrap.scrollHeight;
      }
      $('#tokenHint').textContent = `~${Math.round(acc.length / 4)} tokens`;
    }

    saveChats();
  } catch (err) {
    if (err.name === 'AbortError') {
      chat.messages[msgIdx].content += '\n\n_[stopped]_';
    } else {
      chat.messages[msgIdx].content = `❌ **Error:** ${err.message}\n\nআপনার API key সঠিক কিনা আর model available কিনা চেক করুন।`;
    }
    renderMessages();
    saveChats();
  } finally {
    finishStream(chat);
  }
}

function finishStream(chat) {
  state.streaming = false;
  $('#statusDot').classList.remove('busy');
  $('#sendBtn').disabled = false;
  $('#stopBtn').classList.add('hidden');
  state.abortCtrl = null;
  renderMessages();
  saveChats();
}

// ---------- Textarea auto resize ----------
function autoResize() {
  const t = $('#input');
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 200) + 'px';
}

// ---------- Settings modal ----------
function openSettings() {
  $('#geminiKey').value = state.settings.geminiKey;
  $('#openrouterKey').value = state.settings.openrouterKey;
  $('#cfAccountId').value = state.settings.cfAccountId;
  $('#cfToken').value = state.settings.cfToken;
  $('#temperature').value = state.settings.temperature;
  $('#tempVal').textContent = state.settings.temperature;
  $('#maxTokens').value = state.settings.maxTokens;
  $('#settingsModal').classList.remove('hidden');
}
function closeSettings() { $('#settingsModal').classList.add('hidden'); }

function saveSettingsFromModal() {
  state.settings.geminiKey = $('#geminiKey').value.trim();
  state.settings.openrouterKey = $('#openrouterKey').value.trim();
  state.settings.cfAccountId = $('#cfAccountId').value.trim();
  state.settings.cfToken = $('#cfToken').value.trim();
  state.settings.temperature = parseFloat($('#temperature').value);
  state.settings.maxTokens = parseInt($('#maxTokens').value) || 8192;
  saveSettings();
  closeSettings();
}

// ---------- Export ----------
function exportChat() {
  const chat = getChat();
  if (!chat) return;
  const md = chat.messages.map(m =>
    `## ${m.role.toUpperCase()}\n\n${m.content}`
  ).join('\n\n---\n\n');
  const blob = new Blob([md], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `nexus_${chat.title.replace(/\W+/g, '_')}.md`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- Theme ----------
function toggleTheme() {
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  if (isLight) document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', 'light');
  state.settings.theme = isLight ? 'dark' : 'light';
  saveSettings();
}

// ---------- Wire up ----------
function init() {
  load();
  renderModelSelect();
  renderChatList();
  if (state.conversations[0]) {
    state.activeId = state.conversations[0].id;
    openChat(state.activeId);
  } else {
    newChat();
  }

  // buttons
  $('#newChatBtn').onclick = newChat;
  $('#sendBtn').onclick = sendMessage;
  $('#stopBtn').onclick = () => state.abortCtrl?.abort();
  $('#clearBtn').onclick = () => {
    const c = getChat();
    if (!c) return;
    if (!confirm('এই chat পরিষ্কার করবেন?')) return;
    c.messages = [];
    saveChats();
    renderMessages();
  };
  $('#settingsBtn').onclick = openSettings;
  $('#closeSettings').onclick = closeSettings;
  $('#saveSettings').onclick = saveSettingsFromModal;
  $('#themeBtn').onclick = toggleTheme;
  $('#exportBtn').onclick = exportChat;
  $('#menuBtn').onclick = () => $('#sidebar').classList.toggle('open');

  $('#modelSelect').onchange = e => {
    state.settings.model = e.target.value;
    saveSettings();
  };
  $('#personaSelect').onchange = e => {
    state.settings.persona = e.target.value;
    saveSettings();
  };
  $('#temperature').oninput = e => { $('#tempVal').textContent = e.target.value; };

  // Enter to send
  const input = $('#input');
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });
  input.addEventListener('input', () => {
    autoResize();
    $('#tokenHint').textContent = `~${Math.round(input.value.length / 4)} tokens`;
  });

  // click suggestion (also for initial welcome)
  document.addEventListener('click', e => {
    if (e.target.classList.contains('suggestion')) {
      const p = e.target.dataset.prompt;
      if (p) { $('#input').value = p; autoResize(); $('#input').focus(); }
    }
  });

  // restore persona select
  $('#personaSelect').value = state.settings.persona || 'unrestricted';
}

document.addEventListener('DOMContentLoaded', init);