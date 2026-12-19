// 실행: node test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const logic = html.match(/<script id="logic">([\s\S]*?)<\/script>/)[1];
const readers = readFileSync(new URL('./readers.js', import.meta.url), 'utf8');
const { parseScript, spokenText, turnDetector, pickVoice, hwpParagraph, pdfLines, readDocument } = new Function(
  logic + readers + '; return { parseScript, spokenText, turnDetector, pickVoice, hwpParagraph, pdfLines, readDocument };')();

const line = (label, text, ...names) => ({ type: 'line', label, names: names.length ? names : [label], text });
const note = text => ({ type: 'note', text });
assert.deepEqual(parseScript([
  '제목 – 시험용 대본', '', '# 주방', '철수\t\t이거 뭐야??', '영희\t\t새로 샀어 ', '\t\t어때?', '철수na.\t\t그날이었다.', '',
  '\t\t비가 왔다.', '영희    공백으로 나눈 대사', '# 거실', '\t\t들여쓴 설명', '끝 ',
].join('\r\n')), [
  note('제목 – 시험용 대본'), note('# 주방'), line('철수', '이거 뭐야??'), line('영희', '새로 샀어 어때?'),
  line('철수na.', '그날이었다. 비가 왔다.', '철수'), line('영희', '공백으로 나눈 대사'), note('# 거실'), note('들여쓴 설명'), note('끝'),
]);
assert.deepEqual(parseScript(''), []);
assert.deepEqual(parseScript('철수off\t야\n영희(off)\t왜\n영희:\t응\n철수,영희\t와\n알바1,2\t네\n- 3 -\n\t\t네네\n-> 철수\t나간다\n특집 / 1편\t설명'), [
  line('철수off', '야', '철수'), line('영희(off)', '왜', '영희'), line('영희:', '응', '영희'), line('철수,영희', '와', '철수', '영희'),
  line('알바1,2', '네 네네'), note('-> 철수\t나간다'), note('특집 / 1편\t설명'),
]);

const codes = [0xcca0, 9, 0, 0, 0, 0, 0, 0, 9, 0xc57c, 2, 0, 0, 0, 0, 0, 0, 2, 0x21, 13];
assert.equal(hwpParagraph(new DataView(new Uint16Array(codes).buffer)), '철\t야!');

const word = (str, x, y, width) => ({ str, width, height: 10, transform: [10, 0, 0, 10, x, y] });
assert.equal(pdfLines([[word('철수', 85, 700, 20), word('이거', 165, 700, 20), word('뭐야', 189, 700, 20), word('영희', 85, 680, 20),
  word('응', 165, 680, 10), word('이어서', 165, 660, 30), word('아주긴이름off', 85, 640, 72), word('야', 165, 640, 10)]]),
'철수\t이거 뭐야\n영희\t응\n\t이어서\n아주긴이름off\t야');

const bytes = (...b) => new Uint8Array(b).buffer;
assert.equal(await readDocument(new TextEncoder().encode('철수\t야').buffer), '철수\t야');
assert.equal(await readDocument(bytes(0xc3, 0xb6, 0xbc, 0xf6)), '철수'); // 옛 메모장(EUC-KR)
await assert.rejects(readDocument(bytes(1, 0, 2, 0)), /읽을 수 없는/);
await assert.rejects(readDocument(bytes(32)), /글자가 없어요/);

// 목록이 자기 자신을 가리키는 깨진 파일에서 멈추지 않아야 한다.
const broken = new DataView(new ArrayBuffer(1024));
broken.setUint32(0, 0xe011cfd0, true);
broken.setUint16(30, 9, true);
broken.setUint32(68, 0, true);
await assert.rejects(readDocument(broken.buffer), /broken ole chain/);

assert.equal(spokenText('(손 씻으며) 돌려줘!'), '돌려줘!');
assert.equal(spokenText('와 (먹는) 대박'), '와 대박');
assert.equal(spokenText('ㅎㅎ맛이 어때'), '맛이 어때');
for (const silent of ['....', '?', '(쳐다보는)', '..... (보는)', 'ㅋㅋ']) assert.equal(spokenText(silent), '');

// [소리 크기, 길이(ms)]를 50ms씩 들려주고 '끝'이 나온 시각을 돌려준다.
const endOfSpeech = (...sounds) => {
  const hear = turnDetector(1500, []);
  let at = 0;
  for (const [level, length] of sounds) {
    for (let t = 0; t < length; t += 50) { at += 50; if (hear(level, 50) === 'done') return at; }
  }
  return null;
};
assert.equal(endOfSpeech([0.001, 1000], [0.1, 1000], [0.001, 3000]), 3500);
assert.equal(endOfSpeech([0.001, 10000]), null); // 말하기 전에는 계속 기다린다.
assert.equal(endOfSpeech([0.001, 500], [0.1, 500], [0.001, 1000], [0.1, 500], [0.001, 3000]), 4000); // 짧게 쉬면 안 넘어간다.
assert.equal(endOfSpeech([0.001, 500], [0.3, 50], [0.001, 5000]), null); // 툭 소리는 말이 아니다.
assert.equal(endOfSpeech([0.03, 1000], [0.2, 1000], [0.03, 3000]), 3500); // 시끄러운 곳

const yuna = { name: 'Yuna', voiceURI: 'y' }, minsu = { name: 'Minsu', voiceURI: 'm' };
assert.deepEqual(pickVoice([yuna, minsu], 'male', ''), { voice: minsu, pitch: 1 });
assert.deepEqual(pickVoice([minsu, yuna], 'female', ''), { voice: yuna, pitch: 1 });
assert.deepEqual(pickVoice([yuna], 'male', ''), { voice: yuna, pitch: 0.5 });
assert.deepEqual(pickVoice([yuna, minsu], 'male', 'y'), { voice: yuna, pitch: 1 });
assert.deepEqual(pickVoice([], 'female', ''), { voice: null, pitch: 1 });
console.log('ok');
