import { execFileSync } from "node:child_process";
let repo = process.argv[2];
if (!repo) {
  try {
    repo = execFileSync("git", ["remote", "get-url", "origin"], {
      encoding: "utf8",
    })
      .trim()
      .replace(/^git@github.com:/, "https://github.com/")
      .replace(/\.git$/, "");
  } catch {
    console.error(
      "用法: npm run deploy:link -- https://github.com/你的账号/Arrowna\n先将当前项目推送到你的 Git 仓库。",
    );
    process.exit(1);
  }
}
const url = new URL(repo);
if (!["https:", "http:"].includes(url.protocol))
  throw Error("请提供 HTTPS Git 仓库地址");
const params = new URLSearchParams({
  "repository-url": url.href,
  env: "ARROWNA_TURSO_DATABASE_URL,ARROWNA_TURSO_AUTH_TOKEN",
  envDescription:
    "创建 Turso 数据库后，填写 libsql URL 和数据库 Token。密钥仅保存在服务端。",
  "project-name": "arrowna",
  "repository-name": "arrowna",
});
console.log(`https://vercel.com/new/clone?${params}`);
