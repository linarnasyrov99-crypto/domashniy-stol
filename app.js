'use strict';
const $ = id => document.getElementById(id);
const key = 'home-poker-ledger-v1';
const rosterKey = 'home-poker-players-v1';
const settledPrefix = 'poker-settled-v1-';
const money = n => n.toLocaleString('ru-RU') + ' ₽';
const signedMoney = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toLocaleString('ru-RU') + ' ₽';
const date = t => new Date(t).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'});
const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fold = s => String(s).trim().normalize('NFC').toLocaleLowerCase('ru');
const types = {join:'Вход',buy:'Докуп',exit:'Выход',back:'Возврат'};
const id = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)+Math.random().toString(36).slice(2);
const sum = (events, payout) => events.filter(e=>(e.type==='exit')===payout).reduce((n,e)=>n+e.amount,0);
const balance = events => sum(events,false)-sum(events,true);
const active = events => events.length>0 && events.at(-1).type!=='exit';
const amountOK = (n,min) => Number.isSafeInteger(n)&&n>=min&&n<=1000000000;
const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return n + ' ' + many;
  if (b === 1) return n + ' ' + one;
  if (b >= 2 && b <= 4) return n + ' ' + few;
  return n + ' ' + many;
};
const MONTHS = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
function monthKey(iso){
  const d = new Date(iso);
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0');
}
function monthLabel(ym){
  if (ym === 'all') return 'Всё время';
  const [y, m] = ym.split('-').map(Number);
  return (MONTHS[m - 1] || ym) + ' ' + y;
}
function valid(games){
  if(!Array.isArray(games))return false;
  const ids=new Set();
  return games.every(g=>{
    if(!g || typeof g.id!=='string'|| !g.id || ids.has(g.id)|| typeof g.name!=='string'|| !g.name.trim() || !Number.isFinite(new Date(g.time).getTime())||!amountOK(g.unit,1)||!Array.isArray(g.events))return false;
    ids.add(g.id);
    const players=new Map();
    return g.events.every(e=>{
      if(!e || typeof e.player!=='string'||!e.player.trim()||!Object.hasOwn(types,e.type)||!amountOK(e.amount,e.type==='exit'?0:1)||!Number.isFinite(new Date(e.time).getTime()))return false;
      const playing=players.get(e.player);
      if(e.type==='join'? playing!==undefined : e.type==='back'? playing!==false : playing!==true)return false;
      players.set(e.player,e.type!=='exit');
      return true;
    });
  });
}
function validPlayers(list){
  if(!Array.isArray(list))return false;
  const ids=new Set(), names=new Set();
  return list.every(p=>{
    if(!p || typeof p.id!=='string' || !p.id || typeof p.name!=='string' || !p.name.trim())return false;
    const f=fold(p.name);
    if(ids.has(p.id) || names.has(f))return false;
    ids.add(p.id);names.add(f);
    return true;
  });
}
function mergeRoster(gamesList, rosterList){
  const out = [];
  const seen = new Set();
  for(const p of (Array.isArray(rosterList) ? rosterList : [])){
    if(!p || typeof p.name !== 'string' || !p.name.trim()) continue;
    const f = fold(p.name);
    if(seen.has(f)) continue;
    seen.add(f);
    out.push({id: p.id || id(), name: p.name.trim(), created_at: p.created_at || new Date().toISOString()});
  }
  for(const g of gamesList){
    for(const e of g.events){
      const f = fold(e.player);
      if(!seen.has(f)){
        seen.add(f);
        out.push({id: id(), name: e.player.trim(), created_at: e.time || new Date().toISOString()});
      }
    }
  }
  return out.sort((a,b)=>a.name.localeCompare(b.name,'ru'));
}

// Local settlement checkmarks per game
function getSettled(gameId){
  try { return new Set(JSON.parse(localStorage.getItem(settledPrefix + gameId) || '[]')); }
  catch { return new Set(); }
}
function toggleSettled(gameId, keyStr){
  const set = getSettled(gameId);
  if(set.has(keyStr)) set.delete(keyStr); else set.add(keyStr);
  try { localStorage.setItem(settledPrefix + gameId, JSON.stringify([...set])); } catch {}
}

const sameOrigin=location.hostname==='poker.videoknigi.shop';
const api=sameOrigin?'/api':'https://poker.178-212-15-91.sslip.io';
const fragment=new URLSearchParams(location.hash.slice(1));
const singleView=fragment.has('view');
const startRating=!singleView && (location.pathname.replace(/\/+$/,'').endsWith('/rating') || location.hash==='#rating');
const ownerKey='poker-v2-owner';
const online=sameOrigin||location.hostname.endsWith('github.io');

