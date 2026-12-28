// A local, unbranded graphic for platforms where a caption needs media.
export function drawImageCard(canvas, text) {
  const ctx = canvas.getContext('2d');
  const isChinese = /\p{Script=Han}/u.test(text);
  ctx.fillStyle = '#103d37';
  ctx.fillRect(0, 0, 1080, 1080);
  const circle = (x, y, r, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  circle(954, 1010, 251, '#186358');
  circle(991, 1036, 185, '#288974');
  circle(704, 921, 51, '#f6cc72');
  ctx.strokeStyle = '#9ddcbe';
  ctx.lineWidth = 3;
  for (let n = 0; n < 6; n++) {
    ctx.beginPath();
    ctx.arc(951, 1030, 98 + n * 24, Math.PI * .93, Math.PI * 1.9);
    ctx.stroke();
  }
  ctx.fillStyle = '#98d7ba';
  ctx.font = '600 29px -apple-system, sans-serif';
  ctx.fillText(isChinese ? '研究速读' : 'R E S E A R C H   B R I E F', 86, 123);
  ctx.fillRect(87, 162, 902, 2);
  ctx.fillRect(87, 920, 88, 6);
  ctx.fillStyle = '#fffef4';
  const words = [...new Intl.Segmenter(isChinese ? 'zh' : 'en', {granularity:'word'}).segment(text.trim())];
  let lines, size;
  for (size = 90; size >= 24; size -= 2) {
    ctx.font = '500 ' + size + 'px Georgia, serif';
    lines = [];
    let line = '';
    for (const {segment} of words) {
      if (ctx.measureText(line + segment).width > 902) {
        if (line.trim()) lines.push(line.trim());
        line = '';
      }
      for (const c of segment) {
        if (ctx.measureText(line + c).width > 902) {
          lines.push(line.trim());
          line = '';
        }
        line += c;
      }
    }
    if (line.trim()) lines.push(line.trim());
    if (lines.length * size * 1.19 <= 585) break;
  }
  const first = 535 - (lines.length - 1) * size * .595;
  lines.forEach((line, i) => ctx.fillText(line, 86, first + i * size * 1.19, 902));
}
