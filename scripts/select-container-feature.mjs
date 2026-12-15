import { cpSync, existsSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(process.env.CONTAINER_FEATURE_ROOT ?? path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const appDir = path.join(root, "src", "app");
const feature = process.argv[2];
const dryRun = process.argv.includes("--dry-run");

const features = {
  web: ["page.tsx", "issuer/page.tsx", "robots.ts"],
  auth: ["login/page.tsx", "mfa/page.tsx", "auth/signout/route.ts"],
  verify: ["verify/page.tsx", "verify/[serial]/page.tsx", "api/verify/route.ts", "robots.ts"],
  issuance: ["api/issuer/diplomas/route.ts"],
  revocation: ["api/issuer/diplomas/[id]/revoke/route.ts"],
  download: ["api/issuer/diplomas/[id]/download/route.ts"],
  relayer: ["api/internal/issue/route.ts", "api/internal/revoke/route.ts"],
};

if (!Object.hasOwn(features, feature)) {
  throw new Error(`Unknown feature "${feature}". Expected one of: ${Object.keys(features).join(", ")}`);
}

const featureRoutes = features[feature];
const sharedFiles = ["api/health/route.ts"];
if (["web", "auth", "verify"].includes(feature)) sharedFiles.push("layout.tsx", "globals.css");
const keepFiles = new Set([...featureRoutes, ...sharedFiles]);

if (feature === "relayer") {
  const source = path.join(root, "containers", "relayer", "app", "api", "internal");
  if (!existsSync(source)) throw new Error(`Relayer routes not found: ${source}`);
  if (dryRun) {
    console.log("Would copy containers/relayer/app/api/internal into src/app/api/internal");
  } else {
    cpSync(source, path.join(appDir, "api", "internal"), { recursive: true, force: true });
  }
}

for (const relativePath of keepFiles) {
  if (!existsSync(path.join(appDir, relativePath)) && !(feature === "relayer" && relativePath.startsWith("api/internal/"))) {
    throw new Error(`Required route for "${feature}" not found: src/app/${relativePath}`);
  }
}

function prune(directory, relativeDirectory = "") {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name);
    const relativePath = path.posix.join(relativeDirectory.split(path.sep).join("/"), entry.name);
    if (entry.isDirectory()) {
      prune(absolutePath, path.join(relativeDirectory, entry.name));
      if (readdirSync(absolutePath).length === 0) {
        console.log(`${dryRun ? "Would remove" : "Removing"} empty directory src/app/${relativePath}`);
        if (!dryRun) rmdirSync(absolutePath);
      }
    } else if (!keepFiles.has(relativePath)) {
      console.log(`${dryRun ? "Would remove" : "Removing"} src/app/${relativePath}`);
      if (!dryRun) rmSync(absolutePath);
    }
  }
}

prune(appDir);
