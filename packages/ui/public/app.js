const state = {
  tab: 'home',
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
    <div class="metric-chip">Agent runs <strong>${ov.experiments.length}</strong></div>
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
    <input type="search" id="filter" placeholder="Filter rules by name or status" aria-label="Filter rules">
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
          <div style="font-size:12px;color:var(--muted);margin-bottom:8px;font-weight:600;">Saving edits withdraws the published rule until approved again.</div>
          <label style="display:block;font-size:11px;color:var(--muted);margin-bottom:4px;">Anti-Pattern</label>
          <input id="edit-anti" value="${esc(selected.antiPattern)}" style="width:100%;padding:7px 10px;border-radius:6px;border:1px solid var(--border);background:#080c14;color:var(--text);font-family:var(--mono);font-size:12px;margin-bottom:8px;"/>
          <label style="display:block;font-size:11px;color:var(--muted);margin-bottom:4px;">Proposed guidance</label>
          <input id="edit-res" value="${esc(selected.resolution)}" style="width:100%;padding:7px 10px;border-radius:6px;border:1px solid var(--border);background:#080c14;color:var(--text);font-family:var(--mono);font-size:12px;margin-bottom:8px;"/>
          <label style="display:block;font-size:11px;color:var(--muted);margin-bottom:4px;">Verification Command</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input id="edit-cmd" value="${esc(selected.verificationCmd || '')}" style="flex:1;min-width:220px;padding:7px 10px;border-radius:6px;border:1px solid var(--border);background:#080c14;color:var(--text);font-family:var(--mono);font-size:12px;"/>
            <button id="btn-save-skill" class="btn btn-green">Save as draft</button>
            <button id="btn-review" class="btn btn-secondary">${selected.reviewedAt && selected.status === 'verified' ? 'Withdraw' : 'Approve saved rule'}</button>
          </div>
        </div>
        <details><summary>Evidence · ${selected.evidence.length} linked episodes</summary>
        ${selected.evidence.map(ref => {
          const ep = state.episodes.find(x => x.id === ref.episodeId);
          return '<p>' + esc(ref.source) + ' · ' + esc(ref.episodeId) + '</p><pre class="code">' +
            esc(ep?.summaryHint || ref.excerpt || 'Stored in the local database') + '</pre>';
        }).join('')}</details>
        <h4 style="margin:14px 0 8px;font-size:13px;color:var(--muted);">.agents/skills/${esc(selected.slug)}/SKILL.md</h4>
        <pre class="code">${esc(selected.markdown)}</pre>
      </div>
    </div>
  `;

  document.getElementById('btn-review')?.addEventListener('click', async () => {
    const action = selected.reviewedAt && selected.status === 'verified' ? 'revoke' : 'approve';
    if (!confirm(action + ' saved rule ' + selected.slug + '? Unsaved changes are excluded.')) return;
    try {
      await api('/api/skills/' + encodeURIComponent(selected.id), { method: 'PATCH', body: JSON.stringify({ action }) });
      await loadAll();
    } catch (err) { showToast(err.message); }
  });
  document.getElementById('filter').oninput = event => {
    el.querySelectorAll('.skill-item').forEach(item => item.hidden = !item.textContent.toLowerCase().includes(event.target.value.toLowerCase()));
  };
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
        showToast(`Saved ${selected.slug} as draft`);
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
              <td>${esc(ep.summaryHint)}${ep.chain ? '<details><summary>Call chain</summary><code>' + esc([ep.chain.failed,...ep.chain.edits,ep.chain.retried].join(' → ')) + '</code></details>' : ''}</td>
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
    <div class="card"><h3>Agent A/B runs</h3>
    ${state.overview.experiments.length ? state.overview.experiments.map(x =>
      `<div class="run"><strong>${esc(x.task)}</strong> · ${esc(x.model)} · ${esc(x.pairs)} pairs
      <p>Baseline ${esc(x.baselinePassPct)}% → Skill ${esc(x.skillPassPct)}% · ${esc(x.regressions)} regressions · Token savings ${x.tokenSavingsPct == null ? 'unavailable' : esc(x.tokenSavingsPct)+'%'}</p></div>`).join('')
      : '<p>No completed runs. Use the CLI to authorize a model and a held-out check.</p><code>scarc agent-eval task.json --skill SLUG --model MODEL --execute</code>'}</div>
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
        <h3 style="margin:0;">Paired command replay · no Agent or token measurements</h3>
        <div style="display:flex;gap:8px;">
          <button id="btn-copy-md" class="btn btn-secondary">Copy replay report</button>
        </div>
      </div>
      ${
        latest
          ? `<div style="margin:10px 0 16px;"><img src="/api/evals/benchmark.svg?t=${Date.now()}" alt="scarc benchmark chart" style="max-width:100%;border-radius:12px;display:block;"/></div>
             <table class="data-table">
               <thead><tr><th>Skill</th><th>Command</th><th>Baseline</th><th>+ Skill</th><th>Verdict</th></tr></thead>
               <tbody>
                 ${latest.results
                   .map(
                     (r) => `
                   <tr>
                     <td style="font-family:var(--mono);">${esc(r.skillSlug)}</td>
                     <td><code>${esc(r.verificationCmd)}</code></td>
                     <td><span class="tag ${r.baseline.passed ? 'tag-ok' : 'tag-bad'}">${r.baseline.passed ? 'PASS' : 'FAIL'}</span></td>
                     <td><span class="tag ${r.compiled.passed ? 'tag-ok' : 'tag-bad'}">${r.compiled.passed ? 'PASS' : 'FAIL'}</span></td>
                     <td><strong>${esc(r.verdict.toUpperCase())}</strong></td>
                   </tr>`,
                   )
                   .join('')}
               </tbody>
             </table>`
          : `<p style="color:var(--muted)">Run scarc eval --allow-command "node check.mjs" in a trusted project.</p>`
      }
    </div>
  `;

  document.getElementById('btn-copy-md').addEventListener('click', async () => {
    if (!state.latestMarkdown) return showToast('Run an eval first.');
    await navigator.clipboard.writeText(state.latestMarkdown);
    showToast('Copied Markdown benchmark table to clipboard!');
  });
}

