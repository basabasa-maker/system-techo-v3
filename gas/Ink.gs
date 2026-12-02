// Independent ink documents. Never migrate, rewrite or delete legacy records.
// Revisions are immutable, chunked below Sheets' 50,000 character cell limit.
// Publish the metadata pointer only after every chunk has been read back.
const INK_SHEET_ = '手書き帳';
const INK_DATA_SHEET_ = '手書き帳データ';
const INK_HEADERS_ = ['id','kind','title','pinned','archived','deleted','created_at','updated_at','revision','body_length','chunk_count','checksum'];
const INK_DATA_HEADERS_ = ['id','revision','part','data'];
const INK_CHUNK_ = 39999; // one safe prefix character keeps every cell <= 40,000
const INK_MAX_CHARS_ = 8000000;
function inkId_(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
}
function inkValidate_(document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)
      || !inkId_(document.id) || !inkId_(document.revision)
      || ['sketch','handwriting'].indexOf(document.kind) < 0
      || typeof document.title !== 'string' || document.title.length > 1000
      || ['pinned','archived','deleted'].some(key => typeof document[key] !== 'boolean')
      || ['created_at','updated_at'].some(key => typeof document[key] !== 'string' || !Number.isFinite(Date.parse(document[key])))
      || !document.content || typeof document.content !== 'object' || Array.isArray(document.content)
      || document.content.version !== 1) throw new Error('INK_INVALID: Invalid ink document');
  const body = JSON.stringify(document);
  if (body.length > INK_MAX_CHARS_) throw new Error('INK_TOO_LARGE: Document exceeds cloud limit; keep the local original');
  return body;
}
function inkChecksum_(body) {
  let value = 2166136261;
  for (let i=0; i<body.length; i++) value = Math.imul(value ^ body.charCodeAt(i),16777619);
  return (value >>> 0).toString(16);
}
function inkMetadata_(row) {
  const result = {};
  INK_HEADERS_.slice(0,9).forEach(key => { result[key] = ['pinned','archived','deleted'].indexOf(key)>=0 ? row[key]===true || row[key]===1 || row[key]==='1' || row[key]==='true' : String(row[key] || ''); });
  try { result.title = JSON.parse(String(row.title)); } catch (_) { throw new Error('INK_CORRUPT: Invalid title'); }
  return result;
}
function inkFind_(id) {
  const sheet = getSheet(INK_SHEET_,INK_HEADERS_);
  const index = findRowIndexById(sheet,id);
  return {sheet,index,row:index>0 ? readRowAt(sheet,index,INK_HEADERS_) : null};
}
function pullInkDocuments() {
  return readAllRows(getSheet(INK_SHEET_,INK_HEADERS_),INK_HEADERS_).map(inkMetadata_);
}
function inkReadBody_(row) {
  const sheet = getSheet(INK_DATA_SHEET_,INK_DATA_HEADERS_);
  const matches = readAllRows(sheet,INK_DATA_HEADERS_).filter(part => String(part.id)===String(row.id) && String(part.revision)===String(row.revision));
  const parts = new Map();
  for (const part of matches) {
    const index = Number(part.part);
    if (!Number.isInteger(index) || index<0 || index>=Number(row.chunk_count)) throw new Error('INK_CORRUPT: Invalid chunk index');
    if (!String(part.data).startsWith('j')) throw new Error('INK_CORRUPT: Invalid chunk envelope');
    const data = String(part.data).slice(1);
    if (parts.has(index) && parts.get(index)!==data) throw new Error('INK_CORRUPT: Conflicting chunks');
    parts.set(index,data);
  }
  if (parts.size!==Number(row.chunk_count)) throw new Error('INK_INCOMPLETE: Missing drawing chunks');
  let body='';
  for(let i=0;i<parts.size;i++){if(!parts.has(i))throw new Error('INK_INCOMPLETE: Missing drawing chunk');body+=parts.get(i);}
  if(body.length!==Number(row.body_length)||inkChecksum_(body)!==String(row.checksum))throw new Error('INK_CORRUPT: Drawing integrity check failed');
  return body;
}
function pullInkDocument(id) {
  if(!inkId_(id))throw new Error('INK_INVALID: Invalid document id');
  const current=inkFind_(id);
  if(!current.row)throw new Error('INK_NOT_FOUND: Document does not exist');
  const document=JSON.parse(inkReadBody_(current.row));
  inkValidate_(document);
  if(document.id!==id || document.revision!==String(current.row.revision))throw new Error('INK_CORRUPT: Document identity mismatch');
  return document;
}
function inkEnsureRows_(sheet,lastRow) {
  const capacity=sheet.getMaxRows();
  if(lastRow>capacity){
    sheet.insertRowsAfter(capacity,lastRow-capacity);
    sheet.getRange(capacity+1,1,lastRow-capacity,sheet.getLastColumn()).setNumberFormat('@');
  }
}
function inkUpsert(document,baseRevision) {
  const body=inkValidate_(document);
  if(typeof baseRevision!=='string' || (baseRevision && !inkId_(baseRevision)))throw new Error('INK_INVALID: Invalid base revision');
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try {
    const current=inkFind_(document.id);
    if(current.row && String(current.row.revision)===document.revision){
      if(inkReadBody_(current.row)!==body)throw new Error('INK_INVALID: Revision already contains another document');
      return document; // response was lost; exact retry must not create another revision
    }
    if((current.row ? String(current.row.revision) : '')!==baseRevision)throw new Error('INK_CONFLICT: Another saved revision exists; local drawing retained');
    if(current.row && (String(current.row.kind)!==document.kind || String(current.row.created_at)!==document.created_at))throw new Error('INK_INVALID: Document identity cannot change');
    const chunks=[];
    for(let start=0;start<body.length;){
      let end=Math.min(body.length,start+INK_CHUNK_);
      if(end<body.length && /[\uD800-\uDBFF]/.test(body[end-1]))end--;
      chunks.push(body.slice(start,end));start=end;
    }
    const dataSheet=getSheet(INK_DATA_SHEET_,INK_DATA_HEADERS_);
    const existing=readAllRows(dataSheet,INK_DATA_HEADERS_).filter(part=>String(part.id)===document.id && String(part.revision)===document.revision);
    const present=new Map();
    existing.forEach(part=>{
      const index=Number(part.part);
      if(!Number.isInteger(index)||index<0||index>=chunks.length||String(part.data)!=='j'+chunks[index])throw new Error('INK_CORRUPT: Revision chunk already differs');
      present.set(index,true);
    });
    const rows=[];chunks.forEach((chunk,index)=>{if(!present.has(index))rows.push([document.id,document.revision,index,'j'+chunk]);});
    if(rows.length){
      inkEnsureRows_(dataSheet,dataSheet.getLastRow()+rows.length);
      dataSheet.getRange(dataSheet.getLastRow()+1,1,rows.length,INK_DATA_HEADERS_.length).setValues(rows);
    }
    const metadata=Object.assign({},document,{body_length:body.length,chunk_count:chunks.length,checksum:inkChecksum_(body)});
    if(inkReadBody_(metadata)!==body)throw new Error('INK_CORRUPT: Revision verification failed');
    const values=INK_HEADERS_.map(key=>key==='title' ? JSON.stringify(metadata[key]) : metadata[key]);
    if(current.index>0)current.sheet.getRange(current.index,1,1,INK_HEADERS_.length).setValues([values]);
    else {inkEnsureRows_(current.sheet,current.sheet.getLastRow()+1);current.sheet.getRange(current.sheet.getLastRow()+1,1,1,INK_HEADERS_.length).setValues([values]);}
    return document;
  } finally {lock.releaseLock();}
}
