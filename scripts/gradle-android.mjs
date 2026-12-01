import { spawnSync } from "node:child_process";

const task = process.argv[2];
if (!["assembleDebug", "assembleRelease", "bundleRelease"].includes(task)) {
  throw new Error("Choose assembleDebug, assembleRelease or bundleRelease.");
}

const windows = process.platform === "win32";
const result = spawnSync(windows ? `gradlew.bat ${task}` : "sh", windows ? [] : ["./gradlew", task], {
  cwd: "android",
  shell: windows,
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