function renderHome(el) {
  const { counts } = state.overview;
  const drafts = state.skills.filter(s => s.status === 'candidate' || (s.status === 'verified' && !s.reviewedAt));
  const items = drafts.length ? drafts : state.skills.filter(s => s.status !== 'deprecated');
  const stats = [['Published',counts.activeSkills,'skills'],['Review queue',drafts.length,'skills'],
    ['Open conflicts',counts.openConflicts,'conflicts'],['Code alerts',counts.staleSkills + counts.driftedSkills,'doctor']];
  const total = state.skills.length;
  const pct = total ? Math.round(counts.activeSkills / total * 100) : 0;
  el.innerHTML = `
    <header class="intro"><div><div class="kicker">PROJECT OVERVIEW</div><h1>Knowledge review</h1>
      <p>Check the evidence behind each rule before sharing it with your coding assistant.</p></div>
      <button class="btn btn-green" data-go="recall">Try context lab ↗</button></header>
    <div class="stats">${stats.map(([label,n,tab]) => `<button data-go="${tab}"><span>${label} ↗</span><b>${n}</b></button>`).join('')}</div>
    <div class="dashboard">
      <div class="column"><section class="card"><h3>${drafts.length ? 'Awaiting review' : 'Project rules'}</h3>
        ${items.slice(0,7).map(s => `<button class="row" data-go="skills" data-id="${esc(s.id)}">
          <span><strong>${esc(s.slug)}</strong><small>${esc(s.resolution)}</small></span>
          <span class="tag ${s.reviewedAt && s.status === 'verified' ? 'tag-ok':'tag-warn'}">${esc(s.status === 'verified' && !s.reviewedAt ? 'unreviewed' : s.status)}</span>
          <span>→</span></button>`).join('') || '<p>No rules yet. Start with an offline preview.</p><pre class="code">scarc compile --git --dry-run</pre>'}
        <button class="btn" data-go="skills">View library →</button>
      </section>
      <section class="card"><h3>Recent evidence</h3>
      ${state.episodes.slice(0,3).map(ep => `<button class="row" data-go="episodes">
        <span><strong>${esc(ep.summaryHint)}</strong><small>${esc(ep.source)} · ${esc(ep.signalType.replaceAll('_',' '))}</small></span>
        <span class="tag tag-ok">${ep.chain ? 'ID linked' : 'trace'}</span></button>`).join('') || '<p>Scan a coding session to inspect evidence here.</p>'}</section></div>
      <aside><div class="card"><h3>Publication status</h3><div class="ring" style="--share:${pct}%"><b>${pct}%</b></div>
        <p class="center">${counts.activeSkills} of ${total} rules published</p></div>
        <button class="dark" data-go="episodes"><span>Evidence log ↗</span><b>${state.episodes.length} recent traces</b>
        <small>Inspect calls, edits and retries</small></button></aside>
    </div>`;
  el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
    if (b.dataset.id) state.selectedSkillId = b.dataset.id;
    document.querySelector('[data-tab="'+b.dataset.go+'"]').click();
  });
}

