// Preparation avant lancement (appele par start-nocturne.bat) :
//  1. mise a jour automatique depuis GitHub (branche main, copie de travail propre uniquement)
//  2. installation des dependances si package-lock.json a change
//  3. compilation + deploiement des commandes slash si le code a change
// N'utilise que des modules Node integres : fonctionne meme sans node_modules.
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const dataDir = path.join(root, "data");
const isWin = process.platform === "win32";
fs.mkdirSync(dataDir, { recursive: true });

function run(cmd, args, { allowFail = false, quiet = false } = {}) {
  // Arguments constants : une seule chaine pour le shell (npm est un .cmd sous Windows).
  const result = spawnSync(isWin ? `${cmd} ${args.join(" ")}` : cmd, isWin ? [] : args, { cwd: root, stdio: quiet ? "pipe" : "inherit", shell: isWin, encoding: "utf8" });
  if (result.status !== 0 && !allowFail) {
    console.error(`[nocturne] Echec : ${cmd} ${args.join(" ")}`);
    process.exit(result.status ?? 1);
  }
  return result;
}

function hashFiles(paths) {
  const hash = crypto.createHash("sha256");
  const visit = (p) => {
    if (!fs.existsSync(p)) return;
    const stat = fs.statSync(p);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(p).sort()) visit(path.join(p, entry));
    } else {
      hash.update(path.relative(root, p));
      hash.update(fs.readFileSync(p));
    }
  };
  paths.forEach((p) => visit(path.join(root, p)));
  return hash.digest("hex");
}

function stamp(name) {
  const file = path.join(dataDir, name);
  return { read: () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : ""), write: (v) => fs.writeFileSync(file, v) };
}

// ---- 0. Version de Node ----
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`[nocturne] Node.js 22.13 ou plus est requis (actuel : ${process.versions.node}).`);
  process.exit(1);
}

// ---- 1. Mise a jour automatique ----
if (fs.existsSync(path.join(root, ".git")) && process.env.NOCTURNE_NO_UPDATE !== "1") {
  const branch = run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { allowFail: true, quiet: true }).stdout?.trim();
  const dirty = run("git", ["status", "--porcelain", "--untracked-files=no"], { allowFail: true, quiet: true }).stdout?.trim();
  if (branch === "main" && !dirty) {
    const fetched = run("git", ["fetch", "--quiet", "origin", "main"], { allowFail: true, quiet: true });
    if (fetched.status === 0) {
      const behind = run("git", ["rev-list", "--count", "HEAD..origin/main"], { allowFail: true, quiet: true }).stdout?.trim();
      if (behind && behind !== "0") {
        console.log(`[nocturne] Mise a jour : ${behind} nouveau(x) commit(s) sur main`);
        run("git", ["pull", "--ff-only", "--quiet", "origin", "main"], { allowFail: true });
      } else {
        console.log("[nocturne] Deja a jour");
      }
    } else {
      console.log("[nocturne] GitHub injoignable, lancement de la version locale");
    }
  } else {
    console.log(`[nocturne] Mise a jour auto ignoree (branche ${branch || "?"}${dirty ? ", modifications locales" : ""})`);
  }
}

// ---- 2. Dependances ----
const deps = stamp(".deps-hash");
const depsHash = hashFiles(["package.json", "package-lock.json"]);
if (!fs.existsSync(path.join(root, "node_modules")) || deps.read() !== depsHash) {
  console.log("[nocturne] Installation des dependances...");
  const ci = run("npm", ["ci", "--no-audit", "--no-fund"], { allowFail: true });
  if (ci.status !== 0) run("npm", ["install", "--no-audit", "--no-fund"]);
  deps.write(depsHash);
  stamp(".build-hash").write(""); // forcer la recompilation
} else {
  console.log("[nocturne] Dependances a jour");
}

// ---- 3. Compilation + commandes slash ----
const build = stamp(".build-hash");
const buildHash = hashFiles(["src", "scripts", "tsconfig.json", "package-lock.json"]);
if (!fs.existsSync(path.join(root, "dist", "index.js")) || build.read() !== buildHash) {
  console.log("[nocturne] Compilation...");
  run("npm", ["run", "build"]);
  build.write(buildHash);
} else {
  console.log("[nocturne] Build a jour");
}

const deploy = stamp(".deploy-hash");
if (deploy.read() !== buildHash) {
  console.log("[nocturne] Deploiement des commandes slash...");
  const deployed = run("npm", ["run", "--silent", "deploy-commands"], { allowFail: true });
  if (deployed.status === 0) deploy.write(buildHash);
  else console.warn("[nocturne] Commandes non deployees (verifie DISCORD_TOKEN / CLIENT_ID dans .env), nouvel essai au prochain lancement");
}
