// Massage Note iOS 设计稿：示例数据与界面渲染。所有合计由明细计算，店名与人名均为虚构示例。
(() => {
  const RATE = 0.6;
  const D = {
    store: 'Willow Massage', date: '12月18日 周五',
    giftSales: [{ no: '1042', face: 100, card: 100, cash: 0, at: '2:40 PM' }],
    walkIns: [{ at: '3:15 PM', people: 2, source: 'Walk-in' }],
    emps: [
      { name: 'Mei Lin', state: 'busy', stateText: '上工中 · 预计 6:00 PM', recs: [
        { name: 'Combo', min: 90, t: '12:05–1:35 PM', fee: 110, pay: { card: 110 }, tip: { card: 25 }, tag: '老客' },
        { name: '大身体', min: 90, t: '1:50–3:20 PM', fee: 120, pay: { card: 120 }, tip: { cash: 20 }, tag: '新客' },
        { name: '足疗', min: 60, t: '3:40–4:40 PM', fee: 50, pay: { cash: 50 }, tip: { cash: 10 } },
        { name: '大身体', min: 60, t: '5:00–6:00 PM', fee: 80, pending: true, tag: '老客' },
      ] },
      { name: 'Anna Chen', state: 'idle', stateText: '空闲', recs: [
        { name: '大身体', min: 60, t: '11:30 AM–12:30 PM', fee: 80, pay: { card: 80 }, tip: { card: 15 }, tag: '老客' },
        { name: 'Combo', min: 90, t: '1:00–2:30 PM', fee: 110, pay: { gift: 110 }, tip: { cash: 20 }, tag: '新客' },
        { name: '大身体', min: 90, t: '3:00–4:30 PM', fee: 120, off: 10, pay: { card: 110 }, tip: { card: 22 }, hl: true, tag: '老客' },
      ] },
      { name: 'Grace Wu', state: 'idle', stateText: '空闲', recs: [
        { name: '足疗', min: 60, t: '12:15–1:15 PM', fee: 50, pay: { cash: 50 }, tip: { cash: 8 } },
        { ph: true, t: '2:00 PM' },
        { name: '大身体', min: 60, t: '4:10–5:10 PM', fee: 80, pay: { card: 80 }, tip: { card: 16 }, tag: '新客' },
      ] },
    ],
  };
  const sum = (o = {}) => Object.values(o).reduce((a, b) => a + b, 0);
  const real = (e) => e.recs.filter((r) => !r.ph);
  const tot = (e) => { const fee = real(e).reduce((a, r) => a + r.fee, 0), tips = real(e).reduce((a, r) => a + sum(r.tip), 0); return { fee, tips, income: fee * RATE + tips, n: real(e).length }; };
  const all = D.emps.flatMap(real);
  const S = {
    n: all.length, pending: all.filter((r) => r.pending).length,
    turnover: all.reduce((a, r) => a + r.fee - (r.off || 0) - ((r.pay || {}).gift || 0), 0) + D.giftSales.reduce((a, g) => a + g.card + g.cash, 0),
    tips: all.reduce((a, r) => a + sum(r.tip), 0), staff: D.emps.reduce((a, e) => a + tot(e).income, 0),
  };
  S.income = S.turnover + S.tips - S.staff;
  console.assert(S.turnover === 780 && S.income === 300 && S.n === 9, '看板合计应与明细一致', S);
  const $0 = (v) => '$' + v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  const $2 = (v) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const chev = '<svg class="chev" viewBox="0 0 12 12"><path d="M3 4.5l3 3 3-3"/></svg>';
  const chevR = '<svg class="chev" viewBox="0 0 12 12"><path d="M4.5 3l3 3-3 3"/></svg>';
  const chevL = '<svg class="chev" viewBox="0 0 12 12"><path d="M7.5 3l-3 3 3 3"/></svg>';

  const status = () => `<div class="statusbar" aria-hidden="true"><span>9:41</span><svg width="27" height="13" viewBox="0 0 27 13"><rect x=".5" y=".5" width="22" height="12" rx="3.5" fill="none" stroke="#131416" opacity=".4"/><rect x="2" y="2" width="19" height="9" rx="2" fill="#131416"/><rect x="24" y="4" width="2" height="5" rx="1" fill="#131416" opacity=".4"/></svg></div>`;
  const TABS = [
    ['记工', '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9zM9 11.5h6M9 15.5h6"/>'],
    ['收入', '<circle cx="12" cy="12" r="8.5"/><path d="M14.6 9.3c-.5-.8-1.4-1.3-2.6-1.3-1.5 0-2.6.8-2.6 2s1 1.7 2.6 2 2.7.8 2.7 2-1.1 2-2.7 2c-1.2 0-2.2-.5-2.7-1.3M12 6.5V8M12 16v1.5"/>'],
    ['经营', '<path d="M4 20h16M7.5 16v-5M12 16V7M16.5 16V9.5"/>'],
    ['助手', '<path d="M11 4.5l1.9 4.6 4.6 1.9-4.6 1.9L11 17.5l-1.9-4.6L4.5 11l4.6-1.9zM18 15l.8 1.7 1.7.8-1.7.8L18 20l-.8-1.7-1.7-.8 1.7-.8z"/>'],
    ['我的', '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.5-5.5 7-5.5s6.2 1.9 7 5.5"/>'],
  ];
  const tabbar = (on, employee = false) => `<nav class="tabbar" style="grid-template-columns:repeat(${employee ? 4 : 5},1fr)">${TABS.filter(([l]) => !(employee && l === '经营')).map(([l, p], i) => `<button class="tab${i === on ? ' on' : ''}"${i === on ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>${l}</button>`).join('')}<span class="home-ind" aria-hidden="true"></span></nav>`;

  const pays = (o) => Object.entries(o || {}).map(([k, v]) => k === 'card' ? `<span class="pay card num" title="刷卡">${v}</span>` : k === 'gift' ? `<span class="pay gift num">礼卡 ${v}</span>` : `<span class="pay num" title="现金">${v}</span>`).join('');
  const rec = (r) => r.ph
    ? `<div class="rec ph" role="img" aria-label="占位 ${r.t}"><svg viewBox="0 0 148 100" preserveAspectRatio="none"><path d="M0 0L148 100M148 0L0 100" stroke="#aebbc3" stroke-width="2"/></svg><span>${r.t}</span></div>`
    : `<button class="rec${r.hl ? ' hl' : ''}"><span class="rec-top"><span class="rec-name">${r.name}</span>${r.tag ? `<span class="rec-tag">${r.tag}</span>` : ''}</span><span class="rec-time num">${r.t}${r.off ? ` · 减 ${r.off}` : ''}</span><span class="rec-row"><span class="rec-fee num">${r.fee}</span>${r.pending ? '<span class="pill pending">待结账</span>' : `<span class="rec-l">实收</span>${pays(r.pay)}`}</span><span class="rec-row"><span class="rec-l">小费</span>${r.pending ? '<span class="pay none">—</span>' : pays(r.tip)}</span></button>`;
  const emp = (e) => { const t = tot(e); return `<section class="panel"><div class="emp-h"><span class="dot ${e.state}"></span><span class="emp-name">${e.name}</span><span class="emp-state ${e.state}">${e.stateText}</span><span class="emp-count num">${t.n} 笔 ${chev}</span></div><div class="track">${e.recs.map(rec).join('')}<button class="add" aria-label="给 ${e.name} 记一笔"><svg viewBox="0 0 20 20"><path d="M10 4v12M4 10h12"/></svg>记一笔</button></div><div class="emp-f"><div>大费<b class="num">${$0(t.fee)}</b></div><div>小费<b class="num">${$0(t.tips)}</b></div><div>总收入<b class="num">${$0(t.income)}</b></div></div></section>`; };
  const today = () => `${status()}<main class="scroll">
    <div class="context"><button>${D.store} ${chev}</button><span class="sync">已同步</span></div>
    <div class="titlerow"><h1>今日记工</h1><button class="ctl">${D.date} ${chev}</button></div>
    <section class="panel"><div class="strip"><div><div class="kl">营业额</div><div class="kv num">${$0(S.turnover)}</div></div><div><div class="kl">总收入</div><div class="kv num">${$0(S.income)}</div></div><div><div class="kl">记工</div><div class="kv num">${S.n} <small>笔</small></div></div></div>
      <div class="notice"><span><span class="pill pending">${S.pending} 笔待结账</span>　结清后可日结</span><button class="textbtn">日结 ${chevR}</button></div></section>
    ${D.emps.map(emp).join('')}
    <section class="panel"><div class="panel-h"><h2>礼物卡销售</h2><button class="textbtn">卖卡</button></div>${D.giftSales.map((g) => `<div class="row"><div class="row-main"><div class="row-t num">#${g.no}</div><div class="row-s"><span class="num">${g.at}</span><span>面值 ${$0(g.face)}</span></div></div><div class="row-v num">${$0(g.card)}<small>刷卡</small></div></div>`).join('')}</section>
    <section class="panel"><div class="panel-h"><h2>跑客</h2><button class="textbtn">记跑客</button></div>${D.walkIns.map((w) => `<div class="row"><div class="row-main"><div class="row-t num">${w.at}</div><div class="row-s">${w.source}</div></div><div class="row-v num">${w.people} 位</div></div>`).join('')}</section>
  </main>${tabbar(0)}`;

  const sales = () => `<section class="panel"><div class="panel-h"><h2>礼物卡销售</h2><button class="textbtn">卖卡</button></div>${D.giftSales.map((g) => `<div class="row"><div class="row-main"><div class="row-t num">#${g.no}</div><div class="row-s"><span class="num">${g.at}</span><span>面值 ${$0(g.face)}</span></div></div><div class="row-v num">${$0(g.card)}<small>刷卡</small></div></div>`).join('')}</section>
    <section class="panel"><div class="panel-h"><h2>跑客</h2><button class="textbtn">记跑客</button></div>${D.walkIns.map((w) => `<div class="row"><div class="row-main"><div class="row-t num">${w.at}</div><div class="row-s">${w.source}</div></div><div class="row-v num">${w.people} 位</div></div>`).join('')}</section>`;
  // 员工版首页：只有本人的记工，竖排整宽小卡，新的在上
  const myRec = (r) => `<button class="panel myrec${r.hl ? ' hl' : ''}"><span class="rec-top"><span><span class="rec-name">${r.name}</span>　<span class="rec-time num">${r.min} 分钟</span></span>${r.tag ? `<span class="rec-tag">${r.tag}</span>` : ''}</span><span class="rec-time num">${r.t}${r.off ? ` · 减 ${r.off}` : ''}</span><span class="myrec-row"><span class="rec-row"><span class="rec-fee num">${r.fee}</span>${r.pending ? '<span class="pill pending">待结账</span>' : `<span class="rec-l">实收</span>${pays(r.pay)}<span class="rec-l" style="margin-left:8px">小费</span>${pays(r.tip)}`}</span>${r.pending ? '<span class="ctl">结账</span>' : `<span class="rec-row"><span class="rec-l">收入</span><b class="num">${$0(r.fee * RATE + sum(r.tip))}</b></span>`}</span></button>`;
  const todayEmp = () => { const me = D.emps[0], t = tot(me); return `${status()}<main class="scroll">
    <div class="context"><button>${D.store} ${chev}</button><span class="sync">已同步</span></div>
    <div class="titlerow"><h1>今日记工</h1><button class="ctl">${D.date} ${chev}</button></div>
    <section class="panel"><div class="emp-h"><span class="dot ${me.state}"></span><span class="emp-name">${me.name}</span><span class="emp-state ${me.state}">${me.stateText}</span></div>
      <div class="strip" style="border-top:1px solid var(--rule)"><div><div class="kl">大费</div><div class="kv num">${$0(t.fee)}</div></div><div><div class="kl">小费</div><div class="kv num">${$0(t.tips)}</div></div><div><div class="kl">总收入</div><div class="kv num">${$0(t.income)}</div></div></div></section>
    <button class="ctl primary big" style="margin-bottom:16px">记一笔</button>
    <div class="panel-h" style="padding:0;min-height:32px"><h2>我的记工</h2><span class="meta num">${t.n} 笔</span></div>
    ${[...real(me)].reverse().map(myRec).join('')}
    <div style="height:4px"></div>${sales()}
  </main>${tabbar(0, true)}`; };

  const quick = () => `${today()}<div class="dim"></div><div class="sheet" role="dialog" aria-label="记一笔"><div class="grab"></div>
    <div class="sheet-h"><h2>记一笔 · Mei Lin</h2><span><button class="textbtn">详细记工</button>　<button class="textbtn muted">关闭</button></span></div>
    <div class="sheet-b">
      <div class="seg" role="radiogroup"><span class="on">正常排工</span><span>占位</span><span>不算排工</span><span>高亮标记</span></div>
      <div class="grid2"><div class="field"><label>开始时间</label><div class="input num">5:00 PM</div></div><div class="field"><label>项目</label><div class="input">大身体 ${chev}</div></div></div>
      <div class="field"><label>客人</label><div class="seg" style="width:180px"><span>新客</span><span>老客</span></div></div>
      <div class="field"><label>时长</label><div class="dur"><button><span class="num">60 分钟</span><small class="num">$80</small></button><button><span class="num">90 分钟</span><small class="num">$120</small></button><button><span class="num">120 分钟</span><small class="num">$150</small></button></div></div>
    </div><div style="height:34px"></div></div>`;

  const record = () => `${status()}<div class="dim"></div><div class="sheet full" role="dialog" aria-label="记工详情">
    <div class="sheet-h" style="background:var(--surface)"><button class="textbtn">关闭</button><h1>Combo · Mei Lin</h1><span style="width:36px"></span></div>
    <div class="sheet-scroll">
      <div class="sec"><div class="sec-h"><h2>客人付款</h2><span class="pill ok">保存后：已结账</span></div>
        <div class="answer"><div><div class="kl">折后应收</div><div class="kv num">$110.00</div></div><div style="text-align:right"><div class="kl">实收大费</div><div class="big num">$110.00</div></div></div>
        <div class="grid2"><div class="field"><label>刷卡大费</label><div class="input focus num">110<span class="unit">$</span></div></div><div class="field"><label>现金大费</label><div class="input empty num">0<span class="unit">$</span></div></div></div>
        <div class="grid2"><div class="field"><label>刷卡小费</label><div class="input num">25<span class="unit">$</span></div></div><div class="field"><label>现金小费</label><div class="input empty num">0<span class="unit">$</span></div></div></div>
        <div style="margin:0 -12px"><div class="row" style="border-top:1px solid var(--rule)"><div class="row-main"><div class="row-t">礼物卡付款</div></div><div class="row-v zero">未使用 ${chevR}</div></div><div class="row"><div class="row-main"><div class="row-t">接手分成</div></div><div class="row-v zero">无 ${chevR}</div></div></div>
      </div>
      <div class="sec"><div class="sec-h"><h2>项目</h2><span><span class="chip">不算排工</span> <span class="chip">高亮标记</span></span></div>
        <div class="grid2"><div class="field"><label>项目</label><div class="input">Combo ${chev}</div></div><div class="field"><label>时长</label><div class="input num">90 分钟 ${chev}</div></div></div>
        <div class="grid2"><div class="field"><label>开始时间</label><div class="input num">12:05 PM</div></div><div class="field"><label>客人</label><div class="seg"><span>新客</span><span class="on">老客</span></div></div></div>
        <p class="hint num">原价 $110.00 · 提成 60% · 本笔员工收入 $91.00</p>
      </div>
      <div class="sec"><div class="sec-h"><h2>额外项目</h2><button class="textbtn">添加</button></div><div class="sec-h"><h2>折扣</h2><button class="textbtn">添加</button></div><div class="field"><label>备注</label><div class="input empty">可不填</div></div></div>
    </div>
    <div class="bottombar"><button class="textbtn danger">删除记录</button><button class="ctl primary big">保存</button><span class="home-ind"></span></div></div>`;

  const mei = D.emps[0], mine = real(mei).filter((r) => !r.pending);
  const src = (k) => ({ wage: mine.reduce((a, r) => a + ((r.pay[k] || 0) / sum(r.pay)) * r.fee * RATE, 0), tip: mine.reduce((a, r) => a + (r.tip[k] || 0), 0) });
  const cash = src('cash'), card = src('card'), MTD = { cash: 612, card: 2845.5 };
  const confirmed = cash.wage + cash.tip + card.wage + card.tip;
  console.assert(confirmed === 223, '我的收入合计应为 223', confirmed);
  const earnings = () => `${status()}<main class="scroll">
    <div class="context"><span>${D.store} · Mei Lin</span></div>
    <div class="titlerow"><h1>我的收入</h1></div>
    <div style="display:flex;gap:8px;margin-bottom:12px"><button class="ctl" aria-label="前一天">${chevL}</button><button class="ctl" style="flex:1">${D.date} ${chev}</button><button class="ctl" disabled aria-label="后一天">${chevR}</button></div>
    <section class="panel"><div style="padding:12px"><div class="kl">今日已确认收入</div><div class="answer"><div class="big num">${$2(confirmed)}</div><span class="pill pending" style="margin-bottom:8px">另有 1 笔待结账</span></div></div>
      <div class="notice"><span>今日应发现金　<b class="num">${$2(cash.wage)}</b></span><span class="pill neutral">待店长确认</span></div></section>
    <section class="panel"><table class="num"><thead><tr><th>来源</th><th>大费工资</th><th>小费</th><th>今日</th><th class="mtd">本月至今</th></tr></thead><tbody>
      <tr><td>现金</td><td>${$2(cash.wage).slice(1)}</td><td>${$2(cash.tip).slice(1)}</td><td>${$2(cash.wage + cash.tip).slice(1)}</td><td class="mtd">${$2(MTD.cash).slice(1)}</td></tr>
      <tr><td>刷卡＋礼卡</td><td>${$2(card.wage).slice(1)}</td><td>${$2(card.tip).slice(1)}</td><td>${$2(card.wage + card.tip).slice(1)}</td><td class="mtd">${$2(MTD.card).slice(1)}</td></tr>
      <tr class="total"><td>合计</td><td>${$2(cash.wage + card.wage)}</td><td>${$2(cash.tip + card.tip)}</td><td>${$2(confirmed)}</td><td class="mtd">${$2(MTD.cash + MTD.card)}</td></tr></tbody></table></section>
    <section class="panel"><div class="panel-h"><h2>今日记工</h2><span class="meta num">${real(mei).length} 笔</span></div>${real(mei).map((r) => `<div class="row"><div class="row-main"><div class="row-t">${r.name} <span class="muted num" style="font-weight:400">${r.min} 分钟</span></div><div class="row-s num"><span>${r.t}</span>${r.pending ? '' : `<span>大费 ${pays(r.pay)}</span><span>小费 ${pays(r.tip)}</span>`}</div></div>${r.pending ? '<div class="row-v"><span class="pill pending">待结账</span><small>未计入</small></div>' : `<div class="row-v num">${$2(r.fee * RATE + sum(r.tip))}</div>`}</div>`).join('')}</section>
  </main>${tabbar(1)}`;

  const cashDue = D.emps.map((e) => ({ name: e.name, due: real(e).filter((r) => !r.pending).reduce((a, r) => a + ((r.pay.cash || 0) / sum(r.pay)) * r.fee * RATE, 0) }));
  const dueTotal = cashDue.reduce((a, c) => a + c.due, 0), dueN = cashDue.filter((c) => c.due > 0).length;
  const closing = () => `${status()}<main class="scroll">
    <div class="context"><button>${chevL} 记工</button><span>${D.store}</span></div>
    <div class="titlerow"><h1>日结</h1><span class="pill neutral">未日结</span></div><p class="subline">${D.date}</p>
    <section class="panel"><div class="panel-h"><h2>日结前检查</h2><span class="meta">2 项待处理</span></div>
      <div class="row"><div class="row-main"><div class="row-t">待结账 <span class="pill pending num">${S.pending} 笔</span></div><div class="row-s num">Mei Lin · 5:00 PM 大身体</div></div><button class="ctl">去结账</button></div>
      <div class="row"><div class="row-main"><div class="row-t">员工现金未结 <span class="pill pending num">${dueN} 人</span></div><div class="row-s num">共 ${$2(dueTotal)}，可在下方逐人确认</div></div></div>
      <div class="row"><div class="row-main"><div class="row-t">付款差额、结束时间</div></div><div class="row-v zero">无异常</div></div></section>
    <section class="panel"><div class="panel-h"><h2>员工现金</h2><span class="meta num">今日应发 ${$2(dueTotal)}</span></div>
      ${cashDue.map((c) => `<div class="row"><div class="row-main"><div class="row-t">${c.name}</div><div class="row-s">${c.due ? '现金大费工资' : '今日没有现金工资'}</div></div><div class="row-v num${c.due ? '' : ' zero'}">${$2(c.due)}</div>${c.due ? '<button class="ctl">已结现金</button>' : ''}</div>`).join('')}
      <div class="notice"><span>钱匣现金余额　<b class="num">$486.00</b></span><span class="muted">12月14日重置</span></div></section>
  </main><div class="bottombar" style="flex-wrap:wrap"><p class="hint" style="flex:1 0 100%">还有 ${S.pending} 笔待结账，结清后可日结。</p><button class="textbtn">强制日结</button><button class="ctl primary big" disabled>日结</button><span class="home-ind"></span></div>`;

  const WD = [['周一', 812.4], ['周二', 846.15], ['周三', 905.6], ['周四', 968.25], ['周五', 1184.7], ['周六', 1402.35], ['周日', 1318.9]];
  const avg30 = (4 * WD.reduce((a, w) => a + w[1], 0) + WD[2][1] + WD[3][1]) / 30; // 11月18日至12月17日：四整周加周三、周四
  const curve = Array.from({ length: 30 }, (_, i) => Math.round((avg30 + 46 * Math.sin((29 - i) / 3.4) * Math.min(1, (29 - i) / 6) + (29 - i) * 0.7) * 100) / 100);
  const labels = Array.from({ length: 30 }, (_, i) => { const d = new Date(2026, 10, 18 + i); return `${d.getMonth() + 1}/${d.getDate()}`; });
  const insights = () => `${status()}<main class="scroll">
    <div class="context"><span>${D.store}</span><span>已日结至 12月17日</span></div>
    <div class="titlerow"><h1>经营</h1></div>
    <div class="seg" style="margin-bottom:12px"><span class="on">分析</span><span>月度</span><span>礼物卡</span></div>
    <div style="display:flex;gap:8px;margin-bottom:12px"><button class="ctl">近 30 天 ${chev}</button><button class="ctl">全部记工 ${chev}</button></div>
    <section class="panel"><div class="strip two">
      <div><div class="kl">7 天日均营业额</div><div class="kv num">$1,098.20</div><div class="delta num"><b class="up">▲ 3.4%</b> 较前 7 天</div></div>
      <div><div class="kl">30 天日均营业额</div><div class="kv num">${$2(avg30)}</div><div class="delta num"><b class="down">▼ 1.8%</b> 较前 30 天</div></div>
      <div><div class="kl">30 天日均单量</div><div class="kv num">12.4 <small>笔</small></div><div class="delta num"><b class="up">▲ 4.2%</b> 较前 30 天</div></div>
      <div><div class="kl">30 天总收入</div><div class="kv num">$9,870.25</div><div class="delta num"><b class="up">▲ 2.6%</b> 较前 30 天</div></div></div></section>
    <section class="panel"><div class="panel-h"><h2>平均营业额</h2><span class="meta">30 天滚动平均</span></div><div style="padding:0 12px 12px"><div class="chart" id="line"></div></div></section>
    <section class="panel"><div class="panel-h"><h2>星期平均营业额</h2><span class="meta">已日结 30 天</span></div><div class="bars">${WD.map(([d, v]) => `<div class="bar-row${v === Math.max(...WD.map((w) => w[1])) ? ' top' : ''}"><span>${d}</span><span><i style="width:${(v / 1402.35) * 100}%"></i></span><span class="num">${$2(v)}</span></div>`).join('')}</div></section>
  </main>${tabbar(2)}`;

  const screens = { today, 'today-emp': todayEmp, quick, record, earnings, closing, insights };
  window.UI = { mount(name) {
    document.getElementById('app').innerHTML = screens[name]();
    document.querySelectorAll('.track').forEach((t) => { t.scrollLeft = t.scrollWidth; });
    const el = document.getElementById('line');
    if (el && window.Charts) Charts.line(el, { labels, series: [{ name: '30 天平均营业额', values: curve }], format: (v) => $2(v), tickFormat: (v) => $0(v), height: 170, endLabel: true, min: 1000, max: 1120, xAt: [0, 7, 14, 21, 28] });
    if (new URLSearchParams(location.search).get('scroll') === 'end') document.querySelector('.scroll').scrollTop = 99999;
  } };
})();
