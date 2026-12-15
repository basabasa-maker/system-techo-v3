// toast.js - 簡易トースト通知とローディングスピナー

let toastRoot = null;
let spinnerEl = null;
let spinnerCount = 0;

function ensureRoot() {
  if (toastRoot) return toastRoot;
  toastRoot = document.createElement("div");
  toastRoot.id = "toast-root";
  document.body.appendChild(toastRoot);
  return toastRoot;
}

export function toast(message, kind = "info") {
  const root = ensureRoot();
  const el = document.createElement("div");
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.classList.add("toast-fadeout");
    setTimeout(() => el.remove(), 300);
  }, 2500);
}

function ensureSpinner() {
  if (spinnerEl) return spinnerEl;
  spinnerEl = document.createElement("div");
  spinnerEl.id = "spinner-root";
  spinnerEl.innerHTML = '<div class="spinner"></div>';
  spinnerEl.style.display = "none";
  document.body.appendChild(spinnerEl);
  return spinnerEl;
}

export function showSpinner() {
  ensureSpinner();
  spinnerCount++;
  spinnerEl.style.display = "flex";
}

export function hideSpinner() {
  spinnerCount = Math.max(0, spinnerCount - 1);
  if (spinnerCount === 0 && spinnerEl) {
    spinnerEl.style.display = "none";
  }
}

// WebKit shells do not automatically present window.confirm(). Keep the same
// explicit confirmation inside the app, without depending on a native delegate.
let confirmationSequence = 0;
export function confirmAction(message, {title='確認',confirmLabel='実行する',className=''} = {}) {
  if (document.querySelector('.app-confirm-modal')) return Promise.resolve(false);
  const previous=document.activeElement,backdrop=document.createElement('div');
  backdrop.className='modal-backdrop app-confirm-modal'+(className?' '+className:'');
  const heading='app-confirm-'+(++confirmationSequence);
  backdrop.innerHTML=`<section class="modal" role="dialog" aria-modal="true" aria-labelledby="${heading}" tabindex="-1"><header id="${heading}"></header><div class="modal-body"><p data-confirm-message style="white-space:pre-wrap;overflow-wrap:anywhere"></p></div><footer><button type="button" class="btn-ghost" data-confirm-cancel>キャンセル</button><button type="button" class="btn-primary" data-confirm-accept></button></footer></section>`;
  const cancel=backdrop.querySelector('[data-confirm-cancel]'),accept=backdrop.querySelector('[data-confirm-accept]');
  backdrop.querySelector('header').textContent=title;
  backdrop.querySelector('[data-confirm-message]').textContent=String(message??'');accept.textContent=confirmLabel;
  return new Promise(resolve=>{
    let settled=false;
    function close(result){if(settled)return;settled=true;window.removeEventListener('pagehide',cancelOnLeave);backdrop.remove();if(previous?.isConnected)previous.focus({preventScroll:true});resolve(result);}
    const cancelOnLeave=()=>close(false);
    cancel.addEventListener('click',()=>close(false));accept.addEventListener('click',()=>close(true));
    backdrop.addEventListener('click',event=>{if(event.target===backdrop)close(false);});
    backdrop.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();close(false);}
      if(event.key==='Tab'){event.preventDefault();(document.activeElement===cancel?accept:cancel).focus({preventScroll:true});}
    });
    window.addEventListener('pagehide',cancelOnLeave,{once:true});document.body.appendChild(backdrop);cancel.focus({preventScroll:true});
  });
}
