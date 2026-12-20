const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");

const mode = process.argv[2] || "dev";
const extraArgs = process.argv.slice(3);
const isWin = process.platform === "win32";

const env = { ...process.env };
if (isWin) {
  const extraPaths = [
    path.join(os.homedir(), ".cargo", "bin"),
    "C:\\Users\\Public\\llvm-mingw\\llvm-mingw-20261215-msvcrt-x86_64\\bin",
  ].filter((p) => fs.existsSync(p));
  if (extraPaths.length > 0) {
    env.PATH = `${extraPaths.join(path.delimiter)}${path.delimiter}${env.PATH || ""}`;
  }
}

const tauriArgs =
  mode === "build" && isWin && !extraArgs.includes("--bundles") && !extraArgs.includes("--target")
    ? ["tauri", "build", "--no-bundle", ...extraArgs]
    : ["tauri", mode, ...extraArgs];

const res = spawnSync("npx", tauriArgs, {
  stdio: "inherit",
  env,
  shell: isWin,
});

if (res.status !== 0) {
  process.exit(res.status || 1);
}

// On local Windows portable build, copy executable + WebView2Loader.dll into dist/
if (mode === "build" && isWin && !env.CI) {
  const targetDirs = [
    "C:\\Users\\Public\\photo_selector_target\\release",
    path.join(__dirname, "..", "src-tauri", "target", "release"),
  ];
  const foundRelease = targetDirs.find((d) => fs.existsSync(path.join(d, "photo-selector.exe")));
  if (foundRelease) {
    const distDir = path.join(__dirname, "..", "dist");
    fs.mkdirSync(distDir, { recursive: true });
    fs.copyFileSync(path.join(foundRelease, "photo-selector.exe"), path.join(distDir, "PhotoSelector.exe"));
    const loaderDll = path.join(foundRelease, "WebView2Loader.dll");
    if (fs.existsSync(loaderDll)) {
      fs.copyFileSync(loaderDll, path.join(distDir, "WebView2Loader.dll"));
    }
    console.log(`\nCopied portable Windows build to: ${distDir}`);
  }
}
