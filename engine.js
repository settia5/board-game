var Engine = (function () {
  'use strict';
  var TOTAL = 64;
  var DEFAULT_SETTINGS = {
    words: [
      { name: '개구리', art: '🐸', color: '#2fbf71' },
      { name: '도넛', art: '🍩', color: '#ff7aa8' },
      { name: '오리', art: '🦆', color: '#ffc21a' },
      { name: '딸기', art: '🍓', color: '#ff4d4d' },
      { name: '풍선', art: '🎈', color: '#3d8bff' }
    ],
    actions: [
      { name: '곰', art: '🐻', gesture: '가슴을 쿵쿵 두드려요', color: '#8a5a3c' },
      { name: '비버', art: '🦫', gesture: '테이블을 톡톡 두드려요', color: '#6b4ce6' },
      { name: '유니콘', art: '🦄', gesture: '머리 위에 뿔을 만들어요', color: '#e04fd0' }
    ],
    nextAfterSlap: 'loser',     // 'loser' 패자가 다음 카드를 냄 (기본) | 'next' 공개한 사람의 다음 차례
    wordAfterSlap: 'continue',  // 'continue' 이어서 | 'reset' 첫 단어부터
    emptyTurn: 'skip',          // 'skip' 0장 플레이어 건너뜀 | 'say' 단어만 외치고 넘김
    winRule: 'nextSlap',        // 'nextSlap' 소진 후 다음 판정에서 패자가 아니면 승리 | 'immediate' 소진 즉시
    ownLastCardCounts: true,    // 자신의 마지막 카드로 생긴 판정도 '다음 판정'으로 인정
    penaltyMode: 'center',      // 'center' 중앙 더미 전체 | 'fixed' 중앙에서 N장
    penaltyCount: 2,
    pileInsert: 'bottom',       // 'bottom' 받은 카드를 아래에 | 'shuffle' 섞어서 넣기
    sound: true
  };
  var MAX_UNDO = 60;

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function defaults() { return clone(DEFAULT_SETTINGS); }
  function rand(rng, n) { return Math.floor((rng || Math.random)() * n); }
  function shuffle(a, rng) {
    for (var i = a.length - 1; i > 0; i--) { var j = rand(rng, i + 1); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  // 64장 카탈로그: 0-54 단어 카드(5종 x 11), 55-63 특수 카드(3종 x 3)
  function catalog() {
    var cards = [];
    for (var w = 0; w < 5; w++) for (var k = 0; k < 11; k++) cards.push({ id: cards.length, kind: 'word', key: w });
    for (var a = 0; a < 3; a++) for (var m = 0; m < 3; m++) cards.push({ id: cards.length, kind: 'action', key: a });
    return cards;
  }

  function newGame(names, settings, rng) {
    var n = names.length;
    if (n < 2 || n > 8) throw new Error('플레이어는 2~8명이어야 합니다');
    var s = Object.assign(defaults(), clone(settings || {}));
    var cards = catalog();
    var deck = shuffle(cards.map(function (c) { return c.id; }), rng);
    var base = Math.floor(TOTAL / n), rem = TOTAL % n;
    var extra = shuffle(names.map(function (_, i) { return i; }), rng).slice(0, rem);
    var players = names.map(function (nm, i) {
      return { name: nm, pile: [], initial: base + (extra.indexOf(i) >= 0 ? 1 : 0), emptiedAt: null, received: 0, penalties: 0 };
    });
    var p = 0;
    players.forEach(function (pl) { pl.pile = deck.slice(p, p + pl.initial); p += pl.initial; });
    var st = {
      v: 1, phase: 'play', settings: s, cards: cards, deck: deck.slice(),
      players: players, center: [], revealed: null, said: null,
      cur: 0, wordIdx: 0, seq: 0, pending: null, stuck: false,
      transfers: [], log: [], winner: null, startedAt: Date.now(), endedAt: null
    };
    addLog(st, '게임 시작 · ' + n + '명 · ' + players.map(function (x) { return x.name + ' ' + x.initial + '장'; }).join(', '));
    check(st);
    return st;
  }

  function addLog(st, text) { st.log.push({ t: Date.now(), seq: st.seq, text: text }); }
  function wordName(st, i) { return st.settings.words[i].name; }
  function cardLabel(st, id) {
    var c = st.cards[id];
    return c.kind === 'word' ? st.settings.words[c.key].name : st.settings.actions[c.key].name;
  }
  function hasCards(st, i) { return st.players[i].pile.length > 0; }
  function anyCards(st) { return st.players.some(function (p) { return p.pile.length > 0; }); }

  // from 다음 순서(시계 방향)로 진행할 플레이어 찾기
  function nextTurn(st, from, includeSelf) {
    var n = st.players.length;
    for (var k = includeSelf ? 0 : 1; k <= n; k++) {
      var i = (from + k) % n;
      if (st.settings.emptyTurn === 'say' || hasCards(st, i)) return i;
    }
    return from;
  }

  // 현재 플레이어가 할 수 있는 동작
  function turnAction(st) {
    if (st.phase !== 'play' || st.pending) return 'none';
    if (st.stuck) return 'collect';
    if (hasCards(st, st.cur)) return 'reveal';
    if (st.settings.emptyTurn === 'say' && anyCards(st)) return 'pass';
    return 'none';
  }

  function reveal(st) {
    if (turnAction(st) !== 'reveal') throw new Error('지금은 카드를 공개할 수 없습니다');
    var pl = st.players[st.cur];
    var id = pl.pile.shift();
    st.seq++;
    st.center.push(id);
    st.revealed = id;
    var said = st.wordIdx;
    st.said = said;
    var c = st.cards[id];
    var who = st.cur;
    st.wordIdx = (st.wordIdx + 1) % 5;
    var emptied = pl.pile.length === 0;
    if (emptied && pl.emptiedAt === null) pl.emptiedAt = st.seq;
    var type = c.kind === 'action' ? 'action' : (c.key === said ? 'match' : null);
    addLog(st, pl.name + ': "' + wordName(st, said) + '" → ' + cardLabel(st, id) + (type === 'match' ? ' (일치!)' : type === 'action' ? ' (특수 카드!)' : '') + (emptied ? ' · 마지막 카드' : ''));
    var nxt = nextTurn(st, who, false);
    if (type) {
      st.pending = { type: type, cardId: id, said: said, seq: st.seq, by: who, nextCur: nxt };
    } else {
      st.cur = nxt;
      if (st.settings.winRule === 'immediate' && emptied) finish(st, who, '카드 소진');
      else if (!anyCards(st)) { st.stuck = true; addLog(st, '모든 플레이어의 카드가 소진됨 · 중앙 더미를 가져갈 사람을 정하세요'); }
    }
    check(st);
    return st;
  }

  function passTurn(st) {
    if (turnAction(st) !== 'pass') throw new Error('넘길 수 없습니다');
    st.seq++;
    addLog(st, st.players[st.cur].name + ': "' + wordName(st, st.wordIdx) + '" (카드 없음, 단어만)');
    st.said = st.wordIdx; st.revealed = null;
    st.wordIdx = (st.wordIdx + 1) % 5;
    st.cur = nextTurn(st, st.cur, false);
    check(st);
    return st;
  }

  function giveCards(st, to, ids, kind, reason) {
    var pl = st.players[to];
    ids.forEach(function (id) {
      var at = st.center.indexOf(id);
      if (at < 0) throw new Error('중앙 더미에 없는 카드');
      st.center.splice(at, 1);
    });
    if (st.settings.pileInsert === 'shuffle') { pl.pile = pl.pile.concat(ids); shuffle(pl.pile); }
    else pl.pile = pl.pile.concat(ids);
    if (ids.length) pl.emptiedAt = null;
    pl.received += ids.length;
    if (kind === 'penalty') pl.penalties++;
    st.transfers.push({ n: st.transfers.length + 1, seq: st.seq, to: to, count: ids.length, kind: kind, reason: reason, cardIds: ids.slice(), t: Date.now() });
    st.revealed = st.center.length ? st.center[st.center.length - 1] : null;
  }

  // 일치/특수 카드 상황의 패자에게 중앙 더미 전체 지급
  function resolveSlap(st, loser) {
    var pd = st.pending;
    if (!pd) throw new Error('판정할 상황이 없습니다');
    if (!(loser >= 0 && loser < st.players.length)) throw new Error('잘못된 플레이어');
    var ids = st.center.slice();
    giveCards(st, loser, ids, 'slap', pd.type === 'match' ? '일치: ' + wordName(st, pd.said) : '특수: ' + st.settings.actions[st.cards[pd.cardId].key].name);
    addLog(st, st.players[loser].name + ' 패배 → 중앙 ' + ids.length + '장 획득 (보유 ' + st.players[loser].pile.length + '장)');
    st.pending = null;
    st.said = null;
    if (st.settings.wordAfterSlap === 'reset') st.wordIdx = 0;
    // 승리 확인: 카드를 모두 낸 뒤 이번 판정에서 패자가 아닌 사람
    var best = -1;
    st.players.forEach(function (p, i) {
      if (i === loser || p.pile.length || p.emptiedAt === null) return;
      var ok = p.emptiedAt < pd.seq || (p.emptiedAt === pd.seq && (st.settings.ownLastCardCounts || st.settings.winRule === 'immediate'));
      if (ok && (best < 0 || p.emptiedAt < st.players[best].emptiedAt)) best = i;
    });
    if (best >= 0) { finish(st, best, '카드 소진 후 판정 통과'); check(st); return st; }
    st.cur = st.settings.nextAfterSlap === 'loser' ? loser : nextTurn(st, pd.nextCur, true);
    check(st);
    return st;
  }

  // 모두 카드가 없을 때 중앙 더미를 가져갈 사람
  function collect(st, to) {
    if (!st.stuck) throw new Error('지금은 사용할 수 없습니다');
    var ids = st.center.slice();
    giveCards(st, to, ids, 'collect', '모두 소진');
    addLog(st, st.players[to].name + ' 중앙 ' + ids.length + '장 가져감 (모두 소진)');
    st.stuck = false; st.said = null;
    st.cur = to;
    check(st);
    return st;
  }

  function penaltyIds(st) {
    if (st.settings.penaltyMode === 'fixed') {
      var n = Math.max(0, Math.min(st.center.length, st.settings.penaltyCount | 0));
      return st.center.slice(0, n); // 중앙 더미 맨 아래(먼저 깔린) 카드부터
    }
    return st.center.slice();
  }

  function penalty(st, who, reason) {
    if (st.phase !== 'play') throw new Error('게임 중이 아닙니다');
    if (st.pending) throw new Error('판정 중에는 패자 선택을 이용하세요');
    if (!(who >= 0 && who < st.players.length)) throw new Error('잘못된 플레이어');
    var ids = penaltyIds(st);
    giveCards(st, who, ids, 'penalty', reason || '실수');
    addLog(st, '벌칙: ' + st.players[who].name + ' (' + (reason || '실수') + ') → ' + ids.length + '장' + (ids.length ? '' : ' (중앙 더미 없음, 기록만)'));
    if (st.stuck && anyCards(st)) { st.stuck = false; st.cur = who; }
    else if (!hasCards(st, st.cur) && st.settings.emptyTurn !== 'say') st.cur = nextTurn(st, st.cur, true);
    check(st);
    return st;
  }

  // 플레이어 더미 섞기 (who < 0 이면 모두)
  function shufflePiles(st, who, rng) {
    if (st.phase !== 'play') throw new Error('게임 중이 아닙니다');
    var targets = who < 0 ? st.players.map(function (_, i) { return i; }) : [who];
    targets.forEach(function (i) {
      if (!st.players[i]) throw new Error('잘못된 플레이어');
      shuffle(st.players[i].pile, rng);
    });
    addLog(st, '카드 섞기: ' + (who < 0 ? '모든 플레이어' : st.players[who].name));
    check(st);
    return st;
  }

  function finish(st, winner, why) {
    st.phase = 'over'; st.winner = winner; st.endedAt = Date.now(); st.endReason = why;
    addLog(st, '🏆 ' + st.players[winner].name + ' 승리! (' + why + ')');
  }

  function endEarly(st) {
    if (st.phase !== 'play') return st;
    var min = Infinity, w = 0;
    st.players.forEach(function (p, i) { if (p.pile.length < min) { min = p.pile.length; w = i; } });
    finish(st, w, '게임 중단 · 가장 적은 카드');
    check(st);
    return st;
  }

  // 정합성 검사: 실패하면 예외
  function check(st) {
    var seen = new Array(TOTAL).fill(0), errs = [];
    function mark(id, where) {
      if (!(Number.isInteger(id) && id >= 0 && id < TOTAL)) errs.push('잘못된 카드 id ' + id + ' @' + where);
      else if (seen[id]++) errs.push('중복 카드 ' + id + ' @' + where);
    }
    st.players.forEach(function (p, i) { p.pile.forEach(function (id) { mark(id, 'p' + i); }); });
    st.center.forEach(function (id) { mark(id, 'center'); });
    var total = st.players.reduce(function (a, p) { return a + p.pile.length; }, 0) + st.center.length;
    if (total !== TOTAL) errs.push('총 카드 수 ' + total);
    seen.forEach(function (c, id) { if (c !== 1) errs.push('카드 ' + id + ' 위치 ' + c + '곳'); });
    if (st.cards.length !== TOTAL) errs.push('카탈로그 ' + st.cards.length);
    var want = st.center.length ? st.center[st.center.length - 1] : null;
    if (st.revealed !== want && !(st.revealed === null && st.said !== null)) errs.push('공개 카드 불일치');
    if (st.pending && st.center.indexOf(st.pending.cardId) < 0) errs.push('판정 카드가 중앙에 없음');
    if (errs.length) { var e = new Error('정합성 오류: ' + errs.slice(0, 5).join('; ')); e.integrity = errs; throw e; }
    return true;
  }

  // 모든 카드의 위치표
  function locations(st) {
    var loc = new Array(TOTAL);
    st.players.forEach(function (p, i) { p.pile.forEach(function (id) { loc[id] = { where: 'player', player: i }; }); });
    st.center.forEach(function (id) { loc[id] = { where: 'center' }; });
    return st.cards.map(function (c) { return { id: c.id, label: cardLabel(st, c.id), kind: c.kind, loc: loc[c.id] }; });
  }

  // 실행 취소를 지원하는 래퍼
  function Game(state, history) {
    this.state = state || null;
    this.history = history || [];
  }
  Game.prototype.act = function (fn) {
    var before = JSON.stringify(this.state);
    var next = JSON.parse(before);
    fn(next); // 예외 시 상태 변경 없음
    this.history.push(before);
    if (this.history.length > MAX_UNDO) this.history.shift();
    this.state = next;
    return next;
  };
  Game.prototype.canUndo = function () { return this.history.length > 0; };
  Game.prototype.undo = function () {
    if (!this.history.length) return false;
    var prev = JSON.parse(this.history.pop());
    check(prev);
    this.state = prev;
    return true;
  };

  return {
    TOTAL: TOTAL, defaults: defaults, catalog: catalog, newGame: newGame, reveal: reveal, passTurn: passTurn,
    resolveSlap: resolveSlap, collect: collect, penalty: penalty, shufflePiles: shufflePiles, penaltyIds: penaltyIds, endEarly: endEarly,
    check: check, locations: locations, turnAction: turnAction, cardLabel: cardLabel, Game: Game, clone: clone
  };
})();
if (typeof module !== 'undefined') module.exports = Engine;