function renderRecall(el) {
  el.innerHTML = `<form class="card" id="retrieval"><h3>Build a task context</h3>
    <p>Rank published guidance by task and file. Complete rules must fit the UTF-8 byte budget.</p>
    <label>Task<input name="query" placeholder="Fix a failing database test"></label>
    <div class="fields"><label>Project file<input name="file" placeholder="src/db/pool.ts"></label>
      <label>Bytes<input name="budget" type="number" min="0" max="100000" value="800" required></label>
      <label>Top K<input name="limit" type="number" min="1" max="50" value="5" required></label></div>
    <button class="btn btn-green">Rank skills →</button></form>
    <div id="output" aria-live="polite"></div>`;
  el.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.target));
    try {
      const data = await api('/api/recall',{method:'POST',body:JSON.stringify(values)});
      const output = el.querySelector('#output');
      if (!output) return;
      output.innerHTML = `<section class="card"><h3>${data.matches.length} selected · ${data.used} / ${data.budget} bytes</h3>
        <progress max="${data.budget || 1}" value="${data.used}"></progress>
        ${data.matches.map(m => `<p><b>${esc(m.slug)}</b> · score ${m.score} · ${m.cost} bytes · ${m.scope?'path match ':''}${esc(m.hits.join(', '))}</p>`).join('')}
        <p>${data.omitted} omitted by limits</p>
        <pre class="code">${esc(data.context || 'No rules fit. Check the task, approval status and budget.')}</pre>
        <button id="copy" class="btn" ${data.context?'':'disabled'}>Copy context</button></section>`;
      output.querySelector('#copy').onclick = async () => {
        try { await navigator.clipboard.writeText(data.context); showToast('Context copied'); }
        catch { showToast('Select the context to copy it manually.'); }
      };
    } catch (err) { showToast(err.message); }
  };
}

function renderView() {
  const root = document.getElementById('view-root');
  if (!state.overview) return;
  if (state.tab === 'home') renderHome(root);
  else if (state.tab === 'recall') renderRecall(root);
  else if (state.tab === 'conflicts') renderConflicts(root);
  else if (state.tab === 'skills') renderSkills(root);
  else if (state.tab === 'episodes') renderEpisodes(root);
  else if (state.tab === 'doctor') renderDoctor(root);
  else if (state.tab === 'evals') renderEvals(root);
  const names = { skills:'Skill library', conflicts:'Rule conflicts', episodes:'Execution traces', doctor:'Code health', recall:'Context lab', evals:'Experiments' };
  if (names[state.tab]) root.insertAdjacentHTML('afterbegin', '<h1>' + names[state.tab] + '</h1>');
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.tab = btn.dataset.tab;
    renderView();
  });
});

document.getElementById('btn-refresh').addEventListener('click', () => loadAll().catch(err => showToast(err.message)));
loadAll().catch((e) => showToast(e.message));