let games=[], players=[], selected, view=startRating?'rating':'table', lastView=view, ratingMonth='all', onSubmit, timer;
let lastBankGameId=null, lastBankValue=null, bankDelta=0, bankDeltaTimer=null, bankAnimFrame=null;

const current = () => games.find(g=>g.id===selected);
const button=(action,label,who='',cls='')=>'<button class="'+cls+'" data-act="'+action+'" data-who="'+esc(who)+'">'+esc(label)+'</button>';
function notify(message){$('notice').textContent=message;clearTimeout(timer);timer=setTimeout(()=>$('notice').textContent='',3200)}
let credential='', rev=-1, shares={}, working=false, ready=false;
const canEdit = () => !online || (!singleView && Boolean(credential));
const queueKey=()=> 'poker-v2-pending-'+credential;
const status=text=>{$('sync').textContent=text};

function initialise(){
  if(singleView || fragment.has('host')){
    credential=fragment.get(singleView?'view':'host');
    if(!/^[a-f0-9]{64}$/.test(credential))throw Error('Некорректная ссылка.');
    if(!singleView){
      localStorage.setItem(ownerKey,credential);
      window.history.replaceState(null,'',location.pathname);
    }
  }else{
    const saved=localStorage.getItem(ownerKey)||'';
    credential=/^[a-f0-9]{64}$/.test(saved)?saved:'';
  }
}
async function request(path,options={}){
  const headers={...options.headers};
  if(credential && path!=='/club' && path!=='/club/auth'){
    headers.Authorization=(options.method==='PUT'?'Owner ':'Bearer ')+credential;
  }
  return fetch(api+path,{...options,cache:'no-store',signal:AbortSignal.timeout(12000),headers});
}
async function pull(){
  const path = singleView ? '/view' : (credential ? '/owner' : '/club');
  const r=await request(path);
  if(!r.ok)throw Error(singleView&&r.status===404?'Игра по этой ссылке не найдена.':'Сервер временно недоступен.');
  const data=await r.json();
  if(path==='/owner' && data.role==='other' && (!data.games || !data.games.length)){
    localStorage.removeItem(ownerKey);
    credential='';rev=-1;shares={};
    return pull();
  }
  const next=singleView?[data]:data.games;
  if(!valid(next))throw Error('Не удалось прочитать игру.');
  const nextPlayers=singleView?[]:mergeRoster(next, data.players);
  const nextRev=singleView?rev:data.rev;
  const changed=singleView
    ? JSON.stringify(games)!==JSON.stringify(next)
    : (rev!==nextRev || JSON.stringify(players)!==JSON.stringify(nextPlayers) || !ready);
  if(changed){
    if(canEdit() && rev>=0 && $('editor').open)$('editor').close();
    games=next;players=nextPlayers;rev=nextRev;shares=data.shares||{};
    if(!current())selected=games.at(-1)?.id;
    render();
  }
  ready=true;
  status(canEdit()?'Сохранено на сервере':'Просмотр клуба · обновляется онлайн');
}
async function deliver(pending){
  const r=await request('/owner',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(pending)});
  if(!r.ok && r.status!==409 && r.status!==400 && r.status!==413)throw Error('Ждём подтверждения сервера');
  if(r.ok){
    const body=await r.json().catch(()=>null);
    if(JSON.parse(localStorage.getItem(queueKey())||'null')?.op===pending.op)localStorage.removeItem(queueKey());
    if(body && typeof body.rev==='number' && Array.isArray(body.games) && valid(body.games)){
      games=body.games;
      players=mergeRoster(body.games, body.players);
      rev=body.rev;
      shares=body.shares||shares;
      if(!current())selected=games.at(-1)?.id;
      ready=true;
      status('Сохранено на сервере');
      render();
      return;
    }
    await pull();
    return;
  }
  await pull();
  if(JSON.parse(localStorage.getItem(queueKey())||'null')?.op===pending.op)localStorage.removeItem(queueKey());
  if(r.status===409)throw Error('Стол изменился на другом устройстве. Проверь журнал и повтори действие.');
  throw Error('Запись отклонена. Проверь данные и размер истории.');
}
async function sync(){
  if(working || document.hidden)return;
  working=true;
  try{
    const pending=canEdit() && JSON.parse(localStorage.getItem(queueKey())||'null');
    if(pending)await deliver(pending);else await pull();
  }catch(err){status(err.message.startsWith('Игра по')||err.message.startsWith('Стол изменился')?err.message:'Нет подтверждения сервера · повторяем подключение')}
  finally{working=false}
}
async function save(nextGames, nextPlayers=players){
  const mergedPlayers=mergeRoster(nextGames, nextPlayers);
  if(!online){
    localStorage.setItem(key,JSON.stringify(nextGames));
    localStorage.setItem(rosterKey,JSON.stringify(mergedPlayers));
    games=nextGames;players=mergedPlayers;return;
  }
  if(!canEdit() || !ready || working || localStorage.getItem(queueKey()))throw Error('Дождись синхронизации.');
  const pending={op:crypto.randomUUID(),rev,games:nextGames,players:mergedPlayers};
  localStorage.setItem(queueKey(),JSON.stringify(pending));
  games=nextGames;players=mergedPlayers;
  render();
  working=true;status('Сохраняем…');
  try{await deliver(pending)}
  catch(err){
    if(localStorage.getItem(queueKey())){
      $('editor').close();status('Запись ожидает отправки · повторим автоматически');
      throw Error('Запись в очереди. Повторять ввод не нужно.');
    }
    throw err;
  }finally{working=false}
}
function showLink(kind){
  const value=kind==='share'?shares[selected]:credential;
  if(!value)return notify('Дождись подтверждения сервера.');
  const link=new URL(location.origin + (sameOrigin?'/':location.pathname));
  link.hash=(kind==='share'?'view=':'host=')+value;
  modal(kind==='share'?'Ссылка для игроков':'Личная ссылка ведущего',
    '<p class="sub">'+(kind==='share'?'По ссылке видна только эта игра.':'Сохрани для входа с другого устройства. По ней можно изменять все твои игры.')+'</p><label>Ссылка<input readonly id="shareURL" value="'+esc(link.href)+'"></label>',async()=>{
      await navigator.clipboard.writeText(link.href);notify('Ссылка скопирована');
    });
  $('form').querySelector('.primary').textContent='Скопировать';
  $('shareURL').select();
}

