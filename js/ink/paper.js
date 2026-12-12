// Paper is rendered in document/world coordinates alongside ink, never as a
// viewport-fixed overlay. Reading a legacy/future document never rewrites it.
export const PAPER_STYLES=Object.freeze(['plain','ruled','grid','dots']);
export function paperStyleOf(drawing){
 return PAPER_STYLES.includes(drawing?.paperStyle)?drawing.paperStyle:drawing?.ruled?'ruled':'plain';
}
export const resolvePaperStyle=paperStyleOf;
export function checkedPaperStyle(style){
 if(!PAPER_STYLES.includes(style))throw new TypeError('紙の種類が不正です。');
 return style;
}

export function paintPaperPattern(context,style,area,scale=1,originX=0,originY=0){
 if(style==='plain')return;
 checkedPaperStyle(style);
 if(!Number.isFinite(scale)||scale<=0||![area?.left,area?.top,area?.right,area?.bottom,originX,originY].every(Number.isFinite))return;
 // Skip dense marks when zoomed far out; retaining multiples of the same
 // world-space interval avoids jitter while navigating negative coordinates.
 const minimum=style==='dots'?12:style==='grid'?8:6;
 const step=32*Math.max(1,Math.ceil(minimum/(32*scale)));
 const startX=Math.ceil(area.left/step)*step,startY=Math.ceil(area.top/step)*step;
 context.beginPath();
 if(style==='dots'){
  const radius=.9/scale;context.fillStyle='#bac8d4';
  for(let y=startY;y<=area.bottom;y+=step)for(let x=startX;x<=area.right;x+=step){
   context.moveTo(x-originX+radius,y-originY);context.arc(x-originX,y-originY,radius,0,Math.PI*2);
  }
  context.fill();return;
 }
 context.lineWidth=1/scale;context.strokeStyle='#d9e2eb';
 for(let y=startY;y<=area.bottom;y+=step){context.moveTo(area.left-originX,y-originY);context.lineTo(area.right-originX,y-originY);}
 if(style==='grid')for(let x=startX;x<=area.right;x+=step){context.moveTo(x-originX,area.top-originY);context.lineTo(x-originX,area.bottom-originY);}
 context.stroke();
}
