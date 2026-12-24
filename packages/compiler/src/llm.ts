import type { ExperienceIR, ScarcConfig, ScarEpisode } from '../../core/src/index.js';
import { slugify } from '../../core/src/index.js';
import { compileEpisodeOffline } from './offline.js';

export function hasLlmConfig(config: ScarcConfig): boolean {
  const envName = config.llm?.apiKeyEnv ?? 'OPENAI_API_KEY';
  return Boolean(process.env[envName] || process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY);
}

interface LlmSkillDraft {
  slug?: string;
  category?: ExperienceIR['category'];
  intent?: string;
  keywords?: string[];
  antiPattern?: string;
  resolution?: string;
  verificationCmd?: string;
}

function parseJsonObject(text: string): LlmSkillDraft | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1)) as LlmSkillDraft;
  } catch {
    return null;
  }
}

/**
 * Distill a ScarEpisode using a configured LLM provider via native Node 22 fetch,
 * automatically falling back to the deterministic offline compiler on error or missing key.
 */
export async function compileEpisodeWithLlm(
  episode: ScarEpisode,
  projectRoot: string,
  config: ScarcConfig,
): Promise<{ skill: ExperienceIR; usedLlm: boolean }> {
  const baseline = compileEpisodeOffline(episode, projectRoot);
  if (!hasLlmConfig(config)) {
    return { skill: baseline, usedLlm: false };
  }

  const provider = config.llm?.provider ?? 'openai';
  const prompt = [
    'You are scarc, an engineering skill compiler. Distill this coding agent mistake into one strict JSON object.',
    'Schema: {"slug":"lowercase-kebab","category":"bugfix|workflow|architecture|tooling|preference","intent":"when to apply","keywords":["..."],"antiPattern":"what went wrong","resolution":"verified rule","verificationCmd":"optional shell command"}',
    '',
    `Signal: ${episode.signalType} (score ${episode.signalScore})`,
    `Files: ${episode.touchedFiles.join(', ') || 'none'}`,
    `Failed cmds: ${episode.failedCommands.join(' ; ') || 'none'}`,
    `Passed cmds: ${episode.passedCommands.join(' ; ') || 'none'}`,
    'Transcript:',
    ...episode.events.slice(0, 8).map((e) => `[${e.kind}] ${e.content.slice(0, 400)}`),
  ].join('\n');

  try {
    let rawText = '';
    if (provider === 'anthropic' && process.env.ANTHROPIC_API_KEY) {
      const resp = await fetch(config.llm?.baseUrl ?? 'https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': process.env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: config.llm?.model ?? 'claude-3-5-haiku-latest',
          max_tokens: 700,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { content?: Array<{ text?: string }> };
        rawText = data.content?.[0]?.text ?? '';
      }
    } else if (provider === 'gemini' && process.env.GEMINI_API_KEY) {
      const model = config.llm?.model ?? 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      }
    } else {
      const apiKey =
        process.env[config.llm?.apiKeyEnv ?? 'OPENAI_API_KEY'] ?? process.env.OPENAI_API_KEY;
      if (apiKey) {
        const baseUrl = (config.llm?.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
        const resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: config.llm?.model ?? 'gpt-4o-mini',
            temperature: 0.1,
            messages: [{ role: 'user', content: prompt }],
          }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          rawText = data.choices?.[0]?.message?.content ?? '';
        }
      }
    }

    const draft = parseJsonObject(rawText);
    if (!draft || !draft.antiPattern || !draft.resolution) {
      return { skill: baseline, usedLlm: false };
    }

    return {
      usedLlm: true,
      skill: {
        ...baseline,
        slug: draft.slug ? slugify(draft.slug) : baseline.slug,
        category: draft.category ?? baseline.category,
        trigger: {
          ...baseline.trigger,
          intent: draft.intent?.trim() || baseline.trigger.intent,
          keywords:
            Array.isArray(draft.keywords) && draft.keywords.length > 0
              ? draft.keywords.slice(0, 8)
              : baseline.trigger.keywords,
        },
        antiPattern: draft.antiPattern.trim(),
        resolution: draft.resolution.trim(),
        verificationCmd: draft.verificationCmd?.trim() || baseline.verificationCmd,
      },
    };
  } catch {
    return { skill: baseline, usedLlm: false };
  }
}
