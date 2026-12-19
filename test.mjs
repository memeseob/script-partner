// 실행: node test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const logic = html.match(/<script id="logic">([\s\S]*?)<\/script>/)[1];
const { parseScript, spokenText, pickVoice } = new Function(logic + '; return { parseScript, spokenText, pickVoice };')();

const line = (name, text, narration = false) => ({ type: 'line', name, narration, text });
const note = text => ({ type: 'note', text });
assert.deepEqual(parseScript([
  '제목 – 시험용 대본', '', '# 주방', '철수\t\t이거 뭐야??', '영희\t\t새로 샀어 ', '\t\t어때?', '철수na.\t\t그날이었다.', '',
  '\t\t비가 왔다.', '영희    공백으로 나눈 대사', '# 거실', '\t\t들여쓴 설명', '끝 ',
].join('\r\n')), [
  note('제목 – 시험용 대본'), note('# 주방'), line('철수', '이거 뭐야??'), line('영희', '새로 샀어 어때?'),
  line('철수', '그날이었다. 비가 왔다.', true), line('영희', '공백으로 나눈 대사'), note('# 거실'), note('들여쓴 설명'), note('끝'),
]);
assert.deepEqual(parseScript(''), []);

assert.equal(spokenText('(손 씻으며) 돌려줘!'), '돌려줘!');
assert.equal(spokenText('와 (먹는) 대박'), '와 대박');
assert.equal(spokenText('ㅎㅎ맛이 어때'), '맛이 어때');
for (const silent of ['....', '?', '(쳐다보는)', '..... (보는)', 'ㅋㅋ']) assert.equal(spokenText(silent), '');

const yuna = { name: 'Yuna', voiceURI: 'y' }, minsu = { name: 'Minsu', voiceURI: 'm' };
assert.deepEqual(pickVoice([yuna, minsu], 'male', ''), { voice: minsu, pitch: 1 });
assert.deepEqual(pickVoice([minsu, yuna], 'female', ''), { voice: yuna, pitch: 1 });
assert.deepEqual(pickVoice([yuna], 'male', ''), { voice: yuna, pitch: 0.5 });
assert.deepEqual(pickVoice([yuna, minsu], 'male', 'y'), { voice: yuna, pitch: 1 });
assert.deepEqual(pickVoice([], 'female', ''), { voice: null, pitch: 1 });
console.log('ok');
