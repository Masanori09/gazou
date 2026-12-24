const $ = id => document.getElementById(id);
const canvas = $('canvas'), ctx = canvas.getContext('2d'), video = $('video');
const frame = document.createElement('canvas'); // 認識に使ったコマ
const NAMES = { person:'人', bicycle:'自転車', car:'車', motorcycle:'バイク', bus:'バス', truck:'トラック',
  cat:'猫', dog:'犬', bird:'鳥', 'fire hydrant':'消火栓', 'stop sign':'標識', bench:'ベンチ', chair:'椅子',
  'potted plant':'植木鉢', backpack:'リュック', suitcase:'スーツケース', 'sports ball':'ボール',
  'traffic light':'信号機', bottle:'ボトル', umbrella:'傘', skis:'スキー板', snowboard:'スノーボード' };

let model, preds = [], run = 0, url, stream;

cocoSsd.load({ base: 'mobilenet_v2' }).then(m => {
  model = m;
  $('info').textContent = '準備完了';
  $('file').disabled = $('camera').disabled = false;
}).catch(e => {
  $('info').textContent = 'モデルを読み込めません。ネット接続を確認して再読み込みしてください。';
  console.error(e);
});

function reset() {
  run++;
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  video.pause();
  video.removeAttribute('src');
  video.srcObject = null;
  video.load();
  if (url) URL.revokeObjectURL(url);
  url = null;
  preds = [];
  frame.width = 0;
  $('pause').hidden = true;
  $('pause').textContent = '一時停止';
  setStatus('idle', '認識中…');
}

function setStatus(type, text) {
  $('status').className = 'status ' + type;
  $('status').textContent = text;
}

// source を取り込んで認識する
async function detect(source, w, h, id) {
  const s = Math.min(1, 1280 / w);
  const tmp = document.createElement('canvas');
  tmp.width = Math.round(w * s);
  tmp.height = Math.round(h * s);
  tmp.getContext('2d').drawImage(source, 0, 0, tmp.width, tmp.height);
  const result = await model.detect(tmp, 30, 0.2);
  if (id !== run) return; // 別の入力に切り替わった
  frame.width = tmp.width;
  frame.height = tmp.height;
  frame.getContext('2d').drawImage(tmp, 0, 0);
  preds = result;
  render();
}

// 進路(台形)
function corridor() {
  const W = canvas.width, H = canvas.height, v = k => $(k).value / 100;
  const cx = W * (0.5 + v('shift'));
  return { cx, top: H * v('horizon'), bottom: H, nearW: W * v('near'), farW: W * v('far') };
}

// 物体の足元(枠の下端)が進路に重なるか
function inPath([x, y, w, h], c) {
  const foot = Math.min(y + h, c.bottom);
  if (foot < c.top) return false;
  const t = (foot - c.top) / (c.bottom - c.top);
  const half = (c.farW + (c.nearW - c.farW) * t) / 2;
  return x < c.cx + half && x + w > c.cx - half;
}

function render() {
  if (!frame.width) return;
  canvas.width = frame.width;
  canvas.height = frame.height;
  ctx.drawImage(frame, 0, 0);
  const c = corridor(), lw = Math.max(2, canvas.width / 300), font = Math.max(14, canvas.width / 40);

  ctx.beginPath();
  ctx.moveTo(c.cx - c.farW / 2, c.top);
  ctx.lineTo(c.cx + c.farW / 2, c.top);
  ctx.lineTo(c.cx + c.nearW / 2, c.bottom);
  ctx.lineTo(c.cx - c.nearW / 2, c.bottom);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,176,0,.18)';
  ctx.strokeStyle = '#ffb000';
  ctx.lineWidth = lw;
  ctx.fill();
  ctx.stroke();

  const found = preds.filter(p => p.score >= $('score').value / 100).map(p => {
    const inside = inPath(p.bbox, c);
    const level = inside ? 'stop' : p.class === 'person' ? 'warn' : 'idle';
    return { ...p, inside, level, name: NAMES[p.class] ?? p.class };
  });

  ctx.font = `bold ${font}px sans-serif`;
  ctx.textBaseline = 'middle';
  for (const p of found) {
    const [x, y, w, h] = p.bbox;
    const color = { stop: '#d7261e', warn: '#ffb000', idle: '#ffffff' }[p.level];
    ctx.strokeStyle = color;
    ctx.strokeRect(x, y, w, h);
    const label = `${p.name} ${Math.round(p.score * 100)}%`;
    const ly = Math.max(0, y - font * 1.4);
    ctx.fillStyle = color;
    ctx.fillRect(x, ly, ctx.measureText(label).width + 12, font * 1.4);
    ctx.fillStyle = p.level === 'stop' ? '#fff' : '#000';
    ctx.fillText(label, x + 6, ly + font * 0.7);
  }

  const blocked = found.filter(p => p.inside);
  if (blocked.length) setStatus('stop', `停止:進路に${[...new Set(blocked.map(p => p.name))].join('・')}`);
  else if (found.some(p => p.class === 'person')) setStatus('warn', '注意:周囲に人がいます');
  else setStatus('clear', '進路に認識対象なし');

  $('list').replaceChildren(...(found.length ? found : [null]).map(p => {
    const li = document.createElement('li');
    li.className = p?.level ?? '';
    li.textContent = p ? `${p.name}(${Math.round(p.score * 100)}%)${p.inside ? ' 進路上' : ' 進路外'}` : '認識できたものはありません';
    return li;
  }));
}

// 動画・カメラは認識を繰り返す
async function loop(id) {
  if (id !== run) return;
  if (video.readyState >= 2) await detect(video, video.videoWidth, video.videoHeight, id);
  requestAnimationFrame(() => loop(id));
}

async function startVideo(id) {
  try {
    await video.play();
    $('pause').hidden = false;
    loop(id);
  } catch (e) {
    if (id === run) setStatus('idle', '再生できません。MP4(H.264)の動画を試してください');
  }
}

$('file').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  reset();
  const id = run;
  url = URL.createObjectURL(file);
  if (file.type.startsWith('video/')) {
    video.src = url;
    startVideo(id);
  } else {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
      await detect(img, img.naturalWidth, img.naturalHeight, id);
    } catch (err) {
      setStatus('idle', 'この画像は読み込めません。JPEGかPNGを試してください');
    }
  }
};

$('camera').onclick = async () => {
  reset();
  const id = run;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    if (id !== run) return s.getTracks().forEach(t => t.stop());
    stream = s;
    video.srcObject = s;
    startVideo(id);
  } catch (e) {
    setStatus('idle', 'カメラを使えません。許可設定と、https か localhost で開いているかを確認してください');
  }
};

$('pause').onclick = () => {
  if (video.paused) video.play(); else video.pause();
  $('pause').textContent = video.paused ? '再開' : '一時停止';
};

for (const k of ['near', 'far', 'horizon', 'shift', 'score']) {
  $(k).oninput = () => { $('scoreOut').textContent = $('score').value + '%'; render(); };
}
