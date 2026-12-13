// A bounded structured-clone codec. Unsupported types fail before touching a target.
const MAX_NODES=250000,MAX_DEPTH=128,MAX_BINARY_BYTES=48*1024*1024;
async function serialMap(items,map){const result=[];for(let i=0;i<items.length;i++)result.push(await map(items[i],i));return result;}
const views=new Map(['Int8Array','Uint8Array','Uint8ClampedArray','Int16Array','Uint16Array','Int32Array','Uint32Array','Float32Array','Float64Array','BigInt64Array','BigUint64Array','DataView'].filter(name=>typeof globalThis[name]==='function').map(name=>[name,globalThis[name]]));
export function toBase64(bytes){let text='';for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(text);}
export function fromBase64(text){if(typeof text!=='string'||text.length%4||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text))throw Error('転送ファイルのバイナリが不正です。');const raw=atob(text);return Uint8Array.from(raw,c=>c.charCodeAt(0));}
export async function encodeClone(value){
 const seen=new Map(),nodes=[];let binaryBytes=0;const reserveBinary=size=>{binaryBytes+=size;if(binaryBytes>MAX_BINARY_BYTES)throw Error('移行ファイルに含める画像等が大きすぎます。原本を残して停止しました。');};
 async function encode(value,depth=0){
  if(depth>MAX_DEPTH)throw Error('転送データの階層が深すぎます。');
  if(value===null)return ['null'];
  if(value===undefined)return ['undefined'];
  if(typeof value==='string'||typeof value==='boolean')return [typeof value,value];
  if(typeof value==='number')return ['number',Object.is(value,-0)?'-0':String(value)];
  if(typeof value==='bigint')return ['bigint',String(value)];
  if(typeof value!=='object')throw Error('転送できない保存形式があります。原本は変更していません。');
  if(seen.has(value))return ['ref',seen.get(value)];
  if(nodes.length>=MAX_NODES)throw Error('転送データの要素が多すぎます。');
  const id=nodes.length;seen.set(value,id);nodes.push(null);
  const child=v=>encode(v,depth+1);let node;
  if(Array.isArray(value)){if(value.length>MAX_NODES)throw Error('配列の要素が多すぎます。');node=['Array',await serialMap(Array.from({length:value.length},(_,i)=>i),i=>Object.hasOwn(value,i)?child(value[i]):Promise.resolve(['hole'])),await serialMap(Object.entries(value).filter(([key])=>!(/^(0|[1-9]\d*)$/.test(key)&&Number(key)<value.length)),async([k,v])=>[k,await child(v)])];}
  else if(value instanceof Date)node=['Date',String(value.getTime())];
  else if(value instanceof RegExp)node=['RegExp',value.source,value.flags,value.lastIndex];
  else if(value instanceof ArrayBuffer){reserveBinary(value.byteLength);node=['ArrayBuffer',toBase64(new Uint8Array(value))];}
  else if(ArrayBuffer.isView(value))node=[value.constructor.name,await child(value.buffer),value.byteOffset,value instanceof DataView?value.byteLength:value.length];
  else if(typeof Blob!=='undefined'&&value instanceof Blob){reserveBinary(value.size);const file=typeof File!=='undefined'&&value instanceof File;node=[file?'File':'Blob',toBase64(new Uint8Array(await value.arrayBuffer())),value.type,...(file?[value.name,value.lastModified]:[])];}
  else if(value instanceof Map)node=['Map',await serialMap([...value],async([k,v])=>[await child(k),await child(v)])];
  else if(value instanceof Set)node=['Set',await serialMap([...value],child)];
  else if(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null)node=['Object',await serialMap(Object.entries(value),async([k,v])=>[k,await child(v)])];
  else throw Error('転送できない保存形式があります。原本は変更していません。');
  nodes[id]=node;return ['ref',id];
 }
 const root=await encode(value);return {root,nodes};
}
export function decodeClone(graph){
 const bad=()=>{throw Error('転送ファイルの保存形式が不正です。');};
 if(!graph||!Array.isArray(graph.nodes)||graph.nodes.length>MAX_NODES)return bad();
 const nodes=graph.nodes,values=new Array(nodes.length);const string=v=>typeof v==='string';
 for(let i=0;i<nodes.length;i++){
  const n=nodes[i];if(!Array.isArray(n)||!string(n[0]))return bad();
  switch(n[0]){
   case 'Object':if(!Array.isArray(n[1]))return bad();values[i]={};break;
   case 'Array':if(!Array.isArray(n[1])||n[1].length>MAX_NODES||!Array.isArray(n[2]))return bad();values[i]=new Array(n[1].length);break;
   case 'Map':if(!Array.isArray(n[1]))return bad();values[i]=new Map();break;
   case 'Set':if(!Array.isArray(n[1]))return bad();values[i]=new Set();break;
   case 'ArrayBuffer':values[i]=fromBase64(n[1]).buffer;break;
   case 'Date':if(!string(n[1])||n[1]!=='NaN'&&!Number.isFinite(Number(n[1])))return bad();values[i]=new Date(Number(n[1]));break;
   case 'RegExp':if(!string(n[1])||!string(n[2])||!Number.isSafeInteger(n[3])||n[3]<0)return bad();values[i]=new RegExp(n[1],n[2]);values[i].lastIndex=n[3];break;
   case 'Blob':case 'File':if(!string(n[2])||n[0]==='File'&&(!string(n[3])||!Number.isFinite(n[4])))return bad();values[i]=n[0]==='File'?new File([fromBase64(n[1])],n[3],{type:n[2],lastModified:n[4]}):new Blob([fromBase64(n[1])],{type:n[2]});break;
   default:if(!views.has(n[0]))return bad();
  }
 }
 function token(t,{hole=false}={}){
  if(!Array.isArray(t))return bad();
  if(t[0]==='ref'){if(t.length!==2||!Number.isSafeInteger(t[1])||t[1]<0||t[1]>=values.length)return bad();return values[t[1]];}
  if(t[0]==='null'&&t.length===1)return null;if(t[0]==='undefined'&&t.length===1)return undefined;
  if(t[0]==='hole'&&hole&&t.length===1)return undefined;
  if(t[0]==='string'&&t.length===2&&string(t[1]))return t[1];
  if(t[0]==='boolean'&&t.length===2&&typeof t[1]==='boolean')return t[1];
  if(t[0]==='number'&&t.length===2&&string(t[1])&&/^(?:-0|NaN|Infinity|-Infinity|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(t[1]))return Number(t[1]);
  if(t[0]==='bigint'&&t.length===2&&string(t[1])&&/^-?(?:0|[1-9]\d*)$/.test(t[1]))return BigInt(t[1]);
  return bad();
 }
 for(let i=0;i<nodes.length;i++){const n=nodes[i];if(!views.has(n[0]))continue;const b=token(n[1]);if(!(b instanceof ArrayBuffer)||!Number.isSafeInteger(n[2])||n[2]<0||!Number.isSafeInteger(n[3])||n[3]<0)return bad();try{values[i]=new(views.get(n[0]))(b,n[2],n[3]);}catch{return bad();}}
 for(let i=0;i<nodes.length;i++){
  const n=nodes[i],v=values[i];
  if(n[0]==='Object'){const keys=new Set();for(const pair of n[1]){if(!Array.isArray(pair)||pair.length!==2||!string(pair[0])||keys.has(pair[0]))return bad();keys.add(pair[0]);Object.defineProperty(v,pair[0],{value:token(pair[1]),enumerable:true,writable:true,configurable:true});}}
  if(n[0]==='Array'){n[1].forEach((t,j)=>{token(t,{hole:true});if(t[0]!=='hole')v[j]=token(t);});const keys=new Set();for(const pair of n[2]){if(!Array.isArray(pair)||pair.length!==2||!string(pair[0])||pair[0]==='length'||(/^(0|[1-9]\d*)$/.test(pair[0])&&Number(pair[0])<4294967295)||keys.has(pair[0]))return bad();keys.add(pair[0]);Object.defineProperty(v,pair[0],{value:token(pair[1]),enumerable:true,writable:true,configurable:true});}}
  if(n[0]==='Map')for(const pair of n[1]){if(!Array.isArray(pair)||pair.length!==2)return bad();v.set(token(pair[0]),token(pair[1]));}
  if(n[0]==='Set')for(const t of n[1])v.add(token(t));
 }
 return token(graph.root);
}
