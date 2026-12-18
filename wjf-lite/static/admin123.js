let sessionToken = null;
let lastCreatedKey = null;
let activeTab = 'api';

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderClaim(root) {
  root.innerHTML = `
    <section class="panel">
      <h1>Claim Ownership</h1>
      <p class="muted">Set up the WJF-lite owner account. This locks once claimed.</p>
      <div id="err" class="error hidden"></div>
      <form id="claim-form">
        <label for="email">Email (must contain @)</label>
        <input id="email" type="text" required placeholder="owner@domain.com" />
        <label for="pw">Password</label>
        <input id="pw" type="password" required minlength="6" />
        <label for="pw2">Confirm Password</label>
        <input id="pw2" type="password" required minlength="6" />
        <button class="btn-primary" type="submit">Claim Ownership</button>
      </form>
    </section>`;
  document.getElementById('claim-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/claim', {
        method: 'POST',
        body: JSON.stringify({
          email: document.getElementById('email').value,
          password: document.getElementById('pw').value,
          confirmPassword: document.getElementById('pw2').value,
        }),
      });
      await boot();
    } catch (err) {
      const el = document.getElementById('err');
      el.textContent = err.message;
      el.classList.remove('hidden');
    }
  };
}

function renderLogin(root, totpRequired) {
  root.innerHTML = `
    <section class="panel">
      <h1>Sign in to WJF-lite</h1>
      <div id="err" class="error hidden"></div>
      <form id="login-form">
        <label for="email">Email</label>
        <input id="email" type="text" required />
        <label for="pw">Password</label>
        <input id="pw" type="password" required />
        ${totpRequired ? '<label for="totp">TOTP Code</label><input id="totp" type="text" maxlength="6" required />' : ''}
        <button class="btn-primary" type="submit">Sign In</button>
      </form>
    </section>`;
  document.getElementById('login-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await api('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({
          email: document.getElementById('email').value,
          password: document.getElementById('pw').value,
          totpCode: totpRequired ? document.getElementById('totp').value : undefined,
        }),
      });
      sessionToken = res.token;
      await boot();
    } catch (err) {
      const el = document.getElementById('err');
      el.textContent = err.message;
      el.classList.remove('hidden');
    }
  };
}

async function renderDashboard(root) {
  const { keys } = await api('/api/admin/keys');
  const mcpUrl = `${window.location.origin}/api/mcp`;
  const mcpJson = JSON.stringify({
    mcpServers: {
      'wjf-lite': {
        url: mcpUrl,
        headers: {
          Authorization: `Bearer ${lastCreatedKey || '<PASTE_YOUR_API_KEY>'}`,
        },
      },
    },
  }, null, 2);

  root.innerHTML = `
    <div class="tabs">
      <button id="tab-api" class="${activeTab === 'api' ? 'tab-active' : 'btn-secondary'}">API</button>
      <button id="tab-mcp" class="${activeTab === 'mcp' ? 'tab-active' : 'btn-secondary'}">MCP</button>
    </div>
    <section class="panel panel-wide">
      ${activeTab === 'api' ? `
        <h2>API Keys</h2>
        ${lastCreatedKey ? `<pre id="new-key">${esc(lastCreatedKey)}</pre>` : ''}
        <form id="key-form">
          <label for="key-name">Key Name</label>
          <input id="key-name" required placeholder="Cursor Agent" />
          <label for="key-scope">Authorization</label>
          <select id="key-scope">
            <option value="full_access">Full Authorization</option>
            <option value="files:write">public_html Deploy Only</option>
          </select>
          <button class="btn-primary" type="submit">Create API Key</button>
        </form>
        <table>
          <thead><tr><th>Name</th><th>Prefix</th><th>Scopes</th><th>Action</th></tr></thead>
          <tbody>
            ${keys.map(k => `
              <tr>
                <td>${esc(k.name)}</td>
                <td><code>${esc(k.prefix)}...</code></td>
                <td>${esc(k.scopes.join(', '))}</td>
                <td>${k.revokedAt ? 'Revoked' : `<button data-revoke="${esc(k.id)}" class="btn-secondary">Revoke</button>`}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      ` : `
        <h2>MCP Configuration</h2>
        <p class="muted">Paste this config into your AI agent along with your API key.</p>
        <pre>${esc(mcpJson)}</pre>
        <button id="copy-mcp" class="btn-primary">Copy MCP Config</button>
      `}
    </section>`;

  document.getElementById('tab-api').onclick = () => { activeTab = 'api'; renderDashboard(root); };
  document.getElementById('tab-mcp').onclick = () => { activeTab = 'mcp'; renderDashboard(root); };
  if (activeTab === 'api') {
    document.getElementById('key-form').onsubmit = async (e) => {
      e.preventDefault();
      const res = await api('/api/admin/keys', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('key-name').value,
          scopes: [document.getElementById('key-scope').value],
        }),
      });
      lastCreatedKey = res.rawKey;
      await renderDashboard(root);
    };
    document.querySelectorAll('[data-revoke]').forEach((btn) => {
      btn.onclick = async () => {
        await api('/api/admin/keys', {
          method: 'DELETE',
          body: JSON.stringify({ id: btn.getAttribute('data-revoke') }),
        });
        await renderDashboard(root);
      };
    });
  } else {
    document.getElementById('copy-mcp').onclick = async () => {
      const btn = document.getElementById('copy-mcp');
      let ok = false;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(mcpJson);
          ok = true;
        } catch (_) {
          ok = false;
        }
      }
      if (!ok) {
        const ta = document.createElement('textarea');
        ta.value = mcpJson;
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        try {
          ok = document.execCommand('copy');
        } catch (_) {
          ok = false;
        }
        document.body.removeChild(ta);
      }
      btn.textContent = ok ? 'Copied!' : 'Select & Ctrl+C';
      setTimeout(() => { btn.textContent = 'Copy MCP Config'; }, 1800);
    };
  }
}

async function boot() {
  const root = document.getElementById('view-root');
  const actions = document.getElementById('owner-actions');
  const status = await api('/api/admin/status');
  if (!status.claimed) {
    actions.classList.add('hidden');
    return renderClaim(root);
  }
  if (!status.authenticated) {
    actions.classList.add('hidden');
    return renderLogin(root, status.totpEnabled);
  }
  document.getElementById('owner-email').textContent = status.email;
  actions.classList.remove('hidden');
  document.getElementById('btn-logout').onclick = async () => {
    await api('/api/admin/logout', { method: 'POST' });
    sessionToken = null;
    await boot();
  };
  await renderDashboard(root);
}

boot();
