// 문서 파일에서 대본 글을 꺼낸다. 이름과 대사를 나누는 탭을 살리는 것이 핵심이다.
/** zip(docx, hwpx) 안의 파일 하나를 글로 꺼낸다. */
async function unzipText(buffer, wanted) {
  const view = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const nameLength = view.getUint16(at + 28, true);
    if (new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLength)) === wanted) {
      const local = view.getUint32(at + 42, true);
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = new Blob([new Uint8Array(buffer, start, view.getUint32(at + 20, true))]);
      if (view.getUint16(at + 10, true) === 0) return data.text();
      return new Response(inflate(data)).text();
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return null;
}

const inflate = blob => blob.stream().pipeThrough(new DecompressionStream('deflate-raw'));

/** 옛 오피스 묶음 파일(OLE) 안의 스트림을 이름으로 꺼내는 함수를 돌려준다. */
function openOle(buffer) {
  const view = new DataView(buffer);
  const size = 1 << view.getUint16(30, true), miniSize = 1 << view.getUint16(32, true);
  const sector = n => new Uint8Array(buffer, (n + 1) * size, Math.min(size, buffer.byteLength - (n + 1) * size));
  const numbers = bytes => Array.from({ length: bytes.length >> 2 },
    (_, i) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(i * 4, true));
  const join = parts => {
    const all = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.length; }
    return all;
  };
  const chain = (start, table, read) => {
    const parts = [];
    for (let n = start; n < 0xfffffffa; n = table[n]) {
      if (parts.length > table.length) throw new Error('broken ole chain');
      parts.push(read(n));
    }
    return join(parts);
  };
  const fatSectors = numbers(new Uint8Array(buffer, 76, 436));
  for (let n = view.getUint32(68, true), seen = 0; n < 0xfffffffa; seen++) {
    if (seen > buffer.byteLength / size) throw new Error('broken ole chain');
    const more = numbers(sector(n));
    n = more.pop();
    fatSectors.push(...more);
  }
  const fat = fatSectors.filter(n => n < 0xfffffffa).flatMap(n => numbers(sector(n)));
  const miniFat = numbers(chain(view.getUint32(60, true), fat, sector));
  const directory = chain(view.getUint32(48, true), fat, sector);
  const entries = {};
  for (let at = 0; at + 128 <= directory.length; at += 128) {
    const entry = new DataView(directory.buffer, at, 128);
    const name = new TextDecoder('utf-16le').decode(directory.subarray(at, at + Math.max(0, entry.getUint16(64, true) - 2)));
    if (name) entries[name] = { start: entry.getUint32(116, true), length: entry.getUint32(120, true) };
  }
  const mini = chain(entries['Root Entry'].start, fat, sector);
  return name => {
    const e = entries[name];
    if (!e) return null;
    const bytes = e.length < view.getUint32(56, true)
      ? chain(e.start, miniFat, n => mini.subarray(n * miniSize, (n + 1) * miniSize)) : chain(e.start, fat, sector);
    return bytes.slice(0, e.length);
  };
}

/** 한글 문단 하나의 글자를 푼다. 제어 문자는 대부분 8글자 자리를 차지한다. */
function hwpParagraph(view) {
  let text = '';
  for (let at = 0; at + 1 < view.byteLength;) {
    const code = view.getUint16(at, true);
    if (code >= 32) text += String.fromCharCode(code);
    else if (code === 9) text += '\t';
    else if (code === 10) text += '\n';
    else if (code === 30 || code === 31) text += ' ';
    at += code >= 32 || code === 0 || code === 10 || code === 13 || code >= 24 ? 2 : 16;
  }
  return text;
}

/** 한글은 압축 끝에 gzip과 같은 검사값을 붙인다. 없는 파일은 그냥 푼다. */
async function inflateSection(data) {
  const header = new Uint8Array([31, 139, 8, 0, 0, 0, 0, 0, 0, 0]);
  const read = async stream => new Uint8Array(await new Response(stream).arrayBuffer());
  try {
    return await read(new Blob([header, data]).stream().pipeThrough(new DecompressionStream('gzip')));
  } catch {
    return read(inflate(new Blob([data])));
  }
}

/** 한글(.hwp 5.0) 본문을 글로 바꾼다. */
async function readHwp(buffer) {
  const stream = openOle(buffer);
  if (!stream('FileHeader')) throw readError('옛 워드(.doc) 파일은 열 수 없어요. 워드에서 .docx로 다시 저장해 주세요.');
  const flags = stream('FileHeader')[36];
  if (flags & 6) throw readError('암호가 걸리거나 배포용으로 잠긴 한글 파일이에요. 잠금을 풀고 다시 저장해 주세요.');
  const lines = [];
  for (let n = 0, data; (data = stream('Section' + n)); n++) {
    if (flags & 1) data = await inflateSection(data);
    const view = new DataView(data.buffer, data.byteOffset, data.length);
    for (let at = 0; at + 4 <= data.length;) {
      const head = view.getUint32(at, true);
      let length = head >>> 20;
      at += 4;
      if (length === 0xfff) { length = view.getUint32(at, true); at += 4; }
      if ((head & 0x3ff) === 67) lines.push(hwpParagraph(new DataView(data.buffer, data.byteOffset + at, length)));
      at += length;
    }
  }
  return lines.join('\n');
}

