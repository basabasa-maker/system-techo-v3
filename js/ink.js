// Two independent notebooks share their editor and durable document repository.
import { createInkRepository } from './ink/repository.js';
import { createInkCanvas } from './ink/canvas.js';
import { createInfiniteInkCanvas, MIN_VIEW_SCALE, MAX_VIEW_SCALE, MAX_WORLD_COORD } from './ink/infinite-canvas.js';
import { createInkViewState } from './ink/view-state.js';
import { bindMemoViewport } from './memo/viewport.js';
import { toast } from './toast.js';
import { showInkTextToMemo } from './ink/text-to-memo.js';
import { acquireWorkspaceEdit, releaseWorkspaceEdit } from './workspace/session.js';
import { inkPaletteHTML, applyInkPaperChoice } from './ink/palette.js';
import { paperStyleOf } from './ink/paper.js';
import { createInkTextLayer } from './ink/text-layer.js';
import { exportMixedInkPNG, getMixedInkExportInfo } from './ink/text-export.js';
import { plainTextForMemo, readTextBlocks } from './ink/text-model.js';

const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const clone=value=>structuredClone(value);
const displayTime=value=>value?new Date(value).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
const labels={sketch:'自由帳',handwriting:'手書きノート'};
const viewState=createInkViewState();
function newDocument(kind){return{id:crypto.randomUUID(),kind,title:'',pinned:false,archived:false,deleted:false,content:{version:1,inputMode:kind==='handwriting'?'text':'ink',text:'',drawing:{version:1,width:768,height:1152,ruled:kind==='handwriting',strokes:[]}}};}

