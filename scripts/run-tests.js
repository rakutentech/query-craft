const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const rootDir = path.resolve(__dirname, "..");
const testsDir = path.join(rootDir, "tests");
const outDir = path.join(rootDir, ".tmp-test");

const testFiles = fs
  .readdirSync(testsDir)
  .filter((file) => file.endsWith(".test.ts"))
  .map((file) => path.join("tests", file));

if (testFiles.length === 0) {
  console.log("No test files found.");
  process.exit(0);
}

fs.rmSync(outDir, { recursive: true, force: true });

try {
  const tscEntry = require.resolve("typescript/bin/tsc", { paths: [rootDir] });
  execFileSync(
    process.execPath,
    [
      tscEntry,
      "--module",
      "commonjs",
      "--moduleResolution",
      "node",
      "--target",
      "es2020",
      "--esModuleInterop",
      "--strict",
      "--skipLibCheck",
      "--outDir",
      outDir,
      ...testFiles,
    ],
    { cwd: rootDir, stdio: "inherit" }
  );

  const compiledTests = testFiles.map((file) =>
    path.join(outDir, file.replace(/\.ts$/, ".js"))
  );

  execFileSync(process.execPath, ["--test", ...compiledTests], {
    cwd: rootDir,
    stdio: "inherit",
  });
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