/** PDF 글자 조각들을 줄로 모으고, 넓은 빈칸을 탭으로 되살린다. */
function pdfLines(pages) {
  const lines = [];
  for (const items of pages) {
    let line = null;
    const words = items.filter(i => i.str?.trim())
      .map(i => ({ text: i.str, x: i.transform[4], y: i.transform[5], end: i.transform[4] + i.width, size: i.height || 10 }))
      .sort((a, b) => b.y - a.y);
    for (const word of words) {
      if (!line || line[0].y - word.y > word.size / 2) lines.push(line = []);
      line.push(word);
    }
  }
  lines.forEach(line => line.sort((a, b) => a.x - b.x));
  const margin = Math.min(...lines.map(line => line[0].x));
  // 긴 이름은 대사와 거의 붙으므로, 대사가 가장 자주 시작하는 자리를 찾아 함께 쓴다.
  const starts = {};
  for (const line of lines) {
    const word = line.find((w, i) => w.x - (i ? line[i - 1].end : margin) > w.size * 1.5);
    if (word) starts[Math.round(word.x)] = (starts[Math.round(word.x)] || 0) + 1;
  }
  const column = Number(Object.keys(starts).sort((a, b) => starts[b] - starts[a])[0]);
  return lines.map(line => line.map((word, i) => {
    const gap = word.x - (i ? line[i - 1].end : margin);
    const tab = gap > word.size * 1.5 || (gap > 0 && Math.abs(word.x - column) < 2);
    return (tab ? '\t' : i && gap > word.size * 0.15 ? ' ' : '') + word.text;
  }).join('')).join('\n');
}

/** PDF를 글로 바꾼다. 읽기 도구가 커서 PDF를 열 때만 불러온다. */
async function readPdf(buffer, base) {
  const pdfjs = await import(new URL('pdfjs/pdf.min.mjs', base));
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.min.mjs', base).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), cMapUrl: new URL('pdfjs/cmaps/', base).href, cMapPacked: true });
  const pdf = await task.promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) pages.push((await (await pdf.getPage(n)).getTextContent()).items);
  await task.destroy();
  return pdfLines(pages);
}

/** 화면에 그대로 보여줄 오류를 만든다. */
function readError(userMessage) {
  return Object.assign(new Error(userMessage), { userMessage });
}

/** 워드(docx)와 한글(hwpx) XML의 문단을 탭과 줄바꿈을 살려 글로 바꾼다. */
function xmlText(xml) {
  const inner = node => [...node.childNodes].map(child => {
    const name = child.localName;
    if (name === 'p' || name === 'Fallback') return ''; // 안쪽 문단은 따로 읽고, 호환용 사본은 버린다.
    if (name === 'tab') return /^(r|t)$/.test(node.localName) ? '\t' : '';
    if (name === 'br' || name === 'lineBreak') return '\n';
    return child.nodeType === 3 ? (node.localName === 't' ? child.data : '') : inner(child);
  }).join('');
  return [...new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagName('*')]
    .filter(n => n.localName === 'p' && !n.closest('Fallback')).map(inner).join('\n');
}

async function readZip(buffer) {
  const word = await unzipText(buffer, 'word/document.xml');
  if (word) return xmlText(word);
  const sections = [];
  for (let n = 0, xml; (xml = await unzipText(buffer, `Contents/section${n}.xml`)); n++) sections.push(xmlText(xml));
  if (!sections.length) throw readError('대본을 읽을 수 없는 파일이에요. 한글, PDF, 워드, 텍스트 파일을 골라 주세요.');
  return sections.join('\n');
}

function htmlText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style').forEach(n => n.remove());
  doc.querySelectorAll('p, div, li, tr, h1, h2, h3, h4, br').forEach(n => n.after('\n'));
  doc.querySelectorAll('td, th').forEach(n => n.after('\t'));
  return doc.body.textContent;
}

function decodeText(buffer) {
  const start = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (start[0] === 0xff && start[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('euc-kr').decode(buffer);
  }
}

/** 확장자가 아니라 파일 내용을 보고 종류를 가려 글로 바꾼다. */
async function readDocument(buffer, base) {
  const head = new TextDecoder('latin1').decode(buffer.slice(0, 1024));
  let text;
  if (head.startsWith('PK')) text = await readZip(buffer);
  else if (head.startsWith('\xd0\xcf\x11\xe0')) text = await readHwp(buffer);
  else if (head.includes('%PDF-')) text = await readPdf(buffer, base);
  else if (head.startsWith('HWP Document File V')) throw readError('아주 옛날 한글 파일이에요. 한글에서 새로 저장한 뒤 열어 주세요.');
  else {
    text = decodeText(buffer);
    if (text.includes('\0')) throw readError('대본을 읽을 수 없는 파일이에요. 한글, PDF, 워드, 텍스트 파일을 골라 주세요.');
    if (/<(!doctype html|html|body|p)\b/i.test(text)) text = htmlText(text);
  }
  if (!text.trim()) throw readError('파일 안에 글자가 없어요. 사진으로 된 문서라면 글을 복사해서 붙여넣어 주세요.');
  return text;
}
