export function drawTitleFrame(c: HTMLCanvasElement, label: string, t: number) {
  const w = c.width,
    h = c.height;
  const ctx = c.getContext("2d");
  if (!ctx) {
    return;
  }
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, "#071224");
  bg.addColorStop(0.48, "#0c1c39");
  bg.addColorStop(1, "#110c2f");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const x = w * 0.5,
    y = h * (w > h ? 0.384 : 0.42);
  ctx.save();
  ctx.translate(x, y);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 330);
  glow.addColorStop(0, "#207daabb");
  glow.addColorStop(0.6, "#362f8e44");
  glow.addColorStop(1, "#02082000");
  ctx.fillStyle = glow;
  ctx.fillRect(-330, -330, 660, 660);
  for (let i = 0; i < 86; i++) {
    const angle = i * 9.75 + t * 0.4,
      r = 160 + ((i * 833) % 620);
    ctx.fillStyle = `rgba(135,211,255,${0.3 + 0.19 * Math.cos(t * 9 + i)})`;
    ctx.beginPath();
    ctx.arc(Math.cos(angle) * r, Math.sin(angle) * r, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  const gr = ctx.createLinearGradient(-115, -80, 105, 94);
  gr.addColorStop(0, "#89f8ff");
  gr.addColorStop(0.5, "#57bcff");
  gr.addColorStop(1, "#b388ff");
  for (let i = 0; i < 3; i++) {
    ctx.save();
    ctx.rotate(i * 1.07 + t * 0.55);
    ctx.beginPath();
    ctx.ellipse(0, 0, 191, 92, 0, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = gr;
    ctx.stroke();
    const a = t * 2 * Math.PI + i;
    ctx.fillStyle = ["#90f7ff", "#b1a1ff", "#7ab8ff"][i];
    ctx.shadowBlur = 26;
    ctx.shadowColor = "#5feaff";
    ctx.beginPath();
    ctx.arc(191 * Math.cos(a), 92 * Math.sin(a), 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = gr;
  ctx.font = "italic 900 144px Arial";
  ctx.textAlign = "center";
  ctx.fillText("Z", 0, 48);
  ctx.restore();
  ctx.textAlign = "center";
  ctx.direction = "ltr";
  ctx.fillStyle = "#8eeaff";
  ctx.font = "bold 26px Arial";
  ctx.fillText("Z O O K A    /    A I", x, y + 235);
  ctx.direction = "rtl";
  ctx.fillStyle = "white";
  ctx.font = "800 56px Cairo Variable, Arial";
  ctx.fillText(label.trim(), x, y + 326 + 5 * Math.sin(t * 6.28), w - 90);
  ctx.fillStyle = gr;
  ctx.fillRect(0, h - 8, w * t, 8);
}
