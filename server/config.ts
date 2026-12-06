export function cloudConfig(env: NodeJS.ProcessEnv = process.env) {
  const pairs = [
    ["ARROWNA_TURSO_DATABASE_URL", "ARROWNA_TURSO_AUTH_TOKEN"],
    ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN"],
  ] as const;
  for (const [u, t] of pairs) {
    const url = env[u]?.trim(),
      authToken = env[t]?.trim();
    if (!url && !authToken) continue;
    if (!url || !authToken) throw Error(`请同时配置 ${u} 和 ${t}`);
    const parsed = new URL(url);
    if (!parsed.hostname || !["libsql:", "https:"].includes(parsed.protocol))
      throw Error("无效的云数据库地址");
    return { url, authToken };
  }
  if (env.VERCEL) throw Error("云端数据库未配置");
  return null;
}
