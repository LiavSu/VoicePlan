import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(fetch) {
  const exports = {};
  const code = ts.transpileModule(readFileSync('src/lib/voiceRequest.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, fetch, AbortController, setTimeout, clearTimeout });
  return exports;
}

test('uses actual audio format for iPhone and other recorders', () => {
  const { recordingFilename } = load();
  assert.equal(recordingFilename('audio/mp4;codecs=mp4a.40.2'), 'recording.mp4');
  assert.equal(recordingFilename('audio/webm;codecs=opus'), 'recording.webm');
  assert.equal(recordingFilename('audio/ogg'), 'recording.ogg');
});
test('returns successful data', async () => {
  const { requestJson } = load(async () => Response.json({ text: 'test' }));
  assert.equal((await requestJson('/test', {}, 100)).text, 'test');
});
test('aborts an unresponsive request with a retry message', async () => {
  const { requestJson } = load((_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  await assert.rejects(requestJson('/test', {}, 10), /העיבוד נמשך זמן רב מדי/);
});
test('deadline remains active after response headers arrive', async () => {
  const { requestJson } = load(async (_url, { signal }) => ({
    ok: true,
    json: () => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
  }));
  await assert.rejects(requestJson('/test', {}, 10), /העיבוד נמשך זמן רב מדי/);
});
test('explains platform HTML errors instead of exposing JSON parse failures', async () => {
  const { requestJson } = load(async () => new Response('<html>timeout</html>', { status: 504 }));
  await assert.rejects(requestJson('/test', {}, 100), /השרת לא הצליח להשלים/);
});
test('surfaces service errors and permits a subsequent successful retry', async () => {
  let calls = 0;
  const { requestJson } = load(async () => ++calls === 1
    ? Response.json({ error: 'temporary failure' }, { status: 502 })
    : Response.json({ text: 'recovered' }));
  await assert.rejects(requestJson('/test', {}, 100), /temporary failure/);
  assert.equal((await requestJson('/test', {}, 100)).text, 'recovered');
});
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
function recorderHarness(requestJson) {
  const hooks = []; let cursor = 0; let recorder; const saved = [];
  const track = { stop() {} };
  const react = {
    useCallback: (fn) => fn, useEffect() {},
    useRef(value) { const i=cursor++; return hooks[i] ??= { current: value }; },
    useState(value) { const i=cursor++; if (!(i in hooks)) hooks[i]=value; return [hooks[i], v => { hooks[i]=v; }]; },
  };
  class Recorder {
    static isTypeSupported(type) { return type === 'audio/mp4'; }
    constructor() { recorder=this; this.mimeType='audio/mp4'; }
    start() { this.state='recording'; }
    stop() { this.state='inactive'; this.ondataavailable({data:new Blob(['x'.repeat(2048)],{type:this.mimeType})}); this.onstop(); }
  }
  const exports = {};
  const code = ts.transpileModule(readFileSync('src/components/VoiceRecorder.tsx','utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    if(name==='react') return react;
    if(name==='lucide-react') return {};
    if(name==='@/store/useTaskStore') return {useTaskStore: selector => selector({addTasks: tasks => saved.push(...tasks)})};
    if(name==='@/lib/voiceRequest') return {...load(),requestJson};
    return require(name);
  }, navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track]})}}, MediaRecorder:Recorder,
  Blob,FormData,setInterval,clearInterval,setTimeout,clearTimeout, console:{error(){}}, Date });
  function buttons(node, out=[]) {
    if(!node || typeof node!=='object') return out;
    if(node.type==='button') out.push(node);
    for(const child of [node.props?.children].flat(Infinity)) buttons(child,out);
    return out;
  }
  return { hooks,saved, stop:()=>recorder.stop(), render:()=>{ cursor=0; return buttons(exports.default({onActiveAIChange(){},onTasksExtracted(){}})); } };
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('recording progress tracks actual requests and retry reuses successful transcript', async()=>{
  let release; let extracts=0; let transcribes=0;
  const h=recorderHarness(async(url,init)=>{
    if(url==='/api/transcribe') {
      transcribes++;
      assert.equal(init.body.get('audio').name,'recording.mp4');
      return new Promise(resolve=>{release=()=>resolve({text:'test transcript'});});
    }
    extracts++;
    if(extracts===1) throw new Error('temporary failure');
    return {tasks:[{id:'test-task',title:'test'}],activeAI:'gemini'};
  });
  h.render().find(b=>b.props['aria-label']==='התחל הקלטה').props.onClick();
  await tick(); h.stop();
  assert.equal(h.hooks[0],'processing');
  assert.equal(h.hooks[1],0,'must not claim to be saving while transcription is pending');
  release(); await tick();
  assert.equal(h.hooks[0],'idle');
  assert.equal(h.saved.length,0);
  const retry=h.render().find(b=>b.props.children==='נסה שוב עם ההקלטה הקודמת');
  assert.ok(retry); retry.props.onClick(); await tick();
  assert.equal(transcribes,1,'retry extraction without uploading audio again');
  assert.equal(extracts,2);
  assert.equal(h.saved.length,1);
  assert.equal(h.hooks[0],'idle');
  assert.equal(h.render().some(b=>b.props.children==='נסה שוב עם ההקלטה הקודמת'),false);
});
