import * as solo from './solo.js';
import * as online from './online.js';
import { present } from './sharing.js';
import { SUITS, NO_TRUMP, PFEFFER, teamOf, partnerOf, suitOf, trickWinner, sortHand } from './cards.js';

const $ = (id) => document.getElementById(id);
const app = $('app');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// U+FE0E stops phones drawing the suits as emoji.
const GLYPH = { S: '♠\uFE0E', H: '♥\uFE0E', C: '♣\uFE0E', D: '♦\uFE0E' };
const SUIT_NAME = { S: 'spades', H: 'hearts', C: 'clubs', D: 'diamonds', NT: 'no trump' };
const RANK_NAME = { 9: '9', T: '10', J: 'jack', Q: 'queen', K: 'king', A: 'ace' };
const cardName = (c) => `${RANK_NAME[c[0]]} of ${SUIT_NAME[c[1]]}`;
const bidName = (b) => (b === 0 ? 'Pass' : b === PFEFFER ? 'Pfeffer' : String(b));

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

let state = null;        // last state from the server
let link = null;         // our connection to a table: { code, send, close }
let connected = false;
let latest = null;       // what each person on this device may see
let holder = null;       // seat of whoever has the device and is showing their cards
let busy = false;        // sent a move, waiting to hear back
let shownTrick = [];     // cards already on the table, so only new ones animate
let shownHand = 0;
let shownPile = [0, 0];  // tricks already in each pile, for the same reason
let sheetOpen = false;   // the full score sheet, opened by tapping the scorepad
let form = {
  name: store.get('pfeffer.name') ?? '',
  code: (new URLSearchParams(location.search).get('room') ?? '').toUpperCase().slice(0, 4),
};

/* ---------- connection ---------- */

/** Show one person's cards, or nobody's. */
function hold(seat) {
  holder = seat;
  state = present(latest, holder, state.seat);
  render();
}

/** Address of a table, so a refresh comes back to it. */
const linkTo = (code) => (code === solo.CODE ? '?solo' : `?room=${code}`);

/** Go to a seat we have a token for. solo.js and online.js offer the same connection. */
function sitDown(code, token) {
  link?.close();
  store.set(`pfeffer.${code}`, token);
  history.replaceState(null, '', linkTo(code));
  const mine = (code === solo.CODE ? solo : online).open(code, token, {
    views(next) {
      if (link !== mine) return;
      // Nobody sees a new hand until they ask to.
      if (next[0].game?.handNo !== latest?.[0].game?.handNo) holder = null;
      latest = next;
      state = present(latest, holder, state?.seat);
      connected = true;
      busy = false;
      render();
    },
    error(msg) {
      if (link !== mine) return;
      busy = false;
      toast(msg);
      render();
    },
    offline() {
      if (link !== mine || !connected) return;
      connected = false;
      busy = false;
      render();
    },
    gone(msg) {
      if (link !== mine) return;
      store.del(`pfeffer.${code}`);
      goHome();
      if (code !== solo.CODE) form.code = code;
      render();
      toast(msg);
    },
  });
  link = mine;
  render();
  mine.start();
}

const myTurn = () => Boolean(state?.game && state.mine.includes(state.game.turn)
  && ['bidding', 'trump', 'playing'].includes(state.game.phase));

function goHome() {
  link?.close();
  link = null;
  latest = null;
  holder = null;
  state = null;
  connected = false;
  busy = false;
  shownTrick = [];
  shownHand = 0;
  sheetOpen = false;
  form.code = '';
  history.replaceState(null, '', location.pathname);
  render();
}

let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 4000);
}

/* ---------- pieces ---------- */

function cardHTML(c, { tag = 'div', cls = '', attrs = '' } = {}) {
  const rank = c[0] === 'T' ? '10' : c[0];
  const red = 'HD'.includes(c[1]) ? 'red' : '';
  const label = tag === 'button' ? `aria-label="${cardName(c)}"` : `role="img" aria-label="${cardName(c)}"`;
  return `<${tag} class="card ${red} ${cls}" ${label} ${attrs}>
    <span class="rank">${rank}<i>${GLYPH[c[1]]}</i></span><span class="pip">${GLYPH[c[1]]}</span></${tag}>`;
}

const suitHTML = (s) => (s === NO_TRUMP ? 'no trump'
  : `<span class="suit ${'HD'.includes(s) ? 'red' : ''}" role="img" aria-label="${SUIT_NAME[s]}">${GLYPH[s]}</span>`);

