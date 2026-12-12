// Writes one tweet draft with Groq (normal lane) or OpenRouter (spicy lane).
import { findNever } from './safety.js';

export const MAX_CHARS = 280; // X's limit for one tweet

const FORMATS = [
  'a one-liner',
  'a short observation',
  'a hot take',
  'a relatable confession',
  'a question to followers',
  'a two-line setup and punchline',
];

const BASE_RULES = `Rules:
- Output ONLY the tweet text. No quotes around it, no preamble, no explanation, no options.
- One tweet, under 270 characters.
- Match the voice, length, casing, punctuation and emoji/hashtag habits of the sample tweets.
- Never invent facts, statistics, news or quotes.
- Never name, tag (@) or describe real or identifiable people.
- Don't repeat or closely rephrase any of the recent tweets listed.
- Never use em dashes (—) or en dashes (–). Use commas or full stops instead.
- For quotes, use double quotes ("like this"), never single quotes.
- Never start the tweet with a label, the topic name or a hashtag followed by a colon (like "dark humor:"). Just write the tweet.`;

const SPICY_RULES = `This is the person's adult lane: flirty, suggestive and sexual humour for an adult audience. Match the samples' tone and level of explicitness.
Hard limits, no exceptions:
- Every person involved is an adult. Never mention or imply minors, school, ages, or anything age-ambiguous.
- Everything is consensual. No coercion, force, intoxication or unconsciousness.
- No real or identifiable people.`;

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