function minimumTransfers(playersList){
  const amounts=playersList.map(p=>p.net);
  const memo=new Map();
  function search(path){
    const remaining=amounts.filter(Boolean);
    if(!remaining.length){best=path.slice();return}
    const debts=remaining.filter(x=>x<0).length;
    const lowerBound=Math.max(debts,remaining.length-debts);
    if(path.length+lowerBound>=best.length)return;
    const keyStr=remaining.sort((a,b)=>a-b).join(',');
    if(memo.has(keyStr)&&memo.get(keyStr)<=path.length)return;
    memo.set(keyStr,path.length);
    const from=amounts.findIndex(x=>x<0);
    const partners=amounts.map((value,i)=>({value,i})).filter(p=>p.value>0);
    partners.sort((a,b)=>Math.abs(amounts[from]+a.value)-Math.abs(amounts[from]+b.value));
    const tried=new Set();
    for(const {value,i:to} of partners){
      if(tried.has(value))continue;
      tried.add(value);
      const amount=Math.min(-amounts[from],value);
      amounts[from]+=amount;
      amounts[to]-=amount;
      path.push({from:playersList[from].name,to:playersList[to].name,amount});
      search(path);
      path.pop();
      amounts[from]-=amount;
      amounts[to]+=amount;
      if(best.length===path.length+lowerBound)break;
    }
  }
  let best={length:Infinity};
  search([]);
  return best;
}

function settlement(gameId, rows){
  const payments=minimumTransfers(rows.map(({n,events})=>({name:n,net:-balance(events)})));
  if(!payments.length){
    return '<section class="settlement"><div class="settlement-head"><h2>Кто кому переводит</h2><span class="settle-badge all-done">Все в нуле ✓</span></div><p class="sub">Переводов нет.</p></section>';
  }
  const doneSet = getSettled(gameId);
  const doneCount = payments.filter(p => doneSet.has(p.from+'->'+p.to+':'+p.amount)).length;
  const allDone = doneCount === payments.length;
  const badgeText = allDone ? 'Все расчёты закрыты ✓' : (doneCount ? doneCount+' из '+payments.length+' закрыто' : 'Минимум '+payments.length);
  const lines = payments.map(p => {
    const k = p.from+'->'+p.to+':'+p.amount;
    const isDone = doneSet.has(k);
    return '<button type="button" class="settle-row'+(isDone?' done':'')+'" data-act="toggle-settle" data-who="'+esc(k)+'">'
      + '<span class="settle-check">'+(isDone?'✓':'')+'</span>'
      + '<span class="settle-text"><strong>'+esc(p.from)+'</strong> → '+esc(p.to)+'</span>'
      + '<b>'+money(p.amount)+'</b>'
      + '</button>';
  }).join('');
  return '<section class="settlement"><div class="settlement-head"><h2>Кто кому переводит</h2><span class="settle-badge'+(allDone?' all-done':'')+'">'+esc(badgeText)+'</span></div>'+lines+'</section>';
}

