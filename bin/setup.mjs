#!/usr/bin/env node
import { homedir } from "node:os";
import { join } from "node:path";
import { registerGitHubApp } from "./register.mjs";

const [repository] = process.argv.slice(2);
if (!repository || repository === "--help") {
  console.log("用法：vitepress-editor-setup owner/repo");
  process.exitCode = repository ? 0 : 1;
} else {
  const configRoot = join(
    process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
    "vitepress-inline-editor",
  );
  try {
    const { url, envFile } = await registerGitHubApp(repository, configRoot);
    console.log("注册或安装 GitHub App", url);
    console.log("服务端配置文件", envFile);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