// When people share a device, "you" could be anyone, so use names.
const nameOf = (seat) => (seat === state.seat && !state.shared ? 'You' : state.players[seat].name);
const teamName = (t) => `${nameOf(t)} & ${nameOf(t + 2)}`;

/* ---------- screens ---------- */

function home() {
  const invited = form.code.length === 4;
  return `<div class="home">
    <div class="fan" aria-hidden="true">${['AH', 'KH', 'JD', 'JH', 'QH'].map((c) => cardHTML(c)).join('')}</div>
    <h1>Pfeffer</h1>
    <p class="lede">Bid your tricks, name your trump. Four seats, two teams, and bots for any chair you can't fill.</p>
    <form class="panel" data-form="join">
      <label for="name">Your name</label>
      <input id="name" data-k="name" maxlength="14" autocomplete="nickname" value="${esc(form.name)}">
      <label for="code">Room code</label>
      <div class="row">
        <input id="code" data-k="code" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(form.code)}">
        <button class="btn ${invited ? 'main' : ''}" ${busy ? 'disabled' : ''}>Join table</button>
      </div>
      <p class="or">or</p>
      <button type="button" class="btn ${invited ? '' : 'main'} wide" data-act="create" ${busy ? 'disabled' : ''}>Start a new table</button>
    </form>
    <section class="solo">
      <h2>Play on this device</h2>
      <p>On your own with bots, or pass it around with up to four people. Works without a connection.</p>
      ${solo.saved() ? `<button class="btn wide" data-act="soloResume" data-k="solo">Continue game</button>
      <button class="link" data-act="soloNew">Start over</button>`
    : '<button class="btn wide" data-act="soloNew" data-k="solo">Set up a game</button>'}
    </section>
    <button class="link" data-act="rules">How to play</button>
  </div>`;
}

function lobby() {
  const { players, seat: me, code } = state;
  const isHost = players[me].host;
  const bots = players.filter((p) => p.bot).length;
  const local = code === solo.CODE;
  const chair = (i) => {
    const p = players[i];
    const here = state.mine.includes(i);
    const button = (cls, act, name, note) => `<button class="chair ${cls}" data-act="${act}" data-v="${i}" data-k="sit${i}"><b>${esc(name)}</b><span>${note}</span></button>`;
    if (p.bot) {
      if (local) return button('open', 'person', 'Bot', 'Add a person');
      return button('open', state.shared ? 'person' : 'sit', 'Empty', state.shared ? 'Choose' : 'Sit here');
    }
    if (here && (local || state.shared)) return button('me', 'person', p.name, local ? 'Change' : 'This device');
    const notes = [here && 'You', p.host && 'Host', p.away && 'Away'].filter(Boolean).join(', ');
    return `<div class="chair ${here ? 'me' : ''} ${p.away ? 'away' : ''}"><b>${esc(p.name)}</b><span>${notes || 'Ready'}</span></div>`;
  };
  const choice = (act, label, options, current) => `<div class="targets" role="group" aria-label="${label}">
      <span>${label}</span>
      ${options.map((n) => `<button class="btn ${n === current ? 'on' : ''}" aria-pressed="${n === current}"
        data-act="${act}" data-v="${n}" data-k="${act}${n}" ${isHost ? '' : 'disabled'}>${n}</button>`).join('')}
    </div>`;
  return `<div class="lobby">
    ${local ? `<h1>Who's playing?</h1>
    <p class="lede">Tap a seat to add someone. Partners are on the same team, and you'll pass this device around.</p>` : `<p class="lede">Room code</p>
    <h1 class="code">${code}</h1>
    <button class="btn" data-act="share" data-k="share">Invite friends</button>`}
    <div class="teams">
      ${[0, 1].map((t) => `<section><h2>Team ${t + 1}</h2>${chair(t)}${chair(t + 2)}</section>`).join('')}
    </div>
    ${!local && bots ? '<button class="link" data-act="addHere" data-k="addHere">Add someone on this device</button>' : ''}
    ${choice('target', 'Play to', state.targets, state.target)}
    ${choice('pfeffer', 'Pfeffer scores', state.pfefferOptions, state.pfeffer)}
    ${isHost
    ? `<button class="btn main wide" data-act="start" data-k="start">${bots ? `Start with ${bots} bot${bots > 1 ? 's' : ''}` : 'Start game'}</button>`
    : '<p class="lede">Waiting for the host to start.</p>'}
    <div class="row links"><button class="link" data-act="rules">How to play</button><button class="link" data-act="leave">Leave table</button></div>
  </div>`;
}