function drawRating(){
  const editable = canEdit();
  const months=[...new Set(games.map(g=>monthKey(g.time)))].sort().reverse();
  if(ratingMonth!=='all' && !months.includes(ratingMonth)) ratingMonth='all';
  const filtered = ratingMonth==='all' ? games : games.filter(g=>monthKey(g.time)===ratingMonth);

  const stats = new Map();
  let totalInAll = 0;
  let ongoingGames = 0;
  let countedGames = 0;

  for(const g of filtered){
    const names = [...new Set(g.events.map(e=>e.player))];
    if(!names.length) continue;
    let gameHasFinished = false;
    let gameHasLive = false;
    for(const n of names){
      const evs = g.events.filter(e=>e.player===n);
      const isLive = active(evs);
      if(isLive){ gameHasLive = true; continue; }
      gameHasFinished = true;
      const pin = sum(evs, false);
      const pout = sum(evs, true);
      const net = pout - pin;
      totalInAll += pin;
      const k = fold(n);
      const cur = stats.get(k) || {name: n, games: 0, totalIn: 0, totalOut: 0, net: 0, wins: 0};
      cur.name = n;
      cur.games += 1;
      cur.totalIn += pin;
      cur.totalOut += pout;
      cur.net += net;
      if(net > 0) cur.wins += 1;
      stats.set(k, cur);
    }
    if(gameHasFinished) countedGames += 1;
    if(gameHasLive) ongoingGames += 1;
  }

  const ranked = [...stats.values()].sort((a,b)=> b.net - a.net || b.games - a.games || a.name.localeCompare(b.name,'ru'));
  const leader = ranked.find(r=>r.net > 0);
  const maxAbs = Math.max(1, ...ranked.map(r => Math.abs(r.net)));

  const monthChips = ['all', ...months].map(ym =>
    '<button class="chip'+(ratingMonth===ym?' active':'')+'" data-act="month" data-who="'+esc(ym)+'" aria-pressed="'+(ratingMonth===ym)+'">'+esc(monthLabel(ym))+'</button>'
  ).join('');

  const summaryHtml = '<section class="felt summary">'
    + '<div class="felt-head"><span class="felt-label">'+esc(monthLabel(ratingMonth))+'</span>'
    + (leader ? '<span class="bank-delta gold">Лидер · '+esc(leader.name)+'</span>' : '')
    + '</div>'
    + '<b>'+esc(plural(countedGames, 'игра', 'игры', 'игр'))+'</b>'
    + '<p>Оборот '+money(totalInAll)+(leader ? ' · Макс. плюс '+signedMoney(leader.net) : '')+'</p>'
    + '</section>';

  const liveNote = ongoingGames
    ? '<p class="sub rating-note">'+esc(plural(ongoingGames,'игра','игры','игр'))+' ещё идёт — активные игроки попадут в рейтинг после выхода.</p>'
    : '';

  const rowsHtml = ranked.length
    ? '<div class="rating-list">' + ranked.map((r, i) => {
        const cls = r.net > 0 ? 'pos' : r.net < 0 ? 'neg' : 'zero';
        const rankCls = i < 3 && r.net > 0 ? 'rank top' : 'rank';
        const pct = Math.max(r.net === 0 ? 0 : 3, Math.round((Math.abs(r.net) / maxAbs) * 50));
        const fill = r.net > 0
          ? '<span class="bar-fill-pos" style="width:'+pct+'%"></span>'
          : r.net < 0
            ? '<span class="bar-fill-neg" style="width:'+pct+'%"></span>'
            : '';
        return '<div class="rating-row">'
          + '<div class="rating-top">'
          + '<span class="'+rankCls+'">'+(i+1)+'</span>'
          + '<div class="rating-info"><strong>'+esc(r.name)+'</strong><small>'+esc(plural(r.games,'игра','игры','игр'))+' · внесено '+money(r.totalIn)+(r.wins?' · '+r.wins+' в плюсе':'')+'</small></div>'
          + '<strong class="'+cls+'">'+signedMoney(r.net)+'</strong>'
          + '</div>'
          + '<div class="bar-wrap"><span class="bar-zero"></span>'+fill+'</div>'
          + '</div>';
      }).join('') + '</div>'
    : '<p class="empty">За этот период пока нет завершённых результатов.</p>';

  const rosterHtml = players.length
    ? '<div class="roster-chips">' + players.map(p =>
        editable
          ? '<button class="roster-chip" data-act="rename-roster" data-who="'+esc(p.id)+'" title="Переименовать во всех играх">'+esc(p.name)+' <span aria-hidden="true">✎</span></button>'
          : '<span class="roster-chip">'+esc(p.name)+'</span>'
      ).join('') + '</div>'
    : '<p class="empty">Постоянных игроков пока нет.</p>';

  return '<div class="row"><h1>Рейтинг</h1>'+button('copy-rating-link','Ссылка')+'</div>'
    + '<div class="filter-bar" role="group" aria-label="Фильтр по месяцам">'+monthChips+'</div>'
    + summaryHtml
    + liveNote
    + '<section><div class="row"><h2>Общий зачёт</h2></div>'+rowsHtml+'</section>'
    + '<section><div class="row"><h2>Постоянные игроки · '+players.length+'</h2>'+(editable?button('add-roster','+ Игрок','','primary'):'')+'</div>'+rosterHtml+'</section>';
}

