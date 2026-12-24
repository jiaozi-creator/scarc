const state = {
  tab: 'conflicts',
  overview: null,
  skills: [],
  selectedSkillId: null,
  conflicts: [],
  episodes: [],
  doctor: null,
  evals: [],
  latestMarkdown: '',
};

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2800);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function loadAll() {
  const [overview, skillsRes, conflictsRes, episodesRes, doctorRes, evalsRes] = await Promise.all([
    api('/api/overview'),
    api('/api/skills'),
    api('/api/conflicts'),
    api('/api/episodes'),
    api('/api/doctor'),
    api('/api/evals'),
  ]);
  state.overview = overview;
  state.skills = skillsRes.skills;
  if (!state.selectedSkillId && state.skills[0]) state.selectedSkillId = state.skills[0].id;
  state.conflicts = conflictsRes.conflicts;
  state.episodes = episodesRes.episodes;
  state.doctor = doctorRes.summary;
  state.evals = evalsRes.runs;
  state.latestMarkdown = evalsRes.latestMarkdown || '';
  renderChrome();
  renderView();
}

function renderChrome() {
  const ov = state.overview;
  if (!ov) return;
  document.getElementById('project-label').textContent = ov.projectName;
  document.getElementById('badge-conflicts').textContent = ov.counts.openConflicts;
  document.getElementById('badge-skills').textContent = ov.counts.activeSkills;
  document.getElementById('badge-episodes').textContent = ov.counts.episodes;
  document.getElementById('badge-doctor').textContent = ov.counts.staleSkills + ov.counts.driftedSkills;

  document.getElementById('metrics-bar').innerHTML = `
    <div class="metric-chip">Active Skills <strong>${ov.counts.activeSkills}</strong></div>
    <div class="metric-chip">Open Conflicts <strong>${ov.counts.openConflicts}</strong></div>
    <div class="metric-chip">AST Alerts <strong>${ov.counts.staleSkills + ov.counts.driftedSkills}</strong></div>
    <div class="metric-chip">Eval Pass@1 <strong>${ov.latestEval ? ov.latestEval.compiledPassRate + '%' : 'N/A'}</strong></div>
  `;
}

function renderConflicts(el) {
  if (state.conflicts.length === 0) {
    el.innerHTML = `<div class="card"><h3>Knowledge Diff</h3><p style="color:var(--muted)">No knowledge conflicts detected. Your compiled skills are consistent.</p></div>`;
    return;
  }
  el.innerHTML = state.conflicts
    .map((c) => {
      const oldS = c.oldSkill || {};
      const newS = c.newSkill || {};
      const actions =
        c.status === 'open'
          ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-green" data-resolve="${esc(c.id)}" data-action="supersede">Supersede Old</button>
              <button class="btn" data-resolve="${esc(c.id)}" data-action="merge">Merge Both</button>
              <button class="btn btn-red" data-resolve="${esc(c.id)}" data-action="keep_old">Keep Old</button>
              <button class="btn btn-secondary" data-resolve="${esc(c.id)}" data-action="dismiss">Dismiss</button>
            </div>`
          : `<span class="tag tag-ok">${esc(c.status.toUpperCase())} (${esc(c.resolutionAction || '')})</span>`;
      return `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
            <div><strong>${esc(c.id)}</strong> <span style="color:var(--muted);font-size:12px;">${esc(c.reason)}</span></div>
            <span class="tag ${c.status === 'open' ? 'tag-warn' : 'tag-ok'}">${esc(c.status)}</span>
          </div>
          <div class="diff-grid">
            <div class="diff-old">
              <div style="font-size:11px;color:var(--red);font-family:var(--mono);margin-bottom:6px;">- OLD · ${esc(oldS.slug)}</div>
              <div style="font-size:13px;">${esc(oldS.resolution)}</div>
            </div>
            <div class="diff-new">
              <div style="font-size:11px;color:var(--green);font-family:var(--mono);margin-bottom:6px;">+ NEW · ${esc(newS.slug)}</div>
              <div style="font-size:13px;">${esc(newS.resolution)}</div>
            </div>
          </div>
          ${actions}
        </div>
      `;
    })
    .join('');

  el.querySelectorAll('[data-resolve]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/conflicts/${encodeURIComponent(btn.dataset.resolve)}/resolve`, {
          method: 'POST',
          body: JSON.stringify({ action: btn.dataset.action }),
        });
        showToast(`Resolved conflict with action: ${btn.dataset.action}`);
        await loadAll();
      } catch (e) {
        showToast(`Error: ${e.message}`);
      }
    });
  });
}

