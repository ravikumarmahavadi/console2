"use strict";

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const ignored = new Set(["node_modules", ".git", "data"]);
const patterns = [
  { name: "GitHub token", regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { name: "OpenRouter token", regex: /\bsk-or-v1-[A-Za-z0-9_-]{20,}\b/g },
  { name: "Harness PAT", regex: /\bpat\.[A-Za-z0-9._-]{20,}\b/g },
  { name: "private key", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { name: "non-placeholder secret assignment", regex: /^(?:GHE_TOKEN|GITHUB_TOKEN|JENKINS_TOKEN|HARNESS_API_KEY|OPENROUTER_API_KEY|OPENAI_API_KEY)=(?!\s*$|<|your_|replace_|changeme)[^\s#]{12,}$/gmi }
];

function files(directory) {
  const output = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (ignored.has(entry.name) || entry.name.endsWith(".zip")) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...files(full));
    else if (entry.isFile() && !/\.(png|jpg|jpeg|gif|ico|db|sqlite|woff2?)$/i.test(entry.name)) output.push(full);
  }
  return output;
}

const findings = [];
for (const file of files(root)) {
  const text = fs.readFileSync(file, "utf8");
  for (const pattern of patterns) {
    pattern.regex.lastIndex = 0;
    if (pattern.regex.test(text)) findings.push(`${pattern.name}: ${path.relative(root, file)}`);
  }
}
if (findings.length) {
  console.error("Secret scan failed:\n" + findings.join("\n"));
  process.exit(1);
}
console.log("✓ Secret scan passed: no live-looking credentials detected in the distributable source.");