// Picks what this draft is based on: a topic (normal only), a hashtag, or free
// (samples and persona only). Empty lists are skipped; free is always possible.
function pickTheme(lane, persona) {
  const topics = lane === 'normal' ? persona.topics || [] : [];
  const tags = persona.hashtags?.[lane] || [];
  const options = ['free'];
  if (topics.length) options.push('topic');
  if (tags.length) options.push('hashtag');
  const choice = pick(options);
  if (choice === 'topic') {
    const topic = pick(topics);
    return { prompt: ` about ${topic}`, label: topic };
  }
  if (choice === 'hashtag') {
    const tag = pick(tags).replace(/^#*/, '#');
    return {
      prompt: `. Use the hashtag ${tag} only as inspiration for the theme or vibe. Do not include ${tag} or any hashtag from my list in the tweet`,
      label: tag.slice(1),
    };
  }
  return { prompt: '. Pick the subject yourself, inspired by my sample tweets and the About me section', label: '' };
}

// Removes a leading "dark humor:" style label when it is this draft's own topic or hashtag.
export function stripThemeLabel(text, label) {
  // Letters of the label with spaces, _ and - optional between them, so
  // #darkhumor also matches "dark humor:" and "Dark-Humor:".
  const chars = [...String(label || '').replace(/[#\s_-]+/g, '')];
  if (!chars.length) return text;
  const esc = chars.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`^[\\s"'*_]*#?${esc.join('[\\s_-]*')}[\\s"'*_]*:[\\s"'*_]*`, 'i');
  const out = text.replace(re, '');
  return out || text;
}

function buildMessages(lane, rawPersona, rawSamples, recent) {
  // Topics, hashtags and samples on the never-list are never shown to the AI.
  const allowed = (a) => (a || []).filter((t) => !findNever(t, rawPersona.never));
  const persona = {
    ...rawPersona,
    topics: allowed(rawPersona.topics),
    hashtags: { normal: allowed(rawPersona.hashtags?.normal), spicy: allowed(rawPersona.hashtags?.spicy) },
  };
  const samples = { normal: allowed(rawSamples.normal), spicy: allowed(rawSamples.spicy) };
  const list = (a) => (a && a.length ? a.map((t) => `- ${t}`).join('\n') : '(none yet)');
  const laneSamples = lane === 'spicy' ? samples.spicy : samples.normal;
  const theme = pickTheme(lane, persona);

  const system = `You ghost-write tweets on X for one specific person. Followers must not be able to tell it wasn't them.
${lane === 'spicy' ? SPICY_RULES + '\n' : ''}${BASE_RULES}`;

  const user = `About me: ${persona.about || '(not given)'}
My voice: ${persona.voice || '(not given)'}
Language: ${persona.language || 'English'}
Never write about: ${(persona.never || []).join(', ') || '(nothing listed)'}

Sample tweets in my voice${lane === 'spicy' ? ' (adult lane)' : ''}:
${list(laneSamples)}

Recent tweets (don't repeat these):
${list(recent)}

Write ${pick(FORMATS)}${theme.prompt}.`;

  return {
    label: theme.label,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
}

export function cleanTweet(raw) {
  let t = String(raw || '').trim();
  t = t.replace(/^(here'?s|here is)[^:\n]*:\s*/i, '');
  t = t.replace(/^tweet\s*:\s*/i, '');
  if (/^["“].*["”]$/s.test(t)) t = t.slice(1, -1).trim();
  // Em/en dashes become commas (number ranges like 10–12 become 10-12).
  t = t.replace(/(\d)\s*[–—]\s*(\d)/g, '$1-$2');
  t = t.replace(/^[ \t]*[—–][ \t]*/gm, '');
  t = t.replace(/[ \t]*[—–]+[ \t]*/g, ', ');
  t = t.replace(/,(\s*,)+/g, ',').replace(/,\s*([.!?…])/g, '$1').replace(/,[ \t]*$/gm, '');
  // Single-quoted phrases become double-quoted; apostrophes (don't, boys') stay.
  t = t.replace(/(^|[\s(\[{])['‘](\S(?:(?!\s['‘])[^\n])*?\S)['’](?=$|[\s.,!?;:)\]}…])/gm, '$1"$2"');
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

// Last resort for a tweet that is still too long: end at the last full sentence
// that fits, or at the last whole word if there is no sensible sentence end.
export function fitTweet(text, max = MAX_CHARS) {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const ends = [...head.matchAll(/[.!?…]["”')]*(?=\s|$)|\S(?=\n)/g)];
  const last = ends.at(-1);
  const end = last ? last.index + last[0].length : 0;
  // A cut right at the limit may be inside a word, so only trust it if a space follows.
  if (end >= 60 && (end < max || /\s/.test(text[max]))) return head.slice(0, end).trim();
  const words = text.slice(0, max - 1).replace(/\s+\S*$/, '').replace(/[\s,;:]+$/, '');
  return `${words}…`;
}

/**
 * @returns {Promise<{text: string, model: string}>}
 */
export async function draftTweet(env, lane, { persona, samples, recent }) {
  if (env.AI_MOCK === 'true') {
    const n = Math.floor(Math.random() * 1000);
    return { text: `[mock ${lane}] test draft #${n}`, model: 'mock' };
  }

  const spicy = lane === 'spicy';
  const cfg = spicy
    ? {
        url: 'https://openrouter.ai/api/v1/chat/completions',
        key: env.OPENROUTER_API_KEY,
        keyName: 'OPENROUTER_API_KEY',
        model: env.SPICY_MODEL,
        headers: { 'X-Title': 'x-agent' },
      }
    : {
        url: 'https://api.groq.com/openai/v1/chat/completions',
        key: env.GROQ_API_KEY,
        keyName: 'GROQ_API_KEY',
        model: env.NORMAL_MODEL,
        headers: {},
      };
  if (!cfg.key) throw new Error(`${cfg.keyName} is not set (npx wrangler secret put ${cfg.keyName})`);

  const { messages, label } = buildMessages(lane, persona, samples, recent);
  const ask = async (msgs) => {
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}`, ...cfg.headers },
      body: JSON.stringify({
        model: cfg.model,
        messages: msgs,
        temperature: 0.95,
        max_tokens: 1000,
        // Groq's gpt-oss models "think" first; keep that short so the tweet fits.
        ...(spicy ? {} : { reasoning_effort: 'low' }),
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      const hint = res.status === 402 ? ' (out of OpenRouter credit)' : res.status === 429 ? ' (rate limited, will try next slot)' : '';
      throw new Error(`${spicy ? 'OpenRouter' : 'Groq'} ${res.status}${hint}: ${body}`);
    }
    const data = await res.json();
    return stripThemeLabel(cleanTweet(data?.choices?.[0]?.message?.content), label);
  };

  let text = await ask(messages);
  if (!text) throw new Error('AI returned an empty draft');
  if (text.length > MAX_CHARS) {
    // Ask once for a shorter version. If that fails or is still too long, trim.
    const shorter = await ask([
      ...messages,
      { role: 'assistant', content: text },
      { role: 'user', content: `That is ${text.length} characters, over the limit. Rewrite it in under 240 characters, same idea and voice. Output only the tweet.` },
    ]).catch(() => '');
    text = fitTweet(shorter || text);
  }
  return { text, model: cfg.model };
}
