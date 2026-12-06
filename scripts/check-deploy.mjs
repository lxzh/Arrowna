const pairs = [
  ["ARROWNA_TURSO_DATABASE_URL", "ARROWNA_TURSO_AUTH_TOKEN"],
  ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN"],
];
if (process.env.VERCEL) {
  let configured = false;
  for (const [u, t] of pairs) {
    if (!process.env[u] && !process.env[t]) continue;
    if (!process.env[u] || !process.env[t])
      throw Error(`请同时配置 ${u} 和 ${t}`);
    const url = new URL(process.env[u]);
    if (!["libsql:", "https:"].includes(url.protocol))
      throw Error("云端数据库地址必须使用 libsql:// 或 https://");
    configured = true;
    break;
  }
  if (!configured)
    throw Error(
      "Vercel 部署需要配置 Turso 数据库环境变量，详见 DEPLOYMENT.md。",
    );
}
console.log("Deployment configuration checked.");
