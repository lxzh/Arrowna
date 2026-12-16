import { TIERS, type Tier } from "../shared/game";
import type { Certificate } from "./api";
export async function downloadCertificate(c: Certificate, tier: Tier) {
  const canvas = document.createElement("canvas");
  canvas.width = 1800;
  canvas.height = 1280;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f7f6ef";
  ctx.fillRect(0, 0, 1800, 1280);
  ctx.strokeStyle = "#22675b";
  ctx.lineWidth = 3;
  ctx.strokeRect(55, 55, 1690, 1170);
  ctx.strokeStyle = "#d9cfac";
  ctx.strokeRect(73, 73, 1654, 1134);
  ctx.textAlign = "center";
  ctx.fillStyle = "#22675b";
  ctx.font = "600 36px sans-serif";
  ctx.fillText("↗  A R R O W N A", 900, 190);
  ctx.fillStyle = "#b0944a";
  ctx.font = "24px sans-serif";
  ctx.fillText("CERTIFICATE OF COMPLETION", 900, 300);
  ctx.fillStyle = "#253d35";
  ctx.font = "600 76px sans-serif";
  ctx.fillText("千关通关 · 箭头大师", 900, 435);
  ctx.font = "26px sans-serif";
  ctx.fillStyle = "#7e897f";
  ctx.fillText("每一次找到方向，都是一次小小的突破。", 900, 510);
  ctx.fillStyle = "#22675b";
  ctx.font = "600 64px sans-serif";
  ctx.fillText(c.name, 900, 660);
  ctx.strokeStyle = "#d7d9cc";
  ctx.beginPath();
  ctx.moveTo(540, 705);
  ctx.lineTo(1260, 705);
  ctx.stroke();
  ctx.fillStyle = "#63736a";
  ctx.font = "28px sans-serif";
  ctx.fillText(
    `已完成${TIERS[tier]}第 ${c.cycle} 次旅程的全部 1000 个关卡`,
    900,
    780,
  );
  ctx.fillText("以耐心与智慧，让每一支箭头自由。", 900, 832);
  ctx.font = "23px sans-serif";
  ctx.fillText(
    `颁发日期 ${new Date(c.issued).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai" })}`,
    900,
    970,
  );
  ctx.font = "18px monospace";
  ctx.fillText(`证书编号 ${c.id}`, 900, 1020);
  ctx.fillStyle = "#b0944a";
  ctx.font = "40px serif";
  ctx.fillText("✦", 900, 1120);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) throw Error("图片生成失败");
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = `Arrowna-${TIERS[tier]}-通关证书-${c.cycle}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