function statusText(g) {
  const who = nameOf(g.turn);
  if (state.pass) return `Pass to ${who}`;
  const mine = g.turn === g.seat;
  switch (g.phase) {
    case 'bidding': return mine ? (g.mayPass ? 'Your bid' : 'Everyone passed, so you must bid 4 or more') : `${who} is bidding`;
    case 'trump': return mine ? `You won the bid with ${bidName(g.contract.bid)}. Name trump` : `${who} is naming trump`;
    case 'playing':
      if (mine) {
        if (!g.trick.length) return 'Your lead';
        const led = suitOf(g.trick[0].card, g.trump);
        return g.hand.some((c) => suitOf(c, g.trump) === led)
          ? `Your turn: follow ${SUIT_NAME[led]}` : 'Your turn: play any card';
      }
      return g.sittingOut === g.seat ? `Sitting out while ${who} plays` : `Waiting for ${who}`;
    case 'trickDone': {
      const w = trickWinner(g.trick, g.trump).seat;
      return w === g.seat && !state.shared ? 'You take the trick' : `${nameOf(w)} takes the trick`;
    }
    default: return '';
  }
}

const minus = (n) => String(n).replace('-', '−');
const signed = (n) => (n > 0 ? `+${n}` : minus(n));
const sideName = (t, us) => (state.shared ? teamName(t) : t === us ? 'Us' : 'Them');

/** The scorepad in the corner. Tapping it opens the sheet with every hand. */
function padHTML(g, us) {
  const side = (t) => `<span class="side"><small>${esc(sideName(t, us))}</small><b>${minus(g.scores[t])}</b></span>`;
  return `<button class="pad" data-act="sheet" data-k="pad" aria-expanded="${sheetOpen}" aria-label="Scores: ${esc(sideName(us, us))} ${g.scores[us]}, ${esc(sideName(1 - us, us))} ${g.scores[1 - us]}. Show every hand">
    ${side(us)}${side(1 - us)}<small class="goal">playing to ${g.target}</small></button>`;
}

function sheetHTML(g, us) {
  const teams = [us, 1 - us];
  const rows = g.history.map((h) => `<tr><th scope="row">${esc(nameOf(h.seat))} ${h.bid === PFEFFER ? 'Pfeffer' : h.bid} ${h.trump === NO_TRUMP ? 'no trump' : suitHTML(h.trump)}
      <small>${h.made ? 'made it' : 'missed'}</small></th>
    ${teams.map((t) => `<td><small class="${h.points[t] < 0 ? 'down' : ''}">${signed(h.points[t])}</small><b>${minus(h.scores[t])}</b></td>`).join('')}</tr>`);
  // A game that began before the sheet existed has points from hands it never recorded.
  const first = g.history[0];
  const before = first ? first.scores.map((n, t) => n - first.points[t]) : g.scores;
  if (before.some((n) => n !== 0)) {
    rows.unshift(`<tr><th scope="row">Earlier hands</th>${teams.map((t) => `<td><b>${minus(before[t])}</b></td>`).join('')}</tr>`);
  }
  return `<section class="sheet" aria-label="Score sheet">
    <div class="lines"><table><thead><tr><th scope="col">Hand</th>${teams.map((t) => `<th scope="col">${esc(sideName(t, us))}</th>`).join('')}</tr></thead>
      <tbody>${rows.join('') || '<tr><td colspan="3">No hands finished yet.</td></tr>'}</tbody></table></div>
    <button class="btn wide" data-act="sheet" data-k="sheet">Close score sheet</button>
  </section>`;
}