export function createInkTab(kind){
  const repo=createInkRepository({kind});
  let root=null,session=null,filter='active',query='',renderToken=0,opening=false;
  const connected=()=>root?.isConnected;
  const safe=promise=>Promise.resolve(promise).catch(error=>toast(error.message||'保存状況を確認してください。','warn'));
  const list=async()=>{
    const token=++renderToken;
    if(!connected())return;
    root.innerHTML=`<section class="ink-tab"><div class="ink-list-controls"><input id="ink-search" type="search" placeholder="${labels[kind]}を検索" aria-label="${labels[kind]}を検索" value="${escape(query)}"><select id="ink-filter" aria-label="表示するページ"><option value="active">ページ</option><option value="archived">アーカイブ</option><option value="deleted">削除済み</option></select></div><div class="ink-cards" aria-live="polite"></div><button id="ink-new" class="fab" aria-label="新しい${labels[kind]}">＋</button></section>`;
    root.querySelector('#ink-filter').value=filter;
    root.querySelector('#ink-search').addEventListener('input',event=>{query=event.target.value;safe(cards(token));});
    root.querySelector('#ink-filter').addEventListener('change',event=>{filter=event.target.value;safe(cards(token));});
    root.querySelector('#ink-new').addEventListener('click',()=>safe(open(newDocument(kind))));
    await cards(token);
  };
  const cards=async token=>{
    const box=root?.querySelector('.ink-cards');if(!box)return;
    const records=await repo.list({archived:filter==='archived',includeDeleted:filter==='deleted'});
    if(token!==renderToken||!connected()||!box.isConnected)return;
    const rows=records.filter(doc=>filter==='deleted'?!!doc.deleted:!doc.deleted&&!!doc.archived===(filter==='archived')).filter(doc=>(doc.title||'無題').toLowerCase().includes(query.trim().toLowerCase()));
    box.innerHTML=rows.length?rows.map(doc=>`<button type="button" class="ink-card" data-ink-id="${escape(doc.id)}"><span class="ink-card-paper" aria-hidden="true">${kind==='sketch'?'✎':'≡'}</span><span class="ink-card-copy"><strong>${escape(doc.title||'無題の'+labels[kind])}</strong><small>${doc.pinned?'ピン留め ・ ':''}${escape(displayTime(doc.updated_at))}</small></span><span aria-hidden="true">›</span></button>`).join(''):`<p class="empty-hint">${query?'一致するページはありません。':filter==='active'?'右下の＋から新しいページを作れます。':filter==='archived'?'アーカイブしたページはありません。':'削除済みのページはありません。'}</p>`;
    box.querySelectorAll('[data-ink-id]').forEach(button=>button.addEventListener('click',()=>safe(open(button.dataset.inkId))));
  };
  const open=async source=>{
    if(opening||session)return;opening=true;
    try{
      const doc=typeof source==='string'?await repo.get(source):source;
      if(!doc?.content?.drawing)throw new Error('紙面を読み込めませんでした。元のページは変更していません。');
      if(!connected())return;
      if(!acquireWorkspaceEdit('ink:'+doc.id))throw new Error('このページはもう片方の画面で編集中です。そちらを閉じてから開いてください。');
      try { ++renderToken;paintDetail(doc); }
      catch(error){releaseWorkspaceEdit('ink:'+doc.id);throw error;}
    }catch(error){if(connected()&&!session)await list();throw error;}finally{opening=false;}
  };
  const paintDetail=initial=>{
    let base=clone(initial),content=clone(initial.content),title=initial.title||'',dirty=false,working=null,active=true,lastError=null,engine=null,textLayer=null,actionBusy=false,mode=content.inputMode||(kind==='handwriting'&&!content.drawing.strokes.length?'text':'ink');
    const readOnly=!!initial.deleted,useInfinite=kind==='sketch';
    readTextBlocks(content.textBlocks); // Validate before replacing the current UI; never migrate on open.
    let viewTimer=0,pendingView=null;
    const flushView=()=>{clearTimeout(viewTimer);if(pendingView){viewState.save(base.id,pendingView);pendingView=null;}};
    const changedView=view=>{textLayer?.refresh({drawing:content.drawing});pendingView=view;clearTimeout(viewTimer);viewTimer=setTimeout(flushView,180);};
    root.innerHTML=`<section class="ink-detail memo-detail" aria-label="${labels[kind]}"><div class="ink-heading"><button id="ink-back" type="button" class="btn-back">← 一覧</button><span>${labels[kind]}</span><button id="ink-save" type="button" class="ink-button" ${readOnly?'hidden':''}>保存</button></div><input id="ink-title" class="ink-title" placeholder="タイトル（任意）" aria-label="ページのタイトル" maxlength="1000" value="${escape(title)}" ${readOnly?'readonly':''}>${inkPaletteHTML({kind,useInfinite,paperStyle:paperStyleOf(content.drawing)})}${useInfinite?'<p class="ink-space-help">指で移動・2本指で拡大縮小。Apple Pencilで描けます。</p>':''}<p id="ink-scribble-help" class="ink-scribble-help" hidden>スクリブルをオンにして、文字欄へ書き込んでください。</p><div class="ink-workspace"><div id="ink-canvas-host"></div><textarea id="ink-text" aria-label="ノート本文" aria-describedby="ink-scribble-help" placeholder="Apple Pencilでここに文字を書けます" spellcheck="true" ${readOnly?'readonly':''} hidden></textarea></div><div class="ink-status" role="status" aria-live="polite"></div><details class="ink-actions"><summary>ページの操作</summary>${kind==='handwriting'?'<p class="ink-input-help">文字欄への手書き入力は、端末の「設定」→「Apple Pencil」→「スクリブル」をオンにして使います。文字はキーボードでも入力できます。</p>':''}<div>${readOnly?'<button id="ink-restore" class="ink-button">ページを戻す</button>':`<button id="ink-pin" class="ink-button" aria-pressed="${!!initial.pinned}">${initial.pinned?'ピンを外す':'ピン留め'}</button><button id="ink-archive" class="ink-button">${initial.archived?'アーカイブから戻す':'アーカイブ'}</button><button id="ink-export" class="ink-button">画像を保存</button><button id="ink-to-memo" class="ink-button">文字をメモへ</button><button id="ink-backup" class="ink-button">データを書き出す</button><button id="ink-delete" class="ink-button ink-danger">削除</button>`}</div></details></section>`;
    const detail=root.querySelector('.ink-detail'),titleInput=detail.querySelector('#ink-title'),textInput=detail.querySelector('#ink-text'),canvasHost=detail.querySelector('#ink-canvas-host'),statusNode=detail.querySelector('.ink-status');
    textInput.value=content.text||'';
    const status=message=>{if(active)statusNode.textContent=message;};
    const showStatus=async()=>{
      if(dirty||working)return;
      const result=await repo.status(base.id);if(!active||dirty||working)return;
      status(result.message||(result.state==='saved'?'保存済み':'端末に保存済み・送信待ち'));
    };
    const flush=()=>{
      if(readOnly)return Promise.resolve();
      if(working)return working;
      if(!dirty)return Promise.resolve();
      status('保存中…');
      const work=async()=>{
        while(dirty){
          const next={...base,title,content:clone(content)};dirty=false;
          try{base=await repo.save(next);lastError=null;}
          catch(error){dirty=true;lastError=error;status('未保存：'+error.message);throw error;}
        }
      };
      working=work().finally(()=>{working=null;if(active&&!dirty)safe(showStatus());});
      return working;
    };
    const changed=()=>{dirty=true;lastError=null;safe(flush());};
    const createCanvas=useInfinite?createInfiniteInkCanvas:createInkCanvas;
    engine=createCanvas(canvasHost,{document:content.drawing,disabled:readOnly,view:useInfinite?viewState.load(base.id):undefined,onViewChange:changedView,onError:error=>toast(error.message,'warn'),onChange(drawing){if(readOnly)return;content={...content,drawing};applyInkPaperChoice(detail,drawing);textLayer?.refresh({drawing});changed();},onStateChange(state){if(!active)return;detail.querySelector('#ink-undo').disabled=!state.canUndo||readOnly;detail.querySelector('#ink-redo').disabled=!state.canRedo||readOnly;}});
    try{textLayer=createInkTextLayer(canvasHost,{drawing:content.drawing,infinite:useInfinite,getView:()=>engine.getView?.(),setView:view=>engine.setView?.(view),onRequestHeight:height=>engine.ensureHeight?.(height),blocks:content.textBlocks,legacyText:content.text||'',disabled:readOnly,
      onChange(blocks){if(readOnly)return;content={...content,textBlocks:blocks};changed();},
      onLegacyChange(text){if(readOnly)return;content={...content,text};textInput.value=text;changed();},
      onError:error=>toast(error.message,'warn'),
    });}catch(error){engine.dispose();throw error;}
    const finishInput=()=>{textLayer.finishEditing();engine.finalize();};
    const hasText=()=>!!(content.text||content.textBlocks?.length);
    const exportInfo=()=>hasText()?getMixedInkExportInfo({drawing:content.drawing,blocks:content.textBlocks,legacyText:content.text||'',infinite:useInfinite}):engine.getExportInfo?.();
    const exportImage=()=>hasText()?exportMixedInkPNG({drawing:content.drawing,blocks:content.textBlocks,legacyText:content.text||'',infinite:useInfinite,ownerDocument:detail.ownerDocument}):engine.exportPNG();
    if(readOnly){detail.querySelector('.ink-toolbar').hidden=true;}
    let tool='pen',finger=false;
    const applyTool=()=>{engine.setTool({tool,color:detail.querySelector('#ink-color').value,width:Number(detail.querySelector('#ink-width').value),fingerDrawing:finger});detail.querySelector('#ink-pen').setAttribute('aria-pressed',String(tool==='pen'));detail.querySelector('#ink-eraser').setAttribute('aria-pressed',String(tool==='eraser'));};
    const button=(id,fn)=>detail.querySelector('#'+id)?.addEventListener('click',()=>{if(actionBusy)return;try{safe(fn());}catch(error){toast(error.message,'warn');}});
    button('ink-pen',()=>{tool='pen';applyTool();});button('ink-eraser',()=>{tool='eraser';applyTool();});
    detail.querySelector('#ink-color').addEventListener('input',applyTool);detail.querySelector('#ink-width').addEventListener('change',applyTool);
    button('ink-finger',()=>{finger=!finger;detail.querySelector('#ink-finger').setAttribute('aria-pressed',String(finger));applyTool();});
    button('ink-fit',()=>{
      finishInput();
      if(!hasText()||!engine.setView)return engine.fitContent();
      const {bounds}=exportInfo(),width=Math.max(1,canvasHost.clientWidth),height=Math.max(1,canvasHost.clientHeight);
      const scale=Math.max(MIN_VIEW_SCALE,Math.min(MAX_VIEW_SCALE,Math.max(1,width-48)/bounds.width,Math.max(1,height-48)/bounds.height));
      const coordinate=value=>Math.max(-MAX_WORLD_COORD,Math.min(MAX_WORLD_COORD,value));
      engine.setView({x:coordinate(bounds.x+bounds.width/2-width/(2*scale)),y:coordinate(bounds.y+bounds.height/2-height/(2*scale)),scale});
    });button('ink-origin',()=>{finishInput();engine.resetView();});
    button('ink-undo',()=>engine.undo());button('ink-redo',()=>engine.redo());
    button('ink-clear',()=>{if(confirm('このページの筆跡だけを消しますか？文字は残ります。「元に戻す」で戻せます。')){finishInput();engine.clear();}});
    detail.querySelector('#ink-paper-style').addEventListener('change',event=>{finishInput();engine.setPaperStyle(event.target.value);paintMode();});
    button('ink-options',()=>{const panel=detail.querySelector('#ink-tool-panel');panel.hidden=!panel.hidden;detail.querySelector('#ink-options').setAttribute('aria-expanded',String(!panel.hidden));});
    const paintMode=()=>{
      const textMode=mode==='text';canvasHost.hidden=textMode;textInput.hidden=!textMode;detail.querySelector('.ink-color-label').hidden=textMode;detail.querySelector('#ink-scribble-help').hidden=!textMode;
      applyInkPaperChoice(detail,content.drawing);
      detail.querySelectorAll('[data-ink-drawing-tools],#ink-options').forEach(el=>{el.hidden=textMode;});
      if(textMode){detail.querySelector('#ink-tool-panel').hidden=true;detail.querySelector('#ink-options').setAttribute('aria-expanded','false');}
      const toggle=detail.querySelector('#ink-mode');if(toggle){toggle.textContent=textMode?'紙面へ':'スクリブル入力';toggle.setAttribute('aria-pressed',String(textMode));}
      textLayer.refresh({drawing:content.drawing,legacyText:content.text||''});
      if(textMode)status('文字欄にApple Pencilで書くと、スクリブルで活字を入力できます。');
    };
    button('ink-mode',()=>{finishInput();mode=mode==='text'?'ink':'text';content={...content,inputMode:mode};paintMode();changed();});
    button('ink-add-text',()=>{
      finishInput();
      if(mode==='text'){mode='ink';content={...content,inputMode:mode};paintMode();changed();}
      let camera=engine.getView?.(),scale=camera?.scale||canvasHost.clientWidth/content.drawing.width||1;
      // A new field should be readable at its insertion zoom. Existing text and
      // strokes keep their logical coordinates and sizes unchanged.
      if(useInfinite&&(scale<18/64||scale>18/12)){
        scale=Math.max(18/64,Math.min(18/12,scale));
        engine.setView({...camera,scale});camera=engine.getView();
      }
      const width=Math.max(64,Math.min(16384,(canvasHost.clientWidth-48)/scale,useInfinite?16384:content.drawing.width-32));
      const coordinate=value=>Math.max(-MAX_WORLD_COORD,Math.min(MAX_WORLD_COORD,value));
      textLayer.addBlock({x:coordinate(useInfinite?camera.x+24/scale:16),width,fontSize:Math.max(12,Math.min(64,18/scale)),color:detail.querySelector('#ink-color').value});
    });
    titleInput.addEventListener('input',()=>{title=titleInput.value;changed();});
    textInput.addEventListener('input',()=>{content={...content,text:textInput.value};textLayer.refresh({drawing:content.drawing,legacyText:content.text});changed();});
    const cleanupViewport=bindMemoViewport(detail);
    const onVisibility=()=>{if(document.visibilityState==='hidden'){finishInput();flushView();safe(flush());}};
    const onBeforeUnload=event=>{finishInput();flushView();if(dirty||working){event.preventDefault();event.returnValue='';}};
    const onStorage=event=>{if(!event.detail?.id||event.detail.id===base.id)safe(showStatus());};
    document.addEventListener('visibilitychange',onVisibility);window.addEventListener('beforeunload',onBeforeUnload);window.addEventListener('ink-storage-change',onStorage);
    const destroy=()=>{active=false;textLayer.dispose();engine.dispose();flushView();cleanupViewport();document.removeEventListener('visibilitychange',onVisibility);window.removeEventListener('beforeunload',onBeforeUnload);window.removeEventListener('ink-storage-change',onStorage);releaseWorkspaceEdit('ink:'+base.id);};
    const finish=async()=>{finishInput();flushView();await flush();if(!active)return;destroy();session=null;await list();};
    button('ink-back',finish);
    button('ink-save',async()=>{finishInput();await flush();await showStatus();});
    const lock=busy=>{actionBusy=busy;textLayer.setDisabled(busy||readOnly);engine.setDisabled(busy||readOnly);titleInput.readOnly=busy||readOnly;textInput.readOnly=busy||readOnly;detail.querySelectorAll('button,select,input[type=color]').forEach(el=>{el.disabled=busy;});};
    const updateMeta=async patch=>{if(actionBusy)return;lock(true);try{finishInput();await flush();base=await repo.save({...base,...patch,title,content:clone(content)});await showStatus();}finally{lock(false);applyTool();}};
    button('ink-pin',async()=>{await updateMeta({pinned:!base.pinned});const b=detail.querySelector('#ink-pin');b.setAttribute('aria-pressed',String(!!base.pinned));b.textContent=base.pinned?'ピンを外す':'ピン留め';});
    button('ink-archive',async()=>{await updateMeta({archived:!base.archived});await finish();});
    button('ink-delete',async()=>{if(confirm('このページを削除済みに移しますか？後から戻せます。')){await updateMeta({deleted:true});await finish();}});
    button('ink-restore',async()=>{await updateMeta({deleted:false,archived:false});await finish();});
    const download=(blob,suffix)=>{const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=(title||labels[kind])+suffix;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);};
    button('ink-export',async()=>{finishInput();const info=exportInfo();download(await exportImage(),'.png');if(info?.reduced)toast('広い範囲のため、縮小した画像で保存しました。','info');});
    button('ink-to-memo',async()=>{
      lock(true);
      try{
        finishInput();await flush();
        const hasDrawing=content.drawing.strokes.length>0;
        const entry=await showInkTextToMemo({title,text:plainTextForMemo({legacyText:content.text||'',blocks:content.textBlocks}),exportImage:hasDrawing?exportImage:undefined,exportInfo:hasDrawing?exportInfo():undefined});
        if(entry)toast('メモへ保存しました。元の筆跡は残しています。','success');
      }finally{lock(false);applyTool();}
    });
    button('ink-backup',()=>{finishInput();download(new Blob([JSON.stringify({format:'system-techo-ink',version:1,document:{...base,title,content}},null,2)],{type:'application/json'}),'.json');});
    applyTool();paintMode();safe(showStatus());
    session={destroy,flush:()=>{finishInput();return flush();},dispose(){if(actionBusy)return false;finishInput();flushView();if(dirty||working){safe(flush());toast(lastError?'保存できていません。紙面を残しています。':'保存中です。保存が終わってから移動してください。','warn');return false;}destroy();return true;},isDirty:()=>dirty||!!working};
    if(!initial.revision&&!readOnly)changed();
  };
  return{
    render(container){root=container;safe(list());safe(repo.recover().then(()=>repo.refresh()).then(()=>{if(connected()&&!session)return list();}));},
    refreshFromCache(){if(connected()&&!session&&!opening)safe(cards(renderToken));},
    async refresh(){if(session){await session.flush();toast('編集中の紙面は端末に保存しました。','info');return;}try{await repo.recover();await repo.refresh();await list();}catch(error){toast('端末のページを表示しています：'+error.message,'warn');}},
    dispose(){if(opening)return false;if(session&&session.dispose()===false)return false;session=null;root=null;++renderToken;return true;},
  };
}
const sketch=createInkTab('sketch'),handwriting=createInkTab('handwriting');
export const renderSketchTab=sketch.render,pullSketch=sketch.refresh,disposeSketchTab=sketch.dispose;
export const renderHandwritingTab=handwriting.render,pullHandwriting=handwriting.refresh,disposeHandwritingTab=handwriting.dispose;

export const refreshSketchFromCache=sketch.refreshFromCache,refreshHandwritingFromCache=handwriting.refreshFromCache;
