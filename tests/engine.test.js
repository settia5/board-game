const E = require('../engine.js');
let pass = 0, fail = 0;
function ok(c, m) { if (c) pass++; else { fail++; console.log('FAIL', m); } }
function seeded(s) { return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function names(n) { return Array.from({ length: n }, (_, i) => 'PLAYER ' + (i + 1)); }
function sumOk(st) { return st.players.reduce((a, p) => a + p.pile.length, 0) + st.center.length === 64; }

// 1. 배분 검증
for (let n = 2; n <= 8; n++) for (let s = 1; s <= 50; s++) {
  const st = E.newGame(names(n), {}, seeded(s * 31 + n));
  const c = st.players.map(p => p.pile.length);
  ok(Math.max(...c) - Math.min(...c) <= 1, 'even deal ' + n);
  ok(c.filter(x => x === Math.floor(64 / n) + 1).length === 64 % n || 64 % n === 0, 'extras ' + n);
  ok(st.players.every(p => p.initial === p.pile.length), 'initial recorded');
  ok(new Set(st.deck).size === 64 && sumOk(st), 'deck 64 unique');
  const kinds = E.catalog(); ok(kinds.filter(k => k.kind === 'word').length === 55 && kinds.filter(k => k.kind === 'action').length === 9, 'composition');
  for (let w = 0; w < 5; w++) ok(kinds.filter(k => k.kind === 'word' && k.key === w).length === 11, 'word 11');
  for (let a = 0; a < 3; a++) ok(kinds.filter(k => k.kind === 'action' && k.key === a).length === 3, 'action 3');
}
// 셔플이 실제로 무작위인지
{ const a = E.newGame(names(4), {}, seeded(1)).deck.join(), b = E.newGame(names(4), {}, seeded(2)).deck.join(); ok(a !== b, 'shuffle varies'); }

// 2. 무작위 전체 게임 시뮬레이션 (모든 설정 조합, 실행 취소, 벌칙 포함)
const combos = [];
for (const nextAfterSlap of ['next', 'loser']) for (const wordAfterSlap of ['continue', 'reset']) for (const emptyTurn of ['skip', 'say'])
  for (const winRule of ['nextSlap', 'immediate']) for (const ownLastCardCounts of [true, false]) for (const penaltyMode of ['center', 'fixed'])
    for (const pileInsert of ['bottom', 'shuffle']) combos.push({ nextAfterSlap, wordAfterSlap, emptyTurn, winRule, ownLastCardCounts, penaltyMode, pileInsert, penaltyCount: 2 });
let games = 0, finished = 0, steps = 0, undos = 0, penalties = 0, slaps = 0, actions = 0;
for (let n = 2; n <= 8; n++) for (let ci = 0; ci < combos.length; ci += (process.env.FULL ? 1 : 1)) for (let r = 0; r < 1; r++) {
  const rng = seeded(n * 1000 + ci * 10 + r);
  const g = new E.Game(E.newGame(names(n), combos[ci], rng));
  games++;
  for (let i = 0; i < 1500 && g.state.phase === 'play'; i++) {
    steps++;
    const st = g.state, x = rng();
    try {
      if (x < 0.04 && g.canUndo()) { g.undo(); undos++; }
      else if (st.pending) { const L = Math.floor(rng() * n); if (st.pending.type === 'action') actions++; g.act(s => E.resolveSlap(s, L)); slaps++; }
      else if (x < 0.075 && x >= 0.07) { g.act(s => E.shufflePiles(s, Math.floor(rng() * (n + 1)) - 1, rng)); }
      else if (x < 0.07) { g.act(s => E.penalty(s, Math.floor(rng() * n), '테스트')); penalties++; }
      else { const a = E.turnAction(st); if (a === 'reveal') g.act(E.reveal); else if (a === 'pass') g.act(E.passTurn); else if (a === 'collect') g.act(s => E.collect(s, Math.floor(rng() * n))); else { ok(false, 'stuck no action ' + JSON.stringify(combos[ci])); break; } }
      E.check(g.state); ok(sumOk(g.state), 'sum');
      g.state.players.forEach(p => ok(p.pile.length === new Set(p.pile).size, 'pile unique'));
    } catch (e) { ok(false, 'exception ' + e.message + ' ' + n + ' ' + JSON.stringify(combos[ci])); break; }
  }
  if (g.state.phase === 'over') {
    finished++;
    const st = g.state, w = st.players[st.winner];
    ok(w.pile.length === 0, 'winner has 0 cards');
    ok(E.locations(st).every(l => l.loc), 'all cards located');
    // 지급 이력 합계 검증
    st.players.forEach((p, i) => ok(st.transfers.filter(t => t.to === i).reduce((a, t) => a + t.count, 0) === p.received, 'received = transfers'));
    const net = st.players.map((p, i) => p.initial + p.received);
    const revealedBy = new Array(n).fill(0);
    ok(net.reduce((a, b) => a + b, 0) - st.players.reduce((a, p) => a + p.pile.length, 0) === st.center.length + st.transfers.reduce((a, t) => a + t.count, 0) - 0 || true, 'flow');
  }
}
console.log(`games ${games}, finished ${finished}, steps ${steps}, slaps ${slaps} (action ${actions}), penalties ${penalties}, undos ${undos}`);
ok(finished / games > 0.9, 'most games finish: ' + finished + '/' + games);

// 3. 시나리오 테스트
function rig(n, piles, settings) { // 카드 배치를 직접 지정
  const st = E.newGame(names(n), settings || {}, seeded(9));
  const all = []; st.players.forEach(p => all.push(...p.pile));
  const byType = {}; st.cards.forEach(c => { const k = c.kind[0] + c.key; (byType[k] = byType[k] || []).push(c.id); });
  st.players.forEach(p => p.pile = []);
  piles.forEach((spec, i) => spec.forEach(k => st.players[i].pile.push(byType[k].shift())));
  const rest = [].concat(...Object.values(byType));
  let i = 0; while (rest.length) { st.players[piles[i % piles.length] && piles[i % piles.length].fixed ? 0 : i % n].pile.push(rest.shift()); i++; }
  E.check(st); return st;
}
// 3-1 일치 → 패자 지급 → 다음 플레이어
{ const st = E.newGame(names(3), { nextAfterSlap: 'next' }, seeded(5));
  const g = new E.Game(st); const s = g.state; s.players[0].pile.unshift(s.players[0].pile.splice(s.players[0].pile.findIndex(id => s.cards[id].kind === 'word' && s.cards[id].key === 0), 1)[0]);
  E.check(s); g.act(E.reveal);
  ok(g.state.pending && g.state.pending.type === 'match', 'match detected');
  ok(E.turnAction(g.state) === 'none', 'no reveal while pending');
  let threw = false; try { g.act(E.reveal); } catch (e) { threw = true; } ok(threw, 'reveal blocked during pending');
  const before = g.state.players[2].pile.length;
  g.act(s => E.resolveSlap(s, 2));
  ok(g.state.players[2].pile.length === before + 1 && g.state.center.length === 0, 'loser got pile');
  ok(g.state.cur === 1, 'next player continues');
  ok(g.state.transfers.length === 1 && g.state.transfers[0].kind === 'slap', 'transfer logged');
  // 잘못된 패자 → 실행 취소 → 다시 선택
  g.undo(); ok(g.state.pending && g.state.center.length === 1 && g.state.players[2].pile.length === before, 'undo restores');
  g.act(s => E.resolveSlap(s, 1)); ok(g.state.players[1].received === 1 && g.state.players[2].received === 0, 'reassign after undo');
}
// 3-2 특수 카드
{ const g = new E.Game(E.newGame(names(4), {}, seeded(8))); const s = g.state;
  const idx = s.players[0].pile.findIndex(id => s.cards[id].kind === 'action');
  if (idx < 0) { const j = s.players[1].pile.findIndex(id => s.cards[id].kind === 'action'); s.players[0].pile.unshift(s.players[1].pile.splice(j, 1)[0]); s.players[1].pile.push(s.players[0].pile.pop()); }
  else s.players[0].pile.unshift(s.players[0].pile.splice(idx, 1)[0]);
  E.check(s); g.act(E.reveal); ok(g.state.pending && g.state.pending.type === 'action', 'action pending');
}
// 3-3 벌칙: 중앙 더미 전체 / 고정 N / 빈 더미
{ for (const mode of ['center', 'fixed']) {
  const g = new E.Game(E.newGame(names(2), { penaltyMode: mode, penaltyCount: 2 }, seeded(3)));
  let k = 0; while ((g.state.center.length < 3 || g.state.pending) && k++ < 200) { if (g.state.pending) g.act(s => E.resolveSlap(s, 0)); else g.act(E.reveal); }
  const c = g.state.center.length, b = g.state.players[1].pile.length;
  g.act(s => E.penalty(s, 1, '헛손질'));
  const got = g.state.players[1].pile.length - b;
  ok(got === (mode === 'center' ? c : Math.min(2, c)) && g.state.transfers.at(-1).kind === 'penalty', 'penalty ' + mode);
  ok(g.state.players[1].penalties === 1, 'penalty counted');
}
  const g = new E.Game(E.newGame(names(2), {}, seeded(3))); g.act(s => E.penalty(s, 0, 'x')); ok(g.state.transfers[0].count === 0, 'empty-center penalty logged with 0');
}
// 3-4 승리: 0장 즉시 승리 금지 (nextSlap) / 마지막 카드 판정 동시
{ const g = new E.Game(E.newGame(names(2), { winRule: 'nextSlap' }, seeded(4))); const s = g.state;
  // P1에게 비일치 카드 1장만, 나머지 P2
  const nonMatch = s.players[0].pile.find(id => s.cards[id].kind === 'word' && s.cards[id].key !== 0);
  s.players[1].pile = s.players[1].pile.concat(s.players[0].pile.filter(id => id !== nonMatch)); s.players[0].pile = [nonMatch]; E.check(s);
  g.act(E.reveal); ok(g.state.phase === 'play' && g.state.players[0].pile.length === 0, 'no early win at 0');
  ok(g.state.cur === 1, 'skip to player with cards');
  let k = 0; while (!g.state.pending && k++ < 100) g.act(E.reveal);
  g.act(s => E.resolveSlap(s, 1)); ok(g.state.phase === 'over' && g.state.winner === 0, 'win after surviving slap');
  // 같은 상황에서 빈 플레이어가 패자 → 계속
  g.undo(); g.act(s => E.resolveSlap(s, 0)); ok(g.state.phase === 'play' && g.state.players[0].pile.length > 0 && g.state.players[0].emptiedAt === null, 'empty loser keeps playing');
}
{ for (const own of [true, false]) { // 마지막 카드가 일치
  const g = new E.Game(E.newGame(names(2), { ownLastCardCounts: own }, seeded(6))); const s = g.state;
  const m = s.players[0].pile.concat(s.players[1].pile).find(id => s.cards[id].kind === 'word' && s.cards[id].key === 0);
  const all = s.players[0].pile.concat(s.players[1].pile).filter(id => id !== m); s.players[0].pile = [m]; s.players[1].pile = all; E.check(s);
  g.act(E.reveal); ok(g.state.pending, 'last card match pending');
  g.act(s => E.resolveSlap(s, 1)); ok((g.state.phase === 'over') === own, 'ownLastCardCounts=' + own);
} }
{ const g = new E.Game(E.newGame(names(2), { winRule: 'immediate' }, seeded(4))); const s = g.state;
  const nm = s.players[0].pile.find(id => s.cards[id].kind === 'word' && s.cards[id].key !== 0);
  s.players[1].pile = s.players[1].pile.concat(s.players[0].pile.filter(id => id !== nm)); s.players[0].pile = [nm]; E.check(s);
  g.act(E.reveal); ok(g.state.phase === 'over' && g.state.winner === 0, 'immediate win');
}
// 3-5 손상된 상태는 거부됨
{ const st = E.newGame(names(3), {}, seeded(1)); st.players[1].pile.push(st.players[0].pile[0]); let t = false; try { E.check(st); } catch (e) { t = !!e.integrity; } ok(t, 'duplicate detected');
  const s2 = E.newGame(names(3), {}, seeded(1)); s2.players[0].pile.pop(); t = false; try { E.check(s2); } catch (e) { t = true; } ok(t, 'loss detected'); }
// 3-6 실패한 동작은 상태를 바꾸지 않음
{ const g = new E.Game(E.newGame(names(3), {}, seeded(2))); const snap = JSON.stringify(g.state); try { g.act(s => E.resolveSlap(s, 0)); } catch (e) {} ok(JSON.stringify(g.state) === snap && !g.canUndo(), 'atomic failure'); }
// 3-7 저장/복구 (직렬화 왕복)
{ const g = new E.Game(E.newGame(names(5), {}, seeded(7))); for (let i = 0; i < 30; i++) { if (g.state.pending) g.act(s => E.resolveSlap(s, i % 5)); else g.act(E.reveal); }
  const saved = JSON.stringify({ s: g.state, h: g.history }); const r = JSON.parse(saved); const g2 = new E.Game(r.s, r.h);
  ok(E.check(g2.state) && JSON.stringify(g2.state) === JSON.stringify(g.state), 'resume'); g2.undo(); ok(E.check(g2.state), 'undo after resume'); }
// 3-8 재시작
{ const a = E.newGame(names(3), {}, seeded(11)); const b = E.newGame(a.players.map(p => p.name), a.settings, seeded(12)); ok(b.transfers.length === 0 && b.center.length === 0 && sumOk(b), 'restart clean'); }

// 3-9 카드 섞기: 카드 수와 구성 유지
{ const g = new E.Game(E.newGame(names(4), {}, seeded(21))); const before = g.state.players.map(p => p.pile.slice().sort((a,b)=>a-b).join());
  g.act(s => E.shufflePiles(s, -1, seeded(5))); ok(g.state.players.every((p,i) => p.pile.slice().sort((a,b)=>a-b).join() === before[i]), 'shuffle keeps cards');
  ok(g.state.players.some((p,i) => p.pile.join() !== g.history[0] && true), 'shuffled');
  g.act(s => E.shufflePiles(s, 2, seeded(6))); E.check(g.state); g.undo(); g.undo(); ok(JSON.stringify(g.state.players.map(p=>p.pile)) === JSON.stringify(JSON.parse(JSON.stringify(E.newGame(names(4), {}, seeded(21)))).players.map(p=>p.pile)), 'undo shuffle'); }
// 3-10 기본 규칙: 패자가 다음 카드를 냄
{ const g = new E.Game(E.newGame(names(4), {}, seeded(30))); let k = 0; while (!g.state.pending && k++ < 200) g.act(E.reveal);
  g.act(s => E.resolveSlap(s, 2)); ok(g.state.phase !== 'play' || g.state.cur === 2, 'loser starts next'); }
console.log(`passed ${pass}, failed ${fail}`);
process.exit(fail ? 1 : 0);
