const maxReactions = 64;
const validEmoji = (emoji) => typeof emoji === 'string' && emoji.length <= 24 && /^(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F)?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F)?\p{Emoji_Modifier}?)*)$/u.test(emoji);
const validUserId = (id) => typeof id === 'string' && /^(?:[a-f0-9]{12}|[a-f0-9]{40})$/.test(id);

function cleanReactions(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  return input.slice(0, maxReactions).flatMap(r => {
    if (!r || !validEmoji(r.emoji) || !validUserId(r.userId) || typeof r.name !== 'string') return [];
    const key = `${r.emoji}:${r.userId}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ emoji: r.emoji, userId: r.userId, name: r.name.replace(/[\u0000-\u001f]/g, ' ').slice(0, 32) }];
  });
}

function setReaction(msg, emoji, active, user) {
  const reactions = msg.reactions || [];
  const at = reactions.findIndex(r => r.emoji === emoji && r.userId === user.id);
  if (active === (at >= 0) || (active && reactions.length >= maxReactions)) return null;
  const added = active ? { emoji, userId: user.id, name: user.name } : null;
  msg.reactions = active ? [...reactions, added] : reactions.filter((_, i) => i !== at);
  return { reactions: msg.reactions, ...(added && { added }) };
}

module.exports = { validEmoji, validUserId, cleanReactions, setReaction };
