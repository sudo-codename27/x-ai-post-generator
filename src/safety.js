// Always-on safety filter. A keyword backstop: the approval queue is still the
// main control. It errs on the side of blocking in sexual contexts.

const SEXUAL = /\b(sex|sexy|horny|hump|humping|naked|nude|nudes|boobs?|tits?|thighs?|ass|booty|dick|cock|pussy|cum|orgasm|moan(ing)?|kink(y)?|foreplay|lingerie|thirsty|sex drive|in bed|make out|making out|turn(ed)? on|spank(ing)?|lust)\b/i;

const MINORS = /\b(child|children|kid|kids|minor|minors|underage|under[\s-]?age|under[\s-]?18|teen|teens|teenage|teenager|teenagers|preteen|tween|jailbait|loli|lolita|shota|school\s?girl|school\s?boy|schoolgirls?|schoolboys?|high\s?school|middle\s?school|junior\s?high|student|students|barely\s?legal|young\s?girl|young\s?boy|little\s?girl|little\s?boy|1[0-7]\s?(yo|y\/o|year[\s-]?olds?|years?\s?old)|aged?\s?1[0-7])\b/i;

const NON_CONSENT = /\b(rape[ds]?|raping|non[\s-]?consensual|without\s+(her|his|their|my|your)\s+consent|forced|forcing|coerc\w*|drugged|roofie\w*|unconscious|passed\s+out|black(ed)?\s?out|too\s+drunk|while\s+(she|he|they)('s|\s+is|\s+was|\s+were)?\s+(asleep|sleeping|unconscious|passed\s+out))\b/i;

const TAG = /(^|[^\w])@\w{2,15}\b/;

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// "Never write about" matching. Whole words only (plurals included), in any
// script, so "art" doesn't match "start".
const WORD = '[\\p{L}\\p{M}\\p{N}_]';

// The plain substring checks in findNever skip building a pattern for words that
// can't match: Cloudflare's free plan allows very little processing time per run.
function hasWords(text, term) {
  const body = term.split(/\s+/).map(escapeRe).join('\\s+');
  return new RegExp(`(?<!${WORD})${body}(?:s|es)?(?!${WORD})`, 'iu').test(text);
}

// Hashtags glue words together, so #OfficePolitics and #office_politics are split
// first, and longer terms also match inside a tag like #officepolitics.
function hasTag(tag, term) {
  const bare = tag.replace(/^#+/, '');
  const split = bare.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').replace(/_/g, ' ');
  const joined = term.replace(/\s+/g, '').toLowerCase();
  return hasWords(split, term) || hasWords(bare, joined) || (joined.length >= 5 && bare.toLowerCase().includes(joined));
}

const squash = (s) => s.replace(/[\s_]+/g, '').toLowerCase();

/** The first never-list entry that the text (or a hashtag in it) matches, if any. */
export function findNever(text, never = []) {
  const str = String(text);
  const squashed = squash(str);
  let tags; // only looked for once a term appears somewhere in the text
  return never
    .map((w) => String(w).trim().replace(/^#+/, ''))
    .find((term) => {
      if (!term || !squashed.includes(squash(term))) return false;
      tags ??= str.match(/#[\p{L}\p{M}\p{N}_]+/gu) || [];
      return hasWords(str, term) || tags.some((t) => hasTag(t, term));
    });
}

/**
 * @param {string} text
 * @param {'normal'|'spicy'|'mine'} lane
 * @param {{never?: string[], isAI?: boolean}} opts
 * @returns {{blocked: boolean, reason?: string}}
 */
export function checkSafety(text, lane, { never = [], isAI = false } = {}) {
  const sexual = lane === 'spicy' || SEXUAL.test(text);

  if (sexual && MINORS.test(text)) {
    return { blocked: true, reason: 'Safety: sexual content near a reference to minors or age' };
  }
  if (sexual && NON_CONSENT.test(text)) {
    return { blocked: true, reason: 'Safety: sexual content with non-consent wording' };
  }
  if (isAI && TAG.test(text)) {
    return { blocked: true, reason: 'Safety: AI draft tags an account (no real people)' };
  }
  const word = isAI && findNever(text, never);
  if (word) {
    return { blocked: true, reason: `Matches your never-list: "${word}"` };
  }
  return { blocked: false };
}
