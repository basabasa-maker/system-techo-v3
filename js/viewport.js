// A resumed WebView can report a transient zero viewport without a later resize.
// Re-measure the existing DOM; never reload a document to repair its geometry.
export function viewportHeight(win=window) {
  const visual=win.visualViewport;
  const height=visual?.height,offset=visual?.offsetTop;
  if(Number.isFinite(height)&&height>0&&Number.isFinite(offset)&&offset>=0)return height+offset;
  return Number.isFinite(win.innerHeight)&&win.innerHeight>0?win.innerHeight:null;
}

export function bindViewportHeight(element,{win=window,doc=document,onResize=()=>{}}={}) {
  const timers=new Set();let disposed=false;
  const measure=()=>{
    if(disposed||doc.visibilityState==='hidden')return;
    const height=viewportHeight(win);
    if(height!==null)element.style.height=height+'px';
    onResize();
  };
  const settle=()=>{
    for(const timer of timers)win.clearTimeout(timer);timers.clear();
    measure();
    if(doc.visibilityState==='hidden')return;
    for(const delay of [50,150,400,1000]){
      const timer=win.setTimeout(()=>{timers.delete(timer);measure();},delay);timers.add(timer);
    }
  };
  const events=['resize','orientationchange','pageshow','focus'];
  for(const event of events)win.addEventListener(event,settle);
  doc.addEventListener('visibilitychange',settle);
  doc.addEventListener('focusout',settle);
  win.visualViewport?.addEventListener('resize',settle);
  win.visualViewport?.addEventListener('scroll',settle);
  settle();
  return ()=>{
    disposed=true;for(const timer of timers)win.clearTimeout(timer);timers.clear();
    for(const event of events)win.removeEventListener(event,settle);
    doc.removeEventListener('visibilitychange',settle);doc.removeEventListener('focusout',settle);
    win.visualViewport?.removeEventListener('resize',settle);win.visualViewport?.removeEventListener('scroll',settle);
  };
}
