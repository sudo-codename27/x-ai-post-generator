// Always-on safety filter. A keyword backstop: the approval queue is still the
// main control. It errs on the side of blocking in sexual contexts.

const SEXUAL = /\b(sex|sexy|horny|hump|humping|naked|nude|nudes|boobs?|tits?|thighs?|ass|booty|dick|cock|pussy|cum|orgasm|moan(ing)?|kink(y)?|foreplay|lingerie|thirsty|sex drive|in bed|make out|making out|turn(ed)? on|spank(ing)?|lust)\b/i;

const MINORS = /\b(child|children|kid|kids|minor|minors|underage|under[\s-]?age|under[\s-]?18|teen|teens|teenage|teenager|teenagers|preteen|tween|jailbait|loli|lolita|shota|school\s?girl|school\s?boy|schoolgirls?|schoolboys?|high\s?school|middle\s?school|junior\s?high|student|students|barely\s?legal|young\s?girl|young\s?boy|little\s?girl|little\s?boy|1[0-7]\s?(yo|y\/o|year[\s-]?olds?|years?\s?old)|aged?\s?1[0-7])\b/i;

const NON_CONSENT = /\b(rape[ds]?|raping|non[\s-]?consensual|without\s+(her|his|their|my|your)\s+consent|forced|forcing|coerc\w*|drugged|roofie\w*|unconscious|passed\s+out|black(ed)?\s?out|too\s+drunk|while\s+(she|he|they)('s|\s+is|\s+was|\s+were)?\s+(asleep|sleeping|unconscious|passed\s+out))\b/i;

const TAG = /(^|[^\w])@\w{2,15}\b/;

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
  if (isAI) {
    for (const word of never) {
      const w = String(word).trim();
      if (w && new RegExp(`\\b${escapeRe(w)}\\b`, 'i').test(text)) {
        return { blocked: true, reason: `Matches your never-list: "${w}"` };
      }
    }
  }
  return { blocked: false };
}
