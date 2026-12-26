// Pure name matching. Neither estimate details nor addresses are copied here.
(function(root){
  'use strict';
  const formal=s=>s.replace(/㈱|[（(]株[）)]/g,'株式会社').replace(/㈲|[（(]有[）)]/g,'有限会社');
  const companyWords=/株式会社|有限会社|合同会社|協同組合|一般社団法人|サービス|商事|建設|工業|鉄工|重機|建材|産業|商会|機械|整備|工場|工務店|金属|組合|運輸|造園|林業|運送/;
  const compact=s=>s.normalize('NFKC').replace(/\s+/gu,'').replaceAll('(株)','株式会社');
  const key=rawLabel=>typeof rawLabel==='string'&&rawLabel.length<=512?
    compact(rawLabel).replace(/(?:御中|様)$/u,''):'';
  const safe=s=>typeof s==='string'&&s.length<=256&&
    !/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\ufffd<>\ud800-\udfff]/u.test(s)&&
    !/^[\s'"]*[=@+\-]|(?:https?|javascript|data):|\S+@\S+/iu.test(s.normalize('NFKC'));
  const usable=s=>safe(s)&&/\p{L}/u.test(s)&&!(/^(?:null|undefined|\\n|\(null\)|なし|不明|未定|未入力|同上)$/i.test(s));
  function parse(row){
    if(!row||typeof row!=='object'||Array.isArray(row))return null;
    const raw=row.customer_name,extra=row.customer_honorific??'';
    if(!safe(raw)||!safe(extra))return null;
    let label=raw.trim(),honor=extra.replace(/\s+/g,'');
    if(honor&&honor!=='御中'&&honor!=='様')return null;
    const tail=/(御\s*中|様)$/.exec(label);
    if(tail){
      const attached=tail[1].replace(/\s+/g,'');
      if(honor&&honor!==attached)return null;
      honor=attached;
      label=label.slice(0,tail.index).trimEnd();
      if(/(?:御\s*中|様)$/.test(label))return null;
    }
    if(!usable(label))return null;
    const id=key(label);
    if(!id||id.length>256||!safe(id))return null;
    if(honor!=='様'&&companyWords.test(id)){label=formal(label);if(!honor&&/(株式会社|有限会社|合同会社)/.test(id))honor='御中';}
    return {label,id,honor,org:honor==='御中'||companyWords.test(id)};
  }
  // Recover the split in the original string, including full-width spaces and ㈱.
  // An ambiguous prefix is kept intact for manual review.
  function personSplit(item,companies){
    if(item.honor!=='様'||companies.has(item.id))return null;
    let prefix='';
    for(let i=1;i<item.id.length;i++){
      const candidate=item.id.slice(0,i);
      if(!companies.has(candidate))continue;
      if(prefix)return null;
      prefix=candidate;
    }
    if(!prefix)return null;
    for(let i=1;i<item.label.length;i++){
      if(compact(item.label.slice(0,i))!==prefix)continue;
      const rest=item.label.slice(i);
      if(!companyWords.test(prefix)&&!/^\s/u.test(rest))return null;
      return {company:formal(item.label.slice(0,i).trim()),name:rest.trim()};
    }
    return null;
  }
  function plan({book=[],rows=[],ignored=[]}={}){
    const add=[],companies=new Set(),people=new Set(),orgs=new Set(),blocked=new Set();
    let skipped=0,invalid=0;
    for(const s of Array.isArray(ignored)?ignored:[]){
      const k=key(s);if(k)blocked.add(k);
    }
    function existing(entry){
      if(!entry||typeof entry!=='object')return;
      const company=key(entry.company),name=key(entry.name),id=company+name;
      if(company&&(entry.honor!=='様'||name))companies.add(company);
      // A person's full label is not an entry for either its company or its surname alone.
      if(id)(name||entry.honor==='様'?people:orgs).add(id);
      const original=key(entry.syncKey);
      // The user can edit the honorific as well as the name. A synchronized
      // record represents its original estimate label even after saving and reopening.
      if(original)blocked.add(original);
    }
    for(const entry of Array.isArray(book)?book:[]){
      existing(entry);existing(entry?.initial);
    }
    const parsed=[],titled=new Set();
    for(const row of Array.isArray(rows)?rows:[]){
      const item=parse(row);
      if(!item){invalid++;continue;}
      if(item.honor)titled.add(item.id);
      parsed.push(item);
    }
    // An explicitly titled copy conveys more information than the exact same unlabelled
    // name. Consider it first regardless of the order returned by the service.
    for(const item of parsed)if(item.honor==='御中'||(item.org&&!item.honor&&!titled.has(item.id)))companies.add(item.id);
    for(const item of parsed){
      const {id,label,honor,org}=item;
      if(!honor&&titled.has(id)){skipped++;continue;}
      const split=personSplit(item,companies);
      if(split&&(!usable(split.name)||!usable(split.company))){invalid++;continue;}
      const company=split?split.company:org?label:'';
      const name=split?split.name:org?'':label;
      const sameRole=(name||honor==='様')?people:orgs;
      // A missing suffix cannot distinguish two roles. Never add a second copy based on that alone.
      if(blocked.has(id)||sameRole.has(id)||(!honor&&(people.has(id)||orgs.has(id)))){skipped++;continue;}
      sameRole.add(id);
      const note=split?'見積もりの宛名を会社名と氏名に分けました。対応と敬称を確認し、送付先を入力してください。':
        '見積もりの宛名です。会社名・氏名・敬称を確認し、送付先を入力してください。';
      add.push({name,company,dept:'',honor,joint:'',zip:'',addr:'',addr2:'',group:'取引先',source:'Supabase・見積もり',note,syncKey:id});
    }
    return {add,skipped,invalid};
  }
  root.PartnerNames=Object.freeze({key,plan});
})(typeof window==='undefined'?globalThis:window);

