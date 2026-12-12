// Shared visual viewport sizing for the real memo editor surface.
export function bindMemoViewport(detail) {
  const viewport = window.visualViewport;
  let frame = 0;
  const measure = () => {
    frame = 0;
    if (!detail.isConnected) return;
    // The main scroller is a direct child of the fixed, top:0 app shell.
    // offsetTop stays in that layout coordinate system. Its client rect moves
    // during iOS keyboard panning and would apply the same shift a second time.
    const top = Math.max(0, globalThis.document.getElementById("scroll-container")?.offsetTop || 0);
    const bottom = viewport ? viewport.height + viewport.offsetTop : window.innerHeight;
    detail.style.top = top + "px";
    detail.style.height = Math.max(0, bottom - top) + "px";
    detail.classList.toggle("memo-compact", bottom - top < 300);
    detail.classList.toggle("memo-keyboard-open", !!viewport && window.innerHeight - viewport.height > 120);
  };
  const request = () => { if (!frame) frame = requestAnimationFrame(measure); };
  measure();
  viewport?.addEventListener("resize", request);
  viewport?.addEventListener("scroll", request);
  window.addEventListener("resize", request);
  window.addEventListener("orientationchange", request);
  window.addEventListener("pageshow", request);
  return () => {
    cancelAnimationFrame(frame);
    viewport?.removeEventListener("resize", request);
    viewport?.removeEventListener("scroll", request);
    window.removeEventListener("resize", request);
    window.removeEventListener("orientationchange", request);
    window.removeEventListener("pageshow", request);
  };
}