function draw(){
  const editable = canEdit();
  if(view==='rating') return drawRating();
  if(view==='history') return '<div class="row"><h1>История игр</h1>'+(editable?button('new','Новая сессия'):'')+'</div><section>'+(games.length?'<div class="history-list">'+[...games].reverse().map(s=>'<div class="entry"><div><strong>'+esc(s.name)+'</strong><small>'+date(s.time)+' · Внесено '+money(sum(s.events,false))+'</small></div>'+button('open','Открыть',s.id)+'</div>').join('')+'</div>':'<p class="empty">Здесь появятся сыгранные сессии.</p>')+'</section>'+(editable?'<section class="backups"><h2>Копия истории</h2><div class="actions">'+button('export','Скачать копию данных')+button('import','Загрузить копию')+'</div></section>':'');

  const g=current();
  if(!g)return '<section class="felt empty"><h1>Домашняя игра</h1><p>Создай сессию, чтобы записывать взносы и считать фишки за столом.</p>'+(editable?button('new','Создать сессию','','primary'):'')+'</section>';
  const names=[...new Set(g.events.map(e=>e.player))];
  const rows=names.map(n=>({n,events:g.events.filter(e=>e.player===n)})).sort((a,b)=>Number(active(b.events))-Number(active(a.events)));
  const cards=rows.map(({n,events})=>{
    const live=active(events),result=-balance(events);
    const paid=sum(events,true);
    const totalIn=sum(events,false);
    const summary=live
      ? 'Внесено '+money(totalIn)
      : (paid ? 'Внёс '+money(totalIn)+' · Забрал '+money(paid) : 'Внёс '+money(totalIn)+' · Вышел в 0');
    const total=live?'':'<strong class="'+(result>0?'pos':result<0?'neg':'zero')+'">'+signedMoney(result)+'</strong>';
    const backBtn=!live && editable ? '<button class="icon-back" data-act="back" data-who="'+esc(n)+'" aria-label="Вернуть за стол: '+esc(n)+'" title="Вернуть за стол">↺</button>' : '';
    const controls=live ? button('buy','Докуп',n)+button('exit','Выход',n) : '';
    const displayName=!editable?esc(n):'<button class="player-name" data-act="rename" data-who="'+esc(n)+'" aria-label="Изменить имя: '+esc(n)+'">'+esc(n)+' <span aria-hidden="true">✎</span></button>';
    const rightSide=live ? '' : '<div class="card-right">'+total+backBtn+'</div>';
    return '<article class="card'+(live?' is-live':'')+'"><div class="row"><div><h3>'+displayName+'</h3><small>'+summary+'</small></div>'+rightSide+'</div>'+(editable && controls?'<div class="actions">'+controls+'</div>':'')+'</article>';
  }).join('');
  const journal=g.events.map((e,index)=>{
    const remove=editable && e.type==='buy' ? '<button class="icon-remove" data-act="remove-buy" data-who="'+index+'" aria-label="Удалить докуп" title="Удалить докуп">×</button>' : '';
    return '<div class="entry"><div><strong>'+esc(e.player)+'</strong><small>'+types[e.type]+' · '+date(e.time)+'</small></div><b>'+(e.type==='exit'?'−':'+')+money(e.amount)+'</b>'+remove+'</div>';
  }).reverse().join('');
  const left=balance(g.events), live=rows.filter(r=>active(r.events)).length;
  const deltaHtml = bankDelta
    ? '<span class="bank-delta '+(bankDelta>0?'pos':'neg')+'">'+signedMoney(bankDelta)+'</span>'
    : '';
  return '<div class="row"><div><small>'+date(g.time)+'</small><h1>'+esc(g.name)+'</h1></div>'+(editable?button('new','Новая сессия'):'')+'</div>'
    + '<section class="felt"><div class="felt-head"><span class="felt-label">Сейчас в игре</span>'+deltaHtml+'</div><b id="bank-val">'+money(left)+'</b><p>Внесено '+money(sum(g.events,false))+' · Выплачено '+money(sum(g.events,true))+'</p></section>'
    + (names.length&&!live?'<p class="'+(left===0?'status-ok':'status-warn')+'">'+(left===0?'Стол сошёлся ✓':'Расхождение '+money(left)+'. Проверь взносы и выплаты.')+'</p>':'')
    + (names.length && !live && left===0 ? settlement(g.id, rows) : '')
    + '<section><div class="row"><h2>Игроки · '+live+' за столом</h2>'+(editable?button('join','+ Игрок','','primary'):'')+'</div>'+(cards?'<div class="players-list">'+cards+'</div>':'<p class="empty">Добавь первого игрока и его взнос.</p>')+'</section>'
    + '<section><div class="row"><h2>Журнал</h2>'+(editable&&journal?button('undo','Отменить последнюю'):'')+'</div>'+(journal?'<div class="journal-list">'+journal+'</div>':'<p class="empty">Здесь появятся входы, докупы и выходы.</p>')+'</section>';
}

