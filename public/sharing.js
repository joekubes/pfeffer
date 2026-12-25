// Decides what a device shows when one or more of its people are at the table.

/**
 * `views` holds what each person on this device may see. `holder` is the seat of whoever
 * tapped to show their cards, or null. With several people, only the holder's cards show,
 * and `pass` means it's somebody else's turn on this device.
 */
export function present(views, holder, facing) {
  const find = (seat) => views.find((v) => v.seat === seat);
  const mine = views.map((v) => v.seat);
  if (views.length === 1) return { ...views[0], mine, shared: false, pass: false, hidden: false };
  const g = views[0].game;
  const active = g && ['bidding', 'trump', 'playing'].includes(g.phase);
  const pass = Boolean(active && mine.includes(g.turn) && g.turn !== holder);
  const hidden = pass || !find(holder);
  const v = (pass ? find(g.turn) : find(holder) ?? find(facing)) ?? views[0];
  return {
    ...v,
    game: v.game && hidden ? { ...v.game, hand: [], legal: [] } : v.game,
    mine, shared: true, pass, hidden,
  };
}