function resultHTML(g) {
  const us = state.shared ? 0 : teamOf(g.seat);
  const { team, made, points } = g.result;
  const over = g.phase === 'gameOver';
  const title = state.shared ? (over ? `${teamName(g.winner)} win!` : `${nameOf(g.contract.seat)} ${made ? 'made' : 'missed'} it`)
    : over ? (g.winner === us ? 'You win!' : 'They win')
    : `${team === us ? 'You' : 'They'} ${made ? 'made' : 'missed'} it`;
  return `<div class="result panel">
    <h2>${esc(title)}</h2>
    <p>${esc(nameOf(g.contract.seat))} bid ${bidName(g.contract.bid)}${g.trump === NO_TRUMP ? ' with ' : ' in '}${suitHTML(g.trump)} and took ${g.tricks[team]}.</p>
    <table><thead><tr><td></td><th scope="col">Tricks</th><th scope="col">Hand</th><th scope="col">Total</th></tr></thead><tbody>
      ${[us, 1 - us].map((t) => `<tr><th scope="row">${esc(sideName(t, us))}</th><td>${g.tricks[t]}</td><td>${signed(points[t])}</td><td><b>${minus(g.scores[t])}</b></td></tr>`).join('')}
    </tbody></table>
    ${over ? '<button class="btn main wide" data-act="lobby" data-k="next">Back to table</button>'
    : '<button class="btn main wide" data-act="next" data-k="next">Next hand</button>'}
  </div>`;
}

function actionsHTML(g) {
  if (g.turn !== g.seat || !connected) return '';
  if (state.pass) {
    return `<button class="btn main wide show" data-act="show" data-v="${g.turn}" data-k="show">I'm ${esc(nameOf(g.turn))}. Show my cards</button>`;
  }
  if (g.phase === 'bidding') {
    const b = (v, label, ok) => `<button class="btn ${v === PFEFFER ? 'pf' : ''} ${v ? '' : 'pass'}" data-act="bid" data-v="${v}" data-k="b${v}" ${ok && !busy ? '' : 'disabled'}>${label}</button>`;
    return `<div class="bids">${[4, 5, 6].map((v) => b(v, v, v >= g.minBid)).join('')}
      ${b(0, 'Pass', g.mayPass)}${b(PFEFFER, 'Pfeffer', true)}</div>`;
  }
  if (g.phase === 'trump') {
    return `<div class="trumps">${[...SUITS, NO_TRUMP].map((s) => `<button class="btn ${s === NO_TRUMP ? '' : 'big'}" aria-label="${SUIT_NAME[s]}" data-act="trump" data-v="${s}" data-k="s${s}" ${busy ? 'disabled' : ''}>${s === NO_TRUMP ? 'No trump' : suitHTML(s)}</button>`).join('')}</div>`;
  }
  return '';
}

/** On a shared device, a way to look at your cards while other people play. */
function peekHTML(g) {
  if (!state.shared || state.pass || state.code === solo.CODE || g.turn === g.seat && !state.hidden) return '';
  if (!state.hidden) return '<button class="link" data-act="hide" data-k="peek">Hide cards</button>';
  return `<div class="row peek">${state.mine.map((i) => `<button class="btn" data-act="show" data-v="${i}" data-k="peek${i}">Show ${esc(nameOf(i))}'s cards</button>`).join('')}</div>`;
}