function updateNavPill(){
  const nav = document.querySelector('nav');
  const pill = nav?.querySelector('.nav-pill');
  const activeBtn = nav?.querySelector('button[aria-current="page"]');
  if(!pill || !activeBtn || nav.hidden){ if(pill) pill.style.opacity='0'; return; }
  pill.style.width = activeBtn.offsetWidth + 'px';
  pill.style.transform = 'translateX(' + activeBtn.offsetLeft + 'px)';
  pill.style.opacity = '1';
}

function animateBank(from, to){
  const el = $('bank-val');
  if(!el || from === to) return;
  if(bankAnimFrame) cancelAnimationFrame(bankAnimFrame);
  const start = performance.now();
  const dur = 350;
  function step(now){
    const t = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = money(Math.round(from + (to - from) * eased));
    if(t < 1) bankAnimFrame = requestAnimationFrame(step);
    else { el.textContent = money(to); bankAnimFrame = null; }
  }
  bankAnimFrame = requestAnimationFrame(step);
}

function render(){
  const g = view==='table' ? current() : null;
  const newBank = g ? balance(g.events) : null;
  const sameGameBankChanged = Boolean(g && lastBankGameId === g.id && lastBankValue !== null && newBank !== lastBankValue);
  const prevBank = lastBankValue;

  if(sameGameBankChanged){
    bankDelta = newBank - prevBank;
    clearTimeout(bankDeltaTimer);
    bankDeltaTimer = setTimeout(() => {
      bankDelta = 0;
      const badge = document.querySelector('.felt .bank-delta');
      if(badge) badge.remove();
    }, 2600);
  } else if(g && lastBankGameId !== g.id){
    bankDelta = 0;
  }

  const switchedView = view !== lastView;
  lastView = view;

  $('app').innerHTML=draw();
  if(switchedView){
    $('app').classList.remove('view-enter');
    void $('app').offsetWidth;
    $('app').classList.add('view-enter');
  }

  if(singleView){
    document.querySelector('nav').hidden=true;
    $('app').querySelectorAll('button:not(.settle-row)').forEach(b=>b.remove());
  }else if(online){
    document.querySelector('nav').hidden=false;
    if(canEdit()){
      $('app').insertAdjacentHTML('beforeend','<div class="actions">'+(current()&&view==='table'?button('share','Ссылка для игроков'):'')+button('logout','Выйти на устройстве')+'</div>');
    }else{
      $('app').insertAdjacentHTML('beforeend','<div class="actions">'+button('login','Войти как ведущий','','primary')+'</div>');
    }
  }
  document.querySelectorAll('nav button').forEach(b=>b.setAttribute('aria-current',b.dataset.act===view?'page':'false'));
  updateNavPill();

  if(sameGameBankChanged) animateBank(prevBank, newBank);
  if(g){ lastBankGameId = g.id; lastBankValue = newBank; }
}

window.addEventListener('resize', updateNavPill);