;
(()=>{
'use strict';
const $=id=>document.getElementById(id);
const tag=(name,text,cls)=>{const e=document.createElement(name);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
const button=(text,fn,cls)=>{const b=tag('button',text,cls);b.type='button';b.onclick=fn;return b};
const on=(id,fn)=>$(id).onclick=fn;
const put=(id,t)=>$(id).textContent=t;
const icons={
 cycle:'M3 11a9 9 0 0 1 15.5-5L21 9m0-6v6h-6 M21 13a9 9 0 0 1-15.5 5L3 15m0 6v-6h6',
 estimate:'M5 3h10l4 4v14H5z M14 3v6h5 M8 12h8M8 16h5',
 office:'M3 21V3h12v18 M15 10h6v11H2 M7 7h4M7 11h4M8 21v-5h2v5',
 mail:'M3 5h18v14H3z M3 6l9 7 9-7',picture:'M3 3h18v18H3z M3 17l6-6 5 5 3-3 4 4 M17 8a1.5 1.5 0 1 0 0 .01',
 save:'M4 3h12l5 5v13H3V3z M7 3v6h9V3 M7 21v-8h10v8',folder:'M2 6V4h7l3 3h10v13H2z M2 10h20',
 table:'M3 4h18v16H3z M3 10h18M3 15h18 M10 4v16',help:'M21 12a9 9 0 1 0 0 .01 M9 9a3 3 0 1 1 4 3l-1 2 M12 17h.01',
 plus:'M5 12h14M12 5v14',search:'M17 10a7 7 0 1 0 0 .01 M15 15l6 6',print:'M6 9V3h12v6 M6 17H2V9h20v8h-4 M6 14h12v7H6z M18 12h.1',
 left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7',x:'M5 5l14 14M19 5L5 19',download:'M12 3v13m-5-5 5 5 5-5M3 16v5h18v-5'};
const cleanShell='<!doctype html>\n'+document.documentElement.outerHTML;
document.querySelectorAll('[data-ico]').forEach(e=>e.insertAdjacentHTML('afterbegin','<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+icons[e.dataset.ico]+'"/></svg>'));
// A download request is not proof of a disk write. The snapshot remains local.
let localCsv=null;
function clearCSV(){
 const job=localCsv;
 if(!job)return;
 localCsv=null;
 if(job.url)URL.revokeObjectURL(job.url);
 job.box.remove();job.box.replaceChildren();
}
function saveCSVPanel(after,bytes,filename,description,markSaved=null,auto=true){
 clearCSV();
 const blob=new Blob([bytes],{type:'text/csv;charset=utf-8'});
 const box=tag('section',null,'csvCard'),title=tag('strong',filename),line=tag('div',null,'spread');
 box.id='csvCard';box.setAttribute('aria-label','CSV の保存');
 const job={box,url:''};localCsv=job;
 const valid=()=>localCsv===job&&box.isConnected;
 const state=tag('p','','csvFeedback');state.id='csvState';state.setAttribute('role','status');
 const msg=text=>{if(valid())state.textContent=text};
 const close=button('閉じる',clearCSV,'txt');line.append(title,close);
 const actions=tag('div',null,'flex'),manual=tag('div');manual.hidden=true;
 const retry=tag('a',auto?'CSV をもう一度ダウンロード':'CSV をダウンロード','csvLink');
 retry.id='csvRetry';retry.download=filename;
 const picker=button('保存先を選ぶ',writeFile);picker.id='csvChoose';
 picker.hidden=typeof window.showSaveFilePicker!=='function';
 const copy=button('Excel 用にコピー',pasteToExcel);copy.id='csvExcel';
 const raw=button('CSV の文字を表示',()=>showText(false),'txt');raw.id='csvText';
 const done=button('保存を確認しました',()=>{verified();clearCSV()});
 done.hidden=!markSaved||!auto;done.id='csvDone';
 let committed=false;
 function verified(){
  if(!valid()||committed)return;
  if(markSaved)markSaved();
  committed=true;done.hidden=true
 }
 const note=tag('small','この端末内で処理します。個人情報を含むデータは、管理できる場所に保存してください。');
 actions.append(retry,picker,copy,raw);
 box.append(line,tag('div',description),state,actions,manual,note,done);
 after.after(box);
 try{
  job.url=URL.createObjectURL(blob);
  retry.href=job.url;
  retry.onclick=()=>{
   msg('ブラウザーに保存を依頼しました。ダウンロード一覧（Windows は Ctrl＋J）でファイル名を確認してください。見つからない場合は、下の別の方法を使えます。');
   done.hidden=!markSaved||committed;
   retry.textContent='CSV をもう一度ダウンロード'
  };
  if(auto)retry.click();else msg('内容を確認して、下の保存方法を選んでください。')
 }catch{
  retry.hidden=true;msg('ダウンロードを開始できませんでした。下の別の方法で保存してください。')
 }
 if(!box.hidden&&box.getBoundingClientRect().bottom>innerHeight)box.scrollIntoView({block:'nearest'});
 async function writeFile(){
  picker.disabled=true;
  let stream;
  try{
   const handle=await window.showSaveFilePicker({suggestedName:filename,types:[{description:'CSV ファイル',accept:{'text/csv':['.csv']}}]});
   if(!valid())return;
   if(!/\.csv$/i.test(handle.name)){msg('ファイル名の最後に .csv を付けて保存してください。');return}
   msg('保存しています。画面を閉じずにお待ちください。');
   stream=await handle.createWritable();
   if(!valid()){await stream.abort();return}
   await stream.write(blob);
   await stream.close();stream=null;
   verified();msg('「'+handle.name+'」を保存しました。')
  }catch(e){
   if(stream){try{await stream.abort()}catch{}}
   msg(e.name==='AbortError'?'保存をキャンセルしました。データは画面に残っています。':'ここから保存先を指定できません。ダウンロードか「Excel 用にコピー」をお試しください。')
  }finally{picker.disabled=false}
 }
 // Source CSV already has formula escaping. With tab-separated paste data
 // also strip embedded line breaks/tabs and re-check each individual cell.
 function asTabs(){
  const data=typeof bytes==='string'?new TextEncoder().encode(bytes):bytes;
  const table=BookCSV.read(data,'utf-8','comma');
  const safe=v=>{
   let s=String(v).replace(/[\t\r\n\x00]+/g,' ');
   if(/^[\s\u200b-\u200f\ufeff]*[=+@-]/u.test(s.normalize('NFKC')))s="'"+s;
   return s.startsWith('"')?'"'+s.replaceAll('"','""')+'"':s
  };
  return table.rows.map(row=>row.map(safe).join('\t')).join('\r\n')
 }
 function display(text,excel){
  if(!valid())return;
  const field=tag('textarea');field.id='csvManual';field.readOnly=true;field.spellcheck=false;field.rows=5;
  field.setAttribute('aria-label',excel?'Excel 貼り付け用データ':'保存用の CSV テキスト');
  field.value=text;
  const guide=tag('p',excel?'下の内容を Ctrl＋C でコピーし、Excel の新しいシートの A1 に貼り付けてください。':'下の内容を Ctrl＋C でコピーし、メモ帳に貼り付けます。「名前を付けて保存」で種類を「すべてのファイル」、文字コードを UTF-8、ファイル名を「'+filename+'」にします。');
  const select=()=>{field.focus();field.select()};
  manual.replaceChildren(guide,field,button('すべて選択',select),button('文字を隠す',()=>{manual.hidden=true;manual.replaceChildren()},'txt'));
  manual.hidden=false;select();
  msg('文字を選択しました。Mac のコピーは ⌘＋C です。')
 }
 function showText(excel){
  if(!valid())return;
  try{
   const text=excel?asTabs():typeof bytes==='string'?bytes.replace(/^\uFEFF/,''):new TextDecoder('utf-8').decode(bytes);
   display(text,excel)
  }catch{
   if(excel)showText(false);else msg('表示できる容量を超えました。対象を絞り込んで再度お試しください。')
  }
 }
 async function pasteToExcel(){
  let text;
  try{
   text=asTabs();
   await navigator.clipboard.writeText(text);
   msg('コピーしました。Excel の新しいシートの A1 に貼り付けてください。先頭の 0 を残すには、貼り付け前にセルの表示形式を「文字列」にします。');
   manual.hidden=true;manual.replaceChildren()
  }catch{if(text)display(text,true);else showText(false)}
 }
}

const stateSeed=JSON.parse($('data').textContent);
// Each tab has its own draft, save queue, and server revision.
const onlineEdition=!stateSeed.offline&&(location.protocol==='https:'||location.protocol==='http:');
const cloudState=()=>({version:null,ready:false,saving:false,blocked:false,edit:0,
 timer:null,error:'',label:'読み込み中',warn:false});
const clouds={business:cloudState(),personal:cloudState()};
let purpose=stateSeed.offline&&stateSeed.workspace==='personal'?'personal':'business';
let otherDraft=null,workspaceEpoch=0,loading=false;
const personalGreeting='今年もよろしくお願いします';
const isCompany=()=>purpose==='business'&&!parked;
const initial=stateSeed.book;
const fields={zip:'郵便番号',honor:'敬称',addr:'住所 1',addr2:'住所 2・建物名',company:'会社名・団体名',dept:'部署・役職',name:'氏名',joint:'連名',group:'グループ'};
const keys=[...Object.keys(fields),'source','note'];
const recipientData=r=>Object.fromEntries(keys.map(k=>[k,typeof r?.[k]==='string'?r[k]:'']));
// Only a sender carries a phone. Never add this field to address book rows.
const senderFields={zip:fields.zip,phone:'電話番号（任意）',...fields};
const phoneLimit=32;
const plain=r=>({...recipientData(r),phone:typeof r?.phone==='string'?r.phone.slice(0,phoneLimit):''});
function entry(r){
 const data=recipientData(r);data.group=data.group||'その他';
 const syncKey=data.source==='Supabase・見積もり'?PartnerNames.key(r.syncKey)||PartnerNames.key(data.company+data.name):'';
 return {...data,initial:{...data},syncKey,checked:false,ok:false}
}
const office={phone:stateSeed.officePhone||'',company:'有限会社丹内建機サービス',addr:'岩手県岩手郡岩手町大字土川',addr2:'第2地割17番地192',zip:'028-4423'};
const defaults=()=>({vertical:true,dx:0,dy:0,guides:true,includeSender:true});
const newBack=()=>({theme:'ayame',title:'ごあいさつ',message:'平素よりお世話になり\n心より御礼申し上げます\n\n今後ともどうぞよろしく\nお願い申し上げます',signature:'',photo:'',size:4,fit:'contain'});
let book=initial.map(entry),sender=plain({}),opt=defaults(),back=newBack(),cur=book[0],view=[],face='front',tab='to',dirty=false,revision=0;
let excluded=new Set(),recentPartners=new Set(),parked=null;
const status=t=>put('status',t);
function pending(v){
 dirty=v; $('save').classList.toggle('dirty',v);$('save').title=v?'未保存の変更があります':'作業をファイルに保存';
 put('stateLabel',v?'未保存の変更あり':localLabel())
}
function touch(t){
 pending(true);revision++;if(t)status(t);
 if(sharing()){clouds[purpose].edit++;queueSave(purpose)}
}
const selected=()=>book.filter(r=>r.checked&&r.ok);
const norm=t=>String(t).normalize('NFKC').toLowerCase().replace(/\(株\)/g,'株式会社').replace(/\(有\)/g,'有限会社').replace(/[\s〒ー–－−-]/g,'');
const zipDigits=s=>s.normalize('NFKC').replace(/[〒\s\-−ー]/g,'');
const titleOf=r=>r.name.trim()||r.company.trim()||'宛名未入力';
const named=r=>!!(r.name.trim()||r.company.trim());
const valid=r=>named(r)&&!!r.addr.trim()&&(!r.zip.trim()||/^\d{7}$/.test(zipDigits(r.zip)));
const toRender=r=>({...recipientData(r),zip:zipDigits(r.zip)});
const front=(r,guides)=>drawFront(toRender(r),opt.includeSender?sender:null,{...opt,guides});
const show=(id,v)=>{$(id).hidden=!v};
function active(id,yes){$(id).classList.toggle('active',yes);$(id).setAttribute('aria-pressed',String(yes))}
const dlg=$('dlg'),body=$('dialogBody');
function modal(title,...nodes){
 clearCSV();put('dialogTitle',title);body.replaceChildren(...nodes);if(!dlg.open)dlg.showModal();dlg.scrollTop=0
}
function close(){if(dlg.open)dlg.close();clearCSV()}
on('close',close);dlg.addEventListener('close',()=>{if(!dlg.open){clearCSV();body.replaceChildren()}});
const ask=(title,text,go,label='続ける')=>modal(title,tag('p',text),button(label,()=>{close();go()},'primary'));
const notice=(title,text)=>modal(title,tag('p',text),button('閉じる',close));
function feedGroup(val=$('group').value){
 const pick=$('group');pick.replaceChildren();$('groupNames').replaceChildren();
 const groups=[['all','すべての宛先',book],['selected','選択中',selected()],['ok','確認済み',book.filter(r=>r.ok)],['pending','要確認',book.filter(r=>!r.ok)],['missing','宛名未入力',book.filter(r=>!named(r))],['unaddressed','住所未入力',book.filter(r=>!r.addr.trim())]];
 const sizes=new Map();for(const r of book)sizes.set(r.group,(sizes.get(r.group)||0)+1);
 if(recentPartners.size)groups.push(['recentPartners','同期で追加',book.filter(r=>recentPartners.has(r))]);
 for(const [v,t,list] of groups)pick.add(new Option(t+'　'+list.length+' 件',v));
 for(const [g,n] of sizes){pick.add(new Option((g||'未分類')+'　'+n+' 件','g:'+g));$('groupNames').append(new Option(g,g))}
 pick.value=val||'all';if(pick.selectedIndex<0)pick.value='all'
}
function visible(){
 const q=norm($('search').value),g=$('group').value;
 return book.filter(r=>(g==='all'||g==='recentPartners'&&recentPartners.has(r)||g==='selected'&&r.checked||g==='ok'&&r.ok||g==='pending'&&!r.ok||g==='missing'&&!named(r)||g==='unaddressed'&&!r.addr.trim()||g==='g:'+r.group)&&(!q||norm([r.name,r.company,r.dept,r.joint,r.zip,r.addr,r.addr2].join(' ')).includes(q)))
}
function refreshNames(auto=false,scroll=false){
 feedGroup();view=visible();
 const names=$('names'),top=names.scrollTop;names.replaceChildren();
 if(auto&&view.length&&!view.includes(cur)){cur=view[0];fillPerson()}
 if(!view.length)names.append(tag('div','表示できる宛先がありません。条件を変更してください。','empty note'));
 const pos=view.indexOf(cur);put('count',view.length+' 件');put('position',pos<0?'表示外':(pos+1)+' ／ '+view.length);
 $('prev').disabled=pos<=0;$('next').disabled=pos<0||pos>=view.length-1;
 const n=selected().length;
 for(const r of view){
  const wrap=tag('div',null,'entry'+(r===cur?' focus':'')),c=tag('input'),b=button('',()=>focusRecord(r));
  c.type='checkbox';c.checked=r.checked;c.setAttribute('aria-label',titleOf(r)+' を選択');c.onchange=()=>{c.checked=r.checked;toggle(r)};
  b.append(tag('span',titleOf(r)),tag('small',r.group+'　'+(r.name&&r.company?r.company:(r.addr||'住所未入力'))));
  b.title=[r.company,r.name,r.addr].filter(Boolean).join('　');b.setAttribute('aria-current',String(r===cur));
  const dot=tag('i',null,'dot'+(r.ok?' ready':''));dot.title=r.ok?'確認済み':'要確認';wrap.append(c,b,dot);names.append(wrap)
 }
 names.scrollTop=top;
 if(scroll){const node=names.querySelector('.focus');if(node){const a=node.getBoundingClientRect(),b=names.getBoundingClientRect();if(a.top<b.top||a.bottom>b.bottom)names.scrollTop+=a.top-b.top-b.height/2+a.height/2}}
 $('selectAll').disabled=!view.some(r=>r.ok&&!r.checked);$('clearSel').disabled=!n;
 put('only','選択中 '+n+' 件');put('selection','選択中 '+n+' 件');
 $('print').lastChild.textContent=face==='front'?(n?'宛名を印刷　'+n+' 件':'印刷へ'):'裏面だけ印刷';
 updateConfirm()
}
function issues(r){
 const a=[];
 if(!named(r))a.push('氏名または会社名を入力してください。');
 if(!r.addr.trim())a.push('住所を入力してください。');
 else if(!/[0-9０-９一二三四五六七八九十]+(?:丁目|番地|号)|[0-9０-９]/.test(r.addr+r.addr2))a.push('番地などを確認してください。');
 if(!r.zip.trim())a.push('郵便番号は空欄です。');
 else if(!/^\d{7}$/.test(zipDigits(r.zip)))a.push('郵便番号は7桁で入力してください。');
 if(!r.honor&&!/(様|御中|先生|殿|さま)$/.test(r.name||r.company))a.push('敬称は空欄です。');
 if(/滝沢村|玉山村|西根町|玉山区/.test(r.addr))a.push('旧地名の可能性があります。');
 return a.join(' ')
}
const orgKey=s=>s.normalize('NFKC').replace(/[\s　]/g,'').replace(/\(株\)/g,'株式会社').replace(/\(有\)/g,'有限会社');
function addressMatches(){
 if(!cur.company.trim()||cur.addr.trim()||cur.addr2.trim()||cur.zip.trim()||cur.source!=='Supabase・見積もり')return [];
 const org=orgKey(cur.company),matches=new Map();
 for(const r of book){
  if(r===cur||!r.company.trim()||orgKey(r.company)!==org||!r.addr.trim()||r.group==='香典記録')continue;
  const id=JSON.stringify([r.zip,r.addr,r.addr2].map(v=>v.normalize('NFKC').trim()));
  const rank=x=>(x.ok?2:0)+(x.source==='Supabase・見積もり'?0:1);
  if(!matches.has(id)||rank(r)>rank(matches.get(id)))matches.set(id,r)
 }
 return [...matches.values()]
}
function reviewAddress(){
 const nodes=[tag('p','同じ社名の住所候補です。支店や送付先が一致するか原本と照合してください。印刷のチェックは入りません。','notice')];
 for(const r of addressMatches()){
  const item=tag('div',null,'csvCard');
  item.append(tag('b',r.company),tag('div',[r.zip,r.addr,r.addr2].filter(Boolean).join('　')),tag('small',r.source+'　'+r.note),button('この住所を入力',()=>{
   if(!addressMatches().includes(r))return;
   close();Object.assign(cur,{zip:r.zip,addr:r.addr,addr2:r.addr2,checked:false,ok:false});
   fillPerson();refreshNames();touch('住所候補を入力しました。番地・支店と送付の可否を確認してから選択してください。')
  }));
  nodes.push(item)
 }
 modal('同じ会社の住所候補',...nodes,button('入力せずに戻る',close))
}
const addrMatch=button('同じ会社の住所候補を確認',reviewAddress,'text');
addrMatch.id='addrMatch';addrMatch.hidden=true;$('sourceBox').append(addrMatch);
function updateConfirm(){
 addrMatch.hidden=!addressMatches().length;
 put('mark',cur.ok?'確認済み':'要確認');$('mark').classList.toggle('verified',cur.ok);
 put('warning',issues(cur));put('choose',cur.checked?'印刷の選択を外す':cur.ok?'この宛先を選択':'確認して印刷対象に追加');
 $('choose').disabled=!valid(cur);$('choose').classList.toggle('primary',!cur.checked);$('remove').disabled=book.length<=1
}
function focusRecord(r){
 cur=r;fillPerson();switchFace('front');switchTab('to');refreshNames(false,true);
 if(innerWidth<=790)$('canvas').scrollIntoView({block:'start'})
}
function tick(r,v){r.checked=v;refreshNames();status(v?'選択しました。チェックした宛先だけを印刷できます。':'印刷対象から外しました。')}
function toggle(r){
 if(r.checked){tick(r,false);return}
 if(r.ok&&valid(r)){tick(r,true);return}
 cur=r;fillPerson();switchFace('front');switchTab('to');refreshNames();
 const block=tag('div',null,'notice');block.append(tag('b',[r.company,r.dept,r.name,r.honor,r.joint].filter(Boolean).join('　')||'宛名未入力'),tag('div',[r.zip,r.addr,r.addr2].filter(Boolean).join('　')),tag('small',r.source),tag('small',r.note));
 const warn=tag('p',(r.group==='香典記録'?'香典の記録です。はがきを送ってよい相手かご確認ください。 ':'')+issues(r),'warning');
 const edit=button('宛先を編集する',()=>{close();$('toPane').scrollIntoView({block:'nearest'});$(named(r)?'r_addr':'r_name').focus()});
 const okay=button('内容を確認して選択',()=>{close();r.ok=true;touch();tick(r,true)},'primary');okay.id='acceptRecipient';okay.disabled=!valid(r);
 const nodes=[block,warn];
 if(named(r)&&issues(r).includes('敬称は空欄')){
  const h=r.name.trim()?'様':'御中';
  nodes.push(button('敬称に「'+h+'」を付ける',()=>{r.honor=h;touch();toggle(r)}))
 }
 modal('この宛先を印刷対象に加えますか',...nodes,okay,edit)
}
function render(){
 const svg=face==='front'?front(cur,opt.guides):drawBack(back);
 $('paper').innerHTML=svg;paintNoteFrame();syncFlow();
 const bad=face==='back'&&!!$('paper').querySelector('[data-overflow="true"]');
 put('backWarn',bad?(back.noteMode?'枠に収まりません。文字を小さくするか、枠を広げてください。':'文字が収まりません。改行や文章を減らしてください。'):back.noteMode&&!back.noteText?.trim()?'追い刷り用の挨拶文を入力してください。':'');
 $('getPng').disabled=bad||!!(back.noteMode&&!back.noteText?.trim())
}
function resize(){
 const box=$('stage'),w=Math.max(1,Math.min(box.clientWidth-4,box.clientHeight/1.48,610));
 $('paper').style.width=w+'px';$('paper').style.height=w*1.48+'px'
}
new ResizeObserver(resize).observe($('stage'));
function switchFace(type){
 face=type;const a=type==='front';
 $('app').classList.toggle('back',!a);active('frontTab',a);active('backTab',!a);
 for(const k of ['faceTools','guideWrap','guideHint','nav'])show(k,a);
 show('backTools',!a);show('backHead',!a);show('selection',a);$('editor').scrollTop=0;
 $('print').lastChild.textContent=a?(selected().length?'宛名を印刷　'+selected().length+' 件':'印刷へ'):'裏面だけ印刷';
 render()
}
function switchTab(t){tab=t;for(const k of ['to','from','align']){active(k+'Tab',t===k);show(k+'Pane',t===k)}$('editor').scrollTop=0}
function makeForm(prefix,container){
 for(const [k,label] of Object.entries(prefix==='s'?senderFields:fields)){
  if(prefix==='s'&&(k==='honor'||k==='group'))continue;
  const l=tag('label',label,['addr','addr2','company'].includes(k)?'wide':''),inp=tag(k==='honor'?'select':'input');
  inp.id=prefix+'_'+k;
  if(k==='honor')for(const h of ['','様','御中','先生','殿','さま'])inp.add(new Option(h||'なし',h));
  else{inp.maxLength=k==='zip'?15:k.startsWith('addr')?120:80;inp.autocomplete='off';inp.spellcheck=false}
  if(k==='phone'){inp.type='tel';inp.maxLength=phoneLimit;inp.placeholder='市外局番から入力'}
  inp.oninput=()=>{
   const r=prefix==='r'?cur:sender;r[k]=inp.value;
   if(prefix==='r'){
    const before=r.checked;
    r.checked=false;r.ok=false;
    if(k==='group')put('source',(r.group||'未分類')+'　'+r.source);
    refreshNames();touch(before?'変更した宛先のチェックを外しました。内容を再確認してください。':'宛名を更新しました。送付前にもう一度ご確認ください。')}
   else touch('差出人の変更を全宛先に反映しました。');
   render()
  };
  if(k==='group'){inp.setAttribute('list','groupNames');inp.maxLength=40}
  l.append(inp);$(container).append(l)
 }
}
function fillPerson(){
 for(const k of Object.keys(fields)){
  const input=$('r_'+k);
  if(k==='honor'&&![...input.options].some(o=>o.value===cur.honor))input.add(new Option(cur.honor,cur.honor));
  input.value=cur[k]
 }
 put('source',(cur.group||'未分類')+'　'+cur.source);put('memo',cur.note||'入力した内容を確認してください。');
 updateConfirm();render()
}
function sync(){
 loadHeader();
 for(const k of Object.keys(senderFields))if($('s_'+k))$('s_'+k).value=sender[k];
 $('guide').checked=opt.guides;$('includeSender').checked=opt.includeSender;
 for(const k of ['dx','dy'])syncOffset(k);
 active('vert',opt.vertical);active('hori',!opt.vertical);
 for(const k of ['theme','title','message','signature','size','fit'])$(k).value=back[k];
 show('fitWrap',!!back.photo);$('clearPhoto').disabled=!back.photo;put('sizeVal',back.size+' mm');noteControls();fillPerson()
}
const groupNames=tag('datalist');groupNames.id='groupNames';$('toPane').append(groupNames);
makeForm('r','personFields');makeForm('s','senderFields');
on('frontTab',()=>switchFace('front'));on('backTab',()=>switchFace('back'));
for(const t of ['to','from','align'])on(t+'Tab',()=>switchTab(t));
for(const [id,v] of [['vert',true],['hori',false]])on(id,()=>{
 if(face==='front')opt.vertical=v;else back[flowKey(back)]=v;
 touch();render()
});
$('guide').onchange=()=>{opt.guides=$('guide').checked;render()};
$('includeSender').onchange=()=>{opt.includeSender=$('includeSender').checked;touch();render()};
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const offsetValue=value=>clamp(Number(value)||0,-15,15);
const offsetKey=()=>'hagaki:offsets:'+purpose;
const purposeLabel=(mode=purpose)=>mode==='personal'?'個人用':'会社用';
function restoreOffsets(fromStorage=true){
 // Keep existing workspace values unless this device has a saved calibration.
 if(parked||stateSeed.offline){
  put('offsetHint','このファイルの印刷位置は「保存」でファイルに残せます。')
 }else{
  put('offsetHint',purposeLabel()+'の印刷位置をこの端末に保存します。');
  try{
   const values=fromStorage?JSON.parse(localStorage.getItem(offsetKey())):null;
   for(const k of ['dx','dy'])if(Number.isFinite(values?.[k]))opt[k]=offsetValue(values[k])
  }catch{
   put('offsetHint','端末の印刷位置を読み込めません。')
  }
 }
 for(const k of ['dx','dy'])syncOffset(k);
 render()
}
function saveOffsets(){
 if(parked||stateSeed.offline)return;
 try{
  localStorage.setItem(offsetKey(),JSON.stringify({dx:opt.dx,dy:opt.dy}));
  put('offsetHint',purposeLabel()+'の印刷位置をこの端末に保存しました。')
 }catch{
  put('offsetHint','端末に保存できません。「保存」から作業データを残してください。')
 }
}
function syncOffset(k){
 $(k).value=opt[k];
 $(k+'Preset').value=opt[k]%5===0?String(opt[k]):''
}
for(const k of ['dx','dy']){
 const input=$(k),preset=$(k+'Preset');
 for(let n=-15;n<=15;n+=5)preset.add(new Option((n>0?'+':'')+n+' mm',String(n)));
 input.oninput=()=>{
  // Don't overwrite the last valid offset while typing a minus sign or decimal.
  const value=input.valueAsNumber;
  if(!Number.isFinite(value)||input.validity.rangeOverflow||input.validity.rangeUnderflow)return;
  opt[k]=value;preset.value=value%5===0?String(value):'';
  saveOffsets();touch();render()
 };
 input.onblur=()=>syncOffset(k);
 preset.onchange=()=>{opt[k]=Number(preset.value);syncOffset(k);saveOffsets();touch();render()}
}
on('zero',()=>{opt.dx=opt.dy=0;saveOffsets();touch();sync()});
$('search').oninput=$('group').onchange=()=>{refreshNames(true);$('names').scrollTop=0};
on('only',()=>{$('search').value='';$('group').value=$('group').value==='selected'?'all':'selected';refreshNames(true)});
on('prev',()=>focusRecord(view[view.indexOf(cur)-1]));on('next',()=>focusRecord(view[view.indexOf(cur)+1]));
on('choose',()=>toggle(cur));on('clearSel',()=>{for(const r of book)r.checked=false;refreshNames();status('すべての選択を解除しました。')});
on('selectAll',()=>{for(const r of view)if(r.ok)r.checked=true;refreshNames();status('表示中の確認済みの宛先を選びました。')});
function startAt(r){$('search').value='';feedGroup('all');focusRecord(r)}
on('add',()=>{if(book.length>=3000)return notice('住所録の上限','3,000 件まで登録できます。');const g=$('group').value;const r=entry({group:g.startsWith('g:')?g.slice(2):purpose==='personal'?'個人':'新規',honor:purpose==='personal'?'様':'',source:'手入力'});book.unshift(r);startAt(r);touch('新しい宛先を入力してください。');$('r_name').focus()});
on('undo',()=>ask('この宛先を元に戻す','開いたときの内容に戻し、選択を外します。',()=>{Object.assign(cur,cur.initial,{ok:false,checked:false});startAt(cur);touch('元に戻しました。')},'元に戻す'));
on('remove',()=>ask('この住所録から外す',titleOf(cur)+' を作業中の住所録から外します。'+(sharing()?'オンラインの住所録にも反映します。':'元のファイルは変わりません。')+(cur.syncKey?' この宛名は自動同期からも除外します。':''),removePartner,'外す'));
// Each design has its own editable message and picture. Recipient checkboxes are shared.
const cardsDefault=()=>[
 {...newBack(),label:'季節のごあいさつ'},
 {...newBack(),theme:'plain',label:'お礼状',title:'御礼',message:'このたびはお心遣いをいただき\n誠にありがとうございました\n\n心より御礼申し上げます'},
 {...newBack(),theme:'plum',label:'新年のごあいさつ',title:'謹賀新年',message:'旧年中は大変お世話になりました\n皆様のご健康とご多幸を\n心よりお祈り申し上げます\n\n本年もよろしくお願いいたします'}
];
const officeCards=()=>purpose==='personal'?[]:[
 {...newBack(),theme:'plain',label:'ご相談へのお礼',title:'御礼',message:'このたびはご相談をいただき\n誠にありがとうございました\n\nご不明な点がございましたら\nどうぞお気軽にご連絡ください',signature:office.company},
 {...newBack(),theme:'ayame',label:'修理後のごあいさつ',title:'ごあいさつ',message:'先日はご利用いただき\n誠にありがとうございました\n\nその後の調子はいかがでしょうか\n気になる点がございましたら\nお気軽にご相談ください',signature:office.company}
];
const emptyCard=label=>({...newBack(),label,title:'',message:'',theme:'plain'});
let cards=cardsDefault(),card=0,photoGeneration=0;
function updatePicker(){
 $('cardPick').replaceChildren();
 cards.forEach((v,i)=>$('cardPick').add(new Option(v.label||'無題のはがき',String(i))));
 $('cardPick').value=String(card)
}
function activateCard(i,edit=true){
 photoGeneration++;card=i;back=cards[card];updatePicker();$('cardName').value=back.label;sync();
 if(edit){switchFace('back');status('「'+(back.label||'無題')+'」を編集中です。宛先の選択はそのままです。')}
}
$('cardPick').onchange=()=>activateCard(+$('cardPick').value);
$('cardName').oninput=()=>{back.label=$('cardName').value;updatePicker();touch()};
function appendCard(c){
 if(cards.length>=60)return notice('はがきの上限','1つの作業ファイルに保存できるはがきは60枚です。');
 cards.push(c);activateCard(cards.length-1);touch();
 if(innerWidth<=790)$('canvas').scrollIntoView({block:'start'})
}
function addCard(){
 const field=tag('input');field.placeholder='例　引っ越しのお知らせ';field.maxLength=44;field.id='newLabel';
 const start=tag('select');start.add(new Option('白紙から作る','blank'));start.add(new Option('今のはがきを複製','clone'));
 cardsDefault().concat(officeCards()).forEach((v,i)=>start.add(new Option(v.label,String(i))));
 const label=tag('label','はがきの名前');label.append(field);
 modal('はがきを追加',label,start,button('作成する',()=>{
  const val=field.value.trim()||'はがき '+(cards.length+1),t=start.value;
  close();appendCard({...((t==='clone'?back:t==='blank'?emptyCard(val):cardsDefault().concat(officeCards())[+t])),label:val})
 },'primary'));field.focus()
}
on('newCard',addCard);
on('manage',()=>{
 const del=button('このはがきを外す',()=>ask('はがきを外す','「'+back.label+'」を作業中の一覧から外します。',()=>{cards.splice(card,1);activateCard(Math.max(0,card-1));touch()},'外す'),'danger');
 del.disabled=cards.length===1;
 modal('はがきの管理',tag('b',back.label||'無題'),button('名前・文面を編集',()=>{close();switchFace('back');$('cardName').focus()}),button('このはがきを複製',()=>{close();appendCard({...back,label:back.label.slice(0,39)+' の控え'})}),del)
});
for(const k of ['theme','title','message','signature','fit','size']){
 $(k).oninput=()=>{back[k==='message'?messageKey(back):k]=k==='size'?+$(k).value:$(k).value;put('sizeVal',back.size+' mm');touch();render()}
}
on('clearText',()=>ask('文字を消す','現在のはがきから見出し、本文、署名を消します。',()=>{back.topWords=back.title=back.message=back.signature='';sync();touch()},'消す'));
on('photo',()=>$('photoFile').click());on('clearPhoto',()=>{photoGeneration++;back.photo='';touch();sync()});
async function photoData(file){
 if(!file||file.size>32*1024*1024||!/^image\/(?:png|jpe?g|webp|bmp|gif)$/i.test(file.type))throw Error('形式とサイズを確認してください。');
 const url=URL.createObjectURL(file);
 try{
  const img=new Image();img.src=url;await img.decode();
  const w=img.naturalWidth,h=img.naturalHeight;
  if(!w||!h||w*h>65000000)throw Error('画像が大きすぎます。');
  const c=tag('canvas'),s=Math.min(1,1800/Math.max(w,h));c.width=Math.max(1,Math.round(w*s));c.height=Math.max(1,Math.round(h*s));
  const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);
  return c.toDataURL('image/jpeg',.85)
 }finally{URL.revokeObjectURL(url)}
}
async function setImage(file){
 const id=++photoGeneration;status('写真を読み込んでいます…');
 try{const photo=await photoData(file);if(id!==photoGeneration)return;
 back.photo=photo;back.theme='photo';sync();touch('写真を配置しました。元の写真はそのままです。')}
 catch{notice('写真を開けませんでした','32 MB 以下の JPEG・PNG・WebP を選び直してください。')}
}
function fileInput(id,fn){$(id).onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)fn(f)}}
fileInput('photoFile',setImage);
const nextYear=new Date().getFullYear()+1;
const zodiac=y=>'子丑寅卯辰巳午未申酉戌亥'[(y-4)%12];
const topKeys=['topArt','topYear','topWords','topSize','topAlign','topColor'];
function headerData(src={}){
 return {
  topArt:['none','sheep','stamp','blossom','image'].includes(src.topArt)?src.topArt:'none',
  topYear:Number.isInteger(src.topYear)&&src.topYear>=1900&&src.topYear<=2200?src.topYear:nextYear,
  topWords:typeof src.topWords==='string'?src.topWords.slice(0,24):'',
  topSize:Math.min(12,Math.max(4,Number(src.topSize)||8)),
  topAlign:['start','end','middle'].includes(src.topAlign)?src.topAlign:'middle',
  topColor:['red','blue','dark','gold'].includes(src.topColor)?src.topColor:'red',
  topImage:typeof src.topImage==='string'&&/^data:image\/jpeg;base64,\/9j\/[a-z0-9+/]+=*$/i.test(src.topImage)?src.topImage:''
 }
}
function updateHeader(){
 show('topSettings',!!back.topWords?.trim());
 show('yearRow',back.topArt==='stamp');
 show('logoRow',back.topArt==='image');
 $('removeLogo').disabled=!back.topImage;
 put('pickLogo',back.topImage?'画像を変更':'上部の画像を選ぶ');
 put('topScale',(back.topSize||8)+' mm');
}
function loadHeader(){
 const data=headerData(back);
 if(![...$('topYear').options].some(v=>+v.value===data.topYear))$('topYear').add(new Option(data.topYear+'年　'+zodiac(data.topYear),String(data.topYear)));
 for(const k of topKeys)$(k).value=data[k];
 updateHeader()
}
for(let y=nextYear-2;y<nextYear+12;y++)$('topYear').add(new Option(y+'年　'+zodiac(y)+'年',String(y)));
for(const k of topKeys)$(k).oninput=()=>{
 back[k]=k==='topSize'||k==='topYear'?Number($(k).value):$(k).value;
 if(k==='topArt'&&back.topArt!=='image')back.topImage='';
 if(k==='topArt'&&back.topArt==='stamp'&&!back.topYear)back.topYear=+$('topYear').value;
 updateHeader();touch();render()
};
on('pickLogo',()=>$('logoFile').click());
on('removeLogo',()=>{back.topImage='';back.topArt='none';loadHeader();touch();render()});
fileInput('logoFile',async f=>{
 const item=back,gen=photoGeneration;
 try{
  const pic=await photoData(f);
  if(item!==back||gen!==photoGeneration||back.topArt!=='image')return;
  back.topImage=pic;loadHeader();touch('上部に画像を追加しました。');render()
 }catch{notice('上部に画像を配置できません','32 MB 以下の画像をお選びください。')}
});
put('makeYear',nextYear+'年の年賀状を追加');
on('makeYear',()=>{
 appendCard({...newBack(),...headerData(),theme:'plum',label:nextYear+'年　'+zodiac(nextYear)+'年のご挨拶',
  topWords:'謹賀新年',topSize:9,topArt:zodiac(nextYear)==='未'?'sheep':'stamp',title:'',
  message:(purpose==='personal'?'皆様にとって笑顔の多い一年になりますように\n'+personalGreeting:'旧年中は格別のご厚情を賜り\n心より御礼申し上げます\n本年もよろしくお願い申し上げます')+'\n\n'+nextYear+'年　元旦',
  signature:(sender.company||sender.name||'').slice(0,50)});
 $('topDesign').open=true;$('editor').scrollTop=0
});

// The reference photo is a temporary, screen-only layer. Do not put it in
// a card, the synced workspace, the output SVG, or a print job.
const underlays=new WeakMap();
const sheetFor=card=>{
 if(!underlays.has(card))underlays.set(card,{show:true});
 return underlays.get(card)
};
function showStock(el,card,enabled=sheetFor(card).show){
 if(!card.noteMode||!enabled)return;
 const layer=tag('img',null,'stockLayer');
 layer.alt='';layer.draggable=false;
 if(el.id==='paper')layer.id='stockUnderlay';
 layer.src=sheetFor(card).pic||$('stockGuide').src;
 el.prepend(layer)
}
function refreshStock(){
 const info=sheetFor(back);
 showStock($('paper'),back);
 show('stockCustom',!!info.pic);
 active('stockToggle',info.show);
 active('stockFrame',!!info.frame);
 put('stockFrame',info.frame?'調整を終える':'位置を調整');
 put('stockToggle',info.show?'文字だけ見る':'背景を表示');
 put('stockInfo',(info.pic?'選んだ写真はこの画面だけで使い、保存・送信しません。':'写真をもとに再現した羊の見本です。')+'印刷するのは挨拶文だけです。')
}
function stockZoom(){
 const box=tag('div',null,'stockLarge');box.id='stockLarge';
 let displayPhoto=true;
 const actions=tag('div',null,'stockRow');
 const toggle=markedButton('stockCompare','',()=>{displayPhoto=!displayPhoto;display()});
 const scale=markedButton('stockScale','拡大',()=>{scale.textContent=box.classList.toggle('full')?'全体を見る':'拡大'});
 function display(){
  box.innerHTML=drawBack(back);showStock(box,back,displayPhoto);
  toggle.textContent=displayPhoto?'文字だけ見る':'背景を表示';
  toggle.setAttribute('aria-pressed',displayPhoto);
 }
 actions.append(toggle,scale,button('編集に戻る',close,'primary'));display();
 const info=box.querySelector('[data-overflow="true"]')?'枠に入りきらない部分があります。文字サイズか枠を調整してください。':
  (sheetFor(back).pic?'選択した写真':'写真をもとに再現した見本')+'に重ねて表示しています。印刷されるのは挨拶文だけです。';
 modal('仕上がりプレビュー',box,actions,tag('small',info,'stockCaption'))
}
on('stockZoom',stockZoom);on('stockZoomBar',stockZoom);
on('stockToggle',()=>{const info=sheetFor(back);info.show=!info.show;info.frame=false;render()});
on('stockFrame',()=>{
 const info=sheetFor(back);
 info.frame=!info.frame;
 if(info.frame)info.show=true;
 render();
 status(info.frame?'青い枠をドラッグして位置を調整できます。':'枠を隠しました。挨拶文の仕上がりをご確認ください。');
 if(innerWidth<=790)$('canvas').scrollIntoView({block:'start'})
});
on('stockPick',()=>$('stockFile').click());
on('stockEdit',()=>{const info=sheetFor(back);if(info.photo)adjustStock(info.photo,info.points)});
on('stockReset',()=>{underlays.delete(back);render();status('選んだ写真を外し、羊の見本に戻しました。')});
function fitCircle(){
 const original=back.noteText;
 Object.assign(back,window.postcardNoteOptions({noteMode:true,vertical:back.vertical,noteText:original?.trim()?original:purpose==='personal'?personalGreeting:undefined}));
 Object.assign(sheetFor(back),{show:true,frame:false});
 noteControls();render();touch('左下に縦書きで配置しました。「位置を調整」で文面を移動できます。');
 if(innerWidth<=790)$('canvas').scrollIntoView({block:'start'})
}
on('photoFit',fitCircle);
on('circleStart',fitCircle);
function openSheepSample(){
 const sample={...emptyCard('未年の年賀状　左下に縦書きの挨拶文'),...window.postcardNoteOptions({noteMode:true})};
 cards.unshift(sample);activateCard(0);status('左下に縦書きの挨拶文を入れました。印刷するのは挨拶文だけです。');
 if(innerWidth<=790)$('canvas').scrollIntoView({block:'start'})
}
fileInput('stockFile',async file=>{
 const target=back,gen=++photoGeneration;
 try{
  const src=await photoData(file),photo=new Image();
  photo.src=src;await photo.decode();
  if(gen!==photoGeneration||target!==back||face!=='back'||!back.noteMode)return;
  adjustStock(photo);
 }catch{if(gen===photoGeneration)notice('写真を読み込めません','32 MB 以下の JPEG・PNG・WebP を選んでください。')}
});
// Project the 100 × 148 mm sheet onto four clockwise points on the photo.
// It is sampled once when the user confirms, never during dragging or printing.
function stockProjection(points){
 const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=points;
 const dx1=x1-x2,dx2=x3-x2,dx3=x0-x1+x2-x3;
 const dy1=y1-y2,dy2=y3-y2,dy3=y0-y1+y2-y3;
 const det=dx1*dy2-dx2*dy1;
 const g=(dx3*dy2-dx2*dy3)/det,h=(dx1*dy3-dx3*dy1)/det;
 return [x1*(1+g)-x0,x3*(1+h)-x0,x0,y1*(1+g)-y0,y3*(1+h)-y0,y0,g,h]
}
function stockRectify(img,points){
 const src=tag('canvas'),dst=tag('canvas');
 const w=src.width=img.naturalWidth,h=src.height=img.naturalHeight;
 const width=dst.width=800,height=dst.height=1184;
 const s=src.getContext('2d'),t=dst.getContext('2d');
 s.drawImage(img,0,0);
 const pixels=s.getImageData(0,0,w,h).data;
 const out=t.createImageData(width,height);
 const [a,b,c,d,e,f,g,i]=stockProjection(points);
 for(let y=0,o=0;y<height;y++){
  const v=(y+.5)/height;
  for(let x=0;x<width;x++,o+=4){
   const u=(x+.5)/width,q=g*u+i*v+1;
   const px=Math.floor((a*u+b*v+c)*w/q),py=Math.floor((d*u+e*v+f)*h/q);
   const ix=4*(py*w+px);
   const ok=px>=0&&px<w&&py>=0&&py<h;
   for(let k=0;k<3;k++)out.data[o+k]=ok?pixels[ix+k]:255;
   out.data[o+3]=255
  }
 }
 t.putImageData(out,0,0);return dst.toDataURL('image/jpeg',.93)
}
function adjustStock(photo,previous){
 const ratio=photo.naturalWidth/photo.naturalHeight;
 const whole=[[0,0],[1,0],[1,1],[0,1]];
 const sampleCorners=[[115/720,259/1280],[611/720,232/1280],[747/720,972/1280],[0,992/1280]];
 const box=tag('div'),outer=tag('div',null,'stockFit'),err=tag('small','','warning');
 box.id='stockCorners';outer.append(box);
 box.style.aspectRatio=photo.naturalWidth+' / '+photo.naturalHeight;
 box.style.width='min(100%, '+Math.max(100,ratio*42*innerHeight/100)+'px)';
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 const border=document.createElementNS(svg.namespaceURI,'polygon');
 svg.setAttribute('viewBox','0 0 100 100');svg.setAttribute('preserveAspectRatio','none');
 svg.setAttribute('aria-hidden','true');border.setAttribute('vector-effect','non-scaling-stroke');
 border.setAttribute('stroke','#00ebbb');border.setAttribute('stroke-width','2');
 border.setAttribute('fill','#0084771a');svg.append(border);
 photo.alt='位置合わせする写真';photo.draggable=false;box.append(photo,svg);
 const actions=tag('div',null,'stockRow'),presets=tag('div',null,'stockRow');
 let points;
 const apply=markedButton('stockApply','背景に使う',()=>{
  try{
   const pic=stockRectify(photo,points);
   underlays.set(back,{photo,points,pic,show:true});
   close();render();status('写真は位置合わせ用です。印刷されるのは挨拶文だけです。');
   if(innerWidth<=790)$('canvas').scrollIntoView({block:'start'})
  }catch{err.textContent='写真を表示できません。小さい画像でお試しください。'}
 },'primary');
 function redraw(){
  handles.forEach((btn,i)=>{btn.style.left=points[i][0]*100+'%';btn.style.top=points[i][1]*100+'%'});
  border.setAttribute('points',points.map(([x,y])=>[x*100,y*100].join(',')).join(' '));
  const aligned=points.every(([x,y],i)=>{
   const [X,Y]=points[(i+1)%4],[u,v]=points[(i+2)%4];
   return (X-x)*(v-y)-(Y-y)*(u-x)>.015
  });
  apply.disabled=!aligned;err.textContent=aligned?'':'四隅を左上から時計回りに並べてください。'
 }
 function preset(list){points=list.map(p=>p.slice());redraw()}
 function move(i,x,y){points[i]=[clamp(x,-.04,1.04),clamp(y,-.04,1.04)];redraw()}
 const handles=['左上','右上','右下','左下'].map((name,i)=>{
  const btn=button(String(i+1),()=>{});btn.setAttribute('aria-label',name+'の角を移動');
  btn.onpointerdown=e=>{if(e.isPrimary&&e.button===0){e.preventDefault();btn.setPointerCapture(e.pointerId)}};
  btn.onpointermove=e=>{
   if(!btn.hasPointerCapture(e.pointerId))return;
   const r=box.getBoundingClientRect();move(i,(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height)
  };
  btn.onkeydown=e=>{
   const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
   if(!delta)return;
   e.preventDefault();const step=e.shiftKey?.02:.002;
   move(i,points[i][0]+delta[0]*step,points[i][1]+delta[1]*step)
  };
  box.append(btn);return btn
 });
 preset(previous||whole);
 presets.append(button('写真全体',()=>preset(whole)),button('撮影した見本の位置',()=>preset(sampleCorners)));
 actions.append(button('キャンセル',close),apply);
 err.setAttribute('role','status');
 const tip=tag('p','①左上から時計回りに、青い点をはがきの四隅に合わせます。ドラッグまたは矢印キーで動かせます。');tip.id='stockTip';
 modal('写真の中のはがきを合わせる',tip,presets,outer,err,actions)
}

// The print/PNG SVG never contains the editable blue frame.
function messageKey(c){return c.noteMode?'noteText':'message'}
function flowKey(c){return c.noteMode?'noteVertical':'vertical'}
const presets={circle:[22,78,19,52],left:[14,73,35,56],right:[51,73,35,56],base:[15,91,70,41],center:[21,43,58,62]};
const rectKeys=['noteX','noteY','noteW','noteH'];
function syncFlow(){
 const v=face==='front'?opt.vertical:!!back[flowKey(back)];
 active('vert',v);active('hori',!v);
 $('direction').setAttribute('aria-label',face==='front'?'宛名の書き方':'挨拶文の書き方');
}
function noteControls(){
 const activeNote=!!back.noteMode;
 show('notePanel',activeNote);
 $('backTools').classList.toggle('stock',activeNote);
 active('designMode',!activeNote);active('noteMode',activeNote);
 $('message').value=back[messageKey(back)]||'';
 put('messageName',activeNote?'追い刷りする挨拶文':'挨拶文');
 $('getPng').lastChild.textContent=activeNote?'追い刷り用の文字を PNG で保存':'裏面を PNG で保存';
 if(activeNote)syncRect();
 syncFlow()
}
function syncRect(){
 $('noteX').max=93-back.noteW;$('noteY').max=141-back.noteH;
 for(const k of [...rectKeys,'noteSize'])$(k).value=back[k];
 put('noteSizeVal',back.noteSize+' mm');
 $('notePreset').value=Object.keys(presets).find(k=>presets[k].every((v,i)=>v===back[rectKeys[i]]))||'custom'
}
function paintNoteFrame(){
 const visible=face==='back'&&back.noteMode;
 show('noteHint',visible);show('stockZoomBar',visible);
 put('backHead',visible?'':'裏面の仕上がり');
 if(!visible)return;
 refreshStock();
 if(!sheetFor(back).frame)return;
 const frame=tag('div');frame.id='noteOutline';
 frame.setAttribute('aria-hidden','true');
 Object.assign(frame.style,{left:back.noteX+'%',top:back.noteY/1.48+'%',width:back.noteW+'%',height:back.noteH/1.48+'%'});
 $('paper').append(frame);
}
function changeStock(value){
 if(!!back.noteMode===value)return;
 if(value&&purpose==='personal'&&back.noteText==null)back.noteText=personalGreeting;
 sheetFor(back).frame=false;
 Object.assign(back,window.postcardNoteOptions(back),{noteMode:value});
 noteControls();render();
 touch(value?'はがきに重ねて仕上がりを確認できます。挨拶文だけを印刷します。':'元のデザインに戻しました。追い刷りの文面と位置は残ります。')
}
on('noteMode',()=>changeStock(true));on('designMode',()=>changeStock(false));
on('useDesignMessage',()=>ask('通常の挨拶文を使う','追い刷りの本文を、通常の裏面の挨拶文に置き換えます。',()=>{
 back.noteText=back.message||'';noteControls();render();touch('文章が枠内に収まることを確認してください。')
},'置き換える'));
function moveNote(fields){
 Object.assign(back,window.postcardNoteOptions({...back,...fields}));
 syncRect();render();touch('追い刷り位置を更新しました。印刷前にプレビューをご確認ください。')
}
$('notePreset').onchange=()=>{
 if($('notePreset').value==='circle')return fitCircle();
 const box=presets[$('notePreset').value];if(box)moveNote(Object.fromEntries(rectKeys.map((k,i)=>[k,box[i]])))
};
for(const k of rectKeys)$(k).onchange=()=>{
 const v=$(k).valueAsNumber;
 if(!Number.isFinite(v))return syncRect();
 moveNote({[k]:Math.round(2*v)/2})
};
$('noteSize').oninput=()=>moveNote({noteSize:+$('noteSize').value});
let dragNote=null;
const paperPane=$('paper');
paperPane.addEventListener('pointerdown',e=>{
 if(e.target.id!=='noteOutline'||!e.isPrimary||e.button!==0)return;
 const rect=paperPane.getBoundingClientRect();
 if(!rect.width||!rect.height)return;
 e.preventDefault();paperPane.setPointerCapture(e.pointerId);
 dragNote={id:e.pointerId,rect,card:back,left:back.noteX,top:back.noteY,x:e.clientX,y:e.clientY}
});
paperPane.addEventListener('pointermove',e=>{
 const d=dragNote;
 if(!d||d.id!==e.pointerId||d.card!==back||face!=='back'||!back.noteMode)return;
 const x=Math.round(2*(d.left+(e.clientX-d.x)*100/d.rect.width))/2;
 const y=Math.round(2*(d.top+(e.clientY-d.y)*148/d.rect.height))/2;
 if(x!==back.noteX||y!==back.noteY)moveNote({noteX:x,noteY:y})
});
for(const event of ['pointerup','lostpointercapture','pointercancel'])paperPane.addEventListener(event,e=>{
 if(dragNote?.id===e.pointerId)dragNote=null
});

// Drafts stay inside this dialog until the user explicitly applies the text.
{
 const previousGreeting = new WeakMap();
 const examples = [
  ['short','年賀のひと言','旧年中はお力添えをいただき\nありがとうございました\n本年もよろしくお願いいたします'],
  ['personal','お礼のひと言','先日は早めにご連絡くださり\nとても助かりました。\nありがとうございました。'],
  ['repair','修理後のごあいさつ','先日は修理をご依頼いただき\nありがとうございました。\n\nその後、機械の調子はいかがですか。\n気になる音や動きがありましたら\nいつでもご連絡ください。'],
  ['consult','ご相談へのお礼','先日はお忙しい中、お時間をいただき\nありがとうございました。\n\nお話しした内容でご不明な点があれば\nどうぞお気軽にお尋ねください。'],
  ['thanks','日頃の感謝','いつもお力添えをいただき\nありがとうございます。\n\n皆様に支えていただいていることに\n心より感謝申し上げます。'],
  ['newyear','年賀のごあいさつ','旧年中は大変お世話になり\n誠にありがとうございました\n\n皆様のご健勝とご多幸をお祈りし\n本年もよろしくお願い申し上げます'],
  ['summer','暑中お見舞い','暑中お見舞い申し上げます\n\n暑い日が続いておりますが\nいかがお過ごしでしょうか。\nどうぞお体を大切にお過ごしください。'],
  ['blank','白紙から書く','']
 ];
 $('greet').setAttribute('aria-haspopup','dialog');
 on('greet',()=>{
  const target=back, keyText=messageKey(target), keyFlow=flowKey(target);
  const original=target[keyText]||'', originalFlow=!!target[keyFlow];let vertical=originalFlow;
  const options=[['current','今の本文を編集',original],...(purpose==='personal'?[
   ['family','家族・友人へのひと言','お元気ですか\n今年も会えるのを楽しみにしています'],
   ['short','年賀のひと言',personalGreeting],
   ['blank','白紙から書く','']
  ]:examples)];
  const undo=previousGreeting.get(target);
  if(undo && undo.keyText===keyText && undo.after===original)options.splice(1,0,['previous','変更前の本文に戻す',undo.before]);
  const drafts=new Map(options.map(([key,,message])=>[key,{message,note:''}]));
  const pane=tag('section',null,'greetComposer'), fields=tag('div',null,'greetFields');
  const kind=tag('select'),draft=tag('textarea'),note=tag('input');
  const proof=tag('div'),error=tag('p','','warning'),count=tag('output');
  kind.id='greetKind';draft.id='greetText';note.id='greetNote';
  proof.id='greetProof';count.id='greetCount';error.id='greetError';
  error.setAttribute('role','status');
  for(const [key,label] of options)kind.add(new Option(label,key));
  function field(label,control){
   const title=tag('label',label);
   title.htmlFor=control.id;
   fields.append(title,control);
   control.autocomplete='off'
  }
  field('用途に合わせて文例を選ぶ',kind);
  const flow=tag('div',null,'switch sm');flow.id='greetFlow';
  const v=markedButton('greetVert','縦書き',()=>{vertical=true;check()});
  const h=markedButton('greetHori','横書き',()=>{vertical=false;check()});
  flow.append(v,h);fields.append(flow);
  field('本文',draft);
  draft.rows=6;draft.placeholder='ここに挨拶文を書いてください';
  field('結びに添えるひと言（任意）',note);
  note.placeholder='例　早めにご連絡くださり助かりました。';
  for(const control of [draft,note])control.setAttribute('aria-describedby','greetCount greetError');
  const meter=tag('div',null,'greetMeter');
  meter.append(count,error);fields.append(meter);
  pane.append(fields,proof);
  const actions=tag('div',null,'greetActions');
  const apply=markedButton('greetApply','裏面に入れる',()=>{
   if(target!==back||target[keyText]!==original||messageKey(target)!==keyText){
    return notice('本文が変更されました','現在のはがきを確認し、もう一度挨拶文を開いてください。')
   }
   const message=check();
   if(apply.disabled)return;
   previousGreeting.set(target,{keyText,before:original,after:message});
   close();
   target[keyFlow]=vertical;
   $('message').value=message;
   $('message').dispatchEvent(new Event('input',{bubbles:true}));
   status(target.noteMode?'挨拶文だけを印刷します。':'挨拶文を裏面に入れました。見出しと署名もご確認ください。');
   if(innerWidth<=790)$('canvas').scrollIntoView({block:'start'})
  },'primary');
  actions.append(markedButton('greetCancel','キャンセル',close),apply);
  function check(){
   v.setAttribute('aria-pressed',vertical);h.setAttribute('aria-pressed',!vertical);
   const tail=note.value.trim();
   let message=draft.value;
   if(tail){
    // Keep a closing date at the bottom of an existing New Year's greeting.
    const date=message.match(/\n+[^\n]{0,15}元旦\s*$/);
    const body=(date?message.slice(0,date.index):message).trimEnd();
    message=[body,tail].filter(Boolean).join('\n\n')+(date?date[0]:'')
   }
   count.textContent=message.length+' / 170 字';
   const long=message.length>170;
   const svg=long?'':drawBack({...target,[keyText]:message,[keyFlow]:vertical});
   proof.innerHTML=svg;
   if(svg&&target.noteMode)showStock(proof,target);
   if(long)proof.textContent='文章を短くすると仕上がりが表示されます。';
   const overflow=svg.includes('data-overflow="true"');
   error.textContent=long?'あと'+(message.length-170)+'字減らしてください。':overflow?(target.noteMode?'枠に収まりません。文章を短くするか、元の画面で枠を広げてください。':'文字が収まりません。行数や文字数を減らしてください。'):'';
   apply.disabled=long||overflow||!message.trim()||(message===original&&vertical===originalFlow);
   return message
  }
  let key='current';
  function pick(){
   const next=drafts.get(kind.value);
   if(!next)return;
   key=kind.value;draft.value=next.message;note.value=next.note;
   check()
  }
  kind.onchange=pick;
  draft.oninput=note.oninput=()=>{
   drafts.set(key,{message:draft.value,note:note.value});check()
  };
  pick();
  modal('挨拶文をつくる',pane,tag('small',target.noteMode?'追い刷りでは、入力した文面だけが印刷されます。':'選んだ宛先すべてに同じ本文が入ります。絵柄・見出し・署名はそのままです。'),actions);
  kind.focus({preventScroll:true})
 })
}

function printList(doPrint){
 const a=selected();
 if(!a.length)return notice('宛先を選んでください','印刷する相手のチェック欄を押し、住所を確認して「内容を確認して選択」を押します。');
 const ul=tag('div',null,'picked');
 for(const r of a){
  const line=tag('div'),cell=tag('span');
  cell.append(tag('b',[r.company,r.dept,r.name,r.honor,r.joint].filter(Boolean).join('　')),tag('small',[r.zip,r.addr,r.addr2].join('　')));
  line.append(cell,button('外す',()=>{tick(r,false);if(selected().length)printList(doPrint);else close()}));ul.append(line)
 }
 const warning=a.filter(r=>issues(r)).length,koden=a.filter(r=>r.group==='香典記録').length;
 const info=tag('p',[(koden?'香典記録 '+koden+' 件を含みます。':''),warning?'番地・郵便番号・敬称などに確認点がある宛先 '+warning+' 件。':'','絞り込みで隠れている選択分も含みます。'].join(' '),'notice');
 const nodes=[ul,info];
 if(doPrint){
  nodes.push(button('裏面と一緒に両面印刷',duplexPanel));
  nodes.push(tag('p','用紙「はがき 100 × 148 mm」、余白なし、倍率100％、片面印刷、ヘッダー・フッターなし。まず1枚だけ試し刷りしてください。'));
  if(opt.includeSender&&sender.zip&&!/^\d{7}$/.test(zipDigits(sender.zip)))nodes.push(tag('p','差出人の郵便番号を7桁に直すか、空欄にしてください。','warning'));
  else{
   if(a.length>1)nodes.push(button('先頭の1枚だけ試し刷り',()=>printFront(a.slice(0,1))));
   nodes.push(button('宛名面を '+a.length+' 枚プレビュー',()=>printFront(a),'primary'))
  }
 }else nodes.push(button('一覧に戻る',close,'primary'));
 modal((doPrint?'宛名面の印刷確認　':'選択した宛先　')+a.length+' 件',...nodes)
}
function printFront(a){
 if(!a.length||a.some(r=>!r.ok||!r.checked||!valid(r)))return notice('宛先を再確認してください','未確認の宛先は印刷できません。');
 doPrint(a.map(r=>front(r,false)),null,()=>{
  const confirmed=markedButton('printedFront','宛名面を確認したので裏面へ',()=>{switchFace('back');backOnly(a.length)},'primary');
  modal('宛名面の印刷結果を確認',tag('p','裏面も印刷するときは、宛名のインクをよく乾かしてから、はがきを裏返してください。キャンセルした場合は宛名面からやり直せます。'),
   tag('small','今回の宛名面は '+a.length+' 枚です。裏面は1回に20枚まで印刷できます。'),
   confirmed,button('宛名面をやり直す',()=>printFront(a)),button('ここで終了',close))
 },()=>printList(true))
}
// First show the actual job, including guide removal, page order and back inset.
// Printing is always a second, explicit action from the preview.
function doPrint(items,reverse=null,callback=null,goBack=null){
 let page=0;
 const sheet=tag('div',null,'proofSheet'),nav=tag('div',null,'between');
 const label=tag('strong');label.setAttribute('aria-live','polite');
 const prev=markedButton('proofPrev','前へ',()=>{page--;draw()});
 const next=markedButton('proofNext','次へ',()=>{page++;draw()});
 nav.append(prev,label,next);
 let withStock=false;
 const preview=markedButton('stockOnProof','背景と重ねて確認',()=>{withStock=!withStock;draw()});
 const hasStock=items.some(svg=>svg.includes('data-stock="true"'));
 function draw(){
  const svg=items[page],backSide=svg.includes('data-overflow=');
  sheet.innerHTML=svg;
  const stockPage=svg.includes('data-stock="true"');
  preview.hidden=!stockPage;
  if(stockPage&&withStock)showStock(sheet,back,true);
  preview.textContent=withStock?'印刷する文字だけを見る':'背景と重ねて確認';
  preview.setAttribute('aria-pressed',String(withStock));
  sheet.classList.toggle('insetBack',svg===reverse&&needsBackInset(reverse));
  label.textContent=(backSide?'裏面':'宛名面')+'　'+(page+1)+' / '+items.length;
  prev.disabled=page===0;next.disabled=page===items.length-1
 }
 draw();
 const run=markedButton('proofPrint','印刷・PDF保存',()=>sendPrint(items,reverse,callback),'primary');
 const buttons=tag('div',null,'demoActions');
 buttons.append(button(goBack?'設定に戻る':'編集に戻る',goBack||close));
 if(items[0]!==reverse&&items[1]===reverse)buttons.append(markedButton('proofSettings','印刷方法を選ぶ',()=>duplexPanel()));
 buttons.append(run);
 const hint=items.length>1&&items[0]!==reverse&&items[1]===reverse?'宛名面・裏面の順です。実際に印刷する場合は印刷画面で「自動両面・長辺とじ」を選びます。':'片面印刷・1部で印刷します。';
 modal('印刷プレビュー',sheet,nav,...(hasStock?[preview]:[]),tag('small',(reverse&&!needsBackInset(reverse)?'裏面は挨拶文だけを印刷します。倍率100％、余白なしに設定してください。':'')+hint+' 用紙は、はがき 100 × 148 mm。印刷画面には全 '+items.length+' ページが渡ります。'),buttons)
}

;
// Browser print dialogs also fire afterprint on cancellation. Keep the two
// faces as separate jobs, and require the user to inspect the physical sheet.
function feedGuide(face,turn=false){
 const frontSide=face==='front', side=frontSide?'宛名面':'裏面（挨拶文）';
 const row=tag('div',null,'feedGuide');
 const icon=tag('div',null,'feedDiagram');
 icon.setAttribute('aria-hidden','true');
 icon.innerHTML='<svg viewBox="0 0 100 118" fill="none"><path d="M5 27v86h90V27" stroke="#7ca0b6" stroke-width="2"/><rect x="22" y="21" width="56" height="83" rx="2" fill="#fffef9"/>'+
  (frontSide?'<circle cx="50" cy="44" r="11" fill="#e4a555"/><path d="M31 59 Q40 44 50 54 T70 56V60H31" fill="#336a63"/><path d="M32 70H68M32 78H66M32 86H54" stroke="#506070" stroke-width="2"/>':
  '<path d="M29 28H37V39H29Z" stroke="#cc6157"/><path d="M44 30h29" stroke="#d56a61" stroke-dasharray="3 1" stroke-width="5"/><path d="M66 41V78M60 41V65M49 48V88M44 48V79M33 69V95" stroke="#193846" stroke-width="2"/>')+
  '<text x="50" y="14" text-anchor="middle" fill="#96f4d9" font-size="12" font-weight="600">奥</text></svg>';
 const text=tag('div');
 text.append(tag('strong',side+'を下にする'),tag('p',turn?'インクが乾いたら、上下を変えずに左右に裏返します。':'上段カセットの中央に縦向きで置きます。'),
 tag('p','郵便番号欄のある短辺を奥に。'+(frontSide?'絵柄の面が上です。':'宛名面が上です。')));
 icon.append(tag('small','上から見た図'));
 row.append(icon,text);
 return row
}
function sheetSettings(){
 return tag('p','MG6330 上段カセット　｜　はがき 100 × 148 mm、縦、片面、等倍、1部。余白なし、ヘッダー・フッターなし。用紙の種類は印刷する面に合わせます。','sheetSettings')
}
function backOnly(sheets=1){
 if(!checkBack())return;
 const n=selected().length;
 const picker=tag('select');picker.id='backCopies';
 for(let i=1;i<=20;i++)picker.add(new Option(i+' 枚',String(i)));
 picker.value=String(Math.min(20,sheets));
 const label=tag('label','今回の枚数');label.append(picker);
 const controls=tag('div',null,'backCounts');controls.append(label);
 if(n>1&&n<=20)controls.append(button('選択中の '+n+' 枚に合わせる',()=>{picker.value=String(n);update()}));
 const preview=markedButton('backOnlyProof','',async()=>{
  if(preview.disabled)return;
  const design=back,epoch=photoGeneration,quantity=Number(picker.value);
  if(!Number.isInteger(quantity)||quantity<1||quantity>20)return;
  preview.disabled=true;
  try{
   await decodePictures(design);
   if(!dlg.open||!body.contains(preview)||design!==back||epoch!==photoGeneration)return;
   const reverse=drawBack(back);
   doPrint(Array(quantity).fill(reverse),reverse,null,()=>backOnly(quantity))
  }catch{if(body.contains(preview))notice('画像を印刷できません','使用する画像を入れ直してください。')}
  finally{preview.disabled=false}
 },'primary');
 function update(){preview.textContent='裏面 '+picker.value+' 枚をプレビュー'}
 picker.onchange=update;update();
 modal('裏面だけ印刷',tag('b',back.noteMode?'余白に追い刷り・挨拶文のみ':back.label||'無題'),tag('p','宛名を印刷済みの場合は、乾かしてから裏返してください。宛先を選ばずに印刷できます。'),
  feedGuide('back'),controls,tag('small','まず1枚で向きを確認してください。指定した枚数分のページを作るので、印刷画面は1部のままにします。'),
  sheetSettings(),preview,button('宛名面も印刷する',duplexPanel))
}

;
// The browser supplies ordered 100 x 148 mm pages. The operating system
// and the Canon driver control the actual sheet feed and duplex setting.
function needsBackInset(svg){return !!svg&&!svg.includes('data-stock="true"')}
function checkBack(){
 if(back.noteMode){
  if(!back.noteText?.trim()){notice('挨拶文が空です','追い刷りする文面を入力してください。');return false}
  if(drawBack(back).includes('data-overflow="true"')){
   notice('枠に入りません','文字を小さくするか枠を広げ、全文が表示されることを確認してください。');return false
  }
  return true
 }
 if(drawBack(back).includes('data-overflow="true"')){
  notice('本文を短くしてください','裏面の改行や文章を減らしてから印刷してください。');return false
 }
 const hasArt=['sheep','stamp','blossom'].includes(back.topArt)||back.topArt==='image'&&back.topImage;
 if(!hasArt&&!back.photo&&['photo','plain'].includes(back.theme)&&
   ![back.topWords,back.title,back.message,back.signature].some(t=>t?.trim())){
  notice('白紙です','裏面に写真か文章を入れてください。');return false
 }
 return true
}
function decodePictures(design){
 if(design.noteMode)return Promise.resolve();
 return Promise.all([design.photo,design.topImage].filter(Boolean).map(async url=>{
  const image=new Image();image.src=url;await image.decode();
  if(!image.naturalWidth||image.naturalWidth*image.naturalHeight>65000000)throw Error()
 }))
}
let afterJob=null;
function sendPrint(items,reverse=null,callback=null){
 const area=$('printArea'),templates=new Map();
 area.replaceChildren();afterJob=callback;
 for(const svg of items){
  // Clone, so large embedded photographs are parsed once per print job.
  if(templates.has(svg)){area.append(templates.get(svg).cloneNode(true));continue}
  const p=tag('div');p.innerHTML=svg;
  if(reverse===svg&&needsBackInset(reverse))p.className='insetBack';
  templates.set(svg,p);area.append(p)
 }
 close();
 requestAnimationFrame(()=>requestAnimationFrame(()=>window.print()))
}
window.addEventListener('afterprint',()=>{
 $('printArea').replaceChildren();
 const fn=afterJob;afterJob=null;
 if(fn&&!dlg.open)fn()
});
function duplexPanel(quick=false){
 const all=selected();
 if(!all.length)return modal('両面印刷の準備',tag('p','宛先のチェック欄で内容を確認し、印刷する相手を選んでください。'),
  button('宛先を選ぶ',()=>{close();switchFace('front');switchTab('to');$('book').scrollIntoView({block:'nearest'})},'primary'));
 if(opt.includeSender&&sender.zip&&!/^\d{7}$/.test(zipDigits(sender.zip)))return notice('差出人の郵便番号をご確認ください','郵便番号を7桁に直すか、空欄にしてください。');
 if(!checkBack())return;
 const reverse=drawBack(back);
 const lead=tag('div',null,'pairSummary'),covers=tag('div',null,'sheets'),ident=tag('div');
 const title=tag('b',back.noteMode?'余白に追い刷り':back.label||'無題'),tally=tag('small'),first=tag('span');
 ident.append(title,tally,first);lead.append(covers,ident);
 const modes=tag('div',null,'switch printModes');
 const automatic=markedButton('autoMode','自動両面',()=>switchMode(false)),manual=markedButton('manualMode','手動で2回',()=>switchMode(true));
 modes.append(manual,automatic);
 const batches=tag('div',null,'grid'),from=tag('select'),count=tag('select');
 from.id='batchStart';count.id='batchCount';
 const rangeField=(text,input)=>{const label=tag('label',text);label.append(input);batches.append(label)};
 rangeField('開始位置',from);rangeField('今回の枚数',count);
 all.forEach((r,i)=>from.add(new Option((i+1)+'　'+titleOf(r),String(i))));
 const showList=tag('details',null,'printDetails'),caption=tag('summary'),names=tag('div',null,'picked');
 showList.append(caption,names);
 const setup=tag('section',null,'driverSteps'),actions=tag('section',null,'printActions');
 const settings=tag('details',null,'printDetails');
 settings.append(tag('summary','Windows・Mac の自動両面設定'),
  tag('p','Windows　システムの印刷画面で Canon のプロパティを開き、「ページ設定」で「両面印刷」「自動」をオンにします。印刷領域は「等倍で印刷する」。'),
  tag('p','Mac　詳細を表示し「両面印刷ととじしろ」で「両面印刷」を選びます。AirPrint などで選べない場合は「手動で2回」を使います。'),
  tag('p','両面の設定は印刷画面で行います。1ページ／面、1部、正順、ヘッダーとフッターなし、ブラウザーの余白なし。ドライバーのフチなし印刷はオフ。'),
  tag('small','自動は通常の郵便はがき用です。インクジェット紙・光沢紙は手動で、各面に合った用紙の種類を選びます。普通紙を切って給紙しないでください。'));
 let hand=quick!==true,list=[],busy=false;
 const order=tag('select');order.id='sideOrder';
 order.add(new Option('裏面から（キヤノン推奨）','back'));
 order.add(new Option('宛名面から','front'));
 order.onchange=()=>paint(hand);
 const orderLabel=tag('label','刷る順番','stepOrder');orderLabel.append(order);
 const sideName=mode=>mode==='front'?'宛名面':'裏面';
 function switchMode(next){
  if(hand===next)return;
  hand=next;collect(Number(count.value))
 }
 function finish(run,start,again){
  const next=start+run.length;
  const bottom=tag('div',null,'printActions');
  bottom.append(button('同じ面をやり直す',again),button('編集に戻る',close));
  if(next<all.length)bottom.append(markedButton('nextBatch',(next+1)+' 件目から続ける',()=>{
   from.value=String(next);display();collect()
  },'primary'));
  modal('印刷結果の確認',tag('p',run.length+' 枚の仕上がりを確認してください。印刷をキャンセルしたときは、同じ面をやり直せます。'),bottom)
 }
 // Each step keeps the exact same recipient slice. Do not advance after
 // closing the OS dialog unless the user explicitly confirms the flip.
 function flip(run,start,firstSide,token){
  const second=firstSide==='front'?'back':'front';
  const check=tag('input');check.type='checkbox';check.id='turned';
  const label=tag('label',null,'flipConfirm');
  label.append(check,document.createTextNode(sideName(firstSide)+'の印刷を確認し、乾かして裏返した '+run.length+' 枚をセットしました'));
  const retry=()=>job(firstSide,run,start,1,token);
  const next=markedButton('manualSecond','② '+sideName(second)+' '+run.length+' 枚をプレビュー',()=>{
   if(check.checked)job(second,run,start,2,token,()=>flip(run,start,firstSide,token))
  },'primary');
  next.disabled=true;check.onchange=()=>{next.disabled=!check.checked};
  modal('はがきを裏返す',tag('p','① '+sideName(firstSide)+'を印刷できたら、同じはがきを上段カセットの中央に戻します。'),
   feedGuide(second,true),sheetSettings(),label,next,
   button('キャンセルしたので①をやり直す',retry),button('ここで終了',close))
 }
 const job=async(mode,run=list.slice(),start=Number(from.value),step=0,token=photoGeneration,goBack=display)=>{
  if(busy)return;
  const validSet=()=>token===photoGeneration&&run.length&&run.every(r=>valid(r)&&r.checked&&r.ok&&book.includes(r));
  if(!validSet())return notice('宛先を再確認してください','はがきと選択中の宛先を確認し、もう一度やり直してください。');
  busy=true;
  const current=body.firstElementChild;
  try{
   if(mode!=='front')await decodePictures(back);
   if(!dlg.open||body.firstElementChild!==current||!validSet())return;
   const pages=[];
   for(const r of run){
    if(mode!=='back')pages.push(front(r,false));
    if(mode!=='front')pages.push(reverse)
   }
   doPrint(pages,reverse,()=>{
    if(!validSet())return;
    if(step===1)flip(run,start,mode,token);
    else finish(run,start,()=>job(mode,run,start,step,token,goBack))
   },goBack)
  }catch{notice('画像を印刷できません','裏面の写真や上部の画像を入れ直してください。')}
  finally{busy=false}
 };
 function paint(next){
  hand=next;
  settings.hidden=hand;settings.open=false;
  active('autoMode',!hand);active('manualMode',hand);
  const n=list.length,firstPage=front(list[0],false);
  const a=tag('div'),b=tag('div',null,needsBackInset(reverse)?'insetBack':'');
  a.innerHTML=firstPage;b.innerHTML=reverse;
  covers.replaceChildren(...(hand&&order.value==='back'?[b,a]:[a,b]));
  tally.textContent='選択 '+all.length+' 件のうち '+(+from.value+1)+'〜'+(+from.value+n)+' 件目';
  first.textContent='先頭　'+titleOf(list[0]);
  const caution=list.filter(r=>issues(r)||r.group==='香典記録').length;
  caption.textContent='印刷する宛先 '+n+' 件を確認'+(caution?'　注意 '+caution+' 件':'');
  names.replaceChildren();
  for(const r of list){
   const line=tag('div'),cell=tag('span');
   cell.append(tag('b',[r.company,r.dept,r.name,r.honor,r.joint].filter(Boolean).join('　')),tag('small',[r.zip,r.addr,r.addr2].join('　')));
   const note=(r.group==='香典記録'?'香典記録です。送付可否をご確認ください。 ':'')+issues(r);
   if(note)cell.append(tag('p',note,'warning'));
   line.append(cell);names.append(line)
  }
  showList.classList.toggle('attention',!!caution);
  if(list.some(r=>r.group==='香典記録'))showList.open=true;
  actions.replaceChildren();
  if(hand){
   const face=order.value,second=face==='front'?'back':'front';
   setup.replaceChildren(orderLabel,feedGuide(face),tag('strong','① '+sideName(face)+'　　② 裏返して'+sideName(second)),sheetSettings(),
    tag('small','まず1枚で向きを確認してください。インクを乾かしてから、画面の案内に沿って裏返します。1回20枚まで。'));
   if(n>1)actions.append(markedButton('manualSample','先頭の1枚で両面を試す',()=>job(face,list.slice(0,1),Number(from.value),1)));
   actions.append(markedButton('manualFirst','① '+sideName(face)+' '+n+' 枚をプレビュー',()=>job(face,list.slice(),Number(from.value),1),'primary'));
  }else{
   setup.replaceChildren(tag('strong','Canon PIXUS MG6330　｜　上段カセット'),
    tag('p','通常の郵便はがき用。宛名面を下、郵便番号欄を奥にして中央に縦置きします。'),
    tag('p','印刷画面でサイズ・種類とも「はがき」。縦・自動両面・長辺とじ・とじしろ 0 mm・等倍を選びます。'),
    tag('small','100 × 148 mm　／　宛名面・裏面の順に '+n*2+' ページ。フチなしはオフ。'));
   if(n>1)actions.append(markedButton('autoTest','先頭の1枚を試し刷り',()=>job('auto',list.slice(0,1))));
   actions.append(markedButton('autoPrint','両面 '+n+' 枚をプレビュー',()=>job('auto'),'primary'))
  }
  if(Math.abs(opt.dx)>1||Math.abs(opt.dy)>1)setup.append(tag('p','印刷位置を調整中です。用紙の端の文字切れにご注意ください。','warning'));
 }
 function collect(previous){
  count.replaceChildren();
  for(let n=1;n<=Math.min(hand?20:40,all.length-Number(from.value));n++)count.add(new Option(n+' 枚',String(n)));
  count.selectedIndex=previous?Math.min(previous,count.length)-1:count.length-1;pick()
 }
 function pick(){
  list=all.slice(+from.value,+from.value+Number(count.value));paint(hand)
 }
 function display(){
  modal('両面印刷',lead,modes,...(all.length>1?[batches]:[]),showList,setup,actions,settings);
  if(count.length)paint(hand)
 }
 from.onchange=()=>collect();count.onchange=pick;
 display();collect();if(quick===true&&all.length<=40)job('auto');
}
on('quickProof',()=>duplexPanel(true));
on('duplex',()=>duplexPanel());

on('selection',()=>printList(false));
on('print',()=>{
 if(face==='front')return printList(true);
 backOnly()
});
function download(blob,filename){
 const url=URL.createObjectURL(blob),a=tag('a',filename,'csvLink');
 a.href=url;a.download=filename;
 return a
}
function offer(blob,filename,tip,snapshot=-1){
 const a=download(blob,filename);
 const ok=button('保存を確認しました',()=>{if(!sharing()&&snapshot===revision)pending(false);close()});
 modal('ファイルの保存',tip,a,tag('small','ブラウザーのダウンロード一覧でご確認ください。保存が始まらない場合は上のファイル名を押してください。'),ok);
 dlg.addEventListener('close',()=>setTimeout(()=>URL.revokeObjectURL(a.href),30000),{once:true});
 a.click()
}
on('getPng',async()=>{
 const u=URL.createObjectURL(new Blob([drawBack(back)],{type:'image/svg+xml;charset=utf-8'}));
 try{
  const image=new Image();image.src=u;await image.decode();
  const c=tag('canvas');c.width=1181;c.height=1748;c.getContext('2d').drawImage(image,0,0,1181,1748);
  const b=await new Promise(r=>c.toBlob(r,'image/png'));if(!b)throw Error();
  offer(b,'はがき_裏面.png',tag('p','印刷用の画像を 1,181 × 1,748 ピクセルで出力しました。'))
 }catch{notice('保存できませんでした','写真と文字の量を確認してください。')}finally{URL.revokeObjectURL(u)}
});
function currentData(draft=captureDraft()){
 const {purpose,book,excluded,sender,opt,cards,card}=draft,business=purpose==='business';
 return {format:'HagakiBiyori-1',workspace:purpose,business,excluded:business?[...excluded]:[],
  book:book.map(r=>({...recipientData(r),reviewed:r.ok,...(business&&r.syncKey?{syncKey:r.syncKey}:{})})),
  sender:plain(sender),opt,cards,card}
}
// Existing company backups may predate the workspace markers. Personal cloud
// documents must explicitly identify themselves and contain no estimate links.
function matchesPurpose(data,mode,backup=false){
 if(!data)return false;
 if(mode==='business')return (data.workspace===undefined||data.workspace==='business')&&
  (data.business===undefined||data.business===true);
 return (data.workspace==='personal'||backup&&data.workspace===undefined)&&data.business===false&&
  (data.excluded===undefined||Array.isArray(data.excluded)&&!data.excluded.length)&&
  Array.isArray(data.book)&&data.book.every(r=>r&&r.syncKey===undefined&&r.source!=='Supabase・見積もり')
}
const textField=(s,n)=>typeof s==='string'?s.slice(0,n):'';
function checkRows(rows){
 if(!Array.isArray(rows)||!rows.length||rows.length>3000||rows.some(r=>!r||typeof r!=='object'||!('addr' in r)||keys.some(k=>r[k]!=null&&(typeof r[k]!=='string'||r[k].length>(k==='note'?4000:k==='source'?500:256)))))throw Error('住所録の項目か件数を確認してください。');
 return rows.map(entry)
}
function readState(data){
 if(data.sender?.phone!=null&&(typeof data.sender.phone!=='string'||data.sender.phone.length>phoneLimit))throw Error('差出人の電話番号を確認してください。');
 const fresh=checkRows(data.book);
 if(data.format!=='HagakiBiyori-1'||!Array.isArray(data.cards)||!data.cards.length||data.cards.length>60)throw Error('はがき日和の作業ファイルを選んでください。');
 fresh.forEach((r,i)=>{r.ok=data.book[i].reviewed===true&&valid(r)});
 const list=data.cards.map(c=>{
  if(!c||typeof c!=='object'||c.photo&&!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(c.photo))throw Error('画像の形式が違います。');
  return {...headerData(c),...window.postcardNoteOptions(c),theme:['ayame','plum','plain','photo'].includes(c.theme)?c.theme:'plain',title:textField(c.title,26),signature:textField(c.signature,50),label:textField(c.label,44),message:textField(c.message,170),fit:c.fit==='cover'?'cover':'contain',photo:c.photo||'',size:clamp(+c.size||4,3,6)}
 });
 const o=data.opt||{};
 const removed=Array.isArray(data.excluded)?data.excluded.filter(k=>typeof k==='string'&&/^[0-9a-f]{64}$/.test(k)):[];
 return {book:fresh,removed,cards:list,sender:plain(data.sender),opt:{dx:offsetValue(o.dx),dy:offsetValue(o.dy),vertical:o.vertical!==false,guides:true,includeSender:o.includeSender!==false},card:Number.isInteger(data.card)?clamp(data.card,0,list.length-1):0}
}
function restore(obj){
 workspaceEpoch++;excluded=new Set(obj.removed);recentPartners=new Set();
 book=obj.book;cards=obj.cards;opt=obj.opt;sender=obj.sender;cur=book[0];$('search').value='';feedGroup('all');activateCard(obj.card,false);
 switchTab('to');switchFace('front');refreshNames(false,true);pending(false);revision++
}
function snapshot(html){
 const dataToSave=currentData();
 if(html)dataToSave.offline=true;
 const text=JSON.stringify(dataToSave).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
 if(new Blob([text]).size>64*1024*1024)return notice('作業データが大きすぎます','写真を減らして 64 MB 以内にしてください。');
 let data=text;
 if(html){
  const start=cleanShell.indexOf('>',cleanShell.indexOf('<script id="data"'))+1;
  const end=cleanShell.indexOf('</scr'+'ipt>',start);
  if(!start||end<=start)return notice('アプリのコピーに失敗しました','「作業データを保存」を選んでください。');
  data=cleanShell.slice(0,start)+text+cleanShell.slice(end)
 }
 const t=new Date(),stamp=[t.getFullYear(),t.getMonth()+1,t.getDate(),t.getHours(),t.getMinutes(),t.getSeconds()].map(n=>String(n).padStart(2,'0')).join('');
 offer(new Blob([data],{type:html?'text/html;charset=utf-8':'application/json'}),'はがき日和_'+stamp+(html?'.html':'.json'),tag('p',html?'新しいファイルを開くと編集を続けられます。':'次回は「開く」からこの JSON を選んでください。'),revision)
}
// A .hagaki file holds one design. Never serialize other cards, source notes,
// sync keys or print approvals. Opening a file pauses the shared workspace.
const cardFormat='HagakiBiyori-Card-1';
const postalKeys=Object.keys(fields).filter(k=>k!=='group');
const postal=r=>Object.fromEntries(postalKeys.map(k=>[k,r[k]||'']));
const hasPostal=r=>postalKeys.some(k=>r[k]?.trim());
const standalone=()=>!!parked;
const sharing=()=>onlineEdition&&!parked&&clouds[purpose].ready&&(purpose==='business'||!!ticket);
const localLabel=()=>standalone()?'端末で編集中':onlineEdition?purposeLabel()+'のはがき':'ファイル保存のみ';
function markedButton(id,label,action,cls){
 const b=button(label,action,cls);b.id=id;return b
}
function fileCheck(id,label,checked){
 const line=tag('label',null,'fileCheck'),input=tag('input');
 input.type='checkbox';input.id=id;input.checked=checked;
 line.append(input,tag('span',label));
 return line
}
function savePanel(){
 const allLocal=standalone()?book.filter(hasPostal):[];
 const targets=selected(),from=hasPostal(sender)||!!sender.phone.trim();
 const section=tag('section',null,'saveCardBox');
 section.append(tag('strong','「'+(back.label||'無題')+'」を端末に保存'),
  tag('small','裏面の文章・写真・デザインと、宛名の書式・印刷位置を保存します。'));
 const recipients=fileCheck('fileRecipients','選択中の宛先 '+targets.length+' 件を含める',false);
 recipients.firstChild.disabled=!targets.length;
 const everyone=fileCheck('fileAll','このファイルの宛先 '+allLocal.length+' 件をすべて含める',true);
 if(allLocal.length){
  everyone.firstChild.onchange=()=>{if(everyone.firstChild.checked)recipients.firstChild.checked=false};
  recipients.firstChild.onchange=()=>{if(recipients.firstChild.checked)everyone.firstChild.checked=false};
  section.append(everyone)
 }
 if(!allLocal.length||targets.length&&targets.length!==allLocal.length)section.append(recipients);
 const send=fileCheck('fileSender',sender.phone.trim()?'差出人を含める（電話番号を含む）':'差出人を含める',standalone()&&from);
 if(from)section.append(send);
 section.append(markedButton('saveCard','はがきファイルを保存（.hagaki）',()=>{
  const list=allLocal.length&&everyone.firstChild.checked?allLocal:recipients.firstChild.checked?targets:[];
  const data={format:cardFormat,card:{...back},opt:{...opt},recipients:list.map(postal),sender:send.firstChild.checked?{...postal(sender),phone:sender.phone}:null};
  const blob=new Blob([JSON.stringify(data)],{type:'application/octet-stream'});
  if(blob.size>64*1024*1024)return notice('ファイルが大きすぎます','写真を小さくしてください。上限は64 MBです。');
  const name=(back.label||'無題').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').trim();
  const covered=standalone()&&cards.length===1&&list.length===allLocal.length&&(!from||data.sender);
  offer(blob,'はがき_'+(name||'無題')+'.hagaki',tag('p','宛先 '+list.length+' 件・差出人'+(data.sender?'あり':'なし')+'。次回は、はがき日和の「開く」からこのファイルを選んでください。'+(covered?'':' ほかのはがきや住所録全体は含まれません。')),covered?revision:-1)
 },'primary'));
 section.append(tag('small','宛先と差出人はチェックした場合に含まれます。通常の裏面の署名・写真と追い刷りの文面は両方保存されます。'));
 const backup=tag('section',null,'backupBox');
 backup.append(tag('strong','作業全体のバックアップ'),tag('small','住所録 '+book.length+' 件・はがき '+cards.length+' 種類・差出人・写真・印刷位置。印刷用のチェックは外れます。'),
  button('アプリごと保存（HTML）',()=>snapshot(true)),button('作業データを保存（JSON）',()=>snapshot(false)));
 modal('作業を保存',section,backup,tag('small','ファイルは暗号化されません。個人情報を含む場合は保管場所にご注意ください。元のファイルは上書きしません。'),
  tag('small',sharing()?purposeLabel()+'への自動保存は続きます。書き出したファイルにはパスワードがかかりません。':'変更は端末のファイルに自動保存されません。'))
}
function readCardFile(data){
 const c=data?.card,rows=data?.recipients,s=data?.sender;
 const check=r=>r&&typeof r==='object'&&!Array.isArray(r)&&postalKeys.every(k=>r[k]===undefined||typeof r[k]==='string'&&r[k].length<=256);
 if(data?.format!==cardFormat||!c||typeof c!=='object'||Array.isArray(c)||
  !['ayame','plum','plain','photo'].includes(c.theme)||!Array.isArray(rows)||rows.length>3000||
  !rows.every(r=>check(r)&&typeof r.addr==='string')||s!==null&&!check(s)||
  !data.opt||typeof data.opt!=='object'||Array.isArray(data.opt))throw Error();
 for(const [key,max] of Object.entries({title:26,label:44,message:170,signature:50,topWords:24})){
  if((key!=='topWords'||key in c)&&(typeof c[key]!=='string'||c[key].length>max))throw Error()
 }
 if(typeof c.photo!=='string'||c.topImage!==undefined&&c.topImage!==headerData(c).topImage)throw Error();
 const next=readState({format:'HagakiBiyori-1',cards:[c],opt:data.opt,sender:s?{...postal(s),phone:s.phone}:{},
  book:rows.length?rows.map(r=>({...postal(r),group:'はがき',source:'はがきファイル'})):[{addr:'',source:'手入力',group:'新規'}]});
 return next
}
async function openCardFile(data){
 const epoch=workspaceEpoch,next=readCardFile(data),design=next.cards[0];
 await decodePictures(design);
 if(epoch!==workspaceEpoch)return;
 const open=()=>{
  if(!parked){
   if(!pauseWorkspace()){
    use.disabled=true;use.textContent='自動保存の完了を待っています…';
    setTimeout(()=>{if(dlg.open&&body.contains(use))open()},250);return
   }
   parked=captureDraft();
   workspaceControls();
  }
  restore(next);restoreOffsets();switchFace('back');close();
  status('端末で編集中。自動保存は停止中です。変更は「保存」からファイルに残してください。')
 };
 const full=tag('p','「'+(design.label||'無題')+'」　宛先 '+data.recipients.length+' 件・差出人'+(data.sender?'あり':'なし'));
 const use=markedButton('openLocal','端末だけで開く',()=>{
  if(parked&&dirty)return ask('編集中のファイルを閉じる','未保存の変更は失われます。続けますか？',open,'閉じて開く');
  open()
 },'primary');
 const add=button('裏面だけを今の一覧に追加',()=>ask('裏面を追加','写真・署名を含むこの裏面を追加します。現在の住所録・差出人は変わりません。'+(sharing()?purposeLabel()+'にも自動保存されます。':''),()=>appendCard(design),'追加する'));
 add.disabled=cards.length>=60;
 modal('はがきファイルを開く',full,tag('p','端末で開いた内容は共有されません。印刷前に宛先を再確認してください。'+(parked?'':'「元の作業へ」で今の一覧に戻れます。'),'notice'),use,add)
}
function captureDraft(){
 return {purpose,book,cards,card,cur,excluded,recentPartners,sender,opt,dirty,face,tab,
  group:$('group').value,search:$('search').value,topOpen:$('topDesign').open}
}
function restoreDraft(prev){
 workspaceEpoch++;
 ({book,cards,cur,excluded,recentPartners,sender,opt}=prev);
 $('search').value=prev.search;feedGroup(prev.group);activateCard(prev.card,false);
 $('topDesign').open=prev.topOpen;
 switchTab(prev.tab);switchFace(prev.face);refreshNames(false,true);pending(prev.dirty);revision++;
 restoreOffsets(false)
}
function workspaceControls(){
 const company=isCompany();
 $('app').dataset.purpose=purpose;
 active('businessTab',purpose==='business');active('personalTab',purpose==='personal');
 show('privateLock',onlineEdition&&purpose==='personal');
 show('workspaceSwitch',!parked);show('localReturn',!!parked);
 show('partnerSync',company&&onlineEdition);show('cloudState',!parked&&onlineEdition);
 show('quote',company);show('companyFill',company);
 if($('officePhoneOnly'))show('officePhoneOnly',company);
 put('senderTitle',parked?'差出人':purposeLabel()+'の差出人');
 put('senderHint',(parked?'このファイル':purposeLabel())+'の宛名面の左下に表示します。電話番号は任意です。')
}
async function switchWorkspace(next){
 if(parked||loading||next===purpose||dlg.open||$('printArea').childElementCount||onlineEdition&&!sharing())return;
 if(onlineEdition){
  if(next==='business')return lockPrivate(true);
  if(dirty&&!clouds.business.error)saveWorkspace('business');
  if(dlg.open)return;
  openBack=true;return showGate()
 }
 const draft=otherDraft;
 otherDraft=captureDraft();
 purpose=next;workspaceControls();
 if(draft){
  restoreDraft(draft);
  status(purposeLabel()+'の住所録・差出人・はがきに戻りました。')
 }else openWorkspace()
}
function openWorkspace(loaded,showBack=true){
 if(purpose==='personal'){
  restore(loaded?.state||readState({format:'HagakiBiyori-1',
   book:[{addr:'',honor:'様',group:'個人',source:'手入力'}],
   cards:[{...emptyCard('年賀状・余白にひと言'),noteMode:true,noteText:personalGreeting}]
  }));
  if(showBack)switchFace('back');
  $('topDesign').open=false;
  status(onlineEdition?'個人用に自動保存します。離席時は「ロック」を押してください。':
   '個人用の住所録と文面は「保存」から端末に残してください。')
 }else{
  // Start empty even when switching from an offline personal backup.
  restore(loaded?.state||readState({format:'HagakiBiyori-1',
   book:[{addr:'',group:'取引先',source:'手入力'}],sender:office,cards:[...officeCards(),...cardsDefault()]}));
  status(onlineEdition?'会社用の住所録と裏面を自動保存します。':'オフラインの会社用です。変更は端末に保存してください。')
 }
 restoreOffsets();
 if(loaded)markLoaded(purpose,loaded.version)
}
on('businessTab',()=>switchWorkspace('business'));
on('personalTab',()=>switchWorkspace('personal'));
function returnWorkspace(){
 if(!parked)return;
 const prev=parked;
 parked=null;
 workspaceControls();restoreDraft(prev);resumeWorkspace();status('元の作業に戻りました。')
}
on('localReturn',()=>{
 if(dirty)ask('元の作業に戻る','ファイルの未保存の変更は失われます。先に「保存」から端末に残してください。',returnWorkspace,'保存せず戻る');
 else returnWorkspace()
});
on('save',savePanel);
on('open',()=>$('projectFile').click());
fileInput('projectFile',async f=>{
 try{
  if(f.size>64*1024*1024)throw Error();
  const epoch=workspaceEpoch,data=JSON.parse((await f.text()).replace(/^\uFEFF/,''));
  if(epoch!==workspaceEpoch)return;
  if(data?.format===cardFormat||/\.hagaki$/i.test(f.name))return await openCardFile(data);
  if(!matchesPurpose(data,purpose,true)){
   return notice('用途が違うバックアップです',(parked?'「元の作業へ」で戻り、':'')+'「'+(purpose==='personal'?'会社用':'個人用')+'」に切り替えてから開いてください。')
  }
  const next=readState(data);
  ask('作業データを開く','住所録 '+next.book.length+' 件とはがき '+next.cards.length+' 種類に入れ替えます。'+(sharing()?purposeLabel()+'のクラウド保存分も入れ替わります。未保存の変更は失われます。':'未保存の変更と選択は失われます。'),()=>{restore(next);saveOffsets();touch('作業データを開きました。')},'開く')
 }catch{notice('ファイルを開けません','はがき日和で保存した .hagaki または作業データ（JSON）を選んでください。上限は64 MBです。HTML はブラウザーで直接開きます。')}
});

if(office.phone){
 const fillPhone=markedButton('officePhoneOnly','会社の電話番号を入力',()=>{
  if(!isCompany())return;
  const apply=()=>{$('s_phone').value=office.phone;$('s_phone').dispatchEvent(new Event('input',{bubbles:true}))};
  if(sender.phone&&sender.phone!==office.phone)ask('電話番号を変更','差出人の電話番号だけを見積書の会社電話番号に変更します。',apply,'変更する');
  else apply()
 },'text');
 $('companyFill').after(fillPhone)
}
on('companyFill',()=>{
 if(!isCompany())return;
 const apply=()=>{sender=plain({...office,phone:office.phone||sender.phone});opt.includeSender=true;sync();touch('会社情報を反映しました。所在地と電話番号をご確認ください。')};
 if(Object.values(sender).some(s=>s.trim()))ask('差出人の入れ替え','会社名と所在地を入力し、登録済みの会社電話番号があれば反映します。個人名や部署名は消えます。',apply,'入れ替える');
 else apply()
});
function quotePanel(){
 if(!isCompany())return;
 const b=button('見積CSVを選ぶ',()=>$('estimateFile').click(),'primary');b.id='pickEstimates';
 modal('見積もりから宛名を追加',tag('p','顧客名と敬称を読み取り、使う宛先だけを選べます。見積金額や作業場所は住所録に保存しません。'),
 tag('p','郵送先は取引先に確認して入力してください。相談への回答と季節のご案内では、送付の可否を別々にご確認ください。','notice'),b,
 button('架空の見積もりで試す',()=>quoteList(EstimateImport.read(new TextEncoder().encode('customer_name,customer_honorific\n見本工業株式会社,御中\n見本　花子,様\n見本工業株式会社,御中')),true)),
 tag('small','見出しは customer_name（顧客名）と customer_honorific（敬称・任意）。UTF-8 または Shift_JIS のCSVに対応。自動で取得するときは「見積もり連携」を開きます。'))
}
on('quote',quotePanel);
fileInput('estimateFile',async f=>{
 try{
  if(f.size>8*1024*1024)throw Error('8 MB 以内に分割してください。');
  const epoch=workspaceEpoch;
  const items=EstimateImport.read(new Uint8Array(await f.arrayBuffer()));
  if(isCompany()&&epoch===workspaceEpoch)quoteList(items,false)
 }catch(e){notice('見積CSVを読めませんでした',e.message||'顧客名の列を確認してください。')}
});
function quoteList(items,demo){
 const nameKey=r=>String(r.company||r.name||'').normalize('NFKC').replace(/[\s　]/g,'').replace(/(様|御中)$/,'').toLowerCase();
 const known=new Set(book.map(nameKey)),freq=new Map();
 for(const item of items){const n=nameKey(item);freq.set(n,(freq.get(n)||0)+1)}
 const picked=new Set(),list=tag('div',null,'reviewList'),search=tag('input'),summary=tag('p',null,'notice');
 search.type='search';search.placeholder='顧客名で絞り込む';search.setAttribute('aria-label','見積もりの顧客名で検索');
 const placeholder=book.length===1&&book[0].source==='手入力'&&['name','company','zip','addr','addr2','joint','dept','honor'].every(k=>!book[0][k]);
 const add=button('住所録に追加',()=>{
  const chosen=items.filter(i=>picked.has(i)).map(i=>entry({...i,addr:'',group:demo?'練習用':'見積もり',source:demo?'架空の見本':i.source,note:demo?'練習用です。郵送には使わないでください。':'顧客名と敬称のみ。送付の可否と郵送先を確認してください。'}));
  if(!chosen.length)return;
  close();book=placeholder?chosen:chosen.concat(book);startAt(chosen[0]);
  touch(chosen.length+' 件を追加しました。郵便番号と郵送先を入力してください。')
 },'primary');add.id='addEstimates';
 function count(){
  const n=picked.size,limit=book.length+n-Number(placeholder)>3000;
  add.disabled=!n||limit;add.textContent=limit?'3,000 件を超えています':n+' 件を住所録に追加';
  summary.textContent='選択中 '+n+' 件　／　候補 '+items.length+' 件。同名の宛先は自動でまとめません。'
 }
 function draw(){
  list.replaceChildren();const q=norm(search.value);
  for(const i of items){
   const n=nameKey(i),caption=i.company||i.name;if(!norm(caption).includes(q))continue;
   const row=tag('label'),c=tag('input'),block=tag('span'),hint=[];
   if(known.has(n))hint.push('住所録に同名あり');
   if(freq.get(n)>1)hint.push('CSV内に同名あり');
   c.type='checkbox';c.checked=picked.has(i);c.onchange=()=>{if(c.checked)picked.add(i);else picked.delete(i);count()};
   block.append(tag('b',caption+'　'+i.honor),tag('small',i.source));
   if(hint.length)block.append(tag('small',hint.join('　'),'warning'));
   row.append(c,block);list.append(row)
  }
  if(!list.childElementCount)list.append(tag('small','一致する顧客がいません。'));
  count()
 }
 search.oninput=draw;draw();
 modal(demo?'宛名を選ぶ　／　練習用':'宛名を選ぶ',search,list,summary,add,button('戻る',quotePanel))
}

on('csv',()=>{
 const target=selected(),bar=tag('div',null,'flex'),exportCSV=arr=>{
  try{saveCSVPanel(bar,PostCSV.encode(arr),'はがき住所録_'+(parked?'ファイル':purposeLabel())+'_'+arr.length+'件.csv',arr.length+' 件を UTF-8 で出力します。')}
  catch{notice('出力できません','住所録を分けてやり直してください。')}
 };
 const portion=button('選択分 '+target.length+' 件を保存',()=>exportCSV(target.map(r=>({...r,group:'',source:'',note:''}))),'primary');portion.disabled=!target.length;
 bar.append(portion,button('全 '+book.length+' 件を保存',()=>exportCSV(book)));
 modal('住所録の CSV',tag('p','選択分は宛名と住所に使う項目だけを保存します。全件保存には未確認の宛先、グループ、出典、確認メモ、香典記録も含まれます。','notice'),bar,
 button('CSV・タブ区切りの住所録を読み込む',()=>$('csvFile').click()),
 ...(isCompany()?[button('見積CSVから宛名候補を選ぶ',quotePanel)]:[]),
 tag('small','見出しの例　氏名／郵便番号／住所／敬称。UTF-8・Shift_JIS などに対応。最大3,000件。Excel で郵便番号の先頭の 0 を残すには、文字列として開いてください。'))
});
fileInput('csvFile',async f=>{
 try{
  if(f.size>32*1024*1024)throw Error('32 MB を超えています。');
  const epoch=workspaceEpoch;
  const add=checkRows(PostCSV.decode(new Uint8Array(await f.arrayBuffer())));
  if(epoch!==workspaceEpoch)return;
  if(!parked){
   const exported=/^はがき住所録_(会社用|個人用)_/.exec(f.name);
   if(exported&&exported[1]!==purposeLabel()||purpose==='personal'&&add.some(r=>r.source==='Supabase・見積もり')){
    return notice('用途が違う住所録です','用途を切り替えてから、この CSV を読み込んでください。')
   }
  }
  const importBook=(append)=>{
   if(!append){recentPartners.clear();excluded.clear()}
   close();book=append?book.concat(add):add;startAt(add[0]);touch(add.length+' 件を未確認の状態で読み込みました。')
  };
  const more=button('現在の住所録に追加',()=>importBook(true),'primary');more.disabled=book.length+add.length>3000;
  modal('住所録を読み込む',tag('p',add.length+' 件を読み取れました。'+(sharing()?purposeLabel()+'の住所録に自動保存されます。':'')+'追加すると、同じ宛先も別の行として登録します。'),more,
  button('現在の住所録と入れ替える',()=>ask('住所録の入れ替え','今開いている住所録と宛先の選択は失われます。事前に保存してください。',()=>importBook(false),'入れ替える')))
 }catch(e){notice('住所録を読み込めません',e.message||'CSV の見出しと内容を確認してください。')}
});
on('old',()=>$('atdFile').click());
fileInput('atdFile',async f=>{
 const token=++photoGeneration;modal('以前の裏面を調べています',tag('p','画像と文章の候補を探しています。'));
 const r=await oldHagaki(f);
 if(token!==photoGeneration||!dlg.open)return;
 const list=[tag('p',r.note,'notice')],img=tag('select'),txt=tag('select'),sample=tag('img'),excerpt=tag('textarea');
 img.add(new Option('画像を使わない',''));txt.add(new Option('文章を使わない',''));
 sample.style.cssText='max-height:170px;max-width:100%;margin:auto';sample.hidden=excerpt.hidden=true;excerpt.rows=4;excerpt.maxLength=170;
 const urls=[];dlg.addEventListener('close',()=>urls.forEach(u=>URL.revokeObjectURL(u)),{once:true});
 r.images.forEach((v,i)=>img.add(new Option(v.label,i)));r.messages.forEach((v,i)=>txt.add(new Option(v.label,i)));
 const chosen=button('選んだ素材で新しいはがきを作る',async()=>{
  chosen.disabled=true;
  try{
   const picture=img.value===''?'':await photoData(r.images[+img.value].blob);
   if(!dlg.open||token!==photoGeneration)return;
   close();appendCard({...emptyCard('以前の原稿から'),theme:picture?'photo':'plain',message:excerpt.value,photo:picture})
  }catch{chosen.disabled=false;notice('画像を使えません','ほかの画像を選んでください。')}
 },'primary');
 function check(){chosen.disabled=img.value===''&&!excerpt.value.trim()}
 img.onchange=()=>{sample.hidden=img.value==='';if(!sample.hidden){const url=URL.createObjectURL(r.images[+img.value].blob);urls.push(url);sample.src=url}check()};
 txt.onchange=()=>{excerpt.hidden=txt.value==='';excerpt.value=excerpt.hidden?'':r.messages[+txt.value].text.slice(0,170);check()};excerpt.oninput=check;
 if(r.images.length)list.push(img,sample);
 if(r.messages.length)list.push(txt,excerpt,tag('small','文章は先頭の170文字までです。必要な箇所を編集してください。'));
 if(r.images.length||r.messages.length)list.push(chosen);
 check();modal('以前の裏面から素材を選ぶ',...list)
});
function moveTo(id){$(id).scrollIntoView({block:'start'})}
on('jumpEdit',()=>moveTo('editor'));
on('jumpPreview',()=>moveTo('canvas'));
on('help',()=>modal('はがき日和の使い方',
 tag('p',parked?'「元の作業へ」で、ファイルを開く前の住所録に戻ります。':
  '今は「'+purposeLabel()+'」です。会社用と個人用で住所録・差出人・はがきを分けています。切り替えても編集中の内容はこの画面に残ります。','notice'),
 tag('p',sharing()?'会社用と個人用は別々に自動保存します。個人用には専用パスワードが必要です。会社用への切り替えか、5分間の無操作でロックされます。見積もりとの同期は会社用のみです。':
  'この作業はクラウドに保存されません。ページを閉じる前に「保存」からファイルに残してください。'),
 tag('small','控えを残すには「保存」→「作業データを保存（JSON）」。以前の個人用データは「個人用」→「開く」から復元できます。復元すると個人用の内容が入れ替わります。'),
 button('差出人を編集する',()=>{close();switchFace('front');switchTab('from');moveTo('editor')}),
 tag('small','「宛名面」→「差出人」で郵便番号・住所・氏名を入力します。電話番号は任意です。'),
 button('宛先を選ぶ',()=>{close();switchFace('front');switchTab('to');moveTo('book')}),
 tag('small','「宛先を選ぶ」横の「新規」で相手を追加し、印刷したい相手にチェックを入れます。住所や氏名を直すとチェックが外れます。'),
 tag('strong','羊の年賀状にひと言だけ印刷する'),
 tag('p','「個人用」→「裏面」→「余白に追い刷り」で「追い刷りする挨拶文」を入力します。「位置を調整」で青い枠を余白に移動します。'),
 tag('small','「裏面だけ印刷」→「裏面 1 枚をプレビュー」で文字だけが出ることを確認し、はがきサイズの別紙に倍率100％で試してください。宛先の選択は不要です。'),
 button('裏面の絵柄や文章を変える',()=>{close();switchFace('back');moveTo('canvas')}),
 tag('small','「はがき」の一覧からお礼状などに切り替えたり、「挨拶文をつくる」から文例を選んだりできます。'),
 button('両面プレビューを開く',()=>duplexPanel(true)),
 tag('small','「手動で両面」では1面ずつ印刷し、裏返す順番を確認できます。実際の印刷画面は「印刷・PDF保存」を押した場合にだけ開きます。'),
 tag('p','「宛名面」→「位置調整」で、左右・上下を5 mm刻みで選ぶか、小数で入力します。オンライン版では印刷位置を用途別にこのブラウザーに保存します。'),
 tag('small','「保存」から1枚のデザインを .hagaki に保存できます。開いたファイルの中身はクラウドに自動保存しません。'),
 tag('small','旧住所録 .ata は元のソフトで CSV に書き出して読み込みます。旧原稿 .atd は素材の抽出に対応し、元の配置は復元しません。')));
function hasChanges(){return dirty||parked?.dirty||otherDraft?.dirty||interrupted?.draft.dirty||interrupted?.parked?.dirty}
window.addEventListener('beforeunload',e=>{if(hasChanges()){e.preventDefault();e.returnValue=''}});
document.addEventListener('keydown',e=>{
 if(!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||e.isComposing)return;
 const k=e.key.toLowerCase();
 if(k!=='s'&&k!=='p')return;
 e.preventDefault();if(gate.hidden&&!dlg.open&&!$('app').inert)$(k==='s'?'save':'print').click()
});
if(stateSeed.format)restore(readState(stateSeed));else{
 if(!stateSeed.business)cards.push(...officeCards());
 if(stateSeed.business){sender=plain(office);cards.splice(0,0,...officeCards());status('取引先を選び、郵便番号・郵送先を確認してください。')}
 const fromEstimates=book.filter(r=>r.source==='Supabase・見積もり').length;
 if(fromEstimates)status('見積もりから '+fromEstimates+' 件の宛名候補を取り込み済みです。郵送先を確認して入力してください。')
 activateCard(0,false);refreshNames();switchFace('front')
}
resize();
if(stateSeed.offline&&stateSeed.sheepSample&&!stateSeed.format)openSheepSample();
async function exclusionId(k){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(k));
 return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('')
}
async function removePartner(){
 const item=cur,scope=excluded;
 let removedKey;
 if(item.syncKey){
  try{removedKey=await exclusionId(item.syncKey)}
  catch{return notice('除外できません','この端末では除外設定を保存できません。Chrome または Edge の最新版で開いてください。')}
 }
 if(scope!==excluded||!book.includes(item)||book.length<2)return;
 if(removedKey)scope.add(removedKey);
 recentPartners.delete(item);book=book.filter(r=>r!==item);
 startAt(book[0]);touch('1件を外しました。');syncPaint()
}
let checking=false,checkMessage='',checkedAt='',lastAdded=0;
const nowLabel=()=>new Date().toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'});
const apiError=code=>Object.assign(new Error('hagaki'),{code});
function paintCloud(){
 const ctx=clouds[purpose];
 put('cloudState',purposeLabel()+'・'+ctx.label);
 $('cloudState').toggleAttribute('data-warning',ctx.warn)
}
function clockLabel(mode,label,warn=false){
 Object.assign(clouds[mode],{label,warn});
 $(mode+'Tab').toggleAttribute('data-warning',warn);
 if(mode===purpose&&!parked)paintCloud()
}
async function api(path,body,method=body?'PUT':'GET',token='',keepalive=false){
 const ctrl=new AbortController(),id=setTimeout(()=>ctrl.abort(),25000);
 try{
  const r=await fetch('/api/hagaki'+path,{
   method,keepalive,credentials:'same-origin',mode:'same-origin',
   cache:'no-store',redirect:'error',signal:ctrl.signal,
   headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{'x-hagaki-token':token}:{})},body
  });
  if(!r.ok)throw apiError(r.status);
  return await r.json()
 }finally{clearTimeout(id)}
}
function workspaceApi(mode,body){
 if(mode==='business')return api('',body);
 if(mode!=='personal'||!ticket)throw apiError(423);
 return api(privatePath,body,body?'PUT':'GET',ticket)
}
// A personal session lives only in this page. No token, password or contact
// goes in a cookie, URL or browser storage. Reopening always needs a password.
const privatePath='?workspace=personal',idleMs=5*60*1000;
const gate=$('privateGate');
let ticket='',gateMode='',gateSeq=0,lastUse=0,idleTimer,closing=false,checkingTicket=false;
let interrupted=null,openBack=true;
function privateRequest(action,fields={},token=ticket){
 return api(privatePath,JSON.stringify({action,...fields}),'POST',token,action==='lock')
}
function revoke(token){
 if(token)privateRequest('lock',{},token).catch(()=>{})
}
function clearSecrets(){
 for(const key of ['privatePassword','privateNew','privateConfirm','privateCode'])$(key).value=''
}
function gateScreen(mode,message=''){
 gateMode=mode;gate.hidden=false;$('app').inert=true;
 const setup=mode==='setup',change=mode==='change',busy=mode==='busy';
 clearSecrets();
 put('privateTitle',setup?'個人用の初回設定':change?'専用パスワードの変更':busy?'個人用の住所録':'個人用を開く');
 put('privateHint',message||(setup?'設定コードを入力し、会社のログインとは別のパスワードを12〜128文字で設定してください。':
  change?'現在のパスワードと、新しいパスワード（12〜128文字）を入力してください。':
  '住所録・差出人・はがきを開くには、個人用のパスワードが必要です。'));
 put('privateLabel',change?'現在の専用パスワード':setup?'専用パスワード（12〜128文字）':'専用パスワード');
 $('privatePassword').autocomplete=setup?'new-password':'off';
 $('privatePassword').parentElement.hidden=!['setup','unlock','change'].includes(mode);
 $('privateCode').parentElement.hidden=!setup;
 $('privateNew').parentElement.hidden=!change;
 $('privateConfirm').parentElement.hidden=!(setup||change);
 put('privateError','');
 put('privateSubmit',setup?'設定して開く':change?'パスワードを変更':mode==='retry'?'もう一度確認する':'個人用を開く');
 put('privateCancel',change?'変更をやめる':'会社用へ戻る');
 show('privateSubmit',!busy);show('privateCancel',!busy);
 $('privateCancel').disabled=$('privateSubmit').disabled=busy;
 if(!busy)$(setup?'privateCode':mode==='retry'?'privateSubmit':'privatePassword').focus()
}
function dismissGate(){
 gateSeq++;clearSecrets();gateMode='';gate.hidden=true;$('app').inert=false;resize()
}
function gateError(e){
 return e.code===401?'会社のログインが切れました。再度ログインしてください。':
  e.code===403?(gateMode==='setup'?'初回設定コードが正しくありません。':'パスワードが正しくありません。'):
  e.code===429?'試行回数の上限です。15分後にもう一度お試しください。':
  e.code===409?'すでに設定済みです。専用パスワードで開いてください。':
  e.code===400?'入力内容と文字数を確認してください。':
  '通信に失敗しました。接続を確認してもう一度お試しください。'
}
async function showGate(){
 const seq=++gateSeq;
 gateScreen('busy','ロックの状態を確認しています…');
 try{
  const info=await privateRequest('status');
  if(seq!==gateSeq)return;
  gateScreen(info.setupRequired?'setup':'unlock');
  if(interrupted)put('privateHint','前回の未保存の変更がこの画面に残っています。パスワードで開いて保存してください。')
 }catch(e){if(seq===gateSeq)gateScreen('retry',gateError(e))}
}
function trackUse(){
 if(!ticket||closing||purpose!=='personal')return;
 if(lastUse&&Date.now()-lastUse>=idleMs){lockPrivate();return}
 lastUse=Date.now();
 clearTimeout(idleTimer);
 idleTimer=setTimeout(()=>lockPrivate(),idleMs)
}
async function verifyPrivate(){
 if(!ticket||closing||checkingTicket||purpose!=='personal')return;
 if(Date.now()-lastUse>=idleMs)return lockPrivate();
 const token=ticket;checkingTicket=true;
 try{await privateRequest('keepalive')}
 catch(e){if(token===ticket&&[401,423].includes(e.code))lockPrivate(false,true)}
 finally{checkingTicket=false}
}
async function enterPrivate(){
 // Authenticate before even fetching a stored document. The business draft
 // is retained separately, never serialized in a personal save.
 const loaded=await loadWorkspace('personal');
 if(clouds.business.ready)otherDraft=captureDraft();
 purpose='personal';workspaceControls();
 if(interrupted){
  const prev=interrupted;interrupted=null;
  parked=prev.parked;clouds.personal=prev.ctx;restoreDraft(prev.draft);
  workspaceControls();status('前回の作業に戻りました。未保存の内容をご確認ください。')
 }else openWorkspace(loaded,openBack);
 dismissGate();lastUse=0;trackUse();resumeWorkspace()
}
$('privateForm').onsubmit=async event=>{
 event.preventDefault();
 if(!onlineEdition||gate.hidden||$('privateSubmit').disabled)return;
 if(gateMode==='retry')return showGate();
 const mode=gateMode,seq=gateSeq,change=mode==='change',setup=mode==='setup';
 const password=$('privatePassword').value,code=$('privateCode').value.trim();
 const next=change?$('privateNew').value:password;
 if(setup&&!/^[A-Za-z0-9_-]{32}$/.test(code))return put('privateError','初回設定コードは32文字です。ファイルからコピーしてください。');
 if([password,next].some(v=>v.length<12||v.length>128||!v.trim()))return put('privateError','パスワードを12〜128文字で入力してください。');
 if((setup||change)&&next!==$('privateConfirm').value)return put('privateError','確認用パスワードが一致しません。');
 if(change&&password===next)return put('privateError','現在とは違うパスワードを入力してください。');
 $('privateCancel').disabled=$('privateSubmit').disabled=true;put('privateError','');
 clearSecrets();
 try{
  const {token}=await privateRequest(mode,setup?{password,code}:change?{password,newPassword:next}:{password});
  if(seq!==gateSeq){revoke(token);return}
  ticket=token;
  if(change){
   dismissGate();lastUse=0;trackUse();status('専用パスワードを変更しました。ほかの端末は再認証が必要です。');return
  }
  await enterPrivate()
 }catch(e){
  if(seq!==gateSeq)return;
  if(change&&[401,423].includes(e.code))return lockPrivate(false,true);
  if(!change&&ticket){
   revoke(ticket);ticket='';gateScreen('unlock');
   put('privateError','住所録を読み込めませんでした。設定したパスワードでもう一度お試しください。')
  }else{
   if(setup&&e.code===409)gateScreen('unlock');
   put('privateError',gateError(e))
  }
  $('privateSubmit').disabled=$('privateCancel').disabled=false;
  $(gateMode==='setup'?'privateCode':'privatePassword').focus()
 }
};
async function companyScreen(){
 dismissGate();
 if(!clouds.business.ready)return initializeCloud(true);
 resumeWorkspace();status('会社用の住所録に戻りました。個人用はロック中です。')
}
on('privateCancel',()=>{
 if(gateMode==='change')dismissGate();
 else companyScreen()
});
on('privateLock',()=>lockPrivate());
function clearPersonalView(){
 // Remove dialog content, print jobs, user-defined honorifics and form values.
 close();body.replaceChildren();put('dialogTitle','');afterJob=null;dragNote=null;
 $('printArea').replaceChildren();
 while($('r_honor').options.length>7)$('r_honor').remove(7);
 parked=null;purpose='business';workspaceControls();
 if(otherDraft){restoreDraft(otherDraft);otherDraft=null}
 else restore(readState({format:'HagakiBiyori-1',book:[{addr:''}],cards:[emptyCard('')]}));
 put('status','個人用はロック中です。')
}
async function lockPrivate(toBusiness=false,expired=false){
 if(!onlineEdition||purpose!=='personal'||closing)return;
 closing=true;loading=true;gateSeq++;clearTimeout(idleTimer);
 gateScreen('busy','個人用をロックしています…');close();body.replaceChildren();afterJob=null;$('printArea').replaceChildren();
 const ctx=clouds.personal;
 clearTimeout(ctx.timer);
 // Wait only under the opaque lock screen. Never discard an unsaved draft
 // on an expired session, network failure or conflicting write.
 if(ctx.task)await ctx.task;
 if(!expired&&!parked&&dirty&&!ctx.blocked&&!ctx.error)await saveWorkspace('personal');
 clearTimeout(ctx.timer);
 const old=ticket;ticket='';revoke(old);
 openBack=face==='back';
 if(dirty||parked)interrupted={draft:captureDraft(),parked,ctx};
 clouds.personal=cloudState();
 clearPersonalView();closing=false;loading=false;
 if(toBusiness)return companyScreen();
 gateScreen('unlock',interrupted?'前回の作業をこの画面に保持しています。パスワードで開いて保存してください。':
  expired?'有効期限が切れました。もう一度パスワードを入力してください。':'個人用をロックしました。専用パスワードで開けます。')
}

async function loadWorkspace(mode){
 const saved=await workspaceApi(mode);
 if(saved.data===null&&saved.revision===null)return {version:null,state:null};
 if(!matchesPurpose(saved.data,mode)||!saved.revision||typeof saved.revision!=='string')throw apiError(500);
 return {version:saved.revision,state:readState(saved.data)}
}
function markLoaded(mode,version){
 const ctx=clouds[mode];
 clearTimeout(ctx.timer);
 Object.assign(ctx,cloudState(),{version,ready:true});
 clockLabel(mode,version?'保存済み':'自動保存オン')
}
function pauseWorkspace(){
 const ctx=clouds[purpose];
 if(ctx.saving)return false;
 clearTimeout(ctx.timer);show('cloudState',false);return true
}
function resumeWorkspace(){
 if(!sharing())return;
 paintCloud();
 const ctx=clouds[purpose];
 if(ctx.error)status(ctx.error);
 if(dirty&&!ctx.error)queueSave(purpose);
 resumed()
}
async function reloadWorkspace(){
 if(!sharing()||loading||!clouds[purpose].blocked)return;
 const mode=purpose,epoch=workspaceEpoch;
 loading=true;$('app').inert=true;
 try{
  const loaded=await loadWorkspace(mode);
  if(!loaded.state||epoch!==workspaceEpoch)throw apiError(500);
  restore(loaded.state);restoreOffsets();markLoaded(mode,loaded.version);
  status(purposeLabel()+'の最新データを開きました。')
 }catch{
  notice('読み直せませんでした','編集中の内容を残しています。通信状態を確認し、再度お試しください。')
 }finally{loading=false;$('app').inert=false}
 resumed()
}
function showStorage(){
 if(!sharing())return;
 const ctx=clouds[purpose];
 const message=ctx.error||'住所録・差出人・はがきは会社用と個人用で別々に保存します。印刷対象のチェックは保存されません。';
 const controls=[tag('p',message,ctx.error?'notice':''),
  tag('small',isCompany()?'見積もりとの同期は会社用のみです。':'離席時は「ロック」を押してください。書き出したファイルにはパスワードがかかりません。'),
  tag('small','保存容量は用途ごとに約4 MBです。容量を超えたら、先に端末に控えを保存してから写真を減らしてください。')];
 if(purpose==='personal')controls.push(button('専用パスワードを変更',()=>{close();gateSeq++;gateScreen('change')}));
 if(!ctx.blocked)controls.push(button('今すぐ保存',()=>{close();saveWorkspace(purpose)},'primary'));
 else controls.push(button('保存済みの内容を読み直す',()=>ask('最新の内容を開く',purposeLabel()+'の未保存分は失われます。先に控えを保存してください。',reloadWorkspace,'再読み込み')));
 controls.push(button('端末に控えを保存',()=>$('save').click()));
 modal(purposeLabel()+'のクラウド保存',...controls)
}
on('cloudState',showStorage);
// Never serialize the visible editor for a different purpose. A timer may
// belong to the other tab if its earlier request completed after a switch.
function draftFor(mode){
 return mode===purpose?(parked?null:captureDraft()):otherDraft
}
function queueSave(mode){
 const ctx=clouds[mode];
 if(!onlineEdition||!ctx.ready||ctx.blocked||ctx.saving||mode===purpose&&parked||mode==='personal'&&closing)return;
 clearTimeout(ctx.timer);
 clockLabel(mode,'保存待ち');ctx.timer=setTimeout(()=>saveWorkspace(mode),1200)
}
async function saveWorkspace(mode){
 const ctx=clouds[mode],draft=draftFor(mode);
 if(!onlineEdition||!ctx.ready||ctx.saving||ctx.blocked||draft?.purpose!==mode)return;
 ctx.task=commitWorkspace(mode,ctx,draft);
 return ctx.task
}
async function commitWorkspace(mode,ctx,draft){
 clearTimeout(ctx.timer);ctx.saving=true;
 const at=ctx.edit;
 clockLabel(mode,'保存中…');
 try{
  const data=currentData(draft);
  if(!matchesPurpose(data,mode))throw apiError(400);
  const payload=JSON.stringify({revision:ctx.version,data});
  if(new Blob([payload]).size>4000000)throw apiError(413);
  const response=await workspaceApi(mode,payload);
  if(!response.revision||typeof response.revision!=='string')throw apiError(500);
  ctx.version=response.revision;ctx.error='';
  if(at===ctx.edit){
   if(mode===purpose&&!parked)pending(false);
   else if(otherDraft?.purpose===mode)otherDraft.dirty=false;
   clockLabel(mode,'保存済み '+nowLabel())
  }
 }catch(e){
  if(mode==='personal'&&[401,423].includes(e.code)){
   ctx.error='再認証が必要です。';
   if(!closing)setTimeout(()=>{if(clouds.personal===ctx)lockPrivate(false,true)},0);
   return
  }
  ctx.blocked=e.code===409;
  ctx.error=ctx.blocked?'別の画面で更新されました。上書きを停止しました。この画面の内容を端末に保存してから、最新の内容を読み直してください。':
   e.code===413?'保存容量を超えました。写真やはがきの数を減らしてください。':
   e.code===401?'ログインが必要です。未保存分を端末に保存してからログインし直してください。':
   '保存できませんでした。通信状態を確認して再試行してください。';
  clockLabel(mode,ctx.blocked?'保存が競合':e.code===413?'容量超過':'保存に失敗',true);
  if(mode!==purpose||parked){status(purposeLabel(mode)+'の保存が完了していません。'+purposeLabel(mode)+'に戻ってご確認ください。');return}
  status(ctx.error);
  if(!dlg.open&&!loading&&gate.hidden&&[409,413,401].includes(e.code))showStorage()
 }finally{
  ctx.saving=false;ctx.task=null;
  if(at!==ctx.edit)queueSave(mode)
 }
}
function syncPaint(){
 const text=checking?'確認中':checkMessage?'要確認':'自動同期中';
 put('syncLabel',text);
 $('partnerSync').dataset.state=checking?'busy':checkMessage?'warn':'active';
 if(!$('partnerInfo'))return;
 put('partnerInfo',checkMessage||(checking?'見積書を確認しています…':'最終確認 '+checkedAt+'　新規 '+lastAdded+' 件'));
 $('syncNow').disabled=checking;
 $('showPartners').hidden=!recentPartners.size;
 put('showPartners','同期で追加した '+recentPartners.size+' 件を表示');
 $('undoExclusions').hidden=!excluded.size;
 $('undoExclusions').disabled=checking
}
function openPartners(){
 if(!isCompany()||!sharing())return;
 const info=tag('p','','notice');info.id='partnerInfo';info.setAttribute('role','status');
 const check=button('今すぐ同期',pull,'primary');check.id='syncNow';
 const showNew=button('追加した宛先を表示',()=>{
  const first=book.find(r=>recentPartners.has(r));if(!first)return;
  close();$('search').value='';feedGroup('recentPartners');focusRecord(first)
 });showNew.id='showPartners';
 const include=button('除外した宛名を再取得',()=>ask('除外を解除','見積書にある宛名を再取得します。以前入力した住所は復元されません。',()=>{
  excluded.clear();touch();openPartners();pull()
 },'再取得する'),'text');include.id='undoExclusions';
 modal('見積もり連携',info,tag('p','見積もりアプリの顧客名を表示中は30秒ごとに確認し、新しい宛名を「取引先」に追加します。郵送先は別途ご確認ください。'),
 showNew,check,include,tag('small','見積もりアプリとログインを共用しています。ログアウトは見積一覧から行えます。'));
 syncPaint()
}
on('partnerSync',openPartners);
async function pull(){
 const ctx=clouds.business;
 if(!isCompany()||!sharing()||checking||ctx.blocked||document.hidden||loading||!gate.hidden)return;
 const epoch=workspaceEpoch;
 checking=true;syncPaint();
 try{
  const {rows}=await api('/partners');
  if(epoch!==workspaceEpoch||!isCompany()||!sharing())return;
  if(!Array.isArray(rows))throw apiError(500);
  const scope=excluded,ignored=[];
  if(scope.size){
   const possible=PartnerNames.plan({book,rows}).add;
   for(const r of possible)if(scope.has(await exclusionId(r.syncKey)))ignored.push(r.syncKey)
  }
  if(epoch!==workspaceEpoch||!isCompany()||!sharing()||scope!==excluded||ctx.blocked)return;
  const {add,invalid}=PartnerNames.plan({book,rows,ignored});
  const placeholder=book.length===1&&book[0].source==='手入力'&&!named(book[0])&&!book[0].addr&&!book[0].zip&&!book[0].addr2&&!dirty&&!ctx.version;
  const fresh=add.slice(0,3000-book.length+Number(placeholder)).map(entry);
  if(fresh.length){
   for(const r of fresh)recentPartners.add(r);
   book=placeholder?fresh:fresh.concat(book);
   if(placeholder){cur=book[0];fillPerson()}
   refreshNames();
   touch('見積もりから '+fresh.length+' 件を追加しました。郵送先を確認してください。')
  }
  lastAdded=fresh.length;checkedAt=nowLabel();
  checkMessage=fresh.length<add.length?'住所録の上限は3,000件です。':invalid?'空欄などで判別できなかった宛名が '+invalid+' 件あります。':''
 }catch(e){
  if(epoch!==workspaceEpoch||!isCompany()||!sharing())return;
  checkMessage=e.code===401?'ログインが切れました。控えを保存してログインし直してください。':'見積もりを取得できません。自動で再試行します。'
 }finally{checking=false;syncPaint()}
}
async function initializeCloud(companyOnly=false){
 if(onlineEdition&&!companyOnly&&['#sheep','#personal'].includes(location.hash)){
  openBack=location.hash==='#sheep';return showGate()
 }
 workspaceControls();
 if(!onlineEdition){
  restoreOffsets();
  $('cloudState').hidden=true;$('toEstimates').hidden=true;$('partnerSync').hidden=true;
  status('この控えはオフラインです。「保存」で編集内容を端末に残せます。');return
 }
 $('app').inert=true;paintCloud();
 try{
  const loaded=await loadWorkspace(purpose);
  openWorkspace(loaded,location.hash==='#sheep');
  $('app').inert=false;
 }catch(e){
  modal('はがき日和を開けませんでした',tag('p',e.code===401?'もう一度ログインしてください。':'住所録の読み込みに失敗しました。データ保護のため保存は停止しています。'),
   button('再読み込み',()=>location.reload(),'primary'),button('見積もり一覧へ',()=>$('toEstimates').click()));
  dlg.addEventListener('close',()=>location.reload(),{once:true});return
 }
 if(isCompany())await pull()
}
function resumed(){
 if(!sharing()||document.hidden||loading||!gate.hidden)return;
 if(isCompany())pull();
 for(const mode of ['business','personal']){
  const ctx=clouds[mode];
  if(ctx.error&&!ctx.blocked&&draftFor(mode)?.dirty)saveWorkspace(mode)
 }
}
if(onlineEdition){
 for(const name of ['keydown','pointerdown','input','wheel','touchstart']){
  document.addEventListener(name,trackUse,{capture:true,passive:true})
 }
 setInterval(verifyPrivate,60000);
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&ticket)document.body.classList.add('privateAway');
  if(!document.hidden){
   if(ticket&&Date.now()-lastUse>=idleMs)lockPrivate();
   document.body.classList.remove('privateAway')
  }
 });
 window.addEventListener('pagehide',()=>{
  if(ticket){document.body.classList.add('privateAway');revoke(ticket);ticket=''}
  clearSecrets()
 });
 setInterval(resumed,30000);
 window.addEventListener('online',resumed);
 window.addEventListener('focus',resumed);
 document.addEventListener('visibilitychange',resumed);
 window.addEventListener('pageshow',e=>{
  if(!e.persisted)return;
  if(purpose==='personal')lockPrivate(false,true);
  else if(!hasChanges()&&!parked)location.reload();
  document.body.classList.remove('privateAway')
 })
}
initializeCloud();

})();