function table() {
  const g = state.game;
  const me = g.seat;
  const us = state.shared ? 0 : teamOf(me); // teams stay put while a shared device goes around
  const over = g.phase === 'handOver' || g.phase === 'gameOver';
  const place = (seat) => ['south', 'west', 'north', 'east'][(seat - me + 4) % 4];
  const winning = g.phase === 'trickDone' ? trickWinner(g.trick, g.trump).seat : null;
  const active = ['bidding', 'trump', 'playing'].includes(g.phase) ? g.turn : null;

  const player = (seat) => {
    const p = state.players[seat];
    const out = g.sittingOut === seat;
    const bid = g.phase === 'bidding' && g.bids[seat] !== null
      ? `<span class="said">${bidName(g.bids[seat])}</span>` : '';
    const note = out ? 'Sitting out' : p.away ? 'Away' : seat === partnerOf(me) ? 'Partner' : '';
    const backs = seat === me || out ? '' : `<span class="backs" role="img" aria-label="${g.counts[seat]} cards">${'<i></i>'.repeat(g.counts[seat])}</span>`;
    return `<div class="player ${place(seat)} ${active === seat ? 'turn' : ''} ${out || p.away ? 'dim' : ''}">
      ${backs}
      <div class="plate"><b>${esc(nameOf(seat))}</b>${seat === g.dealer ? '<span class="dealer" title="Dealer" role="img" aria-label="Dealer">D</span>' : ''}</div>
      ${bid || (note ? `<span class="note">${note}</span>` : '')}
    </div>`;
  };

  const by = g.contract ? `${esc(nameOf(g.contract.seat))} ${g.contract.bid === PFEFFER ? 'called' : 'bid'}` : '';
  const contract = !g.contract ? '' : `<div class="coaster">${g.trump
    ? `<span class="what ${g.trump === NO_TRUMP ? 'nt' : ''}">${g.trump === NO_TRUMP ? 'No trump' : suitHTML(g.trump)}</span><small>${by} ${bidName(g.contract.bid)}</small>`
    : `<span class="what ${g.contract.bid === PFEFFER ? 'nt' : ''}">${bidName(g.contract.bid)}</span><small>${by}</small>`}</div>`;

  const pile = (t) => `<div class="pile ${t === us ? 'left' : 'right'}">
    <span class="stack">${Array.from({ length: g.tricks[t] }, (_, i) => `<i class="${i >= shownPile[t] ? 'new' : ''}"></i>`).join('')}</span>
    <span class="count"><b>${g.tricks[t]}</b> ${g.tricks[t] === 1 ? 'trick' : 'tricks'}<small>${esc(sideName(t, us))}</small></span></div>`;

  const playing = g.phase === 'playing' && g.turn === me && connected && !busy;
  const choosy = playing && g.legal.length < g.hand.length; // some cards can't be played
  const hand = sortHand(g.hand, g.trump).map((c, i) => {
    const ok = playing && g.legal.includes(c);
    return cardHTML(c, {
      tag: 'button',
      cls: `${playing && !ok ? 'no' : ''} ${ok ? 'ok' : ''} ${ok && choosy ? 'up' : ''} ${shownHand !== g.handNo ? 'deal' : ''}`,
      attrs: `data-act="play" data-v="${c}" data-k="c${c}" style="--i:${i}" ${ok ? '' : 'disabled'}`,
    });
  }).join('');

  const html = `<div class="game">
    <div class="felt">
      ${padHTML(g, us)}${contract}${g.trump && !over ? pile(us) + pile(1 - us) : ''}
      ${[0, 1, 2, 3].filter((s) => s !== me).map(player).join('')}
      ${over ? resultHTML(g) : `<div class="trick">${g.trick.map((p) => `<div class="slot ${place(p.seat)} ${winning === p.seat ? 'win' : ''} ${shownTrick.includes(p.card) ? '' : 'new'}">${cardHTML(p.card)}</div>`).join('')}</div>`}
      ${sheetOpen ? sheetHTML(g, us) : ''}
    </div>
    <div class="mine ${active === me ? 'turn' : ''}">
      ${over ? '' : `<p class="status">${connected ? esc(statusText(g)) : 'Reconnecting…'}${g.dealer === me ? '<span class="dealer" title="Dealer" role="img" aria-label="Dealer">D</span>' : ''}</p>`}
      ${actionsHTML(g)}${over ? '' : peekHTML(g)}
      <div class="hand ${g.sittingOut === me ? 'dim' : ''}" style="--n:${g.hand.length}">${hand}</div>
    </div>
    <footer><button class="link" data-act="rules">Rules</button><button class="link" data-act="leave">Leave</button>
      ${state.code === solo.CODE ? '' : `<span><span>Room </span><b>${state.code}</b></span>`}</footer>
  </div>`;
  shownTrick = g.trick.map((p) => p.card);
  shownHand = g.handNo;
  shownPile = [...g.tricks];
  return html;
}

function render() {
  const focused = app.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  const scrolled = app.querySelector('.lines')?.scrollTop;
  app.innerHTML = !state ? (link ? '<p class="finding">Finding your seat…</p>' : home()) : state.game ? table() : lobby();
  if (focused) app.querySelector(`[data-k="${focused}"]`)?.focus({ preventScroll: true });
  const lines = app.querySelector('.lines');
  if (lines) lines.scrollTop = scrolled ?? lines.scrollHeight; // opens at the latest hand
  const status = state?.game ? statusText(state.game) : '';
  if ($('live').textContent !== status) $('live').textContent = status;
  document.title = myTurn() ? 'Your turn · Pfeffer' : 'Pfeffer';
}

/* ---------- input ---------- */

async function enter(type) {
  if (busy) return;
  form.name = form.name.trim();
  if (!form.name) { toast('Enter your name first.'); $('name').focus(); return; }
  if (type === 'join' && form.code.length !== 4) { toast('Enter the four-letter room code.'); $('code').focus(); return; }
  store.set('pfeffer.name', form.name);
  if (type === 'join' && resume(form.code)) return;
  busy = true;
  render();
  try {
    const { code, token } = await online[type](form.name, form.code);
    busy = false;
    sitDown(code, token);
  } catch (e) {
    busy = false;
    render();
    toast(e.server ? e.message : "Can't reach the online game. Check your connection, or play on this device.");
  }
}