const field=(name,label,value='',numeric=false,min=1)=>'<label>'+label+'<input name="'+name+'" required '+(numeric?'type="number" inputmode="numeric" step="1" min="'+min+'" max="1000000000"':'maxlength="60"')+' value="'+esc(value)+'"></label>';
function modal(title,html,run){
  $('form').querySelector('.primary').textContent='Сохранить';
  $('title').textContent=title;$('fields').innerHTML=html;$('error').textContent='';
  onSubmit=run;$('editor').showModal();
}
async function record(type,player,amount){
  const g=current();
  if(!amountOK(amount,type==='exit'?0:1))throw Error('Проверь сумму.');
  const events=[...g.events,{type,player,amount,time:new Date().toISOString()}];
  const next=games.map(s=>s===g?{...g,events}:s);
  if(!valid(next))throw Error('Проверь имя и состояние игрока.');
  await save(next, players);render();notify(types[type]+' · '+player+' · '+money(amount));
}
async function act(a,who){
  const g=current();
  if(a==='toggle-settle' && g){
    toggleSettled(g.id, who);
    render();
    return;
  }
  if(singleView)return;
  if(a==='copy-rating-link'){
    const url = sameOrigin ? (location.origin + '/rating') : (location.origin + location.pathname + '#rating');
    try { await navigator.clipboard.writeText(url); notify('Ссылка на рейтинг скопирована'); }
    catch { modal('Ссылка на рейтинг','<label>Скопируй ссылку<input readonly id="shareURL" value="'+esc(url)+'"></label>',()=>{}); $('shareURL').select(); }
    return;
  }
  if(a==='month'){ratingMonth=who;render();return}
  if(a==='history'||a==='table'||a==='rating'||a==='open'){
    view = a==='open' ? 'table' : a;
    if(a==='open') selected=who;
    if(sameOrigin){
      const nextPath = view==='rating' ? '/rating' : '/';
      if(location.pathname !== nextPath) window.history.replaceState(null,'',nextPath);
    }
    render();window.scrollTo(0,0);return;
  }
  if(a==='login'){
    modal('Вход ведущего','<p class="sub">Введи пароль один раз — телефон запомнит вход, и можно будет записывать игры и докупы.</p><label>Пароль ведущего<input name="pin" type="password" autocapitalize="off" autocorrect="off" autocomplete="current-password" required maxlength="64"></label>',async f=>{
      const pin=String(f.get('pin')||'').trim();
      if(!pin)throw Error('Введи пароль.');
      const r=await request('/club/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin})});
      const body=await r.json().catch(()=>({}));
      if(!r.ok)throw Error(body.error||'Неверный пароль.');
      credential=body.token;
      localStorage.setItem(ownerKey,credential);
      rev=-1;ready=false;
      await pull();
      notify('Вход ведущего выполнен');
    });
    $('form').querySelector('.primary').textContent='Войти';
    return;
  }
  if(a==='logout'){
    localStorage.removeItem(ownerKey);
    credential='';rev=-1;shares={};ready=false;
    await pull();
    notify('Режим просмотра');
    return;
  }
  if(!canEdit())return;
  if(a==='host'||a==='share')return showLink(a);
  if(a==='new')return modal('Новая сессия',field('name','Название','Игра '+(games.length+1))+field('unit','Обычный докуп, ₽',500,true),async f=>{
    const name=f.get('name').trim(),unit=Number(f.get('unit'));if(!name||!amountOK(unit,1))throw Error('Проверь название и сумму.');
    const game={id:id(),name,unit,time:new Date().toISOString(),events:[]};
    await save([...games,game], players);selected=game.id;view='table';render();
  });
  if(a==='export'){
    const payload = {version: 2, games, players};
    const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='poker-history.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;
  }
  if(a==='import')return $('file').click();
  if(a==='add-roster'){
    return modal('Новый постоянный игрок',field('name','Имя или ник'),async f=>{
      const name=f.get('name').trim();
      if(!name)throw Error('Введи имя игрока.');
      if(players.some(p=>fold(p.name)===fold(name)))throw Error('Такой игрок уже есть в базе.');
      const nextPlayers=[...players,{id:id(),name,created_at:new Date().toISOString()}];
      await save(games, nextPlayers);render();notify('Игрок добавлен в базу');
    });
  }
  if(a==='rename-roster'){
    const target=players.find(p=>p.id===who);
    if(!target)return;
    return modal('Переименовать игрока','<p class="sub">Имя обновится в базе и во всех сыгранных играх.</p>'+field('name','Новое имя',target.name),async f=>{
      const name=f.get('name').trim();
      if(!name)throw Error('Введи имя игрока.');
      if(name===target.name)return;
      if(players.some(p=>p.id!==target.id && fold(p.name)===fold(name)))throw Error('Это имя уже занято.');
      const oldFold=fold(target.name);
      const nextPlayers=players.map(p=>p.id===target.id?{...p,name}:p);
      const nextGames=games.map(s=>({...s,events:s.events.map(e=>fold(e.player)===oldFold?{...e,player:name}:e)}));
      await save(nextGames, nextPlayers);render();notify('Имя обновлено везде');
    });
  }
  if(a==='rename'){
    return modal('Изменить имя',field('name','Имя или ник',who),async f=>{
      if(current()!==g)throw Error('Игра изменилась. Открой карточку заново.');
      const name=f.get('name').trim();
      if(!name)throw Error('Введи имя игрока.');
      if(name===who)return;
      const folded=fold(name);
      if(g.events.some(e=>e.player!==who && fold(e.player)===folded)){
        throw Error('Это имя уже занято в этой игре.');
      }
      const events=g.events.map(e=>e.player===who?{...e,player:name}:e);
      await save(games.map(s=>s===g?{...g,events}:s), players);
      render();notify('Имя изменено');
    });
  }
  if(a==='remove-buy'){
    const index=Number(who);
    const event=g.events[index];
    if(event?.type!=='buy')return;
    modal('Удалить докуп?','<p>'+esc(event.player)+' · '+money(event.amount)+'</p><p class="sub">'+date(event.time)+'</p>',async()=>{
      if(current()!==g)throw Error('Игра изменилась. Открой журнал заново.');
      const events=g.events.filter((_,i)=>i!==index);
      await save(games.map(s=>s===g?{...g,events}:s), players);
      render();notify('Докуп удалён');
    });
    $('form').querySelector('.primary').textContent='Удалить докуп';
    return;
  }
  if(a==='undo'){
    const last=g.events.at(-1);
    return modal('Отменить последнюю запись?','<p>'+esc(last.player)+' · '+types[last.type]+' · '+money(last.amount)+'</p>',async()=>{
      await save(games.map(s=>s===g?{...g,events:g.events.slice(0,-1)}:s), players);render();
    });
  }
  const join=a==='join',exit=a==='exit';
  let pickerHtml='';
  if(join && players.length){
    const inGame = new Set(g.events.map(e=>fold(e.player)));
    const available = players.filter(p=>!inGame.has(fold(p.name)));
    if(available.length){
      pickerHtml = '<div class="picker-block"><span class="picker-label">Выбрать из постоянных</span><div class="picker-chips">'
        + available.map(p=>'<button type="button" class="pick-chip" data-pick="'+esc(p.name)+'">'+esc(p.name)+'</button>').join('')
        + '</div></div>';
    }
  }
  modal(join?'Новый игрок':types[a]+' · '+who, pickerHtml + (join?field('name','Или введи нового'):'') + field('amount',exit?'Сколько забрал, ₽':a==='buy'?'Сумма докупа, ₽':'Взнос, ₽',exit?'':g.unit,true,exit?0:1),async f=>{
    const n=join?f.get('name').trim():who;
    if(join&&g.events.some(e=>fold(e.player)===fold(n)))throw Error('Такой игрок уже есть. Открой его карточку.');
    await record(a,n,Number(f.get('amount')));
  });
}

document.addEventListener('click',async e=>{
  const pick=e.target.closest('[data-pick]');
  if(pick){
    const input=$('fields').querySelector('input[name="name"]');
    if(input){
      input.value=pick.dataset.pick;
      $('fields').querySelectorAll('.pick-chip').forEach(c=>c.classList.toggle('selected', c===pick));
    }
    return;
  }
  const b=e.target.closest('[data-act]');
  if(b)try{await act(b.dataset.act,b.dataset.who)}catch(err){notify(err.message)}
});
$('form').onsubmit=async e=>{e.preventDefault();try{await onSubmit(new FormData(e.target));$('editor').close()}catch(err){$('error').textContent=err.message}};
$('cancel').onclick=()=>$('editor').close();
$('editor').addEventListener('click', e => { if(e.target === $('editor')) $('editor').close(); });
$('file').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  try{
    const parsed=JSON.parse(await file.text());
    const importedGames = Array.isArray(parsed) ? parsed : parsed?.games;
    const importedPlayers = Array.isArray(parsed) ? [] : (parsed?.players || []);
    if(!valid(importedGames) || (importedPlayers.length && !validPlayers(importedPlayers)))throw Error();
    modal('Загрузить копию?','<p>Сессий в файле — '+importedGames.length+'. Сессии с тем же номером записи будут восстановлены из копии. Остальные сохранятся.</p>',async()=>{
      const merged=new Map(games.map(s=>[s.id,s]));importedGames.forEach(s=>merged.set(s.id,s));
      const nextGames=[...merged.values()];
      await save(nextGames, mergeRoster(nextGames, [...players, ...importedPlayers]));render();notify('История загружена');
    });
  }catch{notify('Файл не подходит. Выбери копию истории покера.')}
  e.target.value='';
};
if(online){
  $('app').textContent='Подключаемся к игре…';
  try{
    initialise();sync();setInterval(sync,4000);
    window.addEventListener('online',sync);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()});
  }catch(err){status(err.message)}
}else{
  games=JSON.parse(localStorage.getItem(key)||'[]');
  players=mergeRoster(games, JSON.parse(localStorage.getItem(rosterKey)||'[]'));
  selected=games.at(-1)?.id;render();status('Локальная версия');
}
