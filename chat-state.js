const EMPTY = Object.freeze({ count: 0, mentions: 0 });
export const badgeText = (count) => count > 99 ? '99+' : count ? String(count) : '';

export function createUnread() {
  const channels = new Map();
  let total = 0;
  const read = (id) => {
    if (!channels.has(id)) return false;
    total -= channels.get(id).count;
    return channels.delete(id);
  };
  return {
    get total() { return total; },
    get: (id) => channels.get(id) || EMPTY,
    receive({ channelId, mine, visible, mention }) {
      if (mine || visible) return false;
      const prev = channels.get(channelId) || EMPTY;
      channels.set(channelId, { count: prev.count + 1, mentions: prev.mentions + Number(!!mention) });
      total++;
      return true;
    },
    read,
    retain(ids) { const keep = new Set(ids); for (const id of channels.keys()) if (!keep.has(id)) read(id); },
    clear() { channels.clear(); total = 0; },
  };
}
