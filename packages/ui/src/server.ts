import { recall } from '../../emitters/src/recall.js';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, ScarcStore, type ResolveAction } from '../../core/src/index.js';
import { applyConflictResolution } from '../../compiler/src/index.js';
import { healSkillsFromDoctor, runDoctor } from '../../doctor/src/index.js';
import { activeSkills, syncPublication, publishDecision, renderSkillMarkdown } from '../../emitters/src/index.js';
import {
  formatEvalMarkdown,
  renderEvalBenchmarkSvg,
} from '../../eval/src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export interface StudioServerHandle {
  url: string;
  port: number;
  close: () => Promise<void>;
}

export async function startStudioServer(
  projectRoot: string,
  port = 4177,
): Promise<StudioServerHandle> {
  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const urlObj = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;
    if (req.headers.host !== '127.0.0.1:' + req.socket.localPort ||
        (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host))
      return sendJson(res, 403, { error: 'Local requests only' });

    try {
      if (pathname.startsWith('/api/')) {
        const config = loadConfig(projectRoot);
        const store = new ScarcStore(projectRoot);
        try {
          if (method === 'POST' && pathname === '/api/recall') {
            const body = await readJsonBody(req);
            return sendJson(res, 200, recall(activeSkills(store), String(body.query ?? ''), String(body.file ?? ''),
              Number(body.budget ?? 800), Number(body.limit ?? 5)));
          }
          if (method === 'GET' && pathname === '/api/overview') {
            const runs = path.join(projectRoot, '.scarc', 'experiments');
            const experiments = fs.existsSync(runs) ? fs.readdirSync(runs, { withFileTypes: true })
              .filter(d => d.isDirectory()).flatMap(d => {
                try {
                  const summary = JSON.parse(fs.readFileSync(path.join(runs,d.name,'summary.json'),'utf8'));
                  return summary?.source === 'agent-ab' && typeof summary.createdAt === 'string' ? [summary] : [];
                } catch { return []; }
              }).sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0,20) : [];
            const skills = store.listSkills();
            const conflicts = store.listConflicts('open');
            const episodes = store.listEpisodes(100);
            const doctor = runDoctor(projectRoot, skills, config.skillsDir);
            const evals = store.listEvalRuns(5);
            return sendJson(res, 200, {
              projectName: config.projectName,
              projectRoot,
              counts: {
                skills: skills.length,
                activeSkills: activeSkills(store).length,
                openConflicts: conflicts.length,
                episodes: episodes.length,
                staleSkills: doctor.stale,
                driftedSkills: doctor.drifted,
              },
              experiments,
              latestEval: evals[0] ?? null,
            });
          }

          if (method === 'GET' && pathname === '/api/skills') {
            const skills = store.listSkills().map((s) => ({
              ...s,
              markdown: renderSkillMarkdown(s, config.maxSkillLines).markdown,
            }));
            return sendJson(res, 200, { skills });
          }

          const patchSkillMatch = pathname.match(/^\/api\/skills\/([^/]+)$/);
          if (method === 'PATCH' && patchSkillMatch) {
            const skillId = decodeURIComponent(patchSkillMatch[1]);
            const existing = store.getSkillById(skillId);
            if (!existing) return sendJson(res, 404, { error: 'Skill not found' });
            const body = await readJsonBody(req);
            if (body.action === 'approve' || body.action === 'revoke') {
              publishDecision(store, projectRoot, config, existing.slug, body.action === 'approve');
              return sendJson(res, 200, { skill: store.getSkillById(skillId) });
            }
            const updated = {
              ...existing,
              antiPattern: typeof body.antiPattern === 'string' ? body.antiPattern.trim() : existing.antiPattern,
              resolution: typeof body.resolution === 'string' ? body.resolution.trim() : existing.resolution,
              verificationCmd:
                typeof body.verificationCmd === 'string'
                  ? body.verificationCmd.trim() || undefined
                  : existing.verificationCmd,
              reviewedAt: undefined,
              status: existing.status === 'verified' ? 'candidate' as const : existing.status,
              updatedAt: new Date().toISOString(),
            };
            store.upsertSkill(updated);
            syncPublication(store, projectRoot, config);
            return sendJson(res, 200, { skill: updated });
          }

          if (method === 'GET' && pathname === '/api/conflicts') {
            const conflicts = store.listConflicts().map((c) => ({
              ...c,
              oldSkill: store.getSkillById(c.oldSkillId),
              newSkill: store.getSkillById(c.newSkillId),
            }));
            return sendJson(res, 200, { conflicts });
          }

          const resolveMatch = pathname.match(/^\/api\/conflicts\/([^/]+)\/resolve$/);
          if (method === 'POST' && resolveMatch) {
            const cnfId = decodeURIComponent(resolveMatch[1]);
            const conflict = store.getConflictById(cnfId);
            if (!conflict) return sendJson(res, 404, { error: 'Conflict not found' });
            const oldSkill = store.getSkillById(conflict.oldSkillId);
            const newSkill = store.getSkillById(conflict.newSkillId);
            if (!oldSkill || !newSkill) return sendJson(res, 404, { error: 'Linked skills missing' });
            const body = await readJsonBody(req);
            const action = (body.action ?? '') as ResolveAction;
            const resolved = applyConflictResolution(conflict, oldSkill, newSkill, action);
            store.upsertConflict(resolved.conflict);
            store.upsertSkill(resolved.oldSkill);
            store.upsertSkill(resolved.newSkill);
            syncPublication(store, projectRoot, config);
            return sendJson(res, 200, resolved);
          }

          if (method === 'GET' && pathname === '/api/episodes') {
            return sendJson(res, 200, { episodes: store.listEpisodes(100) });
          }

          if (method === 'GET' && pathname === '/api/doctor') {
            const summary = runDoctor(projectRoot, store.listSkills(), config.skillsDir);
            return sendJson(res, 200, { summary });
          }

          if (method === 'POST' && pathname === '/api/doctor/fix') {
            const body = await readJsonBody(req);
            const adoptRenames = Boolean(body.adoptRenames);
            const skills = store.listSkills();
            const summary = runDoctor(projectRoot, skills, config.skillsDir);
            const healed = healSkillsFromDoctor(projectRoot, skills, summary, adoptRenames);
            for (const s of healed.updatedSkills) {
              store.upsertSkill(s);
            }
            syncPublication(store, projectRoot, config);
            const nextSummary = runDoctor(projectRoot, store.listSkills(), config.skillsDir);
            return sendJson(res, 200, { healedAnchors: healed.healedAnchors, summary: nextSummary });
          }

          if (method === 'GET' && pathname === '/api/evals') {
            const runs = store.listEvalRuns(10);
            const latest = runs[0] ?? null;
            return sendJson(res, 200, {
              runs,
              latestMarkdown: latest ? formatEvalMarkdown(latest) : '',
            });
          }

          if (method === 'GET' && pathname === '/api/evals/benchmark.svg') {
            const latest = store.listEvalRuns(1)[0];
            if (!latest) return sendJson(res, 404, { error: 'No eval runs yet' });
            res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' });
            res.end(renderEvalBenchmarkSvg(latest));
            return;
          }

          if (pathname === '/api/evals/run') return sendJson(res, 403, { error: 'Replay requires explicit CLI approval' });

          return sendJson(res, 404, { error: 'API route not found' });
        } finally {
          store.close();
        }
      }

      // Static asset serving
      const relFile = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const safePath = path.normalize(path.join(PUBLIC_DIR, relFile));
      if (!safePath.startsWith(PUBLIC_DIR) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const ext = path.extname(safePath);
      res.writeHead(200, { 'content-type': MIME_TYPES[ext] ?? 'application/octet-stream' });
      res.end(fs.readFileSync(safePath));
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return {
    url: `http://127.0.0.1:${actualPort}`,
    port: actualPort,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
