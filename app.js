'use strict';
const db=supabase.createClient('https://kdhlsnutrvlcxpnptjfp.supabase.co','sb_publishable_ymwqM7EwdVuXKwNRdF8MRA_Ncxaffe_',
 {auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const $=s=>document.querySelector(s), main=$('#main'), dlg=$('#dlg'), picker=$('#picker');
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;').replaceAll('>','&gt;');
const money=x=>(x/100).toFixed(2).replace(/\.00$/,'');
const signed=x=>`<b class="${x>0?'gain':x<0?'loss':''}">${x>0?'+':''}${money(x)}</b>`;
const mode=m=>m==='poker'?'扑克牌':'麻将';
const cap=(c,n)=>Math.ceil((54*c.decks-c.removed)/n);
const specials=c=>c.mode==='poker'?c.items:c.tiles;
const btn=(a,t,cls='')=>`<button type="button" class="${cls}" data-do="${a}">${t}</button>`;
const choice=(key,options,current)=>`<div class="choice">${options.map(([v,t])=>`<label><input type="radio" name="${key}" value="${v}" ${v===current?'checked':''}><span>${t}</span></label>`).join('')}</div>`;
const modes=m=>choice('mode',[['poker','♠　扑克牌'],['mahjong','🀄　麻将']],m);
const nickname=label=>`<label>${label}<input name="name" required maxlength="16" placeholder="请输入昵称" autocomplete="off"></label>`;
const submit=t=>`<div class="error" role="alert"></div><button class="primary wide" type="submit">${t}</button>`;
let r,stream,live=false,busy=false,timer,version,config,draft,reading=false;
const key='poker.device.v2';
if(!localStorage.getItem(key))localStorage.setItem(key,Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''));
const token=localStorage.getItem(key);
localStorage.removeItem('poker.last');
function notify(t){
 if(dlg.open){dlg.querySelector('.error').textContent=t;return}
 $('#toast').textContent=t;clearTimeout(timer);timer=setTimeout(()=>$('#toast').textContent='',4000);
}
function home(code=''){
 $('#tools').innerHTML='';$('#status').textContent='';
 main.innerHTML=`<section class="hero"><small>♠　牌 局 记 账　♦</small><h1>牌友入座，轻松记账</h1><p>扑克麻将，整桌实时同步。</p><img src="art.svg" alt=""></section>
 <div id="joined"></div>
 <div class="grid"><form class="box" id="create"><h2><span class="icon">＋</span>创建房间</h2>
 <div class="fields"><label>房间名称<input name="title" maxlength="30" placeholder="周末牌局" required></label>${nickname('我的昵称')}</div>
 选择玩法${modes('poker')}${submit('创建并入座　→')}</form>
 <form class="box" id="join"><h2><span class="icon warm">↗</span>加入房间</h2>
 <label>房间号<input name="code" required maxlength="10" inputmode="numeric" pattern="[0-9]{4}|[A-Fa-f0-9]{10}" placeholder="请输入 4 位房间号" value="${esc(code)}" style="text-transform:uppercase"></label>
 <div class="tip">进入后，选择自己的座位或创建新玩家。已绑定的设备再次加入时会自动入座。</div>
 ${submit('加入房间　→').replace('primary','dark')}</form></div>`;
}
async function rooms(){
 const box=$('#joined');
 if(!box||r||busy)return;
 try{
  const list=await api('list');
  if(box!==$('#joined'))return;
  const snapshot=JSON.stringify(list);
  if(box.dataset.list===snapshot)return;
  box.dataset.list=snapshot;
  box.innerHTML=list.length?`<section class="box recent"><h3>已加入的房间 <small>${list.length}</small></h3><div class="scroll">${list.map(v=>btn('resume-'+v.code,`<span>${esc(v.title)} · ${v.code}<small>${esc(v.name)}　${mode(v.mode)} · ${v.rounds} 局</small></span>›`,'recentRoom')).join('')}</div></section>`:'';
 }catch{delete box.dataset.list;box.innerHTML='<p class="muted">房间列表暂时无法加载，稍后自动重试。</p>'}
}
function leave(){
 stream&&db.removeChannel(stream);stream=null;
 picker.close();dlg.close();dlg.innerHTML='';picker.innerHTML='';
 r=null;live=false;draft=config=null;
 history.replaceState(null,'',location.pathname+location.search);
 home();rooms();
}
async function api(action,payload={},expected=0,room=r?.code||''){
 const {data,error}=await db.rpc('game_poker_api',{action,room,token,expected,payload}).abortSignal(AbortSignal.timeout(14000));
 if(error)throw Error(error.code==='PGRST202'?'数据库尚未初始化，请在 Supabase 执行 setup.sql。':/fetch|abort|timeout/i.test(error.message)?'连接失败，请检查网络并刷新核对记录。':error.message);
 return data;
}
function status(t){$('#status').textContent=t||(live?'● 实时同步':'定时同步')}
async function refresh(){
 if(!r)return rooms();
 if(reading||busy)return;
 const old=r;reading=true;
 try{
  const data=await api('read',{},old.rev);
  if(!busy&&r===old){
   status();
   if(!data.same&&data.rev>r.rev){
    if(old.me!==null&&data.me===null){leave();notify('已退出房间并解除绑定');return}
    r=data;render();
    if(dlg.open)notify('房间已更新，请重新打开表单后操作');
   }
  }
 }catch(e){if(r===old){if(e.message.includes('已被移出')){leave();notify(e.message)}else status('连接中断 · 重试中')}}
 finally{reading=false}
}
function watch(){
 const id=r.channel;
 stream=db.channel('poker-'+id).on('postgres_changes',{event:'UPDATE',schema:'public',table:'game_poker_events',filter:'id=eq.'+id},()=>refresh()).subscribe(s=>{
  if(r?.channel!==id)return;
  live=s==='SUBSCRIBED';status();if(live)refresh();
 });
}
setInterval(()=>{if(!document.hidden)refresh()},5000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
window.addEventListener('online',refresh);
async function send(action,payload={},expected=0,room=r?.code||''){
 if(busy)return;
 busy=true;document.querySelectorAll('button[type=submit]').forEach(b=>b.disabled=true);
 let failed=false;
 try{
  const data=await api(action,payload,expected,room);
  if(action==='quit'){leave();notify('已退出房间并解除绑定');return}
  const first=!r;r=data;dlg.close();picker.close();

  history.replaceState(null,'','#'+r.code);render();
  if(first)watch();
  if(['rename','kick','delete','clear'].includes(action))notify(({rename:'昵称已修改',kick:'已移除玩家',delete:'已删除该局并更新总分',clear:'已清空全部记录'})[action]);
  if(action==='score')notify('已记录第 '+r.history.length+' 局');
 }catch(e){failed=true;if(e.message.includes('已被移出'))leave();notify(e.message)}
 finally{busy=false;document.querySelectorAll('button[type=submit]').forEach(b=>b.disabled=false);if(failed||!r)refresh()}
}
function rulesText(c,n){
 return (c.mode==='poker'?`${c.decks} 副 · 去 ${c.removed} 张 · 每人最多 ${cap(c,n)} 张 · 每张 ${money(c.price)} · 免 ${c.free} 张`:`麻将 · 底分 ${money(c.base)}`)
 +specials(c).map(a=>` · ${esc(a.name)} ${money(a.price)}`).join('');
}
function record(h,i){
 const p=h.rules.mode==='poker',a=h.detail,who=h.seats[h.by];
 const when=new Date(h.time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
 const canDelete=r.me===0||who.id===r.players[r.me].id;
 const bonuses=specials(h.rules).map((it,k)=>a.counts?.[k]?esc(it.name)+' × '+esc(a.counts[k]):'').filter(Boolean);
 return `<details class="round"><summary><span class="roundNo">第 ${i+1} 局</span>
 <span class="winners">${h.scores.map((x,j)=>x>0?`<span>${esc(h.seats[j].name)} ${signed(x)}</span>`:'').join('')}</span>
 <small>${p?'扑克':'麻将'} · ${when}</small><svg class="arrow" width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/></svg></summary>
 <div class="sheet">${h.scores.map((x,j)=>`<div class="result"><span>${esc(h.seats[j].name)}</span><small>${a.method==='manual'?'手动':a.winner===j?'赢家':esc(a.values[j])+(p?' 张':' 倍')}</small>${signed(x)}</div>`).join('')}
 <div class="muted">${a.method==='auto'&&bonuses.length?bonuses.join('　')+'<br>':''}当局规则 · ${rulesText(h.rules,h.scores.length)}</div>
 <div class="line foot"><small>${esc(who.name)} 记录</small>${canDelete?btn('delete-'+i,'删除本局','link loss'):''}</div></div></details>`;
}
function manage(){
 modal('manage','管理玩家',r.players.map((p,i)=>`<div class="line person"><span>${esc(p.name)} <small>${i===0?'房主':p.taken?'已绑定':'待认领'}</small></span>${i===r.me?btn('rename','修改昵称','compact'):r.me===0?btn('kick-'+i,'移除','compact loss'):''}</div>`).join(''));
}
function render(){
 status();
 const seated=r.me!==null,n=r.players.length;
 $('#tools').innerHTML=(seated?btn('rules','⚙ 设置'):'');
 main.innerHTML=`<section class="box room"><div class="line"><div><small>${mode(r.rules.mode)}　/　房间号 ${r.code}</small><h2>${esc(r.title)}</h2></div>
 <div>${btn('copy','邀请牌友')} ${btn('leave','返回大厅')}</div></div></section>`;
 if(!seated){
  const free=r.players.map((p,i)=>p.taken?'':btn('seat-'+i,esc(p.name))).join(' ');
  main.insertAdjacentHTML('beforeend',`<section class="box"><h2>绑定我的玩家</h2><p>${free?'选择自己的座位，绑定后其他设备不能再认领。':'没有空座，请创建自己的玩家后入座。'}</p>${free}
  <form id="bind" class="bar">${nickname('新玩家昵称')}${submit('创建玩家并绑定')}</form></section>`);return;
 }
 const totals=new Map();
 for(const h of r.history)h.scores.forEach((x,j)=>{
  const id=h.seats[j].id;totals.set(id,(totals.get(id)||0)+x);
 });
 main.insertAdjacentHTML('beforeend',`<section class="box board"><div class="line"><h3>玩家 <small>${n} 人</small></h3><div>${btn('manage',r.me===0?'管理玩家':'修改昵称','link')} ${btn('add','＋ 添加','compact')}</div></div>
 <div class="seats">${r.players.map((p,i)=>`<div class="seat ${i===r.me?'mine':''}"><span class="nick" title="${esc(p.name)}">${esc(p.name)}</span>${i===r.me?'<small>我</small>':p.taken?'':'<small>待领</small>'}<span class="score">${signed(totals.get(p.id)||0)}</span></div>`).join('')}</div>
 <div class="muted">${rulesText(r.rules,n)}</div>${n<2?btn('add','添加第 2 位玩家开始记账','primary wide'):btn('score','＋ 记录第 '+(r.history.length+1)+' 局','primary wide')}</section>
 <section class="box ledger"><div class="line"><h3>对局记录 <small>${r.history.length} 局</small></h3>${r.history.length&&r.me===0?btn('clear','清空记录','link loss'):''}</div>
 ${r.history.map(record).reverse().join('')||'<p class="muted bar">暂无对局，记下第一局后可在这里查看明细。</p>'}</section>
 <div class="line bar"><small>返回大厅会保留座位绑定</small>${btn('quit','退出房间','compact loss')}</div>`);
}
function modal(id,title,body,ok){
 version=r?.rev;
 dlg.innerHTML=`<div class="line"><h2>${title}</h2>${btn('close','关闭','compact')}</div><form id="${id}" class="bar">${body}${ok?submit(ok):'<div class="error"></div>'}</form>`;
 dlg.showModal();
}
function help(){
 modal('guide','记账帮助',`<h3>入座和邀请</h3><p>创建后点“邀请牌友”复制链接。一个人可先添加全桌玩家，其他人加入时认领。所有座位都参与计分，未绑定也可代记。不要添加旁观者。绑定保存在当前浏览器，清除网站数据或换设备会失去原座位。</p>
 <h3>设置与计分</h3><p>入座后点右上角“设置”。每副 54 张，开启去牌后填总共拿掉的张数。手牌上限是剩余总张数除以座位数向上取整。点击余牌按钮选张数，加分项可点中间的次数直接选择，或用两侧的加减按钮调整。每位输家按扣除免计张数后的张数 × 单价，再加各项单价 × 次数支付。</p>
 <p>麻将按底分 × 倍数加额外项目。自摸可全填 1，点炮时其他人填 0，零倍免付。可自定义加分项。多人赢牌或其他算法请选择手动输赢，赢填正数，输填负数，合计为零。</p>
 <h3>退出与解绑</h3><p>返回大厅保留绑定。点对局记录下方的「退出房间」可解除绑定，之后可凭房间号重新加入。原座位保留分数并继续参与计分，不再参与时请房主移除。房主退出后由下一位已绑定的玩家接任，若无人绑定则由下次入座的人接任。</p><h3>同步与纠错</h3><p>每局保存当时的规则。入座者可记账、改规则、修改自己的昵称。展开记录后，记录人或房主可以删除该局。房主可清空记录，在管理玩家中可以改自己的昵称、移除其他玩家。移除后原浏览器身份无法再加入，历史保留。多人同时操作以先提交为准，收到更新请重新核对。仅向信任的牌友分享房间号。计分最多两位小数。</p>`);
}
const num=(key,label,v,max=999999.99,step=.01,min=0)=>`<label>${label}<input type="number" required name="${key}" min="${min}" step="${step}" max="${max}" value="${v}"></label>`;
function settings(){
 const c=config,p=c.mode==='poker';
 modal('rulesForm','房间设置',modes(c.mode)+(p?`<div class="fields">${num('decks','扑克牌副数',c.decks,10,1,1)}${num('free','免计张数',c.free,540,1)}${num('price','每张单价',money(c.price))}
 <div class="cutField"><label><span id="cutTitle">去牌张数</span><input type="checkbox" role="switch" name="cut" ${c.removed?'checked':''}></label><input aria-labelledby="cutTitle" type="number" min="0" max="539" step="1" required name="removed" value="${c.removed}" ${c.removed?'':'disabled'}></div></div><p id="limit" class="muted"></p>`:num('base','麻将底分',money(c.base)))+
 `<div class="line bar"><h3>加分项 · 每次单价</h3>${btn('more','＋ 自定义','compact')}</div><div id="extras">${specials(c).map(it=>extraField(it)).join('')}</div>
 <small>修改只对之后的对局生效。</small>`,'保存设置');limit();
}
function extraField(it={name:'',price:0}){
 return `<div class="row"><input placeholder="项目名称" aria-label="名称" maxlength="12" required value="${esc(it.name)}"><input aria-label="单价" type="number" step=".01" min="0" max="999999.99" required value="${money(it.price)}">${btn('remove','移除','compact')}</div>`;
}
const cents=v=>Math.round(Number(v)*100);
function readConfig(){
 const f=new FormData($('#rulesForm'));
 if(config.mode==='poker')Object.assign(config,{decks:+f.get('decks'),removed:+f.get('removed'),price:cents(f.get('price')),free:+f.get('free')});
 else config.base=cents(f.get('base'));
 config[config.mode==='poker'?'items':'tiles']=Array.from(document.querySelectorAll('#extras .row'),el=>({name:el.children[0].value.trim(),price:cents(el.children[1].value)}));
 return config;
}
function limit(){
 if(!$('#limit'))return;
 const f=$('#rulesForm').elements;
 f.removed.disabled=!f.cut.checked;
 const total=54*f.decks.value-(f.cut.checked?+f.removed.value:0);
 $('#limit').textContent=total>0?`共 ${total} 张 ÷ ${r.players.length} 人，每人上限 ${Math.ceil(total/r.players.length)} 张`:'至少保留一张牌';
}
function score(){
 const c=r.rules,p=c.mode==='poker',a=draft,auto=a.method==='auto';
 modal('scoreForm','记录第 '+(r.history.length+1)+' 局',choice('method',[['auto','按规则计算'],['manual','手动输赢']],a.method)+
 (auto?`<label>本局赢家<select name="winner">${r.players.map((v,i)=>`<option value="${i}" ${i===a.winner?'selected':''}>${esc(v.name)}</option>`).join('')}</select></label>
 <small>${p?'点击选择剩余张数 · 上限 '+cap(c,r.players.length)+' 张':'每人支付倍数 · 未参与支付填 0'}</small>`:'<small>赢填正数，输填负数，不输不赢填 0。</small>')+
 r.players.map((v,i)=>auto&&i===a.winner?'':`<div class="line person"><span>${esc(v.name)}</span>${auto&&p?btn('pick-'+i,a.values[i]+' 张 ▾'):`<input aria-label="${esc(v.name)}" type="number" min="${auto?0:-999999.99}" max="${auto?999:999999.99}" step="${auto?1:.01}" required data-value="${i}" value="${auto?a.values[i]:money(a.values[i])}">`}<span id="out${i}"></span></div>`).join('')+
 (auto&&specials(c).length?`<div class="calc">${specials(c).map((it,i)=>`<div class="bonusRow">
 <span>${esc(it.name)} <small>× ${money(it.price)}</small></span>
 <div class="stepper" role="group" aria-label="${esc(it.name)}次数">
 <button type="button" data-do="less-${i}" aria-label="减少一次">−</button>
 <button type="button" data-do="count-${i}" aria-haspopup="dialog"></button>
 <button type="button" data-do="plus-${i}" aria-label="增加一次">＋</button>
 </div></div>`).join('')}</div>`:'')+'<div class="line" id="sum"></div>','确认记账');preview();
}
function fresh(method='auto'){
 draft={method,winner:0,values:r.players.map(()=>method==='auto'&&r.rules.mode==='mahjong'?1:0),counts:specials(r.rules).map(()=>0)};score();
}
function preview(){
 const c=r.rules,a=draft,auto=a.method==='auto';
 if(auto)a.counts.forEach((count,i)=>{
  const label=$('[data-do="count-'+i+'"]');
  label.textContent=count+' 次 ▾';
  label.classList.toggle('primary',count>0);
  label.previousElementSibling.disabled=count===0;
  label.nextElementSibling.disabled=count===99;
 });
 const bonus=specials(c).reduce((s,v,i)=>s+v.price*a.counts[i],0);
 let total=0;
 a.values.forEach((v,i)=>{
  if(auto&&i===a.winner)return;
  const cost=!auto?v:c.mode==='poker'?-(Math.max(v-c.free,0)*c.price+bonus):v?-(v*c.base+bonus):0;
  total+=cost;$('#out'+i).innerHTML=signed(cost);
 });
 $('#sum').innerHTML=auto?esc(r.players[a.winner].name)+' 赢得 '+signed(-total):'合计（应为 0） '+signed(total);
}
function stale(){
 if(dlg.open&&version!==r?.rev){notify('房间已更新，请关闭后重新操作');return true}
 return false;
}
document.addEventListener('input',e=>{
 const t=e.target;
 if(stale())return;
 if(t.form?.id==='rulesForm')limit();
 if(t.dataset.value!=null){draft.values[t.dataset.value]=draft.method==='manual'?cents(t.value):+t.value;preview()}
});
document.addEventListener('change',e=>{
 const t=e.target;if(stale())return;
 if(t.name==='mode'&&t.form.id==='rulesForm'){readConfig();config.mode=t.value;settings()}
 if(t.name==='method')fresh(t.value);
 if(t.name==='winner'){draft.winner=+t.value;score()}
});
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-do]');if(!b||busy)return;
 const [action,i,v]=b.dataset.do.split('-');
 if(action==='close')return dlg.close();
 if(action==='cancel')return picker.close();
 if(stale()){picker.close();return}
 switch(action){
  case 'help':help();break;
  case 'resume':send('read',{},0,i);break;
  case 'leave':leave();break;
  case 'quit':{
   const next=r.players.find((p,j)=>j!==r.me&&p.taken);
   const transfer=r.me===0?(next?'房主将转给「'+esc(next.name)+'」。':'下一位入座的玩家将成为房主。'):'';
   modal('quitForm','退出房间 '+r.code+'？','<p>将解除你与「'+esc(r.players[r.me].name)+'」的绑定，并从已加入列表移除此房间。</p><p>座位和分数保留，其他人可以认领。'+transfer+'</p><div class="tip">重新加入需要房间号或邀请链接。临时离开请点「返回大厅」。</div>','确认退出');
   break;
  }
  case 'copy':
   try{await navigator.clipboard.writeText(location.href);notify('邀请链接已复制')}catch{prompt('复制邀请链接',location.href)}break;
  case 'seat':modal('seat','认领座位',`确认绑定为「${esc(r.players[i].name)}」？<input type="hidden" name="seat" value="${i}">`,'确认绑定');break;
  case 'add':modal('player','添加玩家',nickname('玩家昵称')+'<small>新玩家可由其他人认领，立即参与后续计分。</small>','添加');break;
  case 'manage':if(r.me===0){manage();break}
  // Non-hosts can only manage their own nickname.
  case 'rename':
   modal('renameForm','修改我的昵称',nickname('新昵称')+'<small>已完成的对局保留当时的昵称。</small>','保存昵称');
   $('#renameForm input').value=r.players[r.me].name;$('#renameForm input').select();break;
  case 'kick':{
   const p=r.players[i];
   modal('kickForm','移除「'+esc(p.name)+'」',`<input type="hidden" name="index" value="${i}">${p.taken?'将解除绑定，该浏览器身份无法再访问此房间，已加入列表也会移除此房间。':'该座位尚未绑定，将直接移除。'}之前的记录保持不变。`,'确认移除');break;
  }
  case 'delete':modal('deleteForm','删除第 '+(+i+1)+' 局',`<input type="hidden" name="index" value="${i}">删除后将重新计算总分，后续局号顺延。此操作无法撤销。`,'确认删除');break;
  case 'clear':modal('clearForm','清空全部记录',`<p>将删除全部 ${r.history.length} 局并清零累计分数。保留玩家和规则，无法恢复。</p><label>输入房间号 ${r.code} 确认<input required name="confirm" inputmode="numeric" pattern="${r.code}" autocomplete="off"></label>`,'确认清空');break;
  case 'rules':config=structuredClone(r.rules);settings();break;
  case 'more':
   if($('#extras').children.length>=12)return notify('最多 12 项');
   $('#extras').insertAdjacentHTML('beforeend',extraField());break;
  case 'remove':b.parentNode.remove();break;
  case 'score':fresh();break;
  case 'less':case 'plus':
   draft.counts[i]=Math.max(0,Math.min(99,draft.counts[i]+(action==='plus'?1:-1)));
   preview();break;
  case 'count':{
   const current=draft.counts[i];
   const numbers=Array.from({length:100},(_,j)=>btn('choose-'+i+'-'+j,j,j===current?'primary':''));
   picker.innerHTML=`<div class="line bar"><h3>${esc(specials(r.rules)[i].name)} · 选择次数</h3>${btn('cancel','取消','compact')}</div>
    <div class="numbers">${numbers.slice(0,12).join('')}</div>
    <details class="moreCounts" ${current>=12?'open':''}><summary>更多次数（12–99）</summary><div class="numbers">${numbers.slice(12).join('')}</div></details>`;
   picker.showModal();picker.scrollTop=0;
   if(current>=12)picker.querySelector('.primary').scrollIntoView({block:'nearest'});
   break;
  }
  case 'choose':draft.counts[i]=+v;picker.close();preview();break;
  case 'pick':
   picker.innerHTML=`<div class="line bar"><h3>${esc(r.players[i].name)} · 剩余张数</h3>${btn('cancel','取消','compact')}</div><div class="numbers">${Array.from({length:cap(r.rules,r.players.length)+1},(_,j)=>btn('number-'+i+'-'+j,j,j===draft.values[i]?'primary':'')).join('')}</div>`;
   picker.showModal();picker.scrollTop=0;break;
  case 'number':draft.values[i]=+v;picker.close();$('[data-do="pick-'+i+'"]').textContent=v+' 张 ▾';preview();break;

 }
});
document.addEventListener('submit',e=>{
 e.preventDefault();if(busy||stale())return;
 const data=Object.fromEntries(new FormData(e.target));
 switch(e.target.id){
  case 'create':send('create',data);break;
  case 'join':send('read',{},0,data.code.trim().toUpperCase());break;
  case 'bind':send('bind',data,r.rev);break;
  case 'seat':send('bind',data,version);break;
  case 'player':send('add',data,version);break;
  case 'rulesForm':send('rules',readConfig(),version);break;
  case 'scoreForm':send('score',draft,version);break;
  case 'renameForm':send('rename',data,version);break;
  case 'quitForm':send('quit',{},version);break;
  case 'kickForm':send('kick',data,version);break;
  case 'deleteForm':send('delete',data,version);break;
  case 'clearForm':send('clear',data,version);break;
 }
});
dlg.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
const invite=location.hash.slice(1).toUpperCase();
home(invite);if(/^(?:[0-9]{4}|[A-F0-9]{10})$/.test(invite))send('read',{},0,invite);else rooms();