/** Go back to a seat this browser already has. */
function resume(code) {
  const token = store.get(`pfeffer.${code}`);
  if (token) sitDown(code, token);
  return Boolean(token);
}

async function share() {
  const url = `${location.origin}/?room=${state.code}`;
  if (navigator.share) {
    try { await navigator.share({ title: 'Pfeffer', text: `Join my Pfeffer table, code ${state.code}`, url }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Invite link copied.'); }
  catch { toast(`Send your friends this link: ${url}`); }
}

let personSeat = 0;
// Settings don't wait for a reply, so tapping Start straight after one still works.
const set = (msg) => { if (connected) link.send(msg); };
const move = (msg) => { if (!busy && connected) { busy = true; link.send(msg); } };

const actions = {
  create: () => enter('create'),
  rules: () => $('rules').showModal(),
  share,
  soloResume: () => resume(solo.CODE),
  soloNew: () => sitDown(solo.CODE, solo.create(form.name)),
  leave: () => {
    if (state.code === solo.CODE) { goHome(); return; } // saved, to continue later
    if (state.game && state.game.phase !== 'gameOver' && !confirm(state.shared ? 'Leave this game? Bots will take over for everyone on this device.' : 'Leave this game? A bot will take your seat.')) return;
    store.del(`pfeffer.${state.code}`);
    link.send({ type: 'leave' }); // if this doesn't arrive, they'll show as away
    goHome();
  },
  person: (v) => {
    const p = state.players[v];
    const local = state.code === solo.CODE;
    personSeat = +v;
    $('person-h').textContent = p.bot ? (local ? 'Add a person' : 'Add someone on this device') : 'Change this person';
    $('person-name').value = p.bot || p.name === 'You' ? '' : p.name;
    $('person-save').textContent = p.bot ? 'Add' : 'Save';
    $('person-remove').textContent = local ? 'Use a bot instead' : 'Remove';
    $('person-remove').hidden = p.bot || !state.shared;
    $('person-move').innerHTML = p.bot && state.mine.length ? state.mine.map((i) =>
      `<button class="btn" value="move${i}">Move ${esc(state.players[i].name === 'You' ? 'me' : state.players[i].name)} here</button>`).join('') : '';
    $('person').showModal();
  },
  addHere: () => {
    const free = [partnerOf(state.seat), 0, 1, 2, 3].find((i) => state.players[i].bot);
    if (free !== undefined) actions.person(free);
  },
  sheet: () => { sheetOpen = !sheetOpen; render(); },
  show: (v) => hold(+v),
  hide: () => hold(null),
  sit: (v) => move({ type: 'sit', value: +v }),
  target: (v) => set({ type: 'target', value: +v }),
  pfeffer: (v) => set({ type: 'pfeffer', value: +v }),
  start: () => move({ type: 'start' }),
  bid: (v) => move({ type: 'bid', value: +v }),
  trump: (v) => move({ type: 'trump', value: v }),
  play: (v) => move({ type: 'play', value: v }),
  next: () => move({ type: 'next', value: state.game.handNo }),
  lobby: () => move({ type: 'lobby' }),
};

app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled) actions[b.dataset.act](b.dataset.v);
});
$('person').addEventListener('submit', (e) => {
  const how = e.submitter?.value;
  const name = $('person-name').value.trim();
  if (how?.startsWith('move')) move({ type: 'sit', value: personSeat, from: +how.slice(4) });
  else if (how === 'remove') move({ type: 'remove', value: personSeat });
  else if (how === 'save') {
    if (name) move({ type: 'person', value: personSeat, name: name.slice(0, 14) });
    else { e.preventDefault(); $('person-name').focus(); }
  }
});
app.addEventListener('submit', (e) => { e.preventDefault(); enter('join'); });
app.addEventListener('input', (e) => {
  if (e.target.id === 'code') e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '');
  if (e.target.id in form) form[e.target.id] = e.target.value;
});

render();
// Refreshing the page goes straight back to your seat.
if (new URLSearchParams(location.search).has('solo')) resume(solo.CODE);
else if (form.code.length === 4) resume(form.code);

// Keeps a copy of the site on this device, so it opens without a connection.
navigator.serviceWorker?.register('/sw.js').catch(() => {});