function renderSkills(el) {
  if (state.skills.length === 0) {
    el.innerHTML = `<div class="card"><h3>Skill Studio</h3><p style="color:var(--muted)">No skills compiled yet. Run <code>scarc compile</code> or <code>pnpm demo</code>.</p></div>`;
    return;
  }
  const selected = state.skills.find((s) => s.id === state.selectedSkillId) || state.skills[0];
  el.innerHTML = `
    <div class="split">
      <div>
        ${state.skills
          .map(
            (s) => `
          <div class="skill-item ${s.id === selected.id ? 'selected' : ''}" data-skill-id="${esc(s.id)}">
            <div style="font-family:var(--mono);font-size:12px;font-weight:700;">${esc(s.slug)}</div>
            <div style="display:flex;justify-content:space-between;margin-top:4px;font-size:11px;color:var(--muted);">
              <span>${esc(s.status)}</span>
              <span>${Math.round(s.confidence * 100)}%</span>
            </div>
          </div>`,
          )
          .join('')}
      </div>
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h3 style="margin:0;font-family:var(--mono);">${esc(selected.slug)}</h3>
          <span class="tag ${selected.status === 'verified' ? 'tag-ok' : selected.status === 'stale' ? 'tag-bad' : 'tag-warn'}">${esc(selected.status)}</span>
        </div>
        <div style="margin:12px 0;padding:12px;border:1px solid var(--border);border-radius:10px;background:rgba(255,255,255,0.02);">
          <div style="font-size:12px;color:var(--muted);margin-bottom:8px;font-weight:600;">Quick Edit Rule (live re-emits SKILL.md &amp; AGENTS.md)</div>
          <label style="display:block;font-size:11px;color:var(--muted);margin-bottom:4px;">Anti-Pattern</label>
          <input id="edit-anti" value="${esc(selected.antiPattern)}" style="width:100%;padding:7px 10px;border-radius:6px;border:1px solid var(--border);background:#080c14;color:var(--text);font-family:var(--mono);font-size:12px;margin-bottom:8px;"/>
          <label style="display:block;font-size:11px;color:var(--muted);margin-bottom:4px;">Verified Resolution</label>
          <input id="edit-res" value="${esc(selected.resolution)}" style="width:100%;padding:7px 10px;border-radius:6px;border:1px solid var(--border);background:#080c14;color:var(--text);font-family:var(--mono);font-size:12px;margin-bottom:8px;"/>
          <label style="display:block;font-size:11px;color:var(--muted);margin-bottom:4px;">Verification Command</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input id="edit-cmd" value="${esc(selected.verificationCmd || '')}" style="flex:1;min-width:220px;padding:7px 10px;border-radius:6px;border:1px solid var(--border);background:#080c14;color:var(--text);font-family:var(--mono);font-size:12px;"/>
            <button id="btn-save-skill" class="btn btn-green">Save &amp; Re-emit</button>
          </div>
        </div>
        <h4 style="margin:14px 0 8px;font-size:13px;color:var(--muted);">.agents/skills/${esc(selected.slug)}/SKILL.md</h4>
        <pre class="code">${esc(selected.markdown)}</pre>
      </div>
    </div>
  `;

  const saveBtn = document.getElementById('btn-save-skill');
  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      try {
        await api(`/api/skills/${encodeURIComponent(selected.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            antiPattern: document.getElementById('edit-anti').value,
            resolution: document.getElementById('edit-res').value,
            verificationCmd: document.getElementById('edit-cmd').value,
          }),
        });
        showToast(`Saved ${selected.slug} and refreshed SKILL.md + AGENTS.md`);
        await loadAll();
      } catch (e) {
        showToast(`Save error: ${e.message}`);
      }
    });
  }

  el.querySelectorAll('[data-skill-id]').forEach((node) => {
    node.addEventListener('click', () => {
      state.selectedSkillId = node.dataset.skillId;
      renderView();
    });
  });
}

function renderEpisodes(el) {
  el.innerHTML = `
    <div class="card">
      <h3 style="margin-top:0;">Extracted Scar Episodes (${state.episodes.length})</h3>
      <table class="data-table">
        <thead><tr><th>Score</th><th>Signal</th><th>Source</th><th>Summary</th><th>Files</th></tr></thead>
        <tbody>
          ${state.episodes
            .map(
              (ep) => `
            <tr>
              <td style="font-family:var(--mono);color:var(--cyan);">${ep.signalScore.toFixed(2)}</td>
              <td><span class="tag tag-warn">${esc(ep.signalType)}</span></td>
              <td>${esc(ep.source)}</td>
              <td>${esc(ep.summaryHint)}</td>
              <td style="font-family:var(--mono);font-size:11px;color:var(--muted);">${esc((ep.touchedFiles || []).join(', '))}</td>
            </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderDoctor(el) {
  const doc = state.doctor;
  if (!doc) return;
  el.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <h3 style="margin:0;">AST &amp; Dependency Staleness Doctor</h3>
        <button id="btn-heal" class="btn btn-green">Auto Re-anchor (+ Adopt Renames)</button>
      </div>
      <table class="data-table">
        <thead><tr><th>Skill</th><th>Health</th><th>Anchor Diagnostics</th></tr></thead>
        <tbody>
          ${doc.results
            .map(
              (r) => `
            <tr>
              <td style="font-family:var(--mono);">${esc(r.slug)}</td>
              <td><span class="tag ${r.status === 'healthy' ? 'tag-ok' : r.status === 'drifted' ? 'tag-warn' : 'tag-bad'}">${esc(r.status.toUpperCase())}</span></td>
              <td>${r.anchors.map((a) => `<div><code>[${esc(a.code)}]</code> ${esc(a.message)}</div>`).join('') || '<span style="color:var(--muted)">No anchors</span>'}</td>
            </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  document.getElementById('btn-heal').addEventListener('click', async () => {
    try {
      const res = await api('/api/doctor/fix', {
        method: 'POST',
        body: JSON.stringify({ adoptRenames: true }),
      });
      showToast(`Healed ${res.healedAnchors} anchor(s).`);
      await loadAll();
    } catch (e) {
      showToast(`Doctor fix failed: ${e.message}`);
    }
  });
}

function renderEvals(el) {
  const latest = state.evals[0];
  el.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
        <h3 style="margin:0;">Counterfactual Worktree A/B Eval Lab</h3>
        <div style="display:flex;gap:8px;">
          <button id="btn-run-eval" class="btn btn-green">Run Counterfactual Eval</button>
          <button id="btn-copy-md" class="btn btn-secondary">Copy README Benchmark Markdown</button>
        </div>
      </div>
      ${
        latest
          ? `<div style="margin:10px 0 16px;"><img src="/api/evals/benchmark.svg?t=${Date.now()}" alt="scarc benchmark chart" style="max-width:100%;border-radius:12px;display:block;"/></div>
             <table class="data-table">
               <thead><tr><th>Skill</th><th>Command</th><th>Baseline</th><th>+ Skill</th><th>Token Delta</th><th>Verdict</th></tr></thead>
               <tbody>
                 ${latest.results
                   .map(
                     (r) => `
                   <tr>
                     <td style="font-family:var(--mono);">${esc(r.skillSlug)}</td>
                     <td><code>${esc(r.verificationCmd)}</code></td>
                     <td><span class="tag ${r.baseline.passed ? 'tag-ok' : 'tag-bad'}">${r.baseline.passed ? 'PASS' : 'FAIL'}</span> (${r.baseline.tokensUsed}t)</td>
                     <td><span class="tag ${r.compiled.passed ? 'tag-ok' : 'tag-bad'}">${r.compiled.passed ? 'PASS' : 'FAIL'}</span> (${r.compiled.tokensUsed}t)</td>
                     <td style="font-family:var(--mono);color:var(--cyan);">${r.tokenSavedPct >= 0 ? '-' : '+'}${Math.abs(r.tokenSavedPct)}%</td>
                     <td><strong>${esc(r.verdict.toUpperCase())}</strong></td>
                   </tr>`,
                   )
                   .join('')}
               </tbody>
             </table>`
          : `<p style="color:var(--muted)">No counterfactual eval runs yet. Click "Run Counterfactual Eval" to benchmark your skills inside isolated git worktrees.</p>`
      }
    </div>
  `;

  document.getElementById('btn-run-eval').addEventListener('click', async () => {
    try {
      showToast('Running isolated worktree A/B eval...');
      await api('/api/evals/run', { method: 'POST', body: '{}' });
      showToast('Counterfactual eval finished!');
      await loadAll();
    } catch (e) {
      showToast(`Eval error: ${e.message}`);
    }
  });

  document.getElementById('btn-copy-md').addEventListener('click', async () => {
    if (!state.latestMarkdown) return showToast('Run an eval first.');
    await navigator.clipboard.writeText(state.latestMarkdown);
    showToast('Copied Markdown benchmark table to clipboard!');
  });
}

function renderView() {
  const root = document.getElementById('view-root');
  if (state.tab === 'conflicts') renderConflicts(root);
  else if (state.tab === 'skills') renderSkills(root);
  else if (state.tab === 'episodes') renderEpisodes(root);
  else if (state.tab === 'doctor') renderDoctor(root);
  else if (state.tab === 'evals') renderEvals(root);
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.tab = btn.dataset.tab;
    renderView();
  });
});

document.getElementById('btn-refresh').addEventListener('click', loadAll);
loadAll().catch((e) => showToast(e.message));
