// Shared by the authenticated estimate and drawing pages only.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const uuid = v => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v || "");
  const paths = {head:"/office", cad:"/office/cad", estimate:"/estimates/new"};
  const labels = {head:"改良ヘッド", cad:"CAD図面", estimate:"見積書"};
  const date = n => new Date(n).toLocaleString("ja-JP", {year:"numeric",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"});
  const error = code => Object.assign(new Error("office"), {code});
  const href = item => paths[item.kind]+"?draft="+encodeURIComponent(item.id);
  const itemUrl = id => "?id="+encodeURIComponent(id);
  const sessionExpired = e => e.code===401 || e.code===403;
  async function request(query,doc,method="PUT") {
    const signal = new AbortController();
    const timer = setTimeout(()=>signal.abort(), 25000);
    try {
      const options = {credentials:"same-origin",mode:"same-origin",cache:"no-store",redirect:"error",signal:signal.signal};
      if(doc){
        options.method=method;
        options.headers={"Content-Type":"application/json"};
        options.body=JSON.stringify(doc);
        if(new Blob([options.body]).size>3700000)throw error(413);
      }
      const response=await fetch("/api/office-drafts"+query,options);
      if(!response.ok)throw error(response.status);
      return await response.json();
    }finally{clearTimeout(timer);}
  }
  function mount(adapter){
    const {kind}=adapter, params=new URLSearchParams(location.search);
    const bar=$("officeBar"),save=$("officeSave"),retry=$("officeReconnect"),copy=$("officeCopy"),login=$("officeLogin");
    const status=$("officeStatus"), dialog=$("officeDialog"), items=$("officeItems");
    document.body.prepend(bar);
    let current=null, loading=false, failedLoad=false, dirty=false, conflict=false;
    let epoch=0,sequence=0,queue=null,timer=null,retries=0;
    let key=crypto.randomUUID(), source=null, geometry=null;
    let next=null,listing=0;
    function notice(text,warn=false){
      for(const el of [status,$("draftStatus"),$("partSaveStatus")]){
        if(!el)continue;
        el.textContent=text;
        el.dataset.alert=String(warn);
        el.classList.toggle("problemSave",warn);
      }
      copy.hidden=!conflict;
      save.disabled=conflict||loading||failedLoad||!!queue;
    }
    function displaySaved(){
      notice("クラウドに保存済み　"+date(current.updated_at));
    }
    function lock(value){
      loading=value;
      for(const e of document.querySelectorAll("body>main,body>.jTop,body>header,body>.mobileSum"))e.inert=value;
      save.disabled=value||conflict||!!queue;
    }
    function remember(item){
      current=item; key=item.id; source=item.source_id||null; geometry=item.geometry||null;
      history.replaceState(null,"",href(item));
    }
    function retryLater(){
      clearTimeout(timer);
      if(navigator.onLine!==false)timer=setTimeout(flush,Math.min(30000,2000*2**Math.min(4,retries++)));
    }
    function failed(e){
      login.hidden=!sessionExpired(e);
      retry.hidden=false;
      if(sessionExpired(e))notice("未保存です。再ログインしてから「再試行」を押してください。",true);
      else if(e.code===413)notice("未保存です。容量上限（3.7 MB）を超えました。ファイルに保存してください。",true);
      else if(e.code===400||e.code===404||e.code===415)notice("未保存です。入力と元の見積を確認し、ファイルにも保存してください。",true);
      else{
        notice("未保存です。接続を確認中です。この画面を閉じずにお待ちください。",true);
        retryLater();
      }
    }
    async function write(snapshot,version,generation){
      let result;
      try{
        result=await request("",snapshot);
        if(result.item?.id!==snapshot.id||!uuid(result.item?.revision))throw error(500);
      }catch(e){
        if(generation!==epoch)return;
        if(e.code===409){
          // A lost response can also cause this. Never overwrite a newer copy.
          conflict=true;retry.hidden=true;
          notice("別の画面で更新または削除されています。今の編集は「別の下書きに保存」で残せます。",true);
        }else failed(e);
        return;
      }
      if(generation!==epoch)return;
      remember({...result.item,data:snapshot.data});
      retries=0;retry.hidden=true;login.hidden=true;
      dirty=version!==sequence;
      adapter.onSaved?.(current);
      if(!dirty)displaySaved();
    }
    async function flush(){
      clearTimeout(timer);
      if(conflict||loading||failedLoad)return null;
      if(queue){
        const waiting=queue;
        await waiting;
        if(!dirty)return current;
        if(!retry.hidden||conflict)return null;
        return flush();
      }
      if(!dirty&&current)return current;
      let doc;
      try{ doc=adapter.capture(); }
      catch(e){notice(e.message||"入力内容を確認してください。",true);return null;}
      const generation=epoch;
      const snapshot={id:key,kind,revision:current?.revision||null,source_id:source,geometry,...doc};
      const sending=write(snapshot,sequence,generation);
      queue=sending;
      notice("クラウドに保存中…");
      try{await sending;}
      finally{
        if(queue===sending){queue=null;save.disabled=conflict||loading||failedLoad;}
      }
      if(generation!==epoch||conflict||!retry.hidden)return null;
      if(dirty)return flush();
      return current;
    }
    function changed(){
      if(loading||failedLoad)return;
      dirty=true;sequence++;
      if(conflict)return;
      clearTimeout(timer);
      notice("編集中 · 自動保存待ち");
      timer=setTimeout(flush,650);
    }
    function detach(){
      clearTimeout(timer);epoch++;sequence++;dirty=conflict=failedLoad=false;
      queue=current=source=geometry=null;key=crypto.randomUUID();
      retries=0;login.hidden=retry.hidden=true;
      history.replaceState(null,"",paths[kind]);
      adapter.onNew?.();
      notice("社内用　編集するとクラウドに自動保存");
    }
    function allowReplace(){
      return !dirty||confirm("クラウドに未保存の変更があります。今の編集を破棄して切り替えますか？");
    }
    const confirmDialog=$("officeConfirm"), feedback=$("officeFeedback");
    const removeButton=$("officeDoDelete"), cancel=$("officeCancelDelete");
    let trash=false, changing=false, selected=null;

    function inform(text,warn=false){
      feedback.hidden=!text;
      feedback.dataset.alert=String(warn);
      feedback.textContent=text;
      if(text)dialog.scrollTop=0;
    }
    function activeIssue(item){
      if(item.id!==current?.id)return "";
      if(dirty||queue||conflict||adapter.hasUnsaved?.())
        return "この下書きには未保存の編集があります。一覧を閉じて保存してから、もう一度お試しください。";
      if(current.revision!==item.revision)
        return "編集中の内容と一覧の版が異なります。最新の下書きを開き、内容を確認してください。";
      return "";
    }
    function confirmDelete(item){
      if(changing||confirmDialog.open)return;
      const issue=activeIssue(item);
      if(issue){inform(issue,true);return;}
      selected=item;
      $("officeTarget").textContent=item.title+"\n"+labels[item.kind]+"　"+date(item.updated_at);
      const impact={
        head:"関連するCAD図面は残ります。",
        cad:"元の見積もりは残ります。",
        estimate:"登録済みの見積書は残ります。",
      };
      $("officeImpact").textContent=(item.id===current?.id?"編集中の画面を閉じます。":"")+
        impact[item.kind]+"同じアカウントの全端末で一覧から消え、ごみ箱から復元できます。";
      $("officeActionError").hidden=true;
      removeButton.disabled=false;
      confirmDialog.showModal();
      cancel.focus();
    }
    function busy(value){
      changing=value;
      items.inert=value;
      for(const id of ["officeActive","officeTrash","officeRefresh","officeMore","officeClose",
        "officeCancelDelete","officeDoDelete"])$(id).disabled=value;
      dialog.querySelector(".officeNew").inert=value;
      removeButton.textContent=value?"処理中…":"ごみ箱に移す";
    }
    async function transition(item,restore){
      if(changing||!item)return;
      if(!restore){
        const issue=activeIssue(item);
        if(issue){confirmDialog.close();inform(issue,true);return;}
      }
      // Stop stale list responses and double clicks. Never retry a destructive
      // action automatically when the server response may have been lost.
      listing++;
      busy(true);
      if(restore)inform("復元中…");
      let updated;
      try{
        const body={id:item.id,revision:item.revision};
        if(restore)body.action="restore";
        const result=await request("",body,restore?"PATCH":"DELETE");
        updated=result.item;
        if(updated?.id!==item.id||!uuid(updated.revision)||updated.revision===item.revision||
          (restore?updated.deleted_at!==null:!updated.deleted_at))throw error(500);
      }catch(e){
        busy(false);
        const message=e.code===409?"別の画面で変更されています。一覧を更新し、対象を確認してください。":
          sessionExpired(e)?"ログインが切れました。一覧を閉じて再ログインしてください。":
          "処理結果を確認できません。一覧を更新して下書きとごみ箱を確認してください。";
        if(sessionExpired(e))login.hidden=false;
        if(!restore){
          $("officeActionError").textContent=message;
          $("officeActionError").hidden=false;
          removeButton.disabled=true;
          cancel.focus();
        }
        inform(message,true);
        return;
      }
      if(confirmDialog.open)confirmDialog.close();
      selected=null;
      if(item.id===source)adapter.onSourceChange?.(source,!restore);
      if(!restore&&current?.id===item.id&&!activeIssue(item)){
        // Never leave a removed document in the editor where it could autosave.
        clearTimeout(timer);
        lock(true);
        location.replace("/office?list=1#moved");
        return;
      }
      busy(false);
      await list(0,restore?"下書きを復元しました。「下書き」から開けます。":
        "ごみ箱に移しました。「ごみ箱」から復元できます。");
    }
    function button(name,title,item,callback){
      const b=document.createElement("button");
      b.type="button";
      b.className=name;
      b.textContent=title;
      b.setAttribute("aria-label",title+"　"+item.title);
      b.onclick=callback;
      return b;
    }
    function row(item){
      if(!Object.hasOwn(paths,item.kind)||!uuid(item.id)||!uuid(item.revision))return;
      const entry=document.createElement("div"),info=document.createElement("div"),small=document.createElement("small");
      entry.className="officeLine officeEntry";
      entry.dataset.id=item.id;
      info.textContent=item.title;
      small.textContent=labels[item.kind]+"　"+(trash?"削除 "+date(item.deleted_at):date(item.updated_at))+
        (item.id===current?.id?"　編集中":"");
      info.append(small);
      if(!trash&&item.kind==="cad"&&uuid(item.source_id)){
        if(item.source_deleted){
          const note=document.createElement("small");
          note.textContent="元の見積はごみ箱にあります。";
          info.append(note);
        }else{
          const a=document.createElement("a");a.href="/office?draft="+item.source_id;
          a.textContent="元の見積";info.append(a);
        }
      }
      const actions=document.createElement("span");
      actions.className="officeRowActions";
      if(trash){
        actions.append(button("officeRestore","復元",item,()=>transition(item,true)));
      }else{
        actions.append(button("officeDelete","削除",item,()=>confirmDelete(item)),
          button("officeOpen","開く",item,()=>location.assign(href(item))));
      }
      entry.append(info,actions);items.append(entry);
    }
    async function list(offset=0,message=""){
      if(changing)return;
      const token=++listing;
      if(!dialog.open)dialog.showModal();
      $("officeActive").setAttribute("aria-pressed",String(!trash));
      $("officeTrash").setAttribute("aria-pressed",String(trash));
      $("officeHint").textContent=trash?"復元すると、同じアカウントの全端末で再び開けます。":
        "同じ管理者アカウントで共有しています。削除した下書きはごみ箱から復元できます。";
      inform(message);
      if(!offset){items.textContent="読み込み中…";dialog.scrollTop=0;}
      $("officeMore").hidden=true;
      try{
        const data=await request("?offset="+offset+(trash?"&trash=1":""));
        if(token!==listing)return;
        if(!offset)items.replaceChildren();
        data.items.forEach(row);
        if(!items.children.length)items.textContent=trash?"ごみ箱は空です。":"まだクラウドに下書きがありません。";
        next=data.next;
        $("officeMore").hidden=next===null;
      }catch(e){
        if(token!==listing)return;
        items.textContent=sessionExpired(e)?"ログインが切れました。一覧を閉じて再ログインしてください。":"読み込めませんでした。接続を確認し「一覧を更新」を押してください。";
        if(sessionExpired(e))login.hidden=false;
      }
    }
    $("officeActive").onclick=()=>{trash=false;list();};
    $("officeTrash").onclick=()=>{trash=true;list();};
    $("officeRefresh").onclick=()=>list();
    for(const modal of [dialog,confirmDialog]){
      modal.addEventListener("cancel",e=>{if(changing)e.preventDefault();});
    }
    cancel.onclick=()=>{if(!changing)confirmDialog.close();};
    removeButton.onclick=()=>transition(selected,false);
    async function load(){
      const id=params.get("draft"),head=params.get("estimate");
      if(!id&&!(kind==="cad"&&head)){
        notice("社内用　編集するとクラウドに自動保存");
        if(params.get("list")==="1"){
          trash=params.get("trash")==="1";
          const moved=location.hash==="#moved";
          if(moved)history.replaceState(null,"",location.pathname+location.search);
          list(0,moved?"ごみ箱に移しました。「ごみ箱」から復元できます。":"");
        }
        return;
      }
      failedLoad=false;lock(true);retry.hidden=login.hidden=true;
      notice("クラウドの下書きを読み込み中…");
      try{
        let target=id;
        if(!target){
          // Each geometry keeps its own drawing. A quote revision never
          // replaces hand edits made to a previous size.
          if(!uuid(head)||!/^#head=[0-9.,]+$/.test(location.hash)||!globalThis.CadSource?.current)throw error(400);
          source=head;geometry=location.hash.slice(6);
          let offset=0;
          do{
            const linked=await request("?source_id="+source+"&offset="+offset);
            target=linked.items.find(o=>o.geometry===geometry)?.id;
            offset=linked.next;
          }while(!target&&Number.isInteger(offset)&&offset>0);
          if(!target){lock(false);changed();await flush();return;}
        }
        if(!uuid(target))throw error(400);
        const {item}=await request(itemUrl(target));
        if(item?.kind!==kind||item.id!==target||!uuid(item.revision))throw error(400);
        adapter.apply(item);
        remember(item);adapter.onOpen?.(item);
        dirty=false;lock(false);displaySaved();
      }catch(e){
        failedLoad=true;login.hidden=!sessionExpired(e);retry.hidden=false;
        notice(sessionExpired(e)?"ログインしてから再試行してください。":"下書きを開けません。再試行するか、クラウド一覧とごみ箱を確認してください。",true);
      }
    }
    $("officeList").onclick=()=>{trash=false;list();};
    $("officeClose").onclick=()=>dialog.close();
    $("officeMore").onclick=()=>list(next);
    login.href="/login?next="+encodeURIComponent(paths[kind]);
    retry.onclick=()=>failedLoad?load():flush();
    copy.onclick=()=>{
      if(!conflict||queue)return;
      epoch++;key=crypto.randomUUID();current=null;conflict=false;dirty=true;
      history.replaceState(null,"",paths[kind]);flush();
    };
    save.onclick=()=>{
      if(current&&!dirty){displaySaved();return;}
      flush();
    };
    window.addEventListener("online",()=>{if(dirty)flush();});
    window.addEventListener("beforeunload",e=>{
      if(dirty){e.preventDefault();e.returnValue=true;}
    });
    document.addEventListener("visibilitychange",()=>{
      if(document.hidden&&dirty&&!queue)flush();
    });
    window.addEventListener("pageshow",e=>{
      if(e.persisted&&!dirty)location.reload();
    });
    load();
    return {changed,detach,flush,allowReplace,list,get current(){return current;},get loading(){return loading;}};
  }
  globalThis.OfficeSync={mount};
})();
