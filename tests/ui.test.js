const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await pg.goto('file://' + require('path').join(__dirname, '..', 'index.html'));
  await pg.screenshot({ path: require('path').join(__dirname, 'shots/') + '1home.png' });
  await pg.click('#b-start'); await pg.click('#count button:text("3")');
  await pg.fill('#nm0', '민지'); await pg.screenshot({ path: require('path').join(__dirname, 'shots/') + '2setup.png' });
  await pg.click('#b-go');
  let sawMatch = false, sawAction = false, reloaded = false, pen = false, undone = false;
  for (let i = 0; i < 3000; i++) {
    if (await pg.isVisible('#sc-result')) break;
    if (await pg.isVisible('#sh-confirm.on')) { await pg.click('#cf-yes'); continue; }
    const txt = await pg.textContent('#b-main');
    if (txt === '패자 선택' || txt.includes('가져갈')) {
      const badge = await pg.textContent('#stage');
      if (!sawMatch && badge.includes('일치')) { sawMatch = true; await pg.screenshot({ path: require('path').join(__dirname, 'shots/') + '3match.png' }); }
      if (!sawAction && txt === '패자 선택' && !badge.includes('일치')) { sawAction = true; await pg.screenshot({ path: require('path').join(__dirname, 'shots/') + '4action.png' }); }
      await pg.click('#b-main');
      const n = await pg.$$eval('#lose-pick button', x => x.length);
      await pg.click(`#lose-pick button >> nth=${i % n}`);
      if (!undone) await pg.screenshot({ path: require('path').join(__dirname, 'shots/') + '5lose.png' });
      await pg.click('#lose-ok');
      if (!undone) { undone = true; await pg.click('#b-undo'); continue; }
    } else if (await pg.isDisabled('#b-main')) { await pg.waitForTimeout(1000); continue; } else await pg.click('#b-main');
    if (i === 40 && !pen) { pen = true; await pg.click('#b-pen'); await pg.click('#pen-pick button >> nth=1'); await pg.screenshot({ path: require('path').join(__dirname, 'shots/') + '6pen.png' }); await pg.click('#pen-ok'); }
    if (i === 15) await pg.screenshot({ path: require('path').join(__dirname, 'shots/') + '3play.png' });
    if (i === 60 && !reloaded) {
      reloaded = true; const before = await pg.textContent('#players');
      await pg.reload(); await pg.click('#b-resume');
      const after = await pg.textContent('#players'); if (before !== after) errs.push('resume mismatch ' + before + ' / ' + after);
    }
    // 정합성: 화면 표시 수 합계
    const sum = await pg.evaluate(() => { const s = JSON.parse(localStorage.getItem('slap-parade.game.v1')).s; return s.players.reduce((a, p) => a + p.pile.length, 0) + s.center.length; });
    if (sum !== 64) { errs.push('sum ' + sum); break; }
  }
  await pg.waitForTimeout(900);
  await pg.screenshot({ path: require('path').join(__dirname, 'shots/') + '7result.png', fullPage: true });
  console.log('result visible', await pg.isVisible('#sc-result'), 'winner', await pg.textContent('#r-win'), { sawMatch, sawAction, reloaded, pen, undone });
  console.log('errors', errs);
  await b.close();
})();
